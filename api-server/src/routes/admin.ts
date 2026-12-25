import { Router, type IRouter } from "express";
import { and, count, desc, eq, inArray, lt, sql } from "drizzle-orm";
import { analyticsDailyTable, db, listenerHeartbeatsTable, ordersTable, paymentEventsTable, productAnalyticsDailyTable, productsTable, reviewsTable } from "@workspace/db";
import { fulfillDigitalOrder, markOrderPaid } from "./payments";
import { digitalEmailEnabled, getCurrencyRates, reviewsSwitchOn, setCurrencyRates, setDigitalEmailEnabled, setReviewsSwitch } from "../lib/settings";
import { requireAdminAuth } from "./store";
import { DAY_MS, istDay, istHour, istLabel, istWeekday } from "../lib/time";
import { randomUUID } from "node:crypto";
import { supabaseSignedUploadUrl } from "../lib/supabase-storage";
import { sendMetaPurchase } from "../lib/meta-capi";

const router: IRouter = Router();
router.use(requireAdminAuth);

const STATUSES = ["Processing", "Confirmed", "Shipped", "Delivered", "Cancelled"];
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const round = (n: number, d = 0) => Number(n.toFixed(d));
const shiftDay = (day: string, offset: number) =>
  new Date(Date.parse(`${day}T00:00:00.000Z`) + offset * DAY_MS).toISOString().slice(0, 10);

// ================= Is the payment listener (the Paytm phone) alive? =================
router.get("/listener", async (_req, res) => {
  const [latest] = await db.select().from(listenerHeartbeatsTable).orderBy(desc(listenerHeartbeatsTable.lastSeen)).limit(1);
  res.json(latest ? { lastSeen: latest.lastSeen, listenerEnabled: latest.listenerEnabled, batteryExempt: latest.batteryExempt, pending: latest.pending } : { lastSeen: null });
});

// ================= Store switches =================
router.get("/settings", async (_req, res) => {
  res.json({ reviewsEnabled: await reviewsSwitchOn(), digitalEmailEnabled: await digitalEmailEnabled(), currencyRates: await getCurrencyRates() });
});

router.post("/digital-upload", async (req, res) => {
  const filename = typeof req.body?.filename === "string" ? req.body.filename.trim() : "";
  const contentType = typeof req.body?.contentType === "string" ? req.body.contentType.trim() : "";
  const fileSize = req.body?.fileSize;
  if (!filename || !contentType) {
    res.status(400).json({ error: "Provide a filename and content type" });
    return;
  }
  if (!Number.isInteger(fileSize) || fileSize <= 0 || fileSize > 50 * 1024 * 1024) {
    res.status(400).json({ error: "Digital files must be between 1 byte and 50 MB" });
    return;
  }
  if (!/^(application\/(pdf|zip|x-zip-compressed|epub\+zip|msword|vnd\.openxmlformats-officedocument\.wordprocessingml\.document|octet-stream)|image\/|text\/|video\/|audio\/)/.test(contentType)) {
    res.status(400).json({ error: "Unsupported digital file type" });
    return;
  }
  const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, "-").replace(/-+/g, "-").slice(0, 120);
  const key = `digital/${randomUUID()}-${safeName}`;
  try {
    const uploadUrl = await supabaseSignedUploadUrl(key);
    res.json({ key, uploadUrl, filename: safeName, contentType });
  } catch (error) {
    res.status(503).json({ error: error instanceof Error ? error.message : "Supabase Storage could not create an upload URL" });
  }
});

router.post("/preview-upload", async (req, res) => {
  const filename = typeof req.body?.filename === "string" ? req.body.filename.trim() : "";
  const contentType = typeof req.body?.contentType === "string" ? req.body.contentType.trim().toLowerCase() : "";
  const fileSize = req.body?.fileSize;
  if (!filename || !["image/jpeg", "image/png", "image/webp"].includes(contentType)) {
    res.status(400).json({ error: "Choose a JPG, PNG, or WebP preview page image" });
    return;
  }
  if (!Number.isInteger(fileSize) || fileSize <= 0 || fileSize > 5 * 1024 * 1024) {
    res.status(400).json({ error: "Preview images must be between 1 byte and 5 MB" });
    return;
  }
  const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, "-").replace(/-+/g, "-").slice(0, 120);
  const key = `previews/${randomUUID()}-${safeName}`;
  try {
    const uploadUrl = await supabaseSignedUploadUrl(key);
    res.json({ key, uploadUrl, filename: safeName, contentType });
  } catch (error) {
    res.status(503).json({ error: error instanceof Error ? error.message : "Supabase Storage could not create a preview upload URL" });
  }
});

router.put("/currency-rates", async (req, res) => {
  const rates = req.body?.currencyRates;
  if (!rates || typeof rates !== "object" || Array.isArray(rates)) {
    res.status(400).json({ error: "currencyRates must be an object of ISO currency codes and positive rates" });
    return;
  }
  const entries = Object.entries(rates as Record<string, unknown>);
  if (entries.length > 40 || entries.some(([code, rate]) =>
    !/^[A-Z]{3}$/.test(code) || typeof rate !== "number" || !Number.isFinite(rate) || rate <= 0 || rate > 1_000_000,
  )) {
    res.status(400).json({ error: "Each currency rate must use a three-letter code and a positive number no greater than 1,000,000" });
    return;
  }
  const parsed = Object.fromEntries(entries) as Record<string, number>;
  await setCurrencyRates(parsed);
  res.json({ currencyRates: { ...parsed, INR: 1 } });
});

router.put("/settings", async (req, res) => {
  if (typeof req.body?.reviewsEnabled === "boolean") await setReviewsSwitch(req.body.reviewsEnabled);
  if (typeof req.body?.digitalEmailEnabled === "boolean") await setDigitalEmailEnabled(req.body.digitalEmailEnabled);
  if (typeof req.body?.reviewsEnabled !== "boolean" && typeof req.body?.digitalEmailEnabled !== "boolean") {
    res.status(400).json({ error: "reviewsEnabled or digitalEmailEnabled must be true or false" });
    return;
  }
  res.json({ reviewsEnabled: await reviewsSwitchOn(), digitalEmailEnabled: await digitalEmailEnabled(), currencyRates: await getCurrencyRates() });
});

// ================= Reviews: customers publish straight away, the admin can hide or delete =================
router.get("/reviews", async (_req, res) => {
  const rows = await db.select().from(reviewsTable).orderBy(desc(reviewsTable.createdAt)).limit(200);
  res.json(rows.map((row) => ({ id: row.id, orderId: row.orderId, name: row.displayName, rating: row.rating, body: row.body, avatar: row.avatar, status: row.status, createdAt: row.createdAt })));
});

router.post("/reviews/:id/visibility", async (req, res) => {
  const status = req.body?.hidden === true ? "hidden" : "published";
  const updated = await db.update(reviewsTable).set({ status }).where(eq(reviewsTable.id, req.params.id)).returning({ id: reviewsTable.id });
  if (!updated.length) {
    res.status(404).json({ error: "Review not found" });
    return;
  }
  res.json({ ok: true, status });
});

router.delete("/reviews/:id", async (req, res) => {
  const deleted = await db.delete(reviewsTable).where(eq(reviewsTable.id, req.params.id)).returning({ id: reviewsTable.id });
  if (!deleted.length) {
    res.status(404).json({ error: "Review not found" });
    return;
  }
  res.json({ ok: true });
});

// ================= Refunds and returns =================
router.post("/orders/:orderId/refund-done", async (req, res) => {
  const updated = await db.update(ordersTable).set({ refundStatus: "done" }).where(and(eq(ordersTable.id, req.params.orderId), eq(ordersTable.refundStatus, "pending"))).returning({ id: ordersTable.id });
  if (!updated.length) {
    res.status(404).json({ error: "No pending refund for this order" });
    return;
  }
  res.json({ ok: true });
});

router.post("/orders/:orderId/return-decision", async (req, res) => {
  const decision = req.body?.decision;
  if (decision !== "approve" && decision !== "reject") {
    res.status(400).json({ error: "Choose approve or reject" });
    return;
  }
  const updated = await db.update(ordersTable)
    .set(decision === "approve" ? { returnStatus: "approved", refundStatus: "pending" } : { returnStatus: "rejected" })
    .where(and(eq(ordersTable.id, req.params.orderId), eq(ordersTable.returnStatus, "requested"))).returning({ id: ordersTable.id });
  if (!updated.length) {
    res.status(404).json({ error: "No open return request for this order" });
    return;
  }
  res.json({ ok: true });
});

// ================= Payments that arrived but matched no order =================
router.get("/payments", async (_req, res) => {
  const rows = await db.select().from(paymentEventsTable).where(eq(paymentEventsTable.status, "unmatched")).orderBy(desc(paymentEventsTable.createdAt)).limit(50);
  res.json(rows.map((row) => ({ id: row.id, amount: row.amountPaise / 100, sender: row.sender, text: row.body, postedAt: row.postedAt })));
});

router.post("/payments/:id/dismiss", async (req, res) => {
  const updated = await db.update(paymentEventsTable).set({ status: "dismissed" }).where(and(eq(paymentEventsTable.id, req.params.id), eq(paymentEventsTable.status, "unmatched"))).returning({ id: paymentEventsTable.id });
  if (!updated.length) {
    res.status(404).json({ error: "Payment not found" });
    return;
  }
  res.json({ ok: true });
});

router.post("/payments/:id/assign", async (req, res) => {
  const orderId = typeof req.body?.orderId === "string" ? req.body.orderId : "";
  if (!orderId) {
    res.status(400).json({ error: "Choose an order" });
    return;
  }
  const outcome: { status: number; error?: string } = await db.transaction(async (tx) => {
    const [event] = await tx.select().from(paymentEventsTable).where(eq(paymentEventsTable.id, req.params.id)).for("update");
    if (!event || event.status !== "unmatched") return { status: 404, error: "Payment not found" };
    const [order] = await tx.select().from(ordersTable).where(eq(ordersTable.id, orderId)).for("update");
    if (!order || order.paymentMethod !== "UPI") return { status: 404, error: "UPI order not found" };
    if (!(await markOrderPaid(tx, order.id))) return { status: 409, error: "This order is already paid or not in Processing. Re-open it from Orders first." };
    await tx.update(paymentEventsTable).set({ status: "matched", orderId: order.id }).where(eq(paymentEventsTable.id, event.id));
    return { status: 200 };
  });
  if (outcome.status !== 200) {
    res.status(outcome.status).json({ error: outcome.error });
    return;
  }
  await fulfillDigitalOrder(orderId);
  void sendMetaPurchase(orderId);
  res.json({ ok: true });
});

// ================= Analytics (100% computed from real data) =================
router.get("/analytics", async (req, res) => {
  const requested = Number(req.query.days);
  const now = new Date();
  const todayKey = istDay(now);
  const fromParam = typeof req.query.from === "string" ? req.query.from : "";
  const toParam = typeof req.query.to === "string" ? req.query.to : "";
  let days = [7, 30, 90].includes(requested) ? requested : 30;
  let fromKey = shiftDay(todayKey, -(days - 1));

  if (fromParam || toParam) {
    const validDate = (value: string) => {
      const parsed = new Date(`${value}T00:00:00.000Z`);
      return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
    };
    if (!validDate(fromParam) || !validDate(toParam) || fromParam > toParam || toParam > todayKey) {
      res.status(400).json({ error: "Choose a valid date range ending today or earlier" });
      return;
    }
    days = Math.floor((Date.parse(`${toParam}T00:00:00.000Z`) - Date.parse(`${fromParam}T00:00:00.000Z`)) / DAY_MS) + 1;
    if (days > 365) {
      res.status(400).json({ error: "Date range cannot exceed 365 days" });
      return;
    }
    fromKey = fromParam;
  }

  const curKeys = Array.from({ length: days }, (_, i) => shiftDay(fromKey, i));
  const prevKeys = Array.from({ length: days }, (_, i) => shiftDay(fromKey, i - days));
  const curSet = new Set(curKeys);
  const prevSet = new Set(prevKeys);

  const [allOrders, dailyRows, products] = await Promise.all([
    db.select().from(ordersTable),
    db.select().from(analyticsDailyTable),
    db.select().from(productsTable),
  ]);
  const daily = new Map(dailyRows.map((r) => [r.day, r]));
  const valid = (o: (typeof allOrders)[number]) => o.status !== "Cancelled";
  const inCur = allOrders.filter((o) => curSet.has(istDay(o.createdAt)));
  const inPrev = allOrders.filter((o) => prevSet.has(istDay(o.createdAt)));

  const allTimeCount = new Map<string, number>();
  for (const o of allOrders) {
    const k = o.customerContact.toLowerCase();
    allTimeCount.set(k, (allTimeCount.get(k) ?? 0) + 1);
  }
  const firstSeen = new Map<string, Date>();
  for (const o of allOrders) {
    const k = o.customerContact.toLowerCase();
    const f = firstSeen.get(k);
    if (!f || o.createdAt < f) firstSeen.set(k, o.createdAt);
  }

  const summarize = (orders: typeof allOrders, keys: string[]) => {
    const ok = orders.filter(valid);
    const revenue = ok.reduce((s, o) => s + o.total, 0);
    const visits = keys.reduce((s, k) => s + (daily.get(k)?.visits ?? 0), 0);
    const clicks = keys.reduce((s, k) => s + (daily.get(k)?.clicks ?? 0), 0);
    const customers = new Set(ok.map((o) => o.customerContact.toLowerCase()));
    const repeat = [...customers].filter((c) => (allTimeCount.get(c) ?? 0) > 1).length;
    return {
      revenue: round(revenue, 2),
      orders: ok.length,
      units: ok.reduce((s, o) => s + o.quantity, 0),
      aov: ok.length ? round(revenue / ok.length, 2) : 0,
      visits,
      clicks,
      conversion: visits ? round((ok.length / visits) * 100, 2) : 0,
      clickRate: visits ? round((clicks / visits) * 100, 1) : 0,
      cancelRate: orders.length ? round(((orders.length - ok.length) / orders.length) * 100, 1) : 0,
      customers: customers.size,
      newCustomers: [...customers].filter((c) => firstSeen.get(c) && keys.includes(istDay(firstSeen.get(c)!))).length,
      repeatRate: customers.size ? round((repeat / customers.size) * 100, 1) : 0,
    };
  };
  const cur = summarize(inCur, curKeys);
  const prev = summarize(inPrev, prevKeys);

  const series = curKeys.map((key, i) => {
    const date = new Date(now.getTime() - (days - 1 - i) * DAY_MS);
    const dayOrders = inCur.filter((o) => istDay(o.createdAt) === key && valid(o));
    return {
      date: key,
      label: istLabel(date),
      visits: daily.get(key)?.visits ?? 0,
      clicks: daily.get(key)?.clicks ?? 0,
      orders: dayOrders.length,
      revenue: round(dayOrders.reduce((s, o) => s + o.total, 0), 2),
    };
  });

  const byStatus = STATUSES.map((name) => ({ name, count: inCur.filter((o) => o.status === name).length }));
  const byPayment = ["COD", "UPI"].map((name) => {
    const rows = inCur.filter((o) => valid(o) && o.paymentMethod === name);
    return { name, count: rows.length, revenue: round(rows.reduce((s, o) => s + o.total, 0), 2) };
  });

  const prodMap = new Map<string, { productId: string; name: string; units: number; revenue: number }>();
  for (const o of inCur.filter(valid)) {
    const e = prodMap.get(o.productId) ?? { productId: o.productId, name: o.productName, units: 0, revenue: 0 };
    e.units += o.quantity;
    e.revenue += o.total;
    prodMap.set(o.productId, e);
  }
  const topProducts = [...prodMap.values()].sort((a, b) => b.revenue - a.revenue).slice(0, 6).map((p) => ({ ...p, revenue: round(p.revenue, 2) }));

  const hourly = Array.from({ length: 24 }, (_, h) => ({ hour: h, label: `${h}:00`, orders: 0 }));
  const weekday = WEEKDAYS.map((name) => ({ name, orders: 0, revenue: 0 }));
  for (const o of inCur.filter(valid)) {
    hourly[istHour(o.createdAt)].orders += 1;
    const w = weekday.find((x) => x.name === istWeekday(o.createdAt));
    if (w) {
      w.orders += 1;
      w.revenue = round(w.revenue + o.total, 2);
    }
  }

  const custMap = new Map<string, { name: string; contact: string; orders: number; spent: number }>();
  for (const o of inCur.filter(valid)) {
    const k = o.customerContact.toLowerCase();
    const e = custMap.get(k) ?? { name: o.customerName, contact: o.customerContact, orders: 0, spent: 0 };
    e.orders += 1;
    e.spent += o.total;
    custMap.set(k, e);
  }
  const topCustomers = [...custMap.values()].sort((a, b) => b.spent - a.spent).slice(0, 5).map((c) => ({ ...c, spent: round(c.spent, 2) }));

  const inventory = products
    .map((p) => {
      const sold = prodMap.get(p.id)?.units ?? 0;
      const perDay = sold / days;
      return { id: p.id, name: p.name, stock: p.stock, soldInPeriod: sold, perDay: round(perDay, 2), daysLeft: perDay > 0 ? Math.floor(p.stock / perDay) : null };
    })
    .sort((a, b) => (a.daysLeft ?? 9999) - (b.daysLeft ?? 9999));

  const last7 = series.slice(-7);
  const best = [...series].sort((a, b) => b.revenue - a.revenue)[0];
  const today = series[series.length - 1];
  const yesterday = series[series.length - 2];
  const todayOrders = allOrders.filter((o) => istDay(o.createdAt) === todayKey && o.status !== "Cancelled");
  const todayCustomers = new Set(todayOrders.map((o) => o.customerContact.toLowerCase()));
  const todayDaily = daily.get(todayKey);

  res.json({
    days,
    generatedAt: now.toISOString(),
    kpis: cur,
    previous: prev,
    today: {
      revenue: round(todayOrders.reduce((sum, o) => sum + o.total, 0), 2),
      orders: todayOrders.length,
      visits: todayDaily?.visits ?? 0,
      clicks: todayDaily?.clicks ?? 0,
      buyers: todayCustomers.size,
      cod: todayOrders.filter((o) => o.paymentMethod === "COD").length,
      upi: todayOrders.filter((o) => o.paymentMethod === "UPI").length,
      yRevenue: yesterday?.revenue ?? 0,
      yOrders: yesterday?.orders ?? 0,
    },
    series,
    byStatus,
    byPayment,
    topProducts,
    hourly,
    weekday,
    topCustomers,
    funnel: [
      { name: "Visits", value: cur.visits },
      { name: "Product clicks", value: cur.clicks },
      { name: "Orders", value: cur.orders },
    ],
    inventory,
    inventoryValue: round(products.reduce((s, p) => s + p.price * p.stock, 0), 2),
    pendingOrders: allOrders.filter((o) => o.status === "Processing").length,
    bestDay: best && best.revenue > 0 ? { label: best.label, revenue: best.revenue, orders: best.orders } : null,
    projection: { next7Revenue: round((last7.reduce((s, d) => s + d.revenue, 0) / Math.max(1, last7.length)) * 7, 0) },
  });
});

// ================= Per-product analytics =================
router.get("/products/:productId/analytics", async (req, res) => {
  const productId = String(req.params.productId ?? "");
  const [product] = await db.select().from(productsTable).where(eq(productsTable.id, productId));
  if (!product) {
    res.status(404).json({ error: "Product not found" });
    return;
  }

  const requested = Number(req.query.days);
  const now = new Date();
  const todayKey = istDay(now);
  const fromParam = typeof req.query.from === "string" ? req.query.from : "";
  const toParam = typeof req.query.to === "string" ? req.query.to : "";
  let days = [7, 30, 90, 365].includes(requested) ? requested : 30;
  let fromKey = shiftDay(todayKey, -(days - 1));

  if (fromParam || toParam) {
    const validDate = (value: string) => {
      const parsed = new Date(`${value}T00:00:00.000Z`);
      return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
    };
    if (!validDate(fromParam) || !validDate(toParam) || fromParam > toParam || toParam > todayKey) {
      res.status(400).json({ error: "Choose a valid date range ending today or earlier" });
      return;
    }
    days = Math.floor((Date.parse(`${toParam}T00:00:00.000Z`) - Date.parse(`${fromParam}T00:00:00.000Z`)) / DAY_MS) + 1;
    if (days > 365) {
      res.status(400).json({ error: "Date range cannot exceed 365 days" });
      return;
    }
    fromKey = fromParam;
  }

  const curKeys = Array.from({ length: days }, (_, i) => shiftDay(fromKey, i));
  const prevKeys = Array.from({ length: days }, (_, i) => shiftDay(fromKey, i - days));
  const curSet = new Set(curKeys);
  const prevSet = new Set(prevKeys);

  const [allOrders, dailyRows, reviewRows] = await Promise.all([
    db.select().from(ordersTable).where(eq(ordersTable.productId, productId)),
    db.select().from(productAnalyticsDailyTable).where(eq(productAnalyticsDailyTable.productId, productId)),
    db.select().from(reviewsTable).where(eq(reviewsTable.productId, productId)),
  ]);
  const daily = new Map(dailyRows.map((r) => [r.day, r]));
  const valid = (o: (typeof allOrders)[number]) => o.status !== "Cancelled";
  const inCur = allOrders.filter((o) => curSet.has(istDay(o.createdAt)));
  const inPrev = allOrders.filter((o) => prevSet.has(istDay(o.createdAt)));

  const summarize = (orders: typeof allOrders, keys: string[]) => {
    const ok = orders.filter(valid);
    const revenue = ok.reduce((s, o) => s + o.total, 0);
    const visits = keys.reduce((s, k) => s + (daily.get(k)?.visits ?? 0), 0);
    const clicks = keys.reduce((s, k) => s + (daily.get(k)?.clicks ?? 0), 0);
    return {
      revenue: round(revenue, 2),
      orders: ok.length,
      units: ok.reduce((s, o) => s + o.quantity, 0),
      aov: ok.length ? round(revenue / ok.length, 2) : 0,
      visits,
      clicks,
      conversion: visits ? round((ok.length / visits) * 100, 2) : 0,
      clickRate: visits ? round((clicks / visits) * 100, 1) : 0,
      cancelRate: orders.length ? round(((orders.length - ok.length) / orders.length) * 100, 1) : 0,
      customers: new Set(ok.map((o) => o.customerContact.toLowerCase())).size,
    };
  };
  const cur = summarize(inCur, curKeys);
  const prev = summarize(inPrev, prevKeys);

  const series = curKeys.map((key) => {
    const date = new Date(`${key}T00:00:00.000Z`);
    const dayOrders = inCur.filter((o) => istDay(o.createdAt) === key && valid(o));
    return {
      date: key,
      label: istLabel(date),
      visits: daily.get(key)?.visits ?? 0,
      clicks: daily.get(key)?.clicks ?? 0,
      orders: dayOrders.length,
      revenue: round(dayOrders.reduce((s, o) => s + o.total, 0), 2),
    };
  });

  const byStatus = STATUSES.map((name) => ({ name, count: inCur.filter((o) => o.status === name).length }));
  const byPayment = ["COD", "UPI"].map((name) => {
    const rows = inCur.filter((o) => valid(o) && o.paymentMethod === name);
    return { name, count: rows.length, revenue: round(rows.reduce((s, o) => s + o.total, 0), 2) };
  });

  const sortedOrders = [...allOrders].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  const recentOrders = sortedOrders.slice(0, 8).map((o) => ({
    id: o.id,
    productId: o.productId,
    productName: o.productName,
    color: o.color,
    size: o.size,
    quantity: o.quantity,
    freeQuantity: o.freeQuantity,
    total: o.total,
    paymentMethod: o.paymentMethod,
    status: o.status,
    deliveryDate: o.deliveryDate,
    createdAt: o.createdAt,
    customerName: o.customerName,
    customerContact: o.customerContact,
    address: o.address,
    transactionId: o.transactionId,
    paidAt: o.paidAt,
    refundStatus: o.refundStatus,
    returnStatus: o.returnStatus,
  }));

  const allValid = allOrders.filter(valid);
  const allRevenue = allValid.reduce((s, o) => s + o.total, 0);
  const soldInRange = inCur.filter(valid).reduce((s, o) => s + o.quantity, 0);
  const perDay = soldInRange / days;

  const published = reviewRows.filter((r) => r.status === "published");
  const breakdown: Record<string, number> = { "1": 0, "2": 0, "3": 0, "4": 0, "5": 0 };
  for (const r of published) breakdown[String(r.rating)] = (breakdown[String(r.rating)] ?? 0) + 1;

  res.json({
    product: {
      id: product.id,
      name: product.name,
      category: product.category,
      productType: product.productType === "digital" ? "digital" : "physical",
      price: product.price,
      compareAtPrice: product.compareAtPrice,
      stock: product.stock,
      image: product.images[0] ?? "",
    },
    days,
    from: curKeys[0],
    to: curKeys[curKeys.length - 1],
    generatedAt: now.toISOString(),
    kpis: cur,
    previous: prev,
    series,
    byStatus,
    byPayment,
    recentOrders,
    allTime: {
      revenue: round(allRevenue, 2),
      orders: allValid.length,
      units: allValid.reduce((s, o) => s + o.quantity, 0),
      visits: dailyRows.reduce((s, r) => s + r.visits, 0),
      clicks: dailyRows.reduce((s, r) => s + r.clicks, 0),
      firstOrderAt: sortedOrders.length ? sortedOrders[sortedOrders.length - 1].createdAt : null,
      lastOrderAt: sortedOrders.length ? sortedOrders[0].createdAt : null,
    },
    inventory: {
      productType: product.productType === "digital" ? "digital" : "physical",
      stock: product.stock,
      soldInRange,
      perDay: round(perDay, 2),
      daysLeft: perDay > 0 ? Math.floor(product.stock / perDay) : null,
    },
    reviews: {
      total: reviewRows.length,
      published: published.length,
      hidden: reviewRows.length - published.length,
      average: published.length ? round(published.reduce((s, r) => s + r.rating, 0) / published.length, 1) : 0,
      breakdown,
    },
  });
});

// ================= Customers (everything users typed at checkout) =================
router.get("/customers", async (_req, res) => {
  const rows = await db.select().from(ordersTable).orderBy(desc(ordersTable.createdAt));
  const map = new Map<string, any>();
  for (const o of rows) {
    const key = o.customerContact.toLowerCase();
    const c = map.get(key) ?? {
      name: o.customerName, contact: o.customerContact, address: o.address, addresses: new Set<string>(),
      orders: 0, spent: 0, cancelled: 0, firstOrder: o.createdAt, lastOrder: o.createdAt, orderIds: [] as string[],
    };
    c.orders += 1;
    if (o.status === "Cancelled") c.cancelled += 1;
    else c.spent += o.total;
    c.addresses.add(o.address);
    c.orderIds.push(o.id);
    if (o.createdAt < c.firstOrder) c.firstOrder = o.createdAt;
    map.set(key, c);
  }
  const customers = [...map.values()]
    .map((c) => ({ ...c, addresses: [...c.addresses], spent: round(c.spent, 2) }))
    .sort((a, b) => +new Date(b.lastOrder) - +new Date(a.lastOrder));
  res.json(customers);
});

// ================= Database tools =================
router.get("/db/overview", async (_req, res) => {
  const [[p], [o], [a]] = await Promise.all([
    db.select({ n: count() }).from(productsTable),
    db.select({ n: count(), oldest: sql<Date | null>`min(${ordersTable.createdAt})`, newest: sql<Date | null>`max(${ordersTable.createdAt})` }).from(ordersTable),
    db.select({ n: count() }).from(analyticsDailyTable),
  ]);
  const statusRows = await db.select({ status: ordersTable.status, n: count() }).from(ordersTable).groupBy(ordersTable.status);
  let sizes: { name: string; bytes: number }[] = [];
  try {
    const r = await db.execute(sql`select c.relname as name, pg_total_relation_size(c.oid)::bigint as bytes from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' order by bytes desc`);
    sizes = (r.rows as any[]).map((x) => ({ name: String(x.name), bytes: Number(x.bytes) }));
  } catch { /* size info is optional */ }
  res.json({
    products: p?.n ?? 0,
    orders: o?.n ?? 0,
    analyticsDays: a?.n ?? 0,
    oldestOrder: o?.oldest ?? null,
    newestOrder: o?.newest ?? null,
    statuses: statusRows.map((s) => ({ status: s.status, count: s.n })),
    sizes,
  });
});

router.delete("/orders/:orderId", async (req, res) => {
  const deleted = await db.delete(ordersTable).where(eq(ordersTable.id, String(req.params.orderId))).returning({ id: ordersTable.id });
  if (!deleted.length) {
    res.status(404).json({ error: "Order not found" });
    return;
  }
  res.json({ deleted: 1 });
});

router.post("/orders/bulk-delete", async (req, res) => {
  const ids: unknown = req.body?.ids;
  if (!Array.isArray(ids) || !ids.length || ids.length > 500 || !ids.every((i) => typeof i === "string")) {
    res.status(400).json({ error: "Provide 1-500 order ids" });
    return;
  }
  const deleted = await db.delete(ordersTable).where(inArray(ordersTable.id, ids as string[])).returning({ id: ordersTable.id });
  res.json({ deleted: deleted.length });
});

/** Purge data. Body: { target: "orders"|"analytics", status?, olderThanDays?, all?, confirm: "DELETE" } */
router.post("/data/purge", async (req, res) => {
  try {
    const body = req.body ?? {};
    const target = typeof body.target === "string" ? body.target : "";
    const status = typeof body.status === "string" ? body.status : "";
    const confirm = typeof body.confirm === "string" ? body.confirm : "";
    const all = body.all === true;
    const olderThanDays = typeof body.olderThanDays === "number" && Number.isFinite(body.olderThanDays) ? Math.floor(body.olderThanDays) : null;

    if (confirm !== "DELETE") {
      res.status(400).json({ error: 'Type "DELETE" to confirm' });
      return;
    }

    if (target === "analytics") {
      if (all) {
        const deleted = await db.delete(analyticsDailyTable).returning({ d: analyticsDailyTable.day });
        const deletedProduct = await db.delete(productAnalyticsDailyTable).returning({ d: productAnalyticsDailyTable.day });
        res.json({ deleted: deleted.length + deletedProduct.length });
        return;
      }
      if (olderThanDays === null || olderThanDays <= 0) {
        res.status(400).json({ error: "Choose a valid age filter or check 'Delete all'" });
        return;
      }
      const cutoff = istDay(new Date(Date.now() - olderThanDays * DAY_MS));
      const deleted = await db.delete(analyticsDailyTable).where(lt(analyticsDailyTable.day, cutoff)).returning({ d: analyticsDailyTable.day });
      const deletedProduct = await db.delete(productAnalyticsDailyTable).where(lt(productAnalyticsDailyTable.day, cutoff)).returning({ d: productAnalyticsDailyTable.day });
      res.json({ deleted: deleted.length + deletedProduct.length });
      return;
    }

    if (target === "orders") {
      const conds = [];
      if (status && STATUSES.includes(status)) conds.push(eq(ordersTable.status, status));
      if (olderThanDays !== null && olderThanDays > 0) conds.push(lt(ordersTable.createdAt, new Date(Date.now() - olderThanDays * DAY_MS)));
      if (!conds.length && !all) {
        res.status(400).json({ error: "Choose a filter or check 'Delete all'" });
        return;
      }
      const deleted = await db.delete(ordersTable).where(conds.length ? and(...conds) : undefined).returning({ id: ordersTable.id });
      res.json({ deleted: deleted.length });
      return;
    }

    res.status(400).json({ error: "Unknown target" });
  } catch (error) {
    console.error("Purge failed:", error);
    res.status(500).json({ error: "Delete failed on the server. Check server logs." });
  }
});

router.get("/export/orders.csv", async (_req, res) => {
  const rows = await db.select().from(ordersTable).orderBy(desc(ordersTable.createdAt));
  const esc = (v: unknown) => `"${String(v instanceof Date ? v.toISOString() : v).replaceAll('"', '""')}"`;
  const head = ["Order ID", "Placed at", "Status", "Customer", "Contact", "Address", "Product", "Color", "Size", "Qty", "Payment", "Transaction ID", "Total", "Delivery date"];
  const lines = rows.map((o) => [o.id, o.createdAt, o.status, o.customerName, o.customerContact, o.address, o.productName, o.color ?? "", o.size ?? "", o.quantity, o.paymentMethod, o.transactionId ?? "", o.total, o.deliveryDate].map(esc).join(","));
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="buydo-orders-${istDay(new Date())}.csv"`);
  res.send("\uFEFF" + [head.map(esc).join(","), ...lines].join("\n"));
});

export default router;
