import { useCallback, useEffect, useRef, useState } from "react";
import { BadgeCheck, LockKeyhole, RefreshCcw, Zap } from "lucide-react";
import { customFetch, type Order } from "@workspace/api-client-react";
import { PayIcon } from "@/components/pay-icons";

type Session = { enabled: boolean; keyId?: string; razorpayOrderId?: string; amount?: number; failed?: boolean };
type Success = { razorpay_order_id: string; razorpay_payment_id: string; razorpay_signature: string };
type Checkout = { open: () => void; close: () => void; on: (event: string, handler: (response: { error?: { description?: string } }) => void) => void };
declare global {
  interface Window { Razorpay?: new (options: Record<string, unknown>) => Checkout }
}

const SCRIPT = "https://checkout.razorpay.com/v1/checkout.js";
let loading: Promise<void> | null = null;
const loadCheckout = () => {
  if (window.Razorpay) return Promise.resolve();
  loading ??= new Promise<void>((resolve, reject) => {
    const tag = document.createElement("script");
    tag.src = SCRIPT;
    tag.onload = () => resolve();
    tag.onerror = () => {
      tag.remove();
      loading = null;
      reject(new Error("Checkout did not load"));
    };
    document.body.appendChild(tag);
  });
  return loading;
};

const post = <T,>(order: Order, action: string, body: Record<string, unknown> = {}) =>
  customFetch<T>(`/api/orders/${encodeURIComponent(order.id)}/${action}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ transactionId: order.transactionId, ...body }),
  });

export function useRazorpaySession(order: Order) {
  const [session, setSession] = useState<Session | null>(null);
  const load = useCallback(async () => {
    setSession(null);
    try {
      const result = await post<Session>(order, "razorpay-order");
      if (result.enabled) await loadCheckout();
      setSession(result);
    } catch {
      setSession({ enabled: true, failed: true });
    }
  }, [order.id, order.transactionId]);
  useEffect(() => { void load(); }, [load]);
  return [session, load] as const;
}

export function RazorpayPanel({ order, session, secondsLeft, checking, hint, onRetry, onPaid }: {
  order: Order;
  session: Session;
  secondsLeft: number;
  checking: boolean;
  hint: string;
  onRetry: () => void;
  onPaid: (paidAt: string | null) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const checkout = useRef<Checkout | null>(null);
  const amount = `₹${order.total.toLocaleString("en-IN")}`;

  const pay = () => {
    if (!window.Razorpay || !session.razorpayOrderId) return onRetry();
    setMessage("");
    setBusy(true);
    const instance = new window.Razorpay({
      key: session.keyId,
      order_id: session.razorpayOrderId,
      amount: session.amount,
      currency: "INR",
      name: "BuyDo",
      description: order.productName,
      image: `${window.location.origin}${import.meta.env.BASE_URL}brand/icon-192.png`,
      prefill: { name: order.customerName, contact: order.customerContact },
      // The store takes UPI only.
      method: { upi: true, card: false, netbanking: false, wallet: false, emi: false, paylater: false },
      theme: { color: "#1F3D33" },
      timeout: Math.max(60, secondsLeft),
      retry: { enabled: true },
      modal: { confirm_close: true, ondismiss: () => setBusy(false) },
      handler: async (response: Success) => {
        setMessage("Confirming your payment...");
        try {
          const result = await post<{ paid: boolean; paidAt?: string | null }>(order, "razorpay-verify", response);
          if (result.paid) onPaid(result.paidAt ?? null);
          else setMessage("Payment received. Confirming your order, please keep this window open.");
        } catch {
          // The webhook and the status check on the card still confirm it.
          setMessage("Payment received. Confirming your order, please keep this window open.");
        }
      },
    });
    instance.on("payment.failed", (response) => setMessage(response.error?.description ?? "Payment failed. Please try again."));
    checkout.current = instance;
    instance.open();
  };

  // Open Checkout by itself the first time only, so closing it never traps the customer in a loop.
  useEffect(() => {
    const key = `buydo.rzp.${order.id}`;
    if (!session.razorpayOrderId) return;
    try {
      if (window.sessionStorage.getItem(key)) return;
      window.sessionStorage.setItem(key, "1");
    } catch { return; }
    pay();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session.razorpayOrderId]);

  // Close Checkout if the card goes away (order confirmed by webhook, cancelled or expired).
  useEffect(() => () => checkout.current?.close(), []);

  return (
    <div className="rzp-panel">
      {session.failed ? (
        <button type="button" className="rzp-pay" onClick={onRetry}><RefreshCcw size={18} /> Try again</button>
      ) : (
        <button type="button" className="rzp-pay" onClick={pay} disabled={busy}><LockKeyhole size={18} /> Pay {amount} securely</button>
      )}
      {session.failed && <p className="upi-hint">We couldn't open the payment window. Check your internet and try again.</p>}
      <div className="rzp-apps"><PayIcon brand="phonepe" size={28} /><PayIcon brand="gpay" size={28} /><PayIcon brand="paytm" size={28} /><PayIcon brand="upi" size={28} /><span>& any UPI app</span></div>
      <ul className="rzp-trust">
        <li><LockKeyhole size={16} />Secured by Razorpay</li>
        <li><Zap size={16} />Instant confirmation</li>
        <li><BadgeCheck size={16} />Exact amount pre-filled</li>
      </ul>
      {(message || hint) && <p className="upi-hint" role="status">{message || hint}</p>}
      <div className="upi-wait"><span className="upi-radar" /> {checking ? "Checking your payment..." : "Waiting for your payment..."}</div>
    </div>
  );
}
