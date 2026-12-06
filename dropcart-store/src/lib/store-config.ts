// Store-wide facts shown on the storefront. Change them here, in one place.
export const DELIVERY_MIN_DAYS = 7;
export const DELIVERY_MAX_DAYS = 14; // keep in step with DELIVERY_DAYS in api-server/src/routes/store.ts
export const RETURN_DAYS = 7; // keep in step with RETURN_WINDOW_DAYS in api-server/src/routes/myorders.ts

const policy = (file: string) => `${import.meta.env.BASE_URL}policies/${file}`;

export const POLICY_LINKS = {
  shipping: { label: "Shipping Policy", href: policy("shipping-policy.html") },
  refund: { label: "Return/Refund Policy", href: policy("refund-policy.html") },
  privacy: { label: "Privacy Policy", href: policy("privacy-policy.html") },
  terms: { label: "Terms of Service", href: policy("terms-of-service.html") },
};

export const money = (value: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(value);

export const shortDate = (value: string | Date) =>
  new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" }).format(new Date(value));

export const longDate = (value: string | Date) =>
  new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" }).format(new Date(value));

export const daysFromNow = (days: number) => {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return date;
};

export const deliveryWindow = () =>
  `${shortDate(daysFromNow(DELIVERY_MIN_DAYS))} – ${shortDate(daysFromNow(DELIVERY_MAX_DAYS))}`;

type Bundle = { quantity: number; price: number; label?: string; badge?: string };

/** Total price for `quantity` units: a bundle with that exact quantity sets it, otherwise unit price times quantity. */
export const priceFor = (product: { price: number; bundles?: Bundle[] }, quantity: number) => {
  const bundle = product.bundles?.find((item) => item.quantity === quantity);
  return Math.round((bundle ? bundle.price : product.price * quantity) * 100) / 100;
};
