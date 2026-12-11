import { eq, inArray } from "drizzle-orm";
import { db, productsTable, storeSettingsTable } from "@workspace/db";

const REVIEWS_KEY = "reviews_enabled";
const CURRENCY_RATES_KEY = "currency_rates";
const DIGITAL_EMAIL_KEY = "digital_email_enabled";

export const DEFAULT_CURRENCY_RATES: Record<string, number> = {
  INR: 1,
  USD: 0.010794,
  EUR: 0.009936,
  GBP: 0.008289,
  CAD: 0.015425,
  AUD: 0.016372,
  NZD: 0.019872,
  SGD: 0.013971,
  AED: 0.039644,
  SAR: 0.04048,
  JPY: 1.742677,
  CNY: 0.072126,
  HKD: 0.084616,
  PKR: 2.98493,
  BDT: 1.345536,
  NPR: 1.6,
  LKR: 3.596082,
  MYR: 0.044689,
  IDR: 198.153162,
  THB: 0.366112,
  PHP: 0.692358,
  ZAR: 0.188226,
  CHF: 0.009235,
  KRW: 14.237014,
  BRL: 0.061558,
  MXN: 0.213949,
};

const COUNTRY_CURRENCIES: Record<string, string> = {
  US: "USD", GB: "GBP", UK: "GBP", CA: "CAD", AU: "AUD", NZ: "NZD", SG: "SGD",
  AE: "AED", SA: "SAR", JP: "JPY", CN: "CNY", HK: "HKD", PK: "PKR", BD: "BDT",
  NP: "NPR", LK: "LKR", MY: "MYR", ID: "IDR", TH: "THB", PH: "PHP", ZA: "ZAR",
  CH: "CHF", KR: "KRW", BR: "BRL", MX: "MXN", DE: "EUR", FR: "EUR", IT: "EUR",
  ES: "EUR", NL: "EUR", BE: "EUR", IE: "EUR", AT: "EUR", PT: "EUR", FI: "EUR",
};

export const getCurrencyRates = async (): Promise<Record<string, number>> => {
  const [row] = await db.select().from(storeSettingsTable).where(eq(storeSettingsTable.key, CURRENCY_RATES_KEY));
  if (!row) return DEFAULT_CURRENCY_RATES;
  try {
    const parsed: unknown = JSON.parse(row.value);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Invalid currency rates setting");
    const rates = parsed as Record<string, unknown>;
    const valid = Object.fromEntries(Object.entries(rates).filter(
      ([code, rate]) => /^[A-Z]{3}$/.test(code) && typeof rate === "number" && Number.isFinite(rate) && rate > 0 && rate <= 1_000_000,
    )) as Record<string, number>;
    return { ...DEFAULT_CURRENCY_RATES, ...valid, INR: 1 };
  } catch (error) {
    console.error("Could not read configured currency rates", error);
    throw error;
  }
};

export const setCurrencyRates = async (rates: Record<string, number>): Promise<void> => {
  await db
    .insert(storeSettingsTable)
    .values({ key: CURRENCY_RATES_KEY, value: JSON.stringify({ ...rates, INR: 1 }) })
    .onConflictDoUpdate({ target: storeSettingsTable.key, set: { value: JSON.stringify({ ...rates, INR: 1 }) } });
};

export const getDisplayCurrency = async (countryCode: string | undefined) => {
  const country = countryCode?.toUpperCase() ?? "";
  const currency = country === "IN" ? "INR" : COUNTRY_CURRENCIES[country] ?? "INR";
  const rates = await getCurrencyRates();
  return { country: country || "IN", currency, rate: rates[currency] ?? 1 };
};

/** Store-wide switch: are customers allowed to leave new reviews right now? On unless the admin turned it off. */
export const reviewsSwitchOn = async (): Promise<boolean> => {
  const [row] = await db.select().from(storeSettingsTable).where(eq(storeSettingsTable.key, REVIEWS_KEY));
  return row ? row.value !== "false" : true;
};

export const setReviewsSwitch = async (enabled: boolean): Promise<void> => {
  await db
    .insert(storeSettingsTable)
    .values({ key: REVIEWS_KEY, value: enabled ? "true" : "false" })
    .onConflictDoUpdate({ target: storeSettingsTable.key, set: { value: enabled ? "true" : "false" } });
};

/** Global switch for sending digital-download emails. Default is OFF until a domain and Resend are configured. */
export const digitalEmailEnabled = async (): Promise<boolean> => {
  const [row] = await db.select().from(storeSettingsTable).where(eq(storeSettingsTable.key, DIGITAL_EMAIL_KEY));
  return row?.value === "true";
};

export const setDigitalEmailEnabled = async (enabled: boolean): Promise<void> => {
  await db
    .insert(storeSettingsTable)
    .values({ key: DIGITAL_EMAIL_KEY, value: enabled ? "true" : "false" })
    .onConflictDoUpdate({ target: storeSettingsTable.key, set: { value: enabled ? "true" : "false" } });
};

/** Product ids that currently accept new reviews (empty when the store-wide switch is off). */
export const productsAcceptingReviews = async (productIds: string[]): Promise<Set<string>> => {
  if (!productIds.length || !(await reviewsSwitchOn())) return new Set();
  const rows = await db
    .select({ id: productsTable.id, on: productsTable.reviewsEnabled })
    .from(productsTable)
    .where(inArray(productsTable.id, productIds));
  return new Set(rows.filter((row) => row.on).map((row) => row.id));
};
