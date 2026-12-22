// Meta (Facebook / Instagram) Pixel loader + browser helpers.
// The Pixel only loads when VITE_META_PIXEL_ID is set at build time, so local/dev builds stay clean.

const PIXEL_ID = ((import.meta.env.VITE_META_PIXEL_ID as string | undefined) ?? "").trim();

type MetaPixelFn = {
  (...args: unknown[]): void;
  callMethod?: (...args: unknown[]) => void;
  queue: unknown[];
  push: (...args: unknown[]) => number;
  loaded: boolean;
  version: string;
};

declare global {
  interface Window {
    fbq?: MetaPixelFn;
    _fbq?: MetaPixelFn;
  }
}

let initialized = false;

export const isMetaPixelEnabled = (): boolean => PIXEL_ID.length > 0;

/** Loads fbevents.js once and sends the initial PageView. No-op when no Pixel ID is configured. */
export const initMetaPixel = (): void => {
  if (!PIXEL_ID || initialized || typeof window === "undefined" || typeof document === "undefined") return;
  initialized = true;
  if (!window.fbq) {
    const fbq = ((...args: unknown[]) => {
      if (fbq.callMethod) fbq.callMethod(...args);
      else fbq.queue.push(args);
    }) as MetaPixelFn;
    fbq.push = (...args: unknown[]) => fbq.queue.push(args);
    fbq.loaded = true;
    fbq.version = "2.0";
    fbq.queue = [];
    window.fbq = fbq;
    window._fbq = fbq;
    const script = document.createElement("script");
    script.async = true;
    script.src = "https://connect.facebook.net/en_US/fbevents.js";
    const first = document.getElementsByTagName("script")[0];
    if (first?.parentNode) first.parentNode.insertBefore(script, first);
    else document.head.appendChild(script);
  }
  window.fbq?.("init", PIXEL_ID);
  window.fbq?.("track", "PageView");
};

export const trackMeta = (event: string, params?: Record<string, unknown>, options?: { eventID?: string }): void => {
  if (!PIXEL_ID || typeof window === "undefined") return;
  // Child page effects can run before App's mount effect, so make sure the Pixel is ready first.
  if (!initialized) initMetaPixel();
  if (!window.fbq) return;
  if (options?.eventID) window.fbq("track", event, params ?? {}, { eventID: options.eventID });
  else window.fbq("track", event, params ?? {});
};

/** Shared event id so the browser Pixel and the server Conversions API event are de-duplicated by Meta. */
export const metaPurchaseEventId = (orderId: string): string => `purchase-${orderId}`;

const purchaseFired = new Set<string>();

/**
 * Fires the browser Purchase event at most once per order (survives reloads through sessionStorage).
 * The server Conversions API uses the same event id, so Meta counts the purchase only once.
 */
export const trackMetaPurchaseOnce = (
  orderId: string,
  params: { value: number; contentIds: string[]; contentName?: string; numItems?: number },
): void => {
  if (!PIXEL_ID || !orderId || purchaseFired.has(orderId)) return;
  const storageKey = `buydo.meta.purchase.${orderId}`;
  try {
    if (window.sessionStorage.getItem(storageKey)) {
      purchaseFired.add(orderId);
      return;
    }
    window.sessionStorage.setItem(storageKey, "1");
  } catch {
    // Storage blocked: the in-memory set still prevents duplicates on this page.
  }
  purchaseFired.add(orderId);
  const quantity = Math.max(1, Math.round(params.numItems ?? 1));
  trackMeta(
    "Purchase",
    {
      currency: "INR",
      value: params.value,
      content_ids: params.contentIds,
      content_name: params.contentName,
      content_type: "product",
      contents: params.contentIds.map((id) => ({ id, quantity, item_price: Number((params.value / quantity).toFixed(2)) })),
      num_items: quantity,
      order_id: orderId,
    },
    { eventID: metaPurchaseEventId(orderId) },
  );
};

const setMetaContent = (selector: string, attribute: "name" | "property", key: string, content: string): void => {
  if (typeof document === "undefined") return;
  let tag = document.head.querySelector<HTMLMetaElement>(selector);
  if (!tag) {
    tag = document.createElement("meta");
    tag.setAttribute(attribute, key);
    document.head.appendChild(tag);
  }
  tag.setAttribute("content", content);
};

export const setRobotsMeta = (content: string): void => {
  setMetaContent('meta[name="robots"]', "name", "robots", content);
};

/**
 * Product-specific title / description / canonical / Open Graph tags, plus the live Product JSON-LD,
 * so shared links and search engines show the real product instead of the static fallback.
 */
export const setPageMeta = (input: {
  title: string;
  description: string;
  image?: string;
  url?: string;
  robots?: string;
  jsonLd?: Record<string, unknown>;
}): void => {
  if (typeof document === "undefined") return;
  document.title = input.title;
  setMetaContent('meta[name="description"]', "name", "description", input.description);
  setMetaContent('meta[property="og:title"]', "property", "og:title", input.title);
  setMetaContent('meta[property="og:description"]', "property", "og:description", input.description);
  setMetaContent('meta[name="twitter:title"]', "name", "twitter:title", input.title);
  setMetaContent('meta[name="twitter:description"]', "name", "twitter:description", input.description);
  if (input.url) {
    setMetaContent('meta[property="og:url"]', "property", "og:url", input.url);
    let canonical = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    if (!canonical) {
      canonical = document.createElement("link");
      canonical.setAttribute("rel", "canonical");
      document.head.appendChild(canonical);
    }
    canonical.setAttribute("href", input.url);
  }
  if (input.image) {
    setMetaContent('meta[property="og:image"]', "property", "og:image", input.image);
    setMetaContent('meta[name="twitter:image"]', "name", "twitter:image", input.image);
  }
  if (input.robots) setRobotsMeta(input.robots);
  if (input.jsonLd) {
    let script = document.getElementById("product-jsonld") as HTMLScriptElement | null;
    if (!script) {
      script = document.createElement("script");
      script.id = "product-jsonld";
      script.type = "application/ld+json";
      document.head.appendChild(script);
    }
    script.textContent = JSON.stringify(input.jsonLd);
  }
};

const readCookie = (name: string): string | undefined => {
  if (typeof document === "undefined") return undefined;
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = document.cookie.match(new RegExp(`(?:^|; )${escaped}=([^;]*)`));
  return match ? decodeURIComponent(match[1]) : undefined;
};

const writeCookie = (name: string, value: string, maxAgeSeconds: number): void => {
  if (typeof document === "undefined") return;
  const secure = typeof window !== "undefined" && window.location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${name}=${encodeURIComponent(value)}; path=/; max-age=${maxAgeSeconds}; SameSite=Lax${secure}`;
};

/** _fbp / _fbc cookies (plus the current URL) for Meta Conversions API matching. */
export const metaBrowserData = (): { fbp?: string; fbc?: string; sourceUrl?: string } => {
  if (typeof window === "undefined" || typeof document === "undefined") return {};
  let fbc = readCookie("_fbc");
  if (!fbc) {
    const clickId = new URLSearchParams(window.location.search).get("fbclid");
    if (clickId) {
      fbc = `fb.1.${Date.now()}.${clickId}`;
      writeCookie("_fbc", fbc, 90 * 24 * 60 * 60);
    }
  }
  const fbp = readCookie("_fbp");
  return {
    ...(fbp ? { fbp } : {}),
    ...(fbc ? { fbc } : {}),
    sourceUrl: window.location.href.slice(0, 600),
  };
};
