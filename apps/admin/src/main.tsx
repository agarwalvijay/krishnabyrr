import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Toaster } from 'react-hot-toast';
import { AuthProvider } from './contexts/AuthContext';
import App from './App';
import './index.css';
import { startVersionWatch, reloadOnce, isTyping } from './lib/version-watch';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30 * 1000,
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

// Keep open admin tabs on the live version after a deploy. A reload on
// returning to the tab only happens where nothing can be lost: not in a form
// (new/edit pages, Settings, Homepage), a dialog, or while typing.
startVersionWatch({
  current: import.meta.env.PROD ? __BUILD_ID__ : undefined,
  url: '/version.json',
  isSafeToReload: () =>
    !isTyping()
    && !/\/(new|edit)$|^\/(settings|homepage)/.test(window.location.pathname)
    && !document.querySelector('[role="dialog"], .fixed.inset-0'),
});
// Vite's own signal that a lazily loaded file of an older build is gone.
window.addEventListener('vite:preloadError', (e) => { e.preventDefault(); reloadOnce(); });

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <BrowserRouter>
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <App />
          <Toaster
            position="top-right"
            toastOptions={{
              duration: 4000,
              style: { fontSize: '14px', maxWidth: '400px' },
              success: { iconTheme: { primary: '#27AE60', secondary: '#fff' } },
              error:   { iconTheme: { primary: '#C0392B', secondary: '#fff' } },
            }}
          />
        </AuthProvider>
      </QueryClientProvider>
    </BrowserRouter>
  </React.StrictMode>
);
