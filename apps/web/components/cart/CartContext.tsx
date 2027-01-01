'use client';

import React, {
  createContext,
  useContext,
  useState,
  useCallback,
  useEffect,
  useRef,
} from 'react';
import { apiClient, type CartData, type CartTotals } from '@/lib/api';
import { useCustomerAuth } from '@/contexts/AuthContext';
import { PROMO_EVENT, clearPromo, readPromo } from '@/lib/promo';

// ── Types ──────────────────────────────────────────────────────────────────────

interface CartState {
  cart:    CartData | null;
  totals:  CartTotals | null;
  loading: boolean;
  open:    boolean;
}

/** The offer the shopper picked, waiting to go on the bag. */
export interface PendingPromo {
  code:  string;
  /** Why it isn't on the bag yet, e.g. the minimum order. */
  note?: string;
  /** It can't be used (expired, used up): shown once, not tried again. */
  failed?: boolean;
}

interface CartContextValue extends CartState {
  pendingPromo:  PendingPromo | null;
  openCart:      () => void;
  closeCart:     () => void;
  refreshCart:   () => Promise<void>;
  addItem:       (productId: string, quantity?: number) => Promise<void>;
  updateItem:    (itemId: string, quantity: number) => Promise<void>;
  removeItem:    (itemId: string) => Promise<void>;
  applyCoupon:   (code: string, guestEmail?: string, phone?: string) => Promise<void>;
  removeCoupon:  () => Promise<void>;
  clearCart:     () => Promise<void>;
}

// ── Context ────────────────────────────────────────────────────────────────────

const CartContext = createContext<CartContextValue | null>(null);

export function useCart(): CartContextValue {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error('useCart must be used inside <CartProvider>');
  return ctx;
}

// ── Provider ───────────────────────────────────────────────────────────────────

export function CartProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<CartState>({
    cart:    null,
    totals:  null,
    loading: false,
    open:    false,
  });

  // Prevent double-fetches on mount in dev strict-mode
  const fetched = useRef(false);

  const refreshCart = useCallback(async () => {
    try {
      setState(s => ({ ...s, loading: true }));
      const res = await apiClient.get<{ data: { cart: CartData; totals: CartTotals } }>('/cart');
      setState(s => ({
        ...s,
        cart:    res.data.data.cart,
        totals:  res.data.data.totals,
        loading: false,
      }));
    } catch {
      setState(s => ({ ...s, loading: false }));
    }
  }, []);

  useEffect(() => {
    if (fetched.current) return;
    fetched.current = true;
    refreshCart();
  }, [refreshCart]);

  // Re-fetch the cart when the authenticated customer changes (login or logout).
  // The backend keys carts by customer-id when a JWT is present, so we want
  // the UI to immediately reflect "your cart" the moment auth state flips.
  const { customer, isLoading: authLoading } = useCustomerAuth();
  const lastCustomerId = useRef<string | null>(null);
  useEffect(() => {
    if (authLoading) return;       // auth still resolving on initial mount
    if (!fetched.current) return;  // initial fetch hasn't fired yet
    const currentId = customer?.id ?? null;
    if (currentId === lastCustomerId.current) return; // no transition
    lastCustomerId.current = currentId;
    refreshCart();
  }, [customer?.id, authLoading, refreshCart]);

  const openCart  = useCallback(() => setState(s => ({ ...s, open: true })),  []);
  const closeCart = useCallback(() => setState(s => ({ ...s, open: false })), []);

  const addItem = useCallback(async (productId: string, quantity = 1) => {
    setState(s => ({ ...s, loading: true }));
    try {
      await apiClient.post('/cart/items', { productId, quantity });
    } catch {
      // Server may have a different view than the local state — swallow and
      // let the refresh below reconcile.
    }
    await refreshCart();
    setState(s => ({ ...s, loading: false }));
  }, [refreshCart]);

  const updateItem = useCallback(async (itemId: string, quantity: number) => {
    setState(s => ({ ...s, loading: true }));
    try {
      await apiClient.put(`/cart/items/${itemId}`, { quantity });
    } catch {
      // Same as above — likely the item or cart no longer exists server-side
      // (e.g., after checkout cleared the cart). Refresh resolves the drift.
    }
    await refreshCart();
    setState(s => ({ ...s, loading: false }));
  }, [refreshCart]);

  const removeItem = useCallback(async (itemId: string) => {
    setState(s => ({ ...s, loading: true }));
    try {
      await apiClient.delete(`/cart/items/${itemId}`);
    } catch {
      // Most common case: the item was already gone server-side (post-checkout
      // ghost row). Refreshing the cart drops it from the UI cleanly instead
      // of leaving the user staring at an item they can't remove.
    }
    await refreshCart();
    setState(s => ({ ...s, loading: false }));
  }, [refreshCart]);

  // ── A picked offer goes on the bag by itself ──────────────────────────────
  // Tried whenever the bag changes, until it applies; a coupon that can't be
  // used at all is dropped. Removing or replacing the coupon by hand drops it
  // too, so it never comes back against the shopper's choice.
  const [pendingPromo, setPendingPromo] = useState<PendingPromo | null>(null);
  useEffect(() => {
    const load = () => setPendingPromo((p) => {
      const code = readPromo();
      if (code) return p?.code === code && !p.failed ? p : { code };
      return p?.failed ? p : null;
    });
    load();
    window.addEventListener(PROMO_EVENT, load);
    window.addEventListener('storage', load);
    return () => { window.removeEventListener(PROMO_EVENT, load); window.removeEventListener('storage', load); };
  }, []);

  const lastTry = useRef('');
  useEffect(() => {
    const cart = state.cart;
    if (!cart || !pendingPromo || pendingPromo.failed) return;
    if (cart.couponCode?.toUpperCase() === pendingPromo.code) { clearPromo(); return; }
    if (cart.items.length === 0) return;
    const key = `${pendingPromo.code}|${state.totals?.subtotal ?? ''}|${customer?.id ?? ''}`;
    if (lastTry.current === key) return;
    lastTry.current = key;
    const code = pendingPromo.code;
    apiClient.post('/cart/coupon', { code })
      .then(() => { clearPromo(); return refreshCart(); })
      .catch((err) => {
        const e = err?.response?.data?.error as { code?: string; message?: string } | undefined;
        // Worth trying again once the bag or the date changes.
        const later = !e?.code || ['MIN_ORDER_NOT_MET', 'NOT_YET_VALID', 'RATE_LIMITED'].includes(e.code);
        if (!later) clearPromo();
        setPendingPromo({ code, note: e?.message, failed: !later });
      });
  }, [state.cart, state.totals?.subtotal, pendingPromo, customer?.id, refreshCart]);

  const applyCoupon = useCallback(async (code: string, guestEmail?: string, phone?: string) => {
    await apiClient.post('/cart/coupon', { code, guestEmail, phone });
    clearPromo();
    setPendingPromo(null);
    await refreshCart();
  }, [refreshCart]);

  const removeCoupon = useCallback(async () => {
    await apiClient.delete('/cart/coupon');
    clearPromo();
    setPendingPromo(null);
    await refreshCart();
  }, [refreshCart]);

  const clearCart = useCallback(async () => {
    await apiClient.delete('/cart');
    await refreshCart();
  }, [refreshCart]);

  return (
    <CartContext.Provider
      value={{
        ...state,
        pendingPromo,
        openCart,
        closeCart,
        refreshCart,
        addItem,
        updateItem,
        removeItem,
        applyCoupon,
        removeCoupon,
        clearCart,
      }}
    >
      {children}
    </CartContext.Provider>
  );
}
