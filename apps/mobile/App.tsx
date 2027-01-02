import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Animated,
  BackHandler,
  Dimensions,
  Easing,
  Linking,
  Platform,
  Pressable,
  SafeAreaView,
  StatusBar as RNStatusBar,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';
import type { ShouldStartLoadRequest } from 'react-native-webview/lib/WebViewTypes';
import { StatusBar } from 'expo-status-bar';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import * as SplashScreen from 'expo-splash-screen';

// Keep the native splash visible while we set up
SplashScreen.preventAutoHideAsync();

// ── Constants ─────────────────────────────────────────────────────────────────

const APP_URL     = 'https://krishnasbliss.com';
const API_BASE    = 'https://krishnasbliss.com/api';
const CREAM       = '#FAF7F2';
const TEAL        = '#1A6B6B';
// EAS project id (app.json → extra.eas.projectId): Expo push tokens need it
const EAS_PROJECT_ID = 'd70abaa7-b4ad-4041-b4fa-9a2c3f0f76af';
// The native splash renders the 2048×2048 PNG contained within screen-width×screen-width.
// We use the same explicit square so the React Native overlay matches exactly.
const SPLASH_SIZE = Dimensions.get('window').width;

// Marks requests from the app. Android sends this whole string; iOS keeps its
// real Safari user agent and only appends the app name, so that the site and
// Razorpay see an iPhone (Razorpay picks its UPI app links from the user agent).
const APP_UA_NAME = 'KrishnasBlissApp/1.0';
const USER_AGENT =
  'Mozilla/5.0 (Linux; Android 10) AppleWebKit/537.36 (KHTML, like Gecko) ' +
  `Chrome/120.0.0.0 Mobile Safari/537.36 ${APP_UA_NAME}`;

// Links that belong in another app (iOS). A WKWebView cannot open a custom
// scheme itself, so a UPI app link from Razorpay (phonepe://, tez://, …) or a
// tel:/mailto: link does nothing unless we hand it to iOS. WhatsApp links go
// to the WhatsApp app instead of its web page.
const WEB_SCHEMES     = ['http:', 'https:', 'about:', 'data:', 'blob:', 'javascript:'];
const EXTERNAL_HOSTS  = ['wa.me', 'api.whatsapp.com', 'whatsapp.com', 'www.whatsapp.com'];

function shouldOpenOutside(url: string): boolean {
  const scheme = (url.match(/^[a-z][a-z0-9+.-]*:/i)?.[0] ?? '').toLowerCase();
  if (!scheme) return false;
  if (!WEB_SCHEMES.includes(scheme)) return true;
  if (scheme !== 'https:' && scheme !== 'http:') return false;
  const host = url.replace(/^https?:\/\//i, '').split(/[/?#:]/)[0].toLowerCase();
  return EXTERNAL_HOSTS.includes(host);
}

// ── Notification config ───────────────────────────────────────────────────────

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList:   true,
    shouldPlaySound:  true,
    shouldSetBadge:   true,
  }),
});

async function getFcmToken(): Promise<string | null> {
  if (!Device.isDevice) return null;
  const { status: existing } = await Notifications.getPermissionsAsync();
  const { status } = existing === 'granted'
    ? { status: existing }
    : await Notifications.requestPermissionsAsync();
  if (status !== 'granted') return null;
  // Android: an FCM token, which the API sends to through Firebase.
  // iOS: an Expo push token, which the API sends to through Expo's push
  // service (Expo holds the Apple push key from the EAS build).
  if (Platform.OS === 'ios') {
    const expoToken = await Notifications.getExpoPushTokenAsync({ projectId: EAS_PROJECT_ID });
    return expoToken.data;
  }
  const tokenData = await Notifications.getDevicePushTokenAsync();
  return tokenData.data as string;
}

// ── API helpers ───────────────────────────────────────────────────────────────

async function registerDeviceToken(jwt: string, fcmToken: string): Promise<void> {
  try {
    await fetch(`${API_BASE}/account/device-token`, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${jwt}` },
      body:    JSON.stringify({ fcm_token: fcmToken, platform: Platform.OS }),
    });
  } catch { /* best-effort */ }
}

async function unregisterDeviceToken(jwt: string, fcmToken: string): Promise<void> {
  try {
    await fetch(`${API_BASE}/account/device-token`, {
      method:  'DELETE',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${jwt}` },
      body:    JSON.stringify({ fcm_token: fcmToken }),
    });
  } catch { /* best-effort */ }
}

// ── App ───────────────────────────────────────────────────────────────────────

export default function App() {
  const webViewRef = useRef<WebView>(null);
  const fcmToken   = useRef<string | null>(null);
  // Tracks whether the WebView's internal history has a previous page.
  // Driven by onNavigationStateChange; consumed by the Android hardware
  // back-button handler below.
  const canGoBack  = useRef(false);
  // The site can report a login before the push token is ready (getting an
  // Expo token takes a network round trip): keep it and register once ready.
  const pendingJwt = useRef<string | null>(null);

  // ── Splash animation state ─────────────────────────────────────────────────
  // Start at 1.0 so the overlay is pixel-identical to the native splash on reveal
  const scale   = useRef(new Animated.Value(1.0)).current;
  const opacity = useRef(new Animated.Value(1)).current;
  const [splashDone, setSplashDone] = useState(false);

  const runSplashAnimation = useCallback(async () => {
    await SplashScreen.hideAsync();

    Animated.sequence([
      Animated.timing(scale, {
        toValue:         1.05,
        duration:        1600,
        easing:          Easing.out(Easing.quad),
        useNativeDriver: true,
      }),
      Animated.delay(200),
      Animated.timing(opacity, {
        toValue:         0,
        duration:        600,
        easing:          Easing.in(Easing.cubic),
        useNativeDriver: true,
      }),
    ]).start(() => setSplashDone(true));
  }, [scale, opacity]);

  useEffect(() => {
    // Get FCM token and run animation in parallel
    getFcmToken()
      .then(t => {
        fcmToken.current = t;
        if (t && pendingJwt.current) registerDeviceToken(pendingJwt.current, t);
        pendingJwt.current = null;
      })
      .catch(() => { /* no push on this device */ });
    runSplashAnimation();

    // Handle notification tap (app backgrounded or closed)
    const tapSub = Notifications.addNotificationResponseReceivedListener(response => {
      const url = response.notification.request.content.data?.url as string | undefined;
      if (url) {
        webViewRef.current?.injectJavaScript(
          `window.location.href = ${JSON.stringify(url)}; true;`
        );
      }
    });

    return () => tapSub.remove();
  }, [runSplashAnimation]);

  // ── Android hardware back button ─────────────────────────────────────────
  // If the WebView has a previous page in its history, navigate back inside
  // it instead of letting the OS exit the app. Returning true tells Android
  // we've handled the event.
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (canGoBack.current && webViewRef.current) {
        webViewRef.current.goBack();
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, []);

  // Receive messages from the website (login / logout bridge)
  const handleMessage = (event: WebViewMessageEvent) => {
    let msg: { type: string; token?: string };
    try { msg = JSON.parse(event.nativeEvent.data); } catch { return; }

    const token = fcmToken.current;
    if (!token) {
      if (msg.type === 'USER_LOGIN' && msg.token)  pendingJwt.current = msg.token;
      if (msg.type === 'USER_LOGOUT')              pendingJwt.current = null;
      return;
    }

    if (msg.type === 'USER_LOGIN' && msg.token)  registerDeviceToken(msg.token, token);
    if (msg.type === 'USER_LOGOUT' && msg.token) unregisterDeviceToken(msg.token, token);
  };

  // iOS: hand UPI, phone, email and WhatsApp links to the app they belong to.
  // Android keeps its current behaviour.
  const handleShouldStart = (req: ShouldStartLoadRequest): boolean => {
    if (Platform.OS !== 'ios' || !shouldOpenOutside(req.url)) return true;
    Linking.openURL(req.url).catch(() => { /* the app is not installed */ });
    return false;
  };

  // The notch and home indicator: SafeAreaView pads for them on iOS. Android
  // pads for the status bar in styles.root.
  const Root = Platform.OS === 'ios' ? SafeAreaView : View;

  return (
    <Root style={styles.root}>
      <StatusBar style="dark" />

      {/* WebView — loads in background; visible once splash fades */}
      <WebView
        ref={webViewRef}
        source={{ uri: APP_URL }}
        style={styles.webview}
        userAgent={Platform.OS === 'android' ? USER_AGENT : undefined}
        applicationNameForUserAgent={Platform.OS === 'ios' ? APP_UA_NAME : undefined}
        onShouldStartLoadWithRequest={handleShouldStart}
        renderError={() => <OfflineScreen onRetry={() => webViewRef.current?.reload()} />}
        onMessage={handleMessage}
        onNavigationStateChange={(state) => { canGoBack.current = state.canGoBack; }}
        javaScriptEnabled
        domStorageEnabled
        sharedCookiesEnabled
        thirdPartyCookiesEnabled
        allowsBackForwardNavigationGestures
        pullToRefreshEnabled
        setSupportMultipleWindows={false}
      />

      {/* Animated splash overlay — sits on top until animation completes */}
      {!splashDone && (
        <Animated.View style={[styles.splash, { opacity }]} pointerEvents="none">
          <Animated.Image
            source={require('./assets/splash-native.png')}
            style={[styles.splashImg, { transform: [{ scale }] }]}
            resizeMode="contain"
          />
        </Animated.View>
      )}
    </Root>
  );
}

// Shown instead of the browser's error page when the site can't be reached.
function OfflineScreen({ onRetry }: { onRetry: () => void }) {
  return (
    <View style={styles.offline}>
      <Text style={styles.offlineTitle}>You’re offline</Text>
      <Text style={styles.offlineBody}>
        We couldn’t reach Krishna’s Bliss. Check your internet connection and try again.
      </Text>
      <Pressable onPress={onRetry} style={styles.offlineButton} accessibilityRole="button">
        <Text style={styles.offlineButtonText}>Try again</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: CREAM,
    // Push content below the Android status bar so the website header isn't hidden
    paddingTop: Platform.OS === 'android' ? (RNStatusBar.currentHeight ?? 0) : 0,
  },
  webview: {
    flex: 1,
  },
  splash: {
    ...StyleSheet.absoluteFill,
    backgroundColor: CREAM,
    alignItems:      'center',
    justifyContent:  'center',
    overflow:        'hidden',
  },
  offline: {
    ...StyleSheet.absoluteFill,
    backgroundColor: CREAM,
    alignItems:      'center',
    justifyContent:  'center',
    padding:         32,
  },
  offlineTitle: {
    fontSize:     20,
    fontWeight:   '600',
    color:        TEAL,
    marginBottom: 8,
  },
  offlineBody: {
    fontSize:     15,
    lineHeight:   22,
    color:        '#4A4A4A',
    textAlign:    'center',
    marginBottom: 24,
  },
  offlineButton: {
    backgroundColor:   TEAL,
    paddingVertical:   12,
    paddingHorizontal: 28,
    borderRadius:      12,
  },
  offlineButtonText: {
    color:      '#FFFFFF',
    fontSize:   15,
    fontWeight: '600',
  },
  splashImg: {
    width:  SPLASH_SIZE,
    height: SPLASH_SIZE,
  },
});
