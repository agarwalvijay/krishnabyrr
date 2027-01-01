'use client';

import { useState } from 'react';
import { useCart } from './CartContext';

type ButtonState = 'idle' | 'loading' | 'success' | 'error';

interface AddToCartButtonProps {
  productId:   string;
  stockQty:    number;
  quantity?:   number;
  className?:  string;
  fullWidth?:  boolean;
  label?:      string;
}

export default function AddToCartButton({
  productId,
  stockQty,
  quantity = 1,
  className = '',
  fullWidth = true,
  label = 'Add to Cart',
}: AddToCartButtonProps) {
  const { cart, addItem, updateItem, removeItem, openCart } = useCart();
  const [btnState, setBtnState] = useState<ButtonState>('idle');
  const [busy, setBusy] = useState(false);

  // Once it's in the cart the button becomes − qty +, so the count is
  // changed where it was added. Stock comes from the cart line (live), not
  // the page, which may be older.
  const inCart = cart?.items.find(i => i.productId === productId);

  const soldOut = stockQty <= 0;

  async function handleClick() {
    if (soldOut || btnState === 'loading') return;

    setBtnState('loading');
    try {
      await addItem(productId, quantity);
      setBtnState('success');
      openCart();
      // Reset after 2.5s
      setTimeout(() => setBtnState('idle'), 2500);
    } catch {
      setBtnState('error');
      setTimeout(() => setBtnState('idle'), 2500);
    }
  }

  async function step(delta: number) {
    if (!inCart || busy) return;
    const next = inCart.quantity + delta;
    setBusy(true);
    try {
      if (next <= 0) await removeItem(inCart.id);
      else await updateItem(inCart.id, next);
    } finally {
      setBusy(false);
    }
  }

  if (inCart && inCart.quantity > 0) {
    const atMax = inCart.quantity >= inCart.maxQty;
    // Padding belongs to the label; the − and + fill the height.
    const outer = className.split(/\s+/).filter(c => c && !/^p[xytblr]?-/.test(c)).join(' ');
    const py = className.split(/\s+/).find(c => /^py-/.test(c)) ?? 'py-3.5';
    const iconSize = /text-xs/.test(className) ? 'w-3.5 h-3.5' : 'w-4 h-4';
    return (
      <div className={fullWidth ? 'w-full' : ''}>
        <div
          className={`${fullWidth ? 'w-full' : ''} flex items-stretch rounded-xl overflow-hidden font-semibold text-sm bg-kb-teal text-white ${busy ? 'opacity-80' : ''} ${outer}`}
        >
          <button
            type="button"
            onClick={() => step(-1)}
            disabled={busy}
            aria-label={inCart.quantity === 1 ? 'Remove from cart' : 'One less'}
            className="px-4 flex items-center justify-center hover:bg-black/10 disabled:cursor-wait transition-colors"
          >
            {inCart.quantity === 1 ? (
              <svg className={iconSize} fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden>
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                  d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
              </svg>
            ) : (
              <span className="text-lg leading-none" aria-hidden>−</span>
            )}
          </button>
          <span className={`flex-1 text-center ${py}`} aria-live="polite">
            {inCart.quantity} in cart
          </span>
          <button
            type="button"
            onClick={() => step(1)}
            disabled={busy || atMax}
            aria-label="One more"
            title={atMax ? "That's all we have" : undefined}
            className="px-4 flex items-center justify-center hover:bg-black/10 disabled:opacity-40 disabled:hover:bg-transparent disabled:cursor-not-allowed transition-colors"
          >
            <span className="text-lg leading-none" aria-hidden>+</span>
          </button>
        </div>
        <p className="mt-1 flex items-center justify-center gap-1.5 text-xs text-kb-muted">
          {atMax && <span>{inCart.maxQty === 1 ? 'One of a kind' : "That's all we have"}</span>}
          {atMax && <span aria-hidden>·</span>}
          <button type="button" onClick={openCart} className="underline underline-offset-2 hover:text-kb-charcoal">
            View cart
          </button>
        </p>
      </div>
    );
  }

  if (soldOut) {
    return (
      <button
        disabled
        className={`${fullWidth ? 'w-full' : ''} py-3.5 px-6 rounded-xl font-semibold text-sm bg-gray-100 text-gray-400 cursor-not-allowed ${className}`}
      >
        Sold Out
      </button>
    );
  }

  const stateStyles: Record<ButtonState, string> = {
    idle:    'bg-kb-teal text-white hover:bg-kb-teal/90',
    loading: 'bg-kb-teal/70 text-white cursor-wait',
    success: 'bg-kb-success text-white',
    error:   'bg-kb-error text-white',
  };

  const stateLabels: Record<ButtonState, string> = {
    idle:    label,
    loading: 'Adding…',
    success: 'Added!',
    error:   'Try again',
  };

  return (
    <button
      onClick={handleClick}
      disabled={btnState === 'loading'}
      className={`${fullWidth ? 'w-full' : ''} py-3.5 px-6 rounded-xl font-semibold text-sm transition-colors duration-200 ${stateStyles[btnState]} ${className}`}
    >
      {btnState === 'loading' ? (
        <span className="flex items-center justify-center gap-2">
          <svg className="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
            <path
              className="opacity-75"
              fill="currentColor"
              d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
            />
          </svg>
          Adding…
        </span>
      ) : (
        stateLabels[btnState]
      )}
    </button>
  );
}
