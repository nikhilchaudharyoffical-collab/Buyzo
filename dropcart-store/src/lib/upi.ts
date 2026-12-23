// Single place for the UPI payee details and the payment links.
// Amount and note are baked into the links/QR, the customer never types them.

export const UPI_VPA = "devesh.473@ptyes";
// The real account holder name, shown in the app and on the payment card so buyers can match it.
export const UPI_PAYEE_NAME = "DEVESH KUMAR";
export const UPI_WINDOW_SECONDS = 7 * 60; // payment window, starts when the payment card opens

/** Friendly note shown in the customer's UPI app. Payments are matched by exact amount, not by this note. */
export const UPI_NOTE = "BuyDo Order";
export const upiNote = () => UPI_NOTE;

type UpiLinkOptions = {
  /** Unique reference for this payment (UPI `tr`). */
  orderId?: string;
  /** Where the UPI app should send the customer back after the payment (UPI `url`). */
  returnUrl?: string;
};

const query = (amount: number, options: UpiLinkOptions = {}, payee = UPI_PAYEE_NAME) => {
  const tr = (options.orderId ?? "").replace(/[^A-Za-z0-9]/g, "").slice(0, 35);
  const returnUrl = options.returnUrl?.trim();
  return [
    `pa=${UPI_VPA}`,
    `pn=${encodeURIComponent(payee)}`,
    `am=${amount.toFixed(2)}`,
    "cu=INR",
    `tn=${encodeURIComponent(upiNote())}`,
    ...(tr ? [`tr=${encodeURIComponent(tr)}`] : []),
    ...(returnUrl ? [`url=${encodeURIComponent(returnUrl)}`] : []),
  ].join("&");
};

export const upiLinks = (amount: number, options: UpiLinkOptions = {}) => {
  const q = query(amount, options);
  // The app buttons use the store's earlier one-tap link: name "BuyDo", with no `tr` or `url`.
  const appQ = query(amount, {}, "BuyDo");
  return {
    /** Standard UPI link: used for the QR code. */
    qr: `upi://pay?${q}`,
    generic: `upi://pay?${appQ}`,
    /** Plain link drawn into the QR on phones (screen and saved image). */
    plainQr: `upi://pay?${query(amount)}`,
    phonepe: `phonepe://pay?${appQ}`,
    gpay: `tez://upi/pay?${appQ}`,
    paytm: `paytmmp://pay?${appQ}`,
  };
};
