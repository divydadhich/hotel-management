/** Same-tab signal so Cashier Shift reloads totals from GET /shifts/mine after a confirmed payment. */
export const SHIFT_TOTALS_EVENT = 'cashier-shift:refresh';

export function notifyShiftTotalsChanged(detail = {}) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(SHIFT_TOTALS_EVENT, {
    detail: { at: Date.now(), ...detail },
  }));
}
