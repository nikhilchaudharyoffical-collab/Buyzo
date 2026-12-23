import { createHmac, timingSafeEqual } from "node:crypto";

// Razorpay Standard Checkout: one Razorpay order per UPI order. Switched on only when all three values are set on the API host.
export const razorpayKeyId = () => (process.env.RAZORPAY_KEY_ID ?? "").trim();
const keySecret = () => (process.env.RAZORPAY_KEY_SECRET ?? "").trim();
const webhookSecret = () => (process.env.RAZORPAY_WEBHOOK_SECRET ?? "").trim();

export const razorpayEnabled = (): boolean => Boolean(razorpayKeyId() && keySecret() && webhookSecret());

export type RazorpayOrder = {
  id: string;
  status: string; // created | attempted | paid
  amount: number; // paise
  amount_paid: number;
  currency: string;
  receipt: string;
};

const call = async <T>(path: string, body?: unknown): Promise<T> => {
  const response = await fetch(`https://api.razorpay.com/v1${path}`, {
    method: body ? "POST" : "GET",
    headers: {
      Authorization: `Basic ${Buffer.from(`${razorpayKeyId()}:${keySecret()}`).toString("base64")}`,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`Razorpay ${response.status}: ${(await response.text().catch(() => "")).slice(0, 300)}`);
  return (await response.json()) as T;
};

export const findRazorpayOrder = async (receipt: string): Promise<RazorpayOrder | null> => {
  const result = await call<{ items?: RazorpayOrder[] }>(`/orders?receipt=${encodeURIComponent(receipt)}`);
  const matches = result.items?.filter((item) => item.receipt === receipt) ?? [];
  return matches.find((item) => item.status === "paid") ?? matches[0] ?? null;
};

export const fetchRazorpayOrder = (id: string) => call<RazorpayOrder>(`/orders/${encodeURIComponent(id)}`);

export const createRazorpayOrder = (paise: number, receipt: string, orderId: string) =>
  call<RazorpayOrder>("/orders", { amount: paise, currency: "INR", receipt, payment_capture: 1, notes: { order_id: orderId } });

const matches = (secret: string, payload: string | Buffer, signature: string) => {
  const expected = Buffer.from(createHmac("sha256", secret).update(payload).digest("hex"));
  const given = Buffer.from(signature);
  return expected.length === given.length && timingSafeEqual(expected, given);
};

/** Signature Checkout hands the browser after a successful payment. */
export const validCheckoutSignature = (orderId: string, paymentId: string, signature: string) =>
  matches(keySecret(), `${orderId}|${paymentId}`, signature);

export const validWebhookSignature = (raw: Buffer, signature: string) => matches(webhookSecret(), raw, signature);
