import { createHmac, timingSafeEqual } from "node:crypto";

// Razorpay Payment Links: one link per UPI order. Switched on only when all three values are set on the API host.
const keyId = () => (process.env.RAZORPAY_KEY_ID ?? "").trim();
const keySecret = () => (process.env.RAZORPAY_KEY_SECRET ?? "").trim();
const webhookSecret = () => (process.env.RAZORPAY_WEBHOOK_SECRET ?? "").trim();

export const razorpayEnabled = (): boolean => Boolean(keyId() && keySecret() && webhookSecret());

export type PaymentLink = {
  id: string;
  short_url: string;
  status: string; // created | partially_paid | paid | cancelled | expired
  amount: number; // paise
  amount_paid: number;
  currency: string;
  reference_id: string;
};

const call = async <T>(path: string, body?: unknown): Promise<T> => {
  const response = await fetch(`https://api.razorpay.com/v1${path}`, {
    method: body ? "POST" : "GET",
    headers: {
      Authorization: `Basic ${Buffer.from(`${keyId()}:${keySecret()}`).toString("base64")}`,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`Razorpay ${response.status}: ${(await response.text().catch(() => "")).slice(0, 300)}`);
  return (await response.json()) as T;
};

export const findPaymentLink = async (referenceId: string): Promise<PaymentLink | null> => {
  const result = await call<{ payment_links?: PaymentLink[] }>(`/payment_links?reference_id=${encodeURIComponent(referenceId)}`);
  return result.payment_links?.find((link) => link.reference_id === referenceId) ?? null;
};

export const createPaymentLink = (input: {
  paise: number;
  referenceId: string;
  orderId: string;
  description: string;
  name: string;
  contact: string;
  callbackUrl: string;
}): Promise<PaymentLink> =>
  call<PaymentLink>("/payment_links", {
    amount: input.paise,
    currency: "INR",
    accept_partial: false,
    reference_id: input.referenceId,
    description: input.description.slice(0, 2000),
    customer: { name: input.name, contact: input.contact },
    notify: { sms: false, email: false },
    reminder_enable: false,
    // Razorpay wants at least 15 minutes.
    expire_by: Math.floor(Date.now() / 1000) + 16 * 60,
    notes: { order_id: input.orderId },
    ...(input.callbackUrl ? { callback_url: input.callbackUrl, callback_method: "get" } : {}),
  });

export const validWebhookSignature = (raw: Buffer, signature: string): boolean => {
  const expected = Buffer.from(createHmac("sha256", webhookSecret()).update(raw).digest("hex"));
  const given = Buffer.from(signature);
  return expected.length === given.length && timingSafeEqual(expected, given);
};
