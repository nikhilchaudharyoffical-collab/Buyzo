import { randomBytes, randomUUID } from "node:crypto";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { Router, type IRouter } from "express";
import { and, desc, eq, gt, gte, lte, sql } from "drizzle-orm";
import {
  analyticsTable,
  analyticsDailyTable,
  productAnalyticsDailyTable,
  db,
  ordersTable,
  productsTable,
  type MetaTracking,
} from "@workspace/db";
import {
  CreateProductBody,
  CreateOrderBody,
  UpdateProductBody,
  UpdateProductParams,
  DeleteProductParams,
  UpdateOrderParams,
  UpdateOrderBody,
  TrackAnalyticsEventBody,
  type Product,
  type Order,
  type AnalyticsSummary,
} from "@workspace/api-zod";
import { rateLimit } from "../lib/rateLimit";
import { DAY_MS, istDay } from "../lib/time";
import { getDisplayCurrency } from "../lib/settings";
import { supabaseSignedDownloadUrl } from "../lib/supabase-storage";
import { metaCapiEnabled } from "../lib/meta-capi";
import { razorpayEnabled } from "../lib/razorpay";
import {
  loadTwoFactorState,
  resetTwoFactor,
  startTwoFactorSetup,
  verifySecondFactor,
  verifyTwoFactorSetup,
  TwoFactorConfigurationError,
} from "../lib/adminTwoFactor";

const router: IRouter = Router();
const analyticsId = "summary";
const ADMIN_SESSION_COOKIE = "buydo_admin_session";
const ADMIN_SESSION_TTL_SECONDS = 30 * 60;
const ADMIN_PREAUTH_COOKIE = "buydo_admin_preauth";
const ADMIN_PREAUTH_TTL_SECONDS = 10 * 60;
const ADMIN_SESSION_TOKEN_VERSION = 2;
const ADMIN_PREAUTH_TOKEN_VERSION = 1;

const getSessionSecret = () => process.env.SESSION_SECRET ?? "";

router.get("/currency-display", async (req, res) => {
  const rawCountry = req.headers["cf-ipcountry"];
  const localeCountry = req.headers["accept-language"]?.split(",")[0]?.split("-")[1]?.toUpperCase();
  const country = typeof rawCountry === "string" && /^[A-Za-z]{2}$/.test(rawCountry) && rawCountry.toUpperCase() !== "XX"
    ? rawCountry
    : localeCountry && /^[A-Z]{2}$/.test(localeCountry) ? localeCountry : undefined;
  res.setHeader("Cache-Control", "private, max-age=300");
  res.setHeader("Vary", "CF-IPCountry, Accept-Language");
  res.json(await getDisplayCurrency(country));
});

export const safeEqual = (left: string, right: string) => {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);
  return leftBuffer.length === rightBuffer.length && timingSafeEqual(leftBuffer, rightBuffer);
};

type TwoFactorStage = "setup" | "backup" | "verify";
type AdminRequest = Parameters<Parameters<IRouter["get"]>[1]>[0];
type AdminResponse = Parameters<Parameters<IRouter["get"]>[1]>[1];

const readCookie = (req: AdminRequest, name: string) => {
  const cookies = req.headers.cookie?.split(";") ?? [];
  const entry = cookies.find((cookie) => cookie.trim().startsWith(`${name}=`));
  return entry ? decodeURIComponent(entry.trim().slice(name.length + 1)) : null;
};

const signAdminPayload = (payload: string) => {
  const signature = createHmac("sha256", getSessionSecret()).update(payload).digest("base64url");
  return `${payload}.${signature}`;
};

const createAdminSessionToken = () => {
  const expiresAt = Math.floor(Date.now() / 1000) + ADMIN_SESSION_TTL_SECONDS;
  return signAdminPayload(`admin:${ADMIN_SESSION_TOKEN_VERSION}:${expiresAt}`);
};

const createAdminPreAuthToken = (stage: TwoFactorStage) => {
  const expiresAt = Math.floor(Date.now() / 1000) + ADMIN_PREAUTH_TTL_SECONDS;
  return signAdminPayload(`preauth:${ADMIN_PREAUTH_TOKEN_VERSION}:${stage}:${expiresAt}`);
};

const readVerifiedPayload = (token: string | null, expectedPrefix: string): string | null => {
  const secret = getSessionSecret();
  if (!token || !secret) return null;
  const segments = token.split(".");
  if (segments.length !== 2) return null;
  const [payload, signature] = segments;
  if (!payload.startsWith(`${expectedPrefix}:`)) return null;
  const expectedSignature = createHmac("sha256", secret).update(payload).digest("base64url");
  if (!safeEqual(signature, expectedSignature)) return null;
  const expiresRaw = payload.slice(payload.lastIndexOf(":") + 1);
  const expiresAt = Number(expiresRaw);
  if (!Number.isInteger(expiresAt) || expiresAt <= Math.floor(Date.now() / 1000)) return null;
  return payload;
};

// Tokens are purpose-bound: a short-lived pre-auth ticket can never be used as a full admin session,
// and a "setup" ticket can never be used to skip the login code check (or vice versa).
const getAdminPreAuthStage = (req: AdminRequest): TwoFactorStage | null => {
  const payload = readVerifiedPayload(readCookie(req, ADMIN_PREAUTH_COOKIE), `preauth:${ADMIN_PREAUTH_TOKEN_VERSION}`);
  if (!payload) return null;
  const parts = payload.split(":");
  if (parts.length !== 4) return null;
  return parts[2] === "setup" || parts[2] === "backup" || parts[2] === "verify" ? parts[2] : null;
};

const cookieSecureFlag = () => (process.env.NODE_ENV === "production" ? "; Secure" : "");
const createCookieHeader = (name: string, value: string, maxAgeSeconds: number) =>
  `${name}=${encodeURIComponent(value)}; HttpOnly; Path=/; Max-Age=${maxAgeSeconds}; SameSite=Lax${cookieSecureFlag()}`;
const clearCookieHeader = (name: string) =>
  `${name}=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax${cookieSecureFlag()}`;

const hasValidAdminSession = (req: AdminRequest) =>
  readVerifiedPayload(readCookie(req, ADMIN_SESSION_COOKIE), `admin:${ADMIN_SESSION_TOKEN_VERSION}`) !== null;

const issueAdminSession = (res: AdminResponse) => {
  res.setHeader("Set-Cookie", [
    createCookieHeader(ADMIN_SESSION_COOKIE, createAdminSessionToken(), ADMIN_SESSION_TTL_SECONDS),
    clearCookieHeader(ADMIN_PREAUTH_COOKIE),
  ]);
};

const issueAdminPreAuth = (res: AdminResponse, stage: TwoFactorStage) => {
  res.setHeader(
    "Set-Cookie",
    createCookieHeader(ADMIN_PREAUTH_COOKIE, createAdminPreAuthToken(stage), ADMIN_PREAUTH_TTL_SECONDS),
  );
};

export const requireAdminAuth = (req: AdminRequest, res: AdminResponse, next: Parameters<Parameters<IRouter["get"]>[1]>[2]) => {
  if (!hasValidAdminSession(req)) {
    res.status(401).json({ error: "Authentication required" });
    return;
  }
  next();
};

const requireAdminPreAuth = (stage: TwoFactorStage) => (req: AdminRequest, res: AdminResponse, next: Parameters<Parameters<IRouter["get"]>[1]>[2]) => {
  if (getAdminPreAuthStage(req) !== stage) {
    res.status(401).json({ error: "Your sign-in expired. Enter your username and password again.", code: "PREAUTH_EXPIRED" });
    return;
  }
  next();
};

const isTwoFactorConfigurationError = (error: unknown): boolean => error instanceof TwoFactorConfigurationError;

// Step 1: verify username/password, then issue only a short-lived pre-auth ticket.
// A full admin session is granted only after 2FA setup or verification succeeds.
router.post("/admin/login", rateLimit("login", 8, 15 * 60_000), async (req, res) => {
  const username = typeof req.body?.username === "string" ? req.body.username.trim() : "";
  const password = typeof req.body?.password === "string" ? req.body.password : "";
  const configuredUsername = process.env.ADMIN_USERNAME ?? "";
  const configuredPassword = process.env.ADMIN_PASSWORD ?? "";

  if (!configuredUsername || !configuredPassword || !getSessionSecret()) {
    res.status(503).json({ error: "Admin authentication is not configured" });
    return;
  }

  if (!safeEqual(username, configuredUsername) || !safeEqual(password, configuredPassword)) {
    res.status(401).json({ error: "Invalid username or password" });
    return;
  }

  try {
    if ((process.env.ADMIN_2FA_RESET ?? "").trim().toLowerCase() === "true") {
      console.warn("ADMIN_2FA_RESET is enabled: clearing admin two-factor settings. Remove this variable after recovery.");
      await resetTwoFactor();
    }
    const state = await loadTwoFactorState();
    res.setHeader("Cache-Control", "no-store");
    if (state.enabled) {
      issueAdminPreAuth(res, "verify");
      res.json({ authenticated: false, twoFactorRequired: true });
    } else {
      issueAdminPreAuth(res, "setup");
      res.json({ authenticated: false, twoFactorSetupRequired: true });
    }
  } catch (error) {
    if (isTwoFactorConfigurationError(error)) {
      console.error("Admin two-factor configuration error:", error instanceof Error ? error.message : error);
      res.status(503).json({
        error: "Two-factor authentication is misconfigured. Set ADMIN_2FA_RESET=true on the server to recover, then remove it.",
      });
      return;
    }
    console.error("Admin login failed:", error);
    res.status(500).json({ error: "Unable to sign in right now" });
  }
});

router.get("/admin/session", (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.json({ authenticated: hasValidAdminSession(req) });
});

router.post("/admin/logout", (_req, res) => {
  res.setHeader("Set-Cookie", [clearCookieHeader(ADMIN_SESSION_COOKIE), clearCookieHeader(ADMIN_PREAUTH_COOKIE)]);
  res.json({ authenticated: false });
});

// First-time enrollment: generate QR/secret (pending until the first code is verified).
router.post("/admin/2fa/setup/start", rateLimit("2fa-setup", 10, 15 * 60_000), requireAdminPreAuth("setup"), async (_req, res) => {
  try {
    const state = await loadTwoFactorState();
    if (state.enabled) {
      res.status(409).json({ error: "Two-factor authentication is already enabled" });
      return;
    }
    const account = (process.env.ADMIN_USERNAME ?? "").trim() || "admin";
    const setup = await startTwoFactorSetup(account);
    res.setHeader("Cache-Control", "no-store");
    res.json({ secret: setup.secret, otpauthUrl: setup.otpauthUrl, account: setup.account });
  } catch (error) {
    console.error("2FA setup start failed:", error);
    res.status(500).json({ error: "Unable to start authenticator setup. Please try again." });
  }
});

// First-time enrollment: verify the first code, enable 2FA and return one-time backup codes.
router.post("/admin/2fa/setup/verify", rateLimit("2fa-setup-verify", 10, 15 * 60_000), requireAdminPreAuth("setup"), async (req, res) => {
  const code = typeof req.body?.code === "string" ? req.body.code.trim() : "";
  if (!/^\d{6}$/.test(code.replace(/\s+/g, ""))) {
    res.status(400).json({ error: "Enter the 6-digit code from Google Authenticator" });
    return;
  }
  try {
    const result = await verifyTwoFactorSetup(code);
    if (!result.ok) {
      if (result.reason === "already-enabled") {
        res.status(409).json({ error: "Two-factor authentication is already enabled" });
      } else if (result.reason === "expired") {
        res.status(410).json({ error: "This setup QR code expired. Request a new QR code and try again." });
      } else if (result.reason === "not-started") {
        res.status(400).json({ error: "Request a setup QR code first" });
      } else {
        res.status(401).json({ error: "That code did not match. Check your phone's clock and try the current code." });
      }
      return;
    }
    res.setHeader("Cache-Control", "no-store");
    // Keep the pre-auth ticket alive (no full session yet) while the admin saves the backup codes.
    // It is upgraded to a separate "backup" stage so a ticket issued before enrollment can never finish setup.
    issueAdminPreAuth(res, "backup");
    res.json({ backupCodes: result.backupCodes });
  } catch (error) {
    console.error("2FA setup verification failed:", error);
    res.status(500).json({ error: "Unable to verify the code. Please try again." });
  }
});

// Called after the admin confirms the backup codes are saved; issues the full session.
router.post("/admin/2fa/setup/finish", rateLimit("2fa-setup-finish", 15, 15 * 60_000), requireAdminPreAuth("backup"), async (_req, res) => {
  try {
    const state = await loadTwoFactorState();
    if (!state.enabled) {
      res.status(409).json({ error: "Finish authenticator setup before continuing" });
      return;
    }
    issueAdminSession(res);
    res.json({ authenticated: true });
  } catch (error) {
    if (isTwoFactorConfigurationError(error)) {
      console.error("Admin two-factor configuration error:", error instanceof Error ? error.message : error);
      res.status(503).json({ error: "Two-factor authentication is misconfigured. Set ADMIN_2FA_RESET=true on the server to recover, then remove it." });
      return;
    }
    console.error("2FA setup finish failed:", error);
    res.status(500).json({ error: "Unable to finish sign-in. Please try again." });
  }
});

// Step 2 of login: verify a 6-digit TOTP code or a one-time backup code.
router.post("/admin/2fa/verify", rateLimit("2fa-verify", 10, 15 * 60_000), requireAdminPreAuth("verify"), async (req, res) => {
  const code = typeof req.body?.code === "string" ? req.body.code.trim() : "";
  if (!code) {
    res.status(400).json({ error: "Enter the code from Google Authenticator or a backup code" });
    return;
  }
  try {
    const state = await loadTwoFactorState();
    if (!state.enabled) {
      res.status(409).json({ error: "Authenticator setup is not finished. Sign in again to set it up." });
      return;
    }
    const result = await verifySecondFactor(code, state);
    if (!result.ok) {
      res.status(401).json({ error: "Invalid authentication code. Use the current 6-digit code or a backup code." });
      return;
    }
    res.setHeader("Cache-Control", "no-store");
    issueAdminSession(res);
    res.json({ authenticated: true, method: result.method });
  } catch (error) {
    if (isTwoFactorConfigurationError(error)) {
      console.error("Admin two-factor configuration error:", error instanceof Error ? error.message : error);
      res.status(503).json({ error: "Two-factor authentication is misconfigured. Set ADMIN_2FA_RESET=true on the server to recover, then remove it." });
      return;
    }
    console.error("2FA verification failed:", error);
    res.status(500).json({ error: "Unable to verify the code. Please try again." });
  }
});

const seedImages = [
  "https://images.unsplash.com/photo-1523275335684-37898b6baf30?auto=format&fit=crop&w=1200&q=85",
  "https://images.unsplash.com/photo-1524805444758-089113d48a6d?auto=format&fit=crop&w=1200&q=85",
  "https://images.unsplash.com/photo-1508057198894-247b23fe5ade?auto=format&fit=crop&w=1200&q=85",
  "https://images.unsplash.com/photo-1508685096489-7aacd43bd3b1?auto=format&fit=crop&w=1200&q=85",
];

const initialProduct: Product = {
  id: "pulsewatch-pro",
  name: "PulseWatch Pro",
  category: "Wearables",
  productType: "physical",
  description:
    "A focused everyday smartwatch with a bright AMOLED display, accurate health tracking, and enough battery for the week ahead.",
  price: 1299,
  compareAtPrice: 2499,
  rating: 4.7,
  reviewCount: 286,
  stock: 38,
  images: seedImages,
  bogoEnabled: false,
  reviewsEnabled: true,
  codEnabled: true,
  upiEnabled: true,
  bundles: [],
  colors: [],
  colorImages: [],
  sizes: [],
  digitalAssets: [],
  digitalDownloadLimit: 0,
  previewImages: [],
  previewPageCount: 0,
  highlights: [
    "AMOLED edge-to-edge display",
    "7-day battery with fast magnetic charging",
    "Heart rate, SpO2 and sleep tracking",
    "IP68 water and dust resistance",
  ],
};

type ProductRow = typeof productsTable.$inferSelect;
type OrderRow = typeof ordersTable.$inferSelect;

const toProduct = (row: ProductRow): Product => ({
  id: row.id,
  name: row.name,
  category: row.category,
  productType: (row.productType === "digital" ? "digital" : "physical") as Product["productType"],
  description: row.description,
  price: row.price,
  compareAtPrice: row.compareAtPrice,
  rating: row.rating,
  reviewCount: row.reviewCount,
  stock: row.stock,
  images: row.images,
  highlights: row.highlights,
  bogoEnabled: row.bogoEnabled,
  reviewsEnabled: row.reviewsEnabled,
  codEnabled: row.codEnabled,
  upiEnabled: row.upiEnabled,
  bundles: row.bundles ?? [],
  colors: row.colors ?? [],
  colorImages: row.colorImages ?? [],
  sizes: row.sizes ?? [],
  digitalAssets: row.digitalAssets ?? [],
  digitalDownloadLimit: row.digitalDownloadLimit ?? 0,
  previewImages: row.previewImages ?? [],
  previewPageCount: row.previewPageCount ?? 0,
});

export const toOrder = (row: OrderRow): Order => ({
  id: row.id,
  productId: row.productId,
  productName: row.productName,
  color: row.color ?? null,
  size: row.size ?? null,
  quantity: row.quantity,
  freeQuantity: row.freeQuantity ?? 0,
  total: row.total,
  paymentMethod: row.paymentMethod as Order["paymentMethod"],
  status: row.status as Order["status"],
  deliveryDate: row.deliveryDate,
  createdAt: row.createdAt,
  customerName: row.customerName,
  customerContact: row.customerContact,
  customerEmail: row.customerEmail ?? null,
  address: row.address,
  transactionId: row.transactionId ?? null,
  paidAt: row.paidAt ?? null,
  refundStatus: (row.refundStatus ?? null) as Order["refundStatus"],
  returnStatus: (row.returnStatus ?? null) as Order["returnStatus"],
  returnReason: row.returnReason ?? null,
  refundUpi: row.refundUpi ?? null,
  returnRequestedAt: row.returnRequestedAt ?? null,
  deliveredAt: row.deliveredAt ?? null,
});

/** Identifies a browser. The id is a random secret kept in the customer's localStorage; only its hash is stored. */
export const deviceHashFrom = (value: unknown): string | null => {
  const id = Array.isArray(value) ? value[0] : value;
  if (typeof id !== "string" || !/^[a-f0-9]{64}$/.test(id)) return null;
  return createHash("sha256").update(id).digest("hex");
};

/**
 * Seed only a minimum catalog item and zeroed summary on an empty database.
 * Orders and visits are never fabricated during initialization.
 */
export const initializeStore = async (): Promise<void> => {
  // Adds newer columns to an existing database by itself, so no manual migration is needed.
  try {
    await db.execute(sql`ALTER TABLE orders ADD COLUMN IF NOT EXISTS transaction_id text`);
    await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS orders_transaction_id_key ON orders (transaction_id)`);
    await db.execute(sql`ALTER TABLE orders ADD COLUMN IF NOT EXISTS payable_paise integer`);
    await db.execute(sql`CREATE INDEX IF NOT EXISTS orders_payable_paise_idx ON orders (payable_paise)`);
    await db.execute(sql`ALTER TABLE orders ADD COLUMN IF NOT EXISTS paid_at timestamptz`);
    await db.execute(sql`ALTER TABLE orders ADD COLUMN IF NOT EXISTS device_hash text`);
    await db.execute(sql`ALTER TABLE orders ADD COLUMN IF NOT EXISTS delivered_at timestamptz`);
    await db.execute(sql`ALTER TABLE orders ADD COLUMN IF NOT EXISTS refund_status text`);
    await db.execute(sql`ALTER TABLE orders ADD COLUMN IF NOT EXISTS return_status text`);
    await db.execute(sql`ALTER TABLE orders ADD COLUMN IF NOT EXISTS return_reason text`);
    await db.execute(sql`ALTER TABLE orders ADD COLUMN IF NOT EXISTS refund_upi text`);
    await db.execute(sql`ALTER TABLE orders ADD COLUMN IF NOT EXISTS return_requested_at timestamptz`);
    await db.execute(sql`ALTER TABLE orders ADD COLUMN IF NOT EXISTS free_quantity integer NOT NULL DEFAULT 0`);
    await db.execute(sql`ALTER TABLE orders ADD COLUMN IF NOT EXISTS customer_email text`);
    await db.execute(sql`ALTER TABLE orders ADD COLUMN IF NOT EXISTS digital_access_token text`);
    await db.execute(sql`ALTER TABLE orders ADD COLUMN IF NOT EXISTS digital_download_count integer NOT NULL DEFAULT 0`);
    await db.execute(sql`ALTER TABLE orders ADD COLUMN IF NOT EXISTS digital_download_limit integer`);
    await db.execute(sql`ALTER TABLE products ADD COLUMN IF NOT EXISTS product_type text NOT NULL DEFAULT 'physical'`);
    await db.execute(sql`ALTER TABLE products ADD COLUMN IF NOT EXISTS digital_assets jsonb NOT NULL DEFAULT '[]'::jsonb`);
    await db.execute(sql`ALTER TABLE products ADD COLUMN IF NOT EXISTS digital_download_limit integer NOT NULL DEFAULT 0`);
    await db.execute(sql`ALTER TABLE products ADD COLUMN IF NOT EXISTS preview_images text[] NOT NULL DEFAULT ARRAY[]::text[]`);
    await db.execute(sql`ALTER TABLE products ADD COLUMN IF NOT EXISTS preview_page_count integer NOT NULL DEFAULT 0`);
    await db.execute(sql`ALTER TABLE products ADD COLUMN IF NOT EXISTS bogo_enabled boolean NOT NULL DEFAULT true`);
    await db.execute(sql`ALTER TABLE products ADD COLUMN IF NOT EXISTS reviews_enabled boolean NOT NULL DEFAULT true`);
    await db.execute(sql`ALTER TABLE products ADD COLUMN IF NOT EXISTS upi_discount_percent real NOT NULL DEFAULT 1.5`);
    await db.execute(sql`ALTER TABLE products ADD COLUMN IF NOT EXISTS upi_discount_up_to real`);
    await db.execute(sql`ALTER TABLE products ADD COLUMN IF NOT EXISTS cod_enabled boolean NOT NULL DEFAULT true`);
    await db.execute(sql`ALTER TABLE products ADD COLUMN IF NOT EXISTS upi_enabled boolean NOT NULL DEFAULT true`);
    await db.execute(sql`ALTER TABLE products ADD COLUMN IF NOT EXISTS bundles jsonb NOT NULL DEFAULT '[]'::jsonb`);
    await db.execute(sql`ALTER TABLE products ADD COLUMN IF NOT EXISTS colors text[] NOT NULL DEFAULT ARRAY[]::text[]`);
    await db.execute(sql`ALTER TABLE products ADD COLUMN IF NOT EXISTS color_images text[] NOT NULL DEFAULT ARRAY[]::text[]`);
    await db.execute(sql`ALTER TABLE products ADD COLUMN IF NOT EXISTS sizes text[] NOT NULL DEFAULT ARRAY[]::text[]`);
    await db.execute(sql`ALTER TABLE orders ADD COLUMN IF NOT EXISTS color text`);
    await db.execute(sql`ALTER TABLE orders ADD COLUMN IF NOT EXISTS size text`);
    await db.execute(sql`ALTER TABLE orders ADD COLUMN IF NOT EXISTS meta_tracking jsonb`);
    await db.execute(sql`CREATE TABLE IF NOT EXISTS store_settings (key text PRIMARY KEY, value text NOT NULL)`);
    await db.execute(sql`CREATE TABLE IF NOT EXISTS admin_audit (id text PRIMARY KEY, action text NOT NULL, detail text NOT NULL, created_at timestamptz NOT NULL)`);
    await db.execute(sql`CREATE TABLE IF NOT EXISTS product_analytics_daily (product_id text NOT NULL, day text NOT NULL, visits integer NOT NULL DEFAULT 0, clicks integer NOT NULL DEFAULT 0, PRIMARY KEY (product_id, day))`);
    await db.execute(sql`CREATE INDEX IF NOT EXISTS orders_device_hash_idx ON orders (device_hash)`);
  } catch (error) {
    console.warn("Could not prepare database columns", error);
  }
  try {
    await db.execute(sql`CREATE TABLE IF NOT EXISTS reviews (
      id text PRIMARY KEY,
      order_id text NOT NULL,
      product_id text NOT NULL,
      display_name text NOT NULL,
      rating integer NOT NULL,
      body text NOT NULL,
      avatar text,
      status text NOT NULL,
      created_at timestamptz NOT NULL
    )`);
    await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS reviews_order_id_key ON reviews (order_id)`);
    await db.execute(sql`CREATE INDEX IF NOT EXISTS reviews_product_idx ON reviews (product_id, status, created_at)`);
  } catch (error) {
    console.warn("Could not prepare reviews table", error);
  }
  const [existingAnalytics] = await db
    .select({ id: analyticsTable.id })
    .from(analyticsTable)
    .where(eq(analyticsTable.id, analyticsId));
  if (existingAnalytics) {
    return;
  }

  await db.transaction(async (tx) => {
    await tx
      .insert(productsTable)
      .values({
        ...initialProduct,
        createdAt: new Date(),
      })
      .onConflictDoNothing();
    await tx
      .insert(analyticsTable)
      .values({
        id: analyticsId,
        visits: 0,
        productClicks: 0,
        historicalOrders: 0,
        historicalRevenue: 0,
        daily: [],
      })
      .onConflictDoNothing();
  });
};

router.get("/products", async (_req, res) => {
  const rows = await db
    .select()
    .from(productsTable)
    .orderBy(desc(productsTable.createdAt));
  res.json(rows.map(toProduct));
});

router.get("/products/:productId/preview/:index", async (req, res) => {
  const index = Number(req.params.index);
  if (!Number.isInteger(index) || index < 0) {
    res.status(404).json({ error: "Preview page not found" });
    return;
  }
  const [product] = await db.select({
    previewImages: productsTable.previewImages,
    previewPageCount: productsTable.previewPageCount,
  }).from(productsTable).where(eq(productsTable.id, req.params.productId));
  const key = product?.previewImages?.[index];
  if (!key || index >= (product.previewPageCount ?? 0) || !key.startsWith("previews/")) {
    res.status(404).json({ error: "Preview page not found" });
    return;
  }
  res.redirect(302, await supabaseSignedDownloadUrl(key, 3600, false));
});

/** Each bundle must be for a different quantity. */
const hasDuplicateBundles = (bundles?: { quantity: number }[]) =>
  !!bundles && new Set(bundles.map((item) => item.quantity)).size !== bundles.length;
const hasInvalidOptions = (values?: string[]) =>
  !!values && (
    values.some((value) => !value.trim() || value !== value.trim()) ||
    new Set(values.map((value) => value.toLowerCase())).size !== values.length
  );
const hasMismatchedColorImages = (colors?: string[], images?: string[]) =>
  (colors !== undefined || images !== undefined) &&
  (colors?.length ?? 0) !== (images?.length ?? 0);
const hasInvalidPreviewPages = (images: string[] | undefined, count: number | undefined, productType?: string) =>
  (productType === "physical" && ((images?.length ?? 0) > 0 || (count ?? 0) > 0)) ||
  (images !== undefined && (
    images.length > 30 ||
    images.some((key) => !key.startsWith("previews/") || key.includes("..") || key.length > 500) ||
    new Set(images).size !== images.length
  )) ||
  (count !== undefined && (!Number.isInteger(count) || count < 0 || count > 30 || count > (images?.length ?? 0)));

router.post("/products", requireAdminAuth, async (req, res) => {
  const parsed = CreateProductBody.safeParse(req.body);
  if (!parsed.success) {
    res
      .status(400)
      .json({ error: "Invalid product details", details: parsed.error.flatten() });
    return;
  }
  if (hasDuplicateBundles(parsed.data.bundles)) {
    res.status(400).json({ error: "Each bundle needs a different quantity" });
    return;
  }
  if (hasInvalidOptions(parsed.data.colors) || hasInvalidOptions(parsed.data.sizes)) {
    res.status(400).json({ error: "Color and size options must be non-empty, trimmed, and unique" });
    return;
  }
  if (hasMismatchedColorImages(parsed.data.colors, parsed.data.colorImages)) {
    res.status(400).json({ error: "Each color must have one matching swatch image" });
    return;
  }
  if (hasInvalidPreviewPages(parsed.data.previewImages, parsed.data.previewPageCount, parsed.data.productType ?? "physical")) {
    res.status(400).json({ error: "Free preview pages must be digital-product images you uploaded, and the page count cannot exceed the uploaded images." });
    return;
  }

  if (parsed.data.codEnabled === false && parsed.data.upiEnabled === false) {
    res.status(400).json({ error: "Keep at least one payment method on (COD or UPI)." });
    return;
  }
  const [row] = await db
    .insert(productsTable)
    .values({
      id: `product-${randomUUID()}`,
      ...parsed.data,
      bogoEnabled: parsed.data.bogoEnabled ?? false,
      reviewsEnabled: parsed.data.reviewsEnabled ?? true,
      createdAt: new Date(),
    })
    .returning();
  res.status(201).json(toProduct(row));
});

router.patch("/products/:productId", requireAdminAuth, async (req, res) => {
  const params = UpdateProductParams.safeParse(req.params);
  const body = UpdateProductBody.safeParse(req.body);
  if (!params.success || !body.success) {
    res.status(400).json({ error: "Invalid product update" });
    return;
  }
  if (hasDuplicateBundles(body.data.bundles)) {
    res.status(400).json({ error: "Each bundle needs a different quantity" });
    return;
  }
  if (hasInvalidOptions(body.data.colors) || hasInvalidOptions(body.data.sizes)) {
    res.status(400).json({ error: "Color and size options must be non-empty, trimmed, and unique" });
    return;
  }
  if (hasMismatchedColorImages(body.data.colors, body.data.colorImages)) {
    res.status(400).json({ error: "Each color must have one matching swatch image" });
    return;
  }
  const [existing] = await db.select().from(productsTable).where(eq(productsTable.id, params.data.productId));
  if (!existing) {
    res.status(404).json({ error: "Product not found" });
    return;
  }
  if (hasInvalidPreviewPages(
    body.data.previewImages ?? existing.previewImages,
    body.data.previewPageCount ?? existing.previewPageCount,
    body.data.productType ?? existing.productType,
  )) {
    res.status(400).json({ error: "Free preview pages must be digital-product images you uploaded, and the page count cannot exceed the uploaded images." });
    return;
  }
  if (body.data.codEnabled === false || body.data.upiEnabled === false) {
    const cod = body.data.codEnabled ?? existing.codEnabled ?? true;
    const upi = body.data.upiEnabled ?? existing.upiEnabled ?? true;
    if (!cod && !upi) {
      res.status(400).json({ error: "Keep at least one payment method on (COD or UPI)." });
      return;
    }
  }
  const [row] = await db
    .update(productsTable)
    .set(body.data)
    .where(eq(productsTable.id, params.data.productId))
    .returning();
  if (!row) {
    res.status(404).json({ error: "Product not found" });
    return;
  }

  res.json(toProduct(row));
});

router.delete("/products/:productId", requireAdminAuth, async (req, res) => {
  const params = DeleteProductParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Invalid product id" });
    return;
  }

  const deleted = await db
    .delete(productsTable)
    .where(eq(productsTable.id, params.data.productId))
    .returning({ id: productsTable.id });
  if (!deleted.length) {
    res.status(404).json({ error: "Product not found" });
    return;
  }

  res.status(204).send();
});

router.get("/orders", rateLimit("admin-orders", 120, 60_000), requireAdminAuth, async (_req, res) => {
  const rows = await db
    .select()
    .from(ordersTable)
    .orderBy(desc(ordersTable.createdAt));
  res.json(rows.map(toOrder));
});

class OrderError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}
// Each UPI order gets a unique amount with paise decimals (e.g. ₹199.01 to ₹199.99),
// so the exact amount paid identifies the order and no two unpaid orders clash.
const UPI_AMOUNT_OFFSET_MIN_PAISE = 1;   // ₹0.01
const UPI_AMOUNT_OFFSET_MAX_PAISE = 99;  // ₹0.99
const UPI_AMOUNT_HOLD_MS = 40 * 60_000;
const TXN_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const newTransactionId = () => "BD" + Array.from(randomBytes(10), (b) => TXN_ALPHABET[b % 32]).join("");

router.post("/orders", rateLimit("orders", 10, 10 * 60_000), async (req, res) => {
  const parsed = CreateOrderBody.safeParse(req.body);
  if (!parsed.success) {
    res
      .status(400)
      .json({ error: "Invalid order details", details: parsed.error.flatten() });
    return;
  }

  const input = parsed.data;
  const { metaFbp, metaFbc, metaSourceUrl, ...orderFields } = input;
  // Client context for the server-side Meta Purchase event (never trusted for pricing).
  const firstHeader = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value)?.split(",")[0]?.trim();
  const clientIp = firstHeader(req.headers["cf-connecting-ip"] as string | undefined) || firstHeader(req.headers["x-forwarded-for"]) || req.ip || "";
  const userAgent = typeof req.headers["user-agent"] === "string" ? req.headers["user-agent"] : "";
  const trackForMeta = metaCapiEnabled();
  const metaTracking: MetaTracking | null = metaFbp || metaFbc || metaSourceUrl || trackForMeta
    ? {
        ...(metaFbp ? { fbp: metaFbp.slice(0, 300) } : {}),
        ...(metaFbc ? { fbc: metaFbc.slice(0, 300) } : {}),
        ...(metaSourceUrl ? { sourceUrl: metaSourceUrl.slice(0, 600) } : {}),
        ...(trackForMeta && clientIp ? { clientIp: clientIp.slice(0, 100) } : {}),
        ...(trackForMeta && userAgent ? { userAgent: userAgent.slice(0, 500) } : {}),
      }
    : null;
  try {
    const row = await db.transaction(async (tx) => {
      if (input.quantity > 10) throw new OrderError(400, "You can order up to 10 units at a time");
      // Lock the product row so two buyers can't take the last unit together.
      const [product] = await tx
        .select()
        .from(productsTable)
        .where(eq(productsTable.id, input.productId))
        .for("update");
      if (!product) throw new OrderError(404, "This product is no longer available");
      const isDigital = product.productType === "digital";
      if (isDigital) {
        if (!product.digitalAssets?.length) throw new OrderError(409, "This digital product has no downloadable files configured");
        if ((input.paymentMethod as string) !== "UPI") throw new OrderError(409, "Digital products require UPI payment");
        if (!input.customerEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.customerEmail)) {
          throw new OrderError(400, "Enter a valid email address for digital delivery");
        }
      }
      const wantsUpi = (input.paymentMethod as string) === "UPI";
      if (wantsUpi && !product.upiEnabled) throw new OrderError(409, "UPI payment isn't available for this product. Please choose another payment method.");
      if (!wantsUpi && !product.codEnabled) throw new OrderError(409, "Cash on delivery isn't available for this product. Please pay by UPI.");
      if (product.colors.length ? !input.color || !product.colors.includes(input.color) : input.color) {
        throw new OrderError(400, "Choose a valid color for this product");
      }
      if (product.sizes.length ? !input.size || !product.sizes.includes(input.size) : input.size) {
        throw new OrderError(400, "Choose a valid size for this product");
      }
      // Physical stock uses the existing BOGO rules. Digital licenses do not consume inventory or ship.
      const freeQuantity = isDigital ? 0 : (product.bogoEnabled ? input.quantity : 0);
      const units = input.quantity + freeQuantity;
      if (!isDigital && product.stock < units) {
        throw new OrderError(409, product.stock >= input.quantity && freeQuantity
          ? `Only ${product.stock} unit(s) left, which isn't enough for ${input.quantity} with the free ones. Please order ${Math.floor(product.stock / 2)} or fewer.`
          : product.stock > 0 ? `Only ${product.stock} unit(s) left in stock` : "This product is out of stock");
      }

      // Price and delivery date are decided by the server, not the browser.
      const isUpi = (input.paymentMethod as string) === "UPI";
      const bundle = (product.bundles ?? []).find((item) => item.quantity === input.quantity);
      const subtotal = bundle ? bundle.price : product.price * input.quantity;
      let total = isUpi ? Math.round(subtotal) : subtotal;
      const now = new Date();

      let payablePaise: number | null = null;
      // Razorpay orders are matched by their payment link, so they need no unique paise amount.
      if (isUpi && !razorpayEnabled()) {
        const basePaise = Math.round(total * 100);
        if (basePaise <= 0) throw new OrderError(400, "UPI payment requires a price of at least ₹1.");

        // Candidate amounts: base price + 1 to 99 paise (e.g. ₹199.01 to ₹199.99).
        // Shuffle so consecutive orders pick different decimals instead of always starting at .01.
        const candidateCount = UPI_AMOUNT_OFFSET_MAX_PAISE - UPI_AMOUNT_OFFSET_MIN_PAISE + 1;
        const candidates = Array.from({ length: candidateCount }, (_, i) => basePaise + UPI_AMOUNT_OFFSET_MIN_PAISE + i);
        for (let i = candidates.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
        }

        for (const amount of candidates) {
          await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`upi-amount:${amount}`}))`);
          const taken = await tx
            .select({ paise: ordersTable.payablePaise })
            .from(ordersTable)
            .where(and(
              eq(ordersTable.paymentMethod, "UPI"),
              eq(ordersTable.payablePaise, amount),
              gt(ordersTable.createdAt, new Date(now.getTime() - UPI_AMOUNT_HOLD_MS)),
            ));
          if (!taken.length) {
            payablePaise = amount;
            break;
          }
        }

        if (payablePaise === null) {
          throw new OrderError(409, "All payment amounts are in use. Please try again in a few minutes.");
        }
        total = payablePaise / 100;
      }

      if (!isDigital) {
        await tx
          .update(productsTable)
          .set({ stock: sql`${productsTable.stock} - ${units}` })
          .where(eq(productsTable.id, product.id));
      }

      const [createdOrder] = await tx
        .insert(ordersTable)
        .values({
          id: `BD-${Date.now()}-${randomUUID().slice(0, 8)}`,
          ...orderFields,
          productName: product.name,
          address: isDigital ? "Digital delivery" : (input.address ?? ""),
          customerEmail: isDigital ? input.customerEmail?.trim().toLowerCase() : null,
          digitalAccessToken: isDigital ? randomBytes(32).toString("hex") : null,
          digitalDownloadCount: 0,
          digitalDownloadLimit: isDigital ? (product.digitalDownloadLimit ?? 0) : null,
          freeQuantity,
          total,
          deliveryDate: new Date(now.getTime() + (isUpi ? 5 : 10) * DAY_MS),
          status: "Processing",
          createdAt: now,
          transactionId: isUpi ? newTransactionId() : null,
          payablePaise,
          deviceHash: deviceHashFrom(req.headers["x-device-id"]),
          metaTracking,
        })
        .returning();
      return createdOrder;
    });
    res.status(201).json(toOrder(row));
  } catch (error) {
    if (error instanceof OrderError) {
      res.status(error.status).json({ error: error.message });
      return;
    }
    throw error;
  }
});

// Customer backs out of an unpaid UPI order from the pay card: release the reserved stock exactly once.
router.post("/orders/:orderId/cancel", rateLimit("order-cancel", 20, 10 * 60_000), async (req, res) => {
  const orderId = String(req.params.orderId ?? "");
  const transactionId = typeof req.body?.transactionId === "string" ? req.body.transactionId : "";
  if (!orderId || !transactionId) {
    res.status(400).json({ error: "Invalid cancel request" });
    return;
  }
  try {
    const row = await db.transaction(async (tx) => {
      const [current] = await tx.select().from(ordersTable).where(eq(ordersTable.id, orderId)).for("update");
      if (!current || current.transactionId !== transactionId) throw new OrderError(404, "Order not found");
      if (current.paymentMethod !== "UPI") throw new OrderError(409, "Only unpaid UPI orders can be cancelled here");
      if (current.paidAt) throw new OrderError(409, "Payment was already received for this order");
      if (current.status === "Cancelled") return current; // already released, never restock twice
      if (current.status !== "Processing") throw new OrderError(409, "This order can no longer be cancelled");
      await tx.update(productsTable).set({ stock: sql`${productsTable.stock} + ${current.quantity + current.freeQuantity}` }).where(eq(productsTable.id, current.productId));
      const [updated] = await tx.update(ordersTable).set({ status: "Cancelled" }).where(eq(ordersTable.id, current.id)).returning();
      return updated;
    });
    res.json(toOrder(row));
  } catch (error) {
    if (error instanceof OrderError) {
      res.status(error.status).json({ error: error.message });
      return;
    }
    throw error;
  }
});

router.patch("/orders/:orderId", requireAdminAuth, async (req, res) => {
  const params = UpdateOrderParams.safeParse(req.params);
  const body = UpdateOrderBody.safeParse(req.body);
  if (!params.success || !body.success) {
    res.status(400).json({ error: "Invalid order update" });
    return;
  }

  try {
    const row = await db.transaction(async (tx) => {
      const [current] = await tx
        .select()
        .from(ordersTable)
        .where(eq(ordersTable.id, params.data.orderId))
        .for("update");
      if (!current) throw new OrderError(404, "Order not found");
      const next = body.data.status as string;
      // Keep stock honest: cancelling returns units, re-opening takes them again.
      if (current.status !== "Cancelled" && next === "Cancelled") {
        await tx.update(productsTable).set({ stock: sql`${productsTable.stock} + ${current.quantity + current.freeQuantity}` }).where(eq(productsTable.id, current.productId));
      } else if (current.status === "Cancelled" && next !== "Cancelled") {
        const [p] = await tx.select().from(productsTable).where(eq(productsTable.id, current.productId)).for("update");
        const reopenUnits = current.quantity + current.freeQuantity;
        if (p && p.stock < reopenUnits) throw new OrderError(409, `Only ${p.stock} unit(s) in stock, cannot re-open this order`);
        if (p) await tx.update(productsTable).set({ stock: sql`${productsTable.stock} - ${reopenUnits}` }).where(eq(productsTable.id, p.id));
      }
      const [updated] = await tx.update(ordersTable).set({
        status: body.data.status,
        // Starts the customer's return window.
        ...(next === "Delivered" && current.status !== "Delivered" ? { deliveredAt: new Date() } : {}),
        // Cancelling an order that was already paid for means money has to go back.
        ...(next === "Cancelled" && current.status !== "Cancelled" && current.paidAt && !current.refundStatus ? { refundStatus: "pending" } : {}),
      }).where(eq(ordersTable.id, current.id)).returning();
      return updated;
    });
    res.json(toOrder(row));
  } catch (error) {
    if (error instanceof OrderError) {
      res.status(error.status).json({ error: error.message });
      return;
    }
    throw error;
  }
});

router.get("/analytics/summary", requireAdminAuth, async (_req, res) => {
  const [metrics] = await db
    .select()
    .from(analyticsTable)
    .where(eq(analyticsTable.id, analyticsId));
  if (!metrics) {
    res.status(503).json({ error: "Analytics are not initialized" });
    return;
  }

  const [totals] = await db
    .select({
      orders: sql<number>`count(*)::int`,
      revenue: sql<number>`coalesce(sum(${ordersTable.total}), 0)::float8`,
    })
    .from(ordersTable);
  const orders = metrics.historicalOrders + (totals?.orders ?? 0);
  const revenue = metrics.historicalRevenue + (totals?.revenue ?? 0);

  const summary: AnalyticsSummary = {
    visits: metrics.visits,
    productClicks: metrics.productClicks,
    orders,
    revenue,
    conversionRate: metrics.visits
      ? Number(((orders / metrics.visits) * 100).toFixed(1))
      : 0,
    daily: metrics.daily,
  };
  res.json(summary);
});

router.post("/analytics/events", rateLimit("events", 120, 60_000), async (req, res) => {
  const parsed = TrackAnalyticsEventBody.safeParse(req.body);
  if (!parsed.success) {
    res
      .status(400)
      .json({ error: "Invalid analytics event", details: parsed.error.flatten() });
    return;
  }

  if (parsed.data.type === "visit") {
    await db
      .update(analyticsTable)
      .set({ visits: sql`${analyticsTable.visits} + 1` })
      .where(eq(analyticsTable.id, analyticsId));
  } else if (parsed.data.type === "click") {
    await db
      .update(analyticsTable)
      .set({ productClicks: sql`${analyticsTable.productClicks} + 1` })
      .where(eq(analyticsTable.id, analyticsId));
  }
  if (parsed.data.type === "visit" || parsed.data.type === "click") {
    const isVisit = parsed.data.type === "visit";
    const day = istDay(new Date());
    await db
      .insert(analyticsDailyTable)
      .values({ day, visits: isVisit ? 1 : 0, clicks: isVisit ? 0 : 1 })
      .onConflictDoUpdate({
        target: analyticsDailyTable.day,
        set: isVisit
          ? { visits: sql`${analyticsDailyTable.visits} + 1` }
          : { clicks: sql`${analyticsDailyTable.clicks} + 1` },
      });
    const productId = typeof parsed.data.productId === "string" ? parsed.data.productId.trim().slice(0, 200) : "";
    if (productId) {
      await db
        .insert(productAnalyticsDailyTable)
        .values({ productId, day, visits: isVisit ? 1 : 0, clicks: isVisit ? 0 : 1 })
        .onConflictDoUpdate({
          target: [productAnalyticsDailyTable.productId, productAnalyticsDailyTable.day],
          set: isVisit
            ? { visits: sql`${productAnalyticsDailyTable.visits} + 1` }
            : { clicks: sql`${productAnalyticsDailyTable.clicks} + 1` },
        });
    }
  }
  res.status(204).send();
});

export default router;