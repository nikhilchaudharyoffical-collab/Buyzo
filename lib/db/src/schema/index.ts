import {
  boolean,
  integer,
  jsonb,
  pgTable,
  real,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

export type AnalyticsDay = {
  label: string;
  visits: number;
  clicks: number;
  orders: number;
};

export const productsTable = pgTable("products", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  category: text("category").notNull(),
  description: text("description").notNull(),
  price: real("price").notNull(),
  compareAtPrice: real("compare_at_price").notNull(),
  rating: real("rating").notNull(),
  reviewCount: integer("review_count").notNull(),
  stock: integer("stock").notNull(),
  images: text("images").array().notNull(),
  highlights: text("highlights").array().notNull(),
  // Buy 1 get 1 free: the admin switches it on or off per product.
  bogoEnabled: boolean("bogo_enabled").notNull().default(true),
  // Customers can leave a review for this product (the store-wide switch must be on too).
  reviewsEnabled: boolean("reviews_enabled").notNull().default(true),
  // Quantity bundles, e.g. [{ quantity: 2, price: 69 }]: the total price when that many units are bought.
  bundles: jsonb("bundles").$type<{ quantity: number; price: number; label?: string; badge?: string }[]>().notNull().default([]),
  colors: text("colors").array().notNull().default([]),
  colorImages: text("color_images").array().notNull().default([]),
  sizes: text("sizes").array().notNull().default([]),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
    .defaultNow()
    .notNull(),
});

export const ordersTable = pgTable("orders", {
  id: text("id").primaryKey(),
  productId: text("product_id").notNull(),
  productName: text("product_name").notNull(),
  color: text("color"),
  size: text("size"),
  quantity: integer("quantity").notNull(),
  total: real("total").notNull(),
  paymentMethod: text("payment_method").notNull(),
  status: text("status").notNull(),
  deliveryDate: timestamp("delivery_date", { withTimezone: true, mode: "date" })
    .notNull(),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
    .notNull(),
  customerName: text("customer_name").notNull(),
  customerContact: text("customer_contact").notNull(),
  address: text("address").notNull(),
  // Payment reference from the payment provider (for PayPal: the capture ID).
  transactionId: text("transaction_id"),
  // Set once the payment is confirmed.
  paidAt: timestamp("paid_at", { withTimezone: true, mode: "date" }),
  // "My orders": sha256 of the secret id kept in the customer's browser. The raw id is never stored.
  deviceHash: text("device_hash"),
  deliveredAt: timestamp("delivered_at", { withTimezone: true, mode: "date" }),
  refundStatus: text("refund_status"), // null | pending | done
  returnStatus: text("return_status"), // null | requested | approved | rejected
  returnReason: text("return_reason"),
  returnRequestedAt: timestamp("return_requested_at", { withTimezone: true, mode: "date" }),
  // Buy 1 get 1 free: units given free with this order (0 when the product had no offer). Units shipped = quantity + free.
  freeQuantity: integer("free_quantity").notNull().default(0),
}, (table) => [uniqueIndex("orders_transaction_id_key").on(table.transactionId)]);

export const analyticsTable = pgTable("analytics", {
  id: text("id").primaryKey(),
  visits: integer("visits").notNull(),
  productClicks: integer("product_clicks").notNull(),
  historicalOrders: integer("historical_orders").notNull(),
  historicalRevenue: real("historical_revenue").notNull(),
  daily: jsonb("daily").$type<AnalyticsDay[]>().notNull(),
});

export const analyticsDailyTable = pgTable("analytics_daily", {
  day: text("day").primaryKey(),
  visits: integer("visits").notNull().default(0),
  clicks: integer("clicks").notNull().default(0),
});

// Customer reviews. One per delivered order, so every review is from a verified buyer.
export const reviewsTable = pgTable("reviews", {
  id: text("id").primaryKey(),
  orderId: text("order_id").notNull(),
  productId: text("product_id").notNull(),
  displayName: text("display_name").notNull(), // "Devesh K." (first name + last initial)
  rating: integer("rating").notNull(),
  body: text("body").notNull(),
  avatar: text("avatar"), // small square JPEG as a data URL, optional
  status: text("status").notNull(), // published | hidden
  createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull(),
}, (table) => [uniqueIndex("reviews_order_id_key").on(table.orderId)]);

// Store-wide switches the admin can flip (key/value). Example: reviews_enabled = "true" | "false".
export const storeSettingsTable = pgTable("store_settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});

// Record of sensitive admin actions (e.g. fresh-start resets): what was erased, when, and how much.
export const adminAuditTable = pgTable("admin_audit", {
  id: text("id").primaryKey(),
  action: text("action").notNull(),
  detail: text("detail").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull(),
});
