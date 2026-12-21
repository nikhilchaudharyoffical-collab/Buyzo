import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { db, ordersTable, productsTable } from "@workspace/db";
import { logger } from "./logger";

// Server-side Meta Conversions API: sends the Purchase event when an order is actually paid.
// Configure META_PIXEL_ID + META_CAPI_ACCESS_TOKEN on the API host to switch it on.

const graphVersion = () => process.env.META_GRAPH_API_VERSION?.trim() || "v23.0";
const pixelId = () => (process.env.META_PIXEL_ID ?? "").trim();
const accessToken = () => (process.env.META_CAPI_ACCESS_TOKEN ?? "").trim();
const testEventCode = () => (process.env.META_TEST_EVENT_CODE ?? "").trim();
const fallbackSourceUrl = () => {
  const explicit = process.env.META_SOURCE_URL?.trim();
  if (explicit) return explicit;
  const origin = (process.env.FRONTEND_ORIGIN ?? "").split(",").map((value) => value.trim()).find(Boolean);
  return origin ?? "";
};

export const metaCapiEnabled = (): boolean => Boolean(pixelId() && accessToken());

const sha256 = (value: string): string => createHash("sha256").update(value).digest("hex");

/** Normalises an Indian mobile number to country-code digits before hashing. */
const normalisePhone = (raw: string): string | null => {
  const digits = raw.replace(/\D/g, "");
  if (!digits) return null;
  if (digits.length === 10) return `91${digits}`;
  if (digits.length === 11 && digits.startsWith("0")) return `91${digits.slice(1)}`;
  if (digits.length === 12 && digits.startsWith("91")) return digits;
  return digits.length >= 8 ? digits : null;
};

const normaliseEmail = (raw: string | null): string | null => {
  const email = (raw ?? "").trim().toLowerCase();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
  // Checkout hides the email field; the reserved .invalid placeholder is not a real customer email.
  if (email.endsWith(".invalid")) return null;
  return email;
};

/** Sends a server-side Purchase event. Failures are logged and never break order fulfilment. */
export const sendMetaPurchase = async (orderId: string): Promise<void> => {
  const id = pixelId();
  const token = accessToken();
  if (!id || !token) return;
  try {
    const [order] = await db.select().from(ordersTable).where(eq(ordersTable.id, orderId));
    if (!order) return;
    const [product] = await db.select().from(productsTable).where(eq(productsTable.id, order.productId));
    const tracking = order.metaTracking ?? {};

    const userData: Record<string, unknown> = {};
    const phone = normalisePhone(order.customerContact);
    if (phone) userData.ph = [sha256(phone)];
    const email = normaliseEmail(order.customerEmail);
    if (email) userData.em = [sha256(email)];
    if (order.customerName?.trim()) {
      const [first, ...rest] = order.customerName.trim().toLowerCase().split(/\s+/);
      if (first) userData.fn = [sha256(first)];
      if (rest.length) userData.ln = [sha256(rest.join(" "))];
    }
    if (order.deviceHash) userData.external_id = [order.deviceHash];
    if (tracking.fbp) userData.fbp = tracking.fbp;
    if (tracking.fbc) userData.fbc = tracking.fbc;
    if (tracking.clientIp) userData.client_ip_address = tracking.clientIp;
    if (tracking.userAgent) userData.client_user_agent = tracking.userAgent;

    const value = Number(order.total);
    const quantity = Math.max(1, order.quantity);
    const payload = {
      data: [
        {
          event_name: "Purchase",
          event_time: Math.floor(Date.now() / 1000),
          event_id: `purchase-${order.id}`,
          action_source: "website",
          event_source_url: tracking.sourceUrl || fallbackSourceUrl() || undefined,
          user_data: userData,
          custom_data: {
            currency: "INR",
            value,
            content_ids: [order.productId],
            content_name: order.productName,
            content_type: "product",
            contents: [{ id: order.productId, quantity, item_price: Number((value / quantity).toFixed(2)) }],
            num_items: order.quantity,
            order_id: order.id,
          },
        },
      ],
      ...(testEventCode() ? { test_event_code: testEventCode() } : {}),
    };

    const response = await fetch(
      `https://graph.facebook.com/${graphVersion()}/${encodeURIComponent(id)}/events?access_token=${encodeURIComponent(token)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(8000),
      },
    );
    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      logger.warn({ status: response.status, orderId, detail: detail.slice(0, 400) }, "Meta Conversions API rejected the Purchase event");
    } else {
      logger.info({ orderId, productId: product?.id ?? order.productId, value }, "Meta Conversions API Purchase event sent");
    }
  } catch (error) {
    logger.warn({ err: error, orderId }, "Meta Conversions API Purchase event failed");
  }
};
