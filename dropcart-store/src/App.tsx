import { useEffect, useId, useRef, useState, type CSSProperties, type FormEvent, type ReactNode, type TouchEvent } from "react";
import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { Route, Switch, useLocation, useSearch, Router as WouterRouter, Link } from "wouter";
import {
  ArrowRight,
  BarChart3,
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Download,
  Eye,
  ImagePlus,
  LayoutDashboard,
  LockKeyhole,
  Gift,
  Menu,
  Package,
  Pencil,
  RotateCcw,
  Plus,
  Printer,
  RefreshCcw,
  Search,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Star,
  Tag,
  Trash2,
  Truck,
  Users,
  X,
} from "lucide-react";
import {
  type AnalyticsSummary,
  type Order,
  type Product,
  type ProductInput,
  type ProductUpdate,
  type OrderInput,
  type OrderStatus,
  OrderInputPaymentMethod,
  OrderStatus as OrderStatusValues,
  useCreateOrder,
  useCreateProduct,
  useDeleteProduct,
  useGetAnalyticsSummary,
  useListOrders,
  useListProducts,
  useTrackAnalyticsEvent,
  useUpdateOrder,
  useUpdateProduct,
  getGetAnalyticsSummaryQueryKey,
  getListOrdersQueryKey,
  getListProductsQueryKey,
  customFetch,
} from "@workspace/api-client-react";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import NotFound from "@/pages/not-found";
import { clearPendingUpi, loadPendingUpi, savePendingUpi } from "@/lib/pending-upi";
import { MyOrdersButton } from "@/components/my-orders";
import { ReviewsSection } from "@/components/reviews";
import { useReviews } from "@/lib/reviews";
import { deviceHeaders, notifyOrdersChanged } from "@/lib/device";
import { initMetaPixel, metaBrowserData, setPageMeta, setRobotsMeta, trackMeta, trackMetaPurchaseOnce } from "@/lib/meta-pixel";
import { UPI_WINDOW_SECONDS } from "@/lib/upi";
import { AdminApp as BuyDoAdmin } from "@/admin/AdminApp";
import { ErrorBoundary } from "@/components/error-boundary";
import { UpiPaymentCard } from "@/components/upi-payment-card";
import { PayIcon } from "@/components/pay-icons";
import { CurrencyProvider, formatDisplayCurrency, useCurrencyDisplay } from "@/lib/currency";

const queryClient = new QueryClient();
const basePath = import.meta.env.BASE_URL.replace(/\/$/, "");

const money = (value: number) => `₹${value.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

// Keeps meta descriptions within Google's ~160 character display limit (cuts at a sentence or word boundary).
const toMetaDescription = (text: string, max = 160) => {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max + 1);
  const lastSpace = cut.lastIndexOf(" ");
  const candidate = (lastSpace > 0 ? cut.slice(0, lastSpace) : clean.slice(0, max)).trim();
  const sentenceEnd = Math.max(candidate.lastIndexOf(". "), candidate.lastIndexOf("! "), candidate.lastIndexOf("? "));
  if (sentenceEnd >= 90) return candidate.slice(0, sentenceEnd + 1).trim();
  return `${candidate.replace(/[\s,;:–—-]+$/, "")}…`;
};

// Absolute canonical URL for a storefront path (trailing slash only on home, optional query string).
const storefrontUrl = (pathname: string, search = "") => {
  const origin = window.location.origin;
  const base = import.meta.env.BASE_URL.replace(/\/$/, "");
  const cleanPath = pathname.replace(/\/+$/, "");
  const query = search ? (search.startsWith("?") ? search : `?${search}`) : "";
  return `${origin}${base}${cleanPath || "/"}${query}`;
};
const formatDate = (date: string | Date) =>
  new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short" }).format(new Date(date));
const getDeliveryDate = (days: number) => {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return date.toISOString().slice(0, 10);
};
const getTrendText = (
  daily: AnalyticsSummary["daily"],
  metric: "visits" | "clicks" | "orders",
) => {
  if (!daily.length) return "Live from DB";
  const latest = daily[daily.length - 1]?.[metric] ?? 0;
  const previous = daily[daily.length - 2]?.[metric] ?? 0;
  if (previous === 0) {
    return latest > 0 ? "Fresh signal" : "No change";
  }
  const delta = ((latest - previous) / previous) * 100;
  return `${delta >= 0 ? "+" : ""}${delta.toFixed(1)}% vs previous day`;
};

function AppHeader({ onMenu, minimal = false }: { onMenu?: () => void; minimal?: boolean }) {
  void onMenu;
  const [, navigate] = useLocation();
  return (
    <header className="sf-header">
      <div className="sf-header-in">
        <button className="sf-brand" onClick={() => navigate("/")} aria-label="BuyDo home">
          <img className="sf-brand-logo" src={`${import.meta.env.BASE_URL}brand/logo.png`} alt="BuyDo" />
          <span className="sf-brand-india" aria-label="India">INDIA</span>
        </button>
        {!minimal && (
          <nav className="sf-nav" aria-label="Page sections">
            <a href="#details">About the product</a>
            <a href="#delivery">Delivery and returns</a>
          </nav>
        )}
        <div className="sf-header-actions">
          <span className="sf-secure"><ShieldCheck size={16} /> Secure checkout</span>
          <MyOrdersButton />
        </div>
      </div>
    </header>
  );
}

function StoreFooter() {
  return (
    <footer className="sf-footer">
      <div className="sf-footer-in">
        <img className="sf-footer-logo" src={`${import.meta.env.BASE_URL}brand/logo.png`} alt="BuyDo" />
        <p>Secure UPI payments and instant digital delivery on every order.</p>
        <span className="sf-pay"><PayIcon brand="upi" size={22} /> UPI payments only</span>
        <nav className="sf-footer-links" aria-label="Legal">
          <Link href="/privacy">Privacy Policy</Link>
          <Link href="/terms">Terms, Refunds &amp; Contact</Link>
        </nav>
        <small>© {new Date().getFullYear()} BuyDo. All rights reserved.</small>
      </div>
    </footer>
  );
}

/** "Buy 1 Get 1 Free" in English and Hindi, swapping every couple of seconds. Only rendered for products that have the offer. */
function BogoBadge({ className = "", icon = true }: { className?: string; icon?: boolean }) {
  const phrases = ["Buy 1 Get 1 Free", "1 खरीदो, 1 मुफ़्त पाओ"];
  const [index, setIndex] = useState(0);
  useEffect(() => {
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const timer = setInterval(() => setIndex((current) => (current + 1) % phrases.length), 2400);
    return () => clearInterval(timer);
  }, []);
  return (
    <span className={`bogo-badge ${className}`}>
      {icon && <Gift size={13} />}
      <span className="bogo-badge-text" key={index}>{phrases[index]}</span>
    </span>
  );
}

/** Bold "BUY 1 GET 1 FREE" sticker (drawn as SVG, so it stays sharp at any size). Placed on the photo and on the Buy button. */
function BogoSticker({ className = "" }: { className?: string }) {
  const uid = useId().replace(/:/g, "");
  return (
    <svg className={`bogo-sticker ${className}`} viewBox="0 0 220 168" role="img" aria-label="Buy 1 Get 1 Free" focusable="false">
      <defs>
        <linearGradient id={`${uid}r`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#B45B33" /><stop offset="1" stopColor="#8A3D1F" /></linearGradient>
        <linearGradient id={`${uid}y`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#E3C17B" /><stop offset="1" stopColor="#BE9349" /></linearGradient>
      </defs>
      <g transform="rotate(-7 110 84)">
        {/* burst rays */}
        <g strokeLinecap="round" strokeWidth="7">
          <path d="M16 58 L34 64" stroke="#C9A25E" /><path d="M10 80 L30 80" stroke="#A85432" /><path d="M16 102 L34 96" stroke="#C9A25E" />
          <path d="M204 52 L188 60" stroke="#A85432" /><path d="M210 76 L192 78" stroke="#C9A25E" />
        </g>
        <g className="bogo-sticker-text" strokeLinejoin="round" strokeLinecap="round" paintOrder="stroke fill" fontFamily="Georgia, 'Times New Roman', serif" fontWeight="900" fontStyle="italic">
          <text x="30" y="62" fontSize="54" textLength="92" lengthAdjust="spacingAndGlyphs" fill={`url(#${uid}r)`} stroke="#FBF7EF" strokeWidth="11">BUY</text>
          <text x="134" y="66" fontSize="86" fill={`url(#${uid}r)`} stroke="#FBF7EF" strokeWidth="12">1</text>
          <text x="20" y="118" fontSize="62" textLength="108" lengthAdjust="spacingAndGlyphs" fill={`url(#${uid}y)`} stroke="#FBF7EF" strokeWidth="12">GET</text>
          <text x="142" y="122" fontSize="86" fill={`url(#${uid}y)`} stroke="#FBF7EF" strokeWidth="12">1</text>
        </g>
        <g transform="rotate(-3 110 144)">
          <rect x="28" y="124" width="164" height="38" rx="8" fill={`url(#${uid}r)`} stroke="#FBF7EF" strokeWidth="5" />
          <text x="110" y="153" textAnchor="middle" fontSize="33" fontFamily="Georgia, 'Times New Roman', serif" fontWeight="900" fontStyle="italic" letterSpacing="3" fill="#FBF7EF" stroke="#6E2F18" strokeWidth="1.5" paintOrder="stroke fill">FREE</text>
        </g>
      </g>
    </svg>
  );
}

function ProductGallery({ product, onBuy, onPreview }: { product: Product; onBuy: () => void; onPreview: () => void }) {
  const discountPercent = Math.round((1 - product.price / product.compareAtPrice) * 100);
  const isDigital = product.productType === "digital";
  // Only the product's own thumbnail is shown here. Free-preview pages live behind the Free Preview button.
  const hasPreview = isDigital && product.previewImages.slice(0, product.previewPageCount).length > 0;

  return (
    <div className="sf-gallery single-image">
      <div className="sf-stage">
        <img src={product.images[0]} alt={product.name} />
        {discountPercent > 0 && <span className="sf-off">{discountPercent}% off</span>}
        <span className="sf-new">Just dropped</span>
      </div>
      {isDigital && (
        <div className="sf-digital-actions">
          {hasPreview && (
            <button type="button" className="sf-preview-btn" onClick={onPreview}>
              <BookOpen size={18} />
              <span>Free Preview</span>
            </button>
          )}
          <button type="button" className="sf-cta" onClick={onBuy}>
            Buy Now
            <ArrowRight size={17} />
          </button>
        </div>
      )}
    </div>
  );
}

function DigitalPreviewModal({ product, onClose, onBuy }: { product: Product; onClose: () => void; onBuy: () => void }) {
  const pages = product.previewImages.slice(0, product.previewPageCount);
  const [active, setActive] = useState(0);
  const touchStartX = useRef(0);
  const closeRef = useRef<HTMLButtonElement>(null);
  const hasPages = pages.length > 0;

  useEffect(() => {
    closeRef.current?.focus();
  }, []);

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
      if (!hasPages) return;
      if (event.key === "ArrowLeft") setActive((index) => (index - 1 + pages.length) % pages.length);
      if (event.key === "ArrowRight") setActive((index) => (index + 1) % pages.length);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [hasPages, onClose, pages.length]);

  if (!hasPages) return null;
  const goTo = (index: number) => setActive(((index % pages.length) + pages.length) % pages.length);
  const onTouchStart = (event: TouchEvent) => { touchStartX.current = event.touches[0].clientX; };
  const onTouchEnd = (event: TouchEvent) => {
    const deltaX = event.changedTouches[0].clientX - touchStartX.current;
    if (Math.abs(deltaX) < 40 || pages.length < 2) return;
    goTo(active + (deltaX < 0 ? 1 : -1));
  };

  return (
    <div
      className="sf-preview-layer"
      role="dialog"
      aria-modal="true"
      aria-label={`${product.name} free preview`}
      onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}
    >
      <div className="sf-preview-modal">
        <header className="sf-preview-head">
          <div className="sf-preview-title">
            <span><BookOpen size={15} /> Free Preview</span>
            <strong>{product.name}</strong>
          </div>
          <span className="sf-preview-count">Page {active + 1} / {pages.length}</span>
          <button ref={closeRef} type="button" className="sf-preview-close" onClick={onClose} aria-label="Close free preview"><X size={20} /></button>
        </header>
        <div className="sf-preview-stage" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
          <img key={active} src={`/api/products/${encodeURIComponent(product.id)}/preview/${active}`} alt={`${product.name}, free preview page ${active + 1}`} />
          {pages.length > 1 && <>
            <button type="button" className="sf-preview-arrow prev" onClick={() => goTo(active - 1)} aria-label="Previous preview page"><ChevronLeft size={22} /></button>
            <button type="button" className="sf-preview-arrow next" onClick={() => goTo(active + 1)} aria-label="Next preview page"><ChevronRight size={22} /></button>
          </>}
        </div>
        <footer className="sf-preview-foot">
          {pages.length > 1 && (
            <div className="sf-preview-pages" aria-label="Choose a preview page">
              {pages.map((_, index) => (
                <button type="button" key={index} className={index === active ? "active" : ""} onClick={() => setActive(index)} aria-label={`Show preview page ${index + 1}`} aria-pressed={index === active}>Page {index + 1}</button>
              ))}
            </div>
          )}
          <button type="button" className="sf-preview-buy" onClick={onBuy}>Buy the full e-book · {money(product.price)} <ArrowRight size={17} /></button>
        </footer>
      </div>
    </div>
  );
}

type InvoiceData = {
  number: string | null;
  date: Date;
  name: string;
  contact: string;
  address: string;
  product: Product;
  color?: string | null;
  size?: string | null;
  quantity: number;
  freeQuantity: number; // Buy 1 Get 1 free units (0 when the product has no offer)
  bogo: boolean; // does this product have the offer
  subtotal: number;
  amountAdjustment?: number;
  total: number;
  payment: OrderInputPaymentMethod;
  deliveryDate: string | Date;
};

/** Which payment methods this product accepts, and the words for them. */
const payModes = (product: Product) => {
  const cod = product.codEnabled !== false;
  const upi = product.upiEnabled !== false;
  return { cod, upi, both: cod && upi, label: cod && upi ? "UPI or cash on delivery" : upi ? "UPI only" : "Cash on delivery only" };
};

const formatLongDate = (date: string | Date) =>
  new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric" }).format(new Date(date));

function InvoiceCard({ d }: { d: InvoiceData }) {
  const isUpi = d.payment === OrderInputPaymentMethod.UPI;
  const isDigital = d.product.productType === "digital"; // nothing is shipped, so no address or delivery date
  return (
    <div className="invoice invoice-printable">
      <div className="invoice-head">
        <div className="invoice-brand">
          <img className="invoice-logo" src={`${import.meta.env.BASE_URL}brand/logo.png`} alt="BuyDo" />
          <div><small>Order invoice</small></div>
        </div>
        <div className="invoice-meta">
          <span className={`invoice-badge ${d.number ? "placed" : "draft"}`}>{d.number ? "Order placed" : "Draft"}</span>
          <strong>{d.number ? `#${d.number}` : "Invoice preview"}</strong>
          <small>{formatLongDate(d.date)}</small>
        </div>
      </div>
      <div className="invoice-parties">
        <div><span className="field-label">Billed to</span><strong>{d.name}</strong><small>+91 {d.contact}</small></div>
        {isDigital
          ? <div><span className="field-label">Delivery</span><small className="invoice-address">Instant digital download</small></div>
          : <div><span className="field-label">Ship to</span><small className="invoice-address">{d.address}</small></div>}
      </div>
      <div className="invoice-items">
        <div className="invoice-items-head"><span>Item</span><span>Amount</span></div>
        <div className="invoice-item">
          <img src={d.product.images[0]} alt="" />
          <div>
            <strong>{d.product.name}</strong>
            <small>{money(d.product.price)} each · Qty {d.quantity}</small>
            {(d.color || d.size) && <small className="invoice-variant">{[d.color && `Colour: ${d.color}`, d.size && `Size: ${d.size}`].filter(Boolean).join(" · ")}</small>}
          </div>
          <strong className="amt">{money(d.subtotal)}</strong>
        </div>
        {d.freeQuantity > 0 ? (
          <div className="invoice-item free">
            <img src={d.product.images[0]} alt="" />
            <div><strong>{d.product.name}</strong><small><Gift size={11} /> Buy 1 Get 1 Free · Qty {d.freeQuantity}</small></div>
            <strong className="amt free">FREE</strong>
          </div>
        ) : null}
      </div>
      <div className={`invoice-bogo ${d.freeQuantity > 0 ? "on" : "off"}`}>
        <Gift size={14} />
        {d.freeQuantity > 0
          ? <span><strong>Buy 1 Get 1 Free applied.</strong> You receive {d.quantity + d.freeQuantity} units in total, {d.freeQuantity} of them free.</span>
          : <span><strong>Buy 1 Get 1 Free: not available</strong> on this product.</span>}
      </div>
      <dl className="invoice-totals">
        <div><dt>Subtotal</dt><dd>{money(d.subtotal)}</dd></div>
        {(d.amountAdjustment ?? 0) > 0 && <div><dt>UPI amount adjustment</dt><dd>−{money(d.amountAdjustment!)}</dd></div>}
        {!isDigital && <div><dt>Delivery</dt><dd className="free">Free</dd></div>}
        <div className="grand"><dt>Total payable</dt><dd>{money(d.total)}</dd></div>
      </dl>
      <div className="invoice-foot">
        {isDigital
          ? <span><Download size={13} /> Download after payment</span>
          : <span><Truck size={13} /> Delivery by <strong>{formatDate(d.deliveryDate)}</strong></span>}
        <span>{isUpi ? "Payment: UPI" : "Payment: Cash on delivery"}</span>
      </div>
    </div>
  );
}

function PurchaseModal({
  product,
  onClose,
  initialQuantity,
  selectedColor,
  selectedSize,
}: {
  product: Product;
  onClose: () => void;
  initialQuantity: number;
  selectedColor?: string;
  selectedSize?: string;
}) {
  // If the page was reloaded while a UPI payment was open, pick the unpaid order up again.
  const [restored] = useState(() => loadPendingUpi(product.id));
  const [step, setStep] = useState<"details" | "payment">(restored ? "payment" : "details");
  const [quantity, setQuantity] = useState(restored?.order.quantity ?? initialQuantity);
  const [payment, setPayment] = useState<OrderInputPaymentMethod>(restored ? OrderInputPaymentMethod.UPI : product.codEnabled === false ? OrderInputPaymentMethod.UPI : OrderInputPaymentMethod.COD);
  const [name, setName] = useState(restored?.order.customerName ?? "");
  const [contact, setContact] = useState(restored?.order.customerContact ?? "");
  const [address, setAddress] = useState(restored?.order.address ?? "");
  const [email, setEmail] = useState(restored?.order.customerEmail ?? "");
  const [confirmed, setConfirmed] = useState<Order | null>(null);
  // UPI: the order is created first (so it has a real order ID for the payment note), then the pay card opens on top.
  const [pendingUpi, setPendingUpi] = useState<Order | null>(restored?.order ?? null);
  const [pendingEndsAt, setPendingEndsAt] = useState<number | undefined>(restored?.endsAt);
  const [upiOpen, setUpiOpen] = useState(!!restored);
  const [expiredNotice, setExpiredNotice] = useState(false);
  const [downloadError, setDownloadError] = useState("");
  const modalRef = useRef<HTMLDivElement>(null);
  const createOrder = useCreateOrder({ request: { headers: deviceHeaders() } });
  const trackEvent = useTrackAnalyticsEvent();
  const isUpi = payment === OrderInputPaymentMethod.UPI;
  const isDigital = product.productType === "digital";
  // Checkout no longer asks for an email, but the API still needs a valid address for digital orders.
  // A reserved .invalid address passes validation without ever receiving mail; downloads stay in My Orders.
  const orderEmail = email.trim() || `${contact.trim() || "guest"}@myorders.buydo.invalid`;
  const subtotal = product.bundles?.find((bundle) => bundle.quantity === quantity)?.price ?? product.price * quantity;
  const freeQuantity = isDigital ? 0 : (product.bogoEnabled ? quantity : 0); // Buy 1 Get 1: one free unit for every unit bought
  const maxQuantity = isDigital ? 1 : Math.max(1, product.bogoEnabled ? Math.floor(product.stock / 2) : product.stock);
  const total = isUpi ? Math.round(subtotal) : subtotal;
  const deliveryDate = getDeliveryDate(isUpi ? 5 : 10);

  useEffect(() => {
    modalRef.current?.scrollTo({ top: 0 });
  }, [step, confirmed]);

  const selectPayment = (method: OrderInputPaymentMethod) => setPayment(method);

  const goToPayment = (event: FormEvent) => {
    event.preventDefault();
    setStep("payment");
  };

  const placeOrder = () => {
    // Re-opening the pay card for the same unpaid UPI order must not create a duplicate order.
    if (
      isUpi && pendingUpi &&
      pendingUpi.quantity === quantity &&
      pendingUpi.customerName === name.trim() &&
      pendingUpi.customerContact === contact.trim() &&
      (isDigital ? pendingUpi.customerEmail === orderEmail : pendingUpi.address === address.trim())
    ) {
      setUpiOpen(true);
      return;
    }
    const meta = metaBrowserData();
    createOrder.mutate(
      {
        data: {
          productId: product.id,
          productName: product.name,
          color: selectedColor,
          size: selectedSize,
          quantity,
          total,
          paymentMethod: payment,
          deliveryDate,
          customerName: name,
          customerContact: contact,
          customerEmail: isDigital ? orderEmail : undefined,
          address: isDigital ? undefined : address,
          ...(meta.fbp ? { metaFbp: meta.fbp } : {}),
          ...(meta.fbc ? { metaFbc: meta.fbc } : {}),
          ...(meta.sourceUrl ? { metaSourceUrl: meta.sourceUrl } : {}),
        } as OrderInput,
      },
      {
        onSuccess: (order) => {
          notifyOrdersChanged();
          trackEvent.mutate({ data: { type: "buy", productId: product.id } });
          if (order.paymentMethod === OrderInputPaymentMethod.UPI) {
            const endsAt = Date.now() + UPI_WINDOW_SECONDS * 1000;
            setPendingUpi(order);
            setPendingEndsAt(endsAt);
            savePendingUpi({ order, endsAt, productId: product.id });
            setUpiOpen(true);
          } else {
            trackMetaPurchaseOnce(order.id, { value: order.total, contentIds: [order.productId], contentName: order.productName, numItems: order.quantity });
            setConfirmed(order);
          }
        },
      },
    );
  };

  const stepLabels = ["Details", "Payment", "Confirmed"];
  const currentStep = confirmed ? 2 : step === "payment" ? 1 : 0;

  // Invoice shown on the payment step is a live preview; after the order it uses the server's final numbers.
  const invoice: InvoiceData = confirmed
    ? {
        number: confirmed.id,
        date: new Date(confirmed.createdAt),
        name: confirmed.customerName,
        contact: confirmed.customerContact,
        address: confirmed.address,
        product,
        color: confirmed.color,
        size: confirmed.size,
        quantity: confirmed.quantity,
        freeQuantity: confirmed.freeQuantity ?? 0,
        bogo: (confirmed.freeQuantity ?? 0) > 0,
        subtotal: confirmed.paymentMethod === OrderInputPaymentMethod.UPI
          ? Math.round(product.bundles?.find((bundle) => bundle.quantity === confirmed.quantity)?.price ?? product.price * confirmed.quantity)
          : product.bundles?.find((bundle) => bundle.quantity === confirmed.quantity)?.price ?? product.price * confirmed.quantity,
        amountAdjustment: confirmed.paymentMethod === OrderInputPaymentMethod.UPI
          ? Math.max(0, Math.round(product.bundles?.find((bundle) => bundle.quantity === confirmed.quantity)?.price ?? product.price * confirmed.quantity) - confirmed.total)
          : undefined,
        total: confirmed.total,
        payment: confirmed.paymentMethod as OrderInputPaymentMethod,
        deliveryDate: confirmed.deliveryDate,
      }
    : { number: null, date: new Date(), name, contact, address, product, color: selectedColor || null, size: selectedSize || null, quantity, freeQuantity, bogo: product.bogoEnabled, subtotal: isUpi ? Math.round(subtotal) : subtotal, total, payment, deliveryDate };
  const confirmedUpi = confirmed?.paymentMethod === OrderInputPaymentMethod.UPI;

  return (
    <>
    <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div ref={modalRef} className={`purchase-modal ${confirmed ? "is-confirmed" : ""}`}>
        <button className="modal-close" onClick={onClose} aria-label="Close checkout"><X size={18} /></button>

        <ol className="co-steps" aria-label="Checkout progress">
          {stepLabels.map((label, index) => (
            <li key={label} className={index < currentStep ? "done" : index === currentStep ? "active" : ""}>
              <span>{index < currentStep ? <Check size={11} /> : index + 1}</span>{label}
            </li>
          ))}
        </ol>

        {confirmed ? (
          <div className="success-state">
            <div className="success-orbit"><div className="success-check"><Check size={34} /></div></div>
            <span className="eyebrow green">{confirmedUpi ? (confirmed.paidAt || confirmed.status === "Confirmed" ? "Order confirmed · UPI paid" : "Order placed · UPI selected") : "Order confirmed"}</span>
            <h2>You're all set, {confirmed.customerName.split(" ")[0]}.</h2>
            <p>Your order <strong>#{confirmed.id}</strong> has been placed. Keep the invoice below for your records.</p>
            {isDigital
              ? <div className="success-delivery"><Download size={19} /><span><strong>Instant digital download</strong></span></div>
              : <div className="success-delivery"><Truck size={19} /><span>Arriving by <strong>{formatDate(confirmed.deliveryDate)}</strong></span></div>}

            <div className={`confirm-pay ${confirmedUpi ? "upi" : "cod"}`}>
              <span className="confirm-pay-icon">{confirmedUpi ? <PayIcon brand="upi" size={22} /> : <Package size={18} />}</span>
              <div>
                <strong>{confirmedUpi ? "UPI payment" : "Cash on delivery"}</strong>
                <small>{confirmedUpi ? (confirmed.paidAt || confirmed.status === "Confirmed" ? "Payment received" : "Payment pending") : "Pay when your order arrives"}</small>
              </div>
              <b>{money(confirmed.total)}</b>
            </div>

            {isDigital && confirmed.paidAt && (
              <div className="digital-confirmed">
                <div><Download size={18} /><span><strong>Digital download ready</strong><small>Access is available from this device</small></span></div>
                {product.digitalAssets?.map((asset, index) => (
                  <button key={`${asset.key}-${index}`} type="button" className="digital-download-action" onClick={async () => {
                    try {
                      const result = await customFetch<{ url: string }>(`/api/my/orders/${encodeURIComponent(confirmed.id)}/digital/${index}`, { headers: deviceHeaders() });
                      window.location.href = result.url;
                    } catch {
                      setDownloadError("The download could not be opened. Open My Orders on the same device.");
                    }
                  }}>{asset.name || `Download ${index + 1}`} <Download size={15} /></button>
                ))}
              </div>
            )}
            {downloadError && <p className="form-error">{downloadError}</p>}

            <InvoiceCard d={invoice} />

            <div className="confirm-actions">
              <button className="secondary-button" onClick={() => window.print()}><Printer size={16} /> Print / save invoice</button>
              <button className="primary-button" onClick={onClose}>Continue shopping <ArrowRight size={17} /></button>
            </div>
          </div>
        ) : step === "details" ? (
          <>
            <div className="modal-heading">
              <span className="eyebrow">Step 1 of 2</span>
              <h2>Your details</h2>
              <p>No account needed. Just the essentials to get your digital product.</p>
            </div>
            <div className="checkout-product">
              <img src={product.images[0]} alt="" />
              <div>
                <strong>{product.name}</strong>
                <span>{money(product.price)}</span>
              </div>
              <strong>{money(subtotal)}</strong>
            </div>
            {isDigital && <div className="checkout-digital-note"><Download size={15} /><span><strong>Instant digital delivery</strong> · secure download access opens after UPI payment.</span></div>}
            <form onSubmit={goToPayment}>
              <div className="field-grid">
                <label>Full name<input required value={name} onChange={(event) => setName(event.target.value)} placeholder="Your name" /></label>
                <label>Phone number<input required type="tel" inputMode="numeric" pattern="[0-9]{10}" maxLength={10} value={contact} onChange={(event) => setContact(event.target.value.replace(/\D/g, "").slice(0, 10))} placeholder="10-digit mobile number" /></label>
              </div>
              <label className="co-email-field">Email for download access<input type="email" value={email} onChange={(event) => setEmail(event.target.value.trim())} placeholder="you@example.com" /></label>
              <div className="order-total"><span>Subtotal</span><strong>{money(subtotal)}</strong></div>
              <button className="primary-button wide">Continue to payment <ArrowRight size={17} /></button>
            </form>
          </>
        ) : (
          <>
            <div className="modal-heading">
              <span className="eyebrow">Step 2 of 2</span>
              <h2>Review &amp; pay</h2>
              <p>Check your invoice, then pay securely with UPI.</p>
            </div>

            <InvoiceCard d={invoice} />

            <span className="field-label pay-label">Payment method</span>
            <div className="payment-options">
              {product.upiEnabled !== false && <button type="button" className={`payment-option upi-option ${payment === OrderInputPaymentMethod.UPI ? "selected" : ""}`} onClick={() => selectPayment(OrderInputPaymentMethod.UPI)}>
                <span className="payment-icon upi"><PayIcon brand="upi" size={24} /></span><span><strong>UPI payment</strong><small>Pay securely with any UPI app</small></span>{payment === OrderInputPaymentMethod.UPI && <Check size={17} className="payment-check" />}
              </button>}
            </div>

            <div className="pay-actions">
              <button type="button" className="secondary-button" onClick={() => { createOrder.reset(); setStep("details"); }} disabled={createOrder.isPending}><ChevronLeft size={16} /> Edit details</button>
              <button type="button" className="primary-button" onClick={placeOrder} disabled={createOrder.isPending}>{createOrder.isPending ? "Placing your order..." : `Place order · ${money(total)}`} <ArrowRight size={17} /></button>
            </div>
            {expiredNotice && <p className="form-error">Your payment window ended and the order was cancelled. Nothing was charged, please place the order again.</p>}
            {createOrder.isError && <p className="form-error">{((createOrder.error as { data?: { error?: string } } | null)?.data?.error) ?? "We couldn't place the order. Please check your details and try again."}</p>}
          </>
        )}
      </div>
    </div>
    {upiOpen && pendingUpi && !confirmed && (
      <UpiPaymentCard
        order={pendingUpi}
        onCancel={() => {
          const order = pendingUpi;
          setUpiOpen(false);
          setPendingUpi(null);
          clearPendingUpi();
          customFetch(`/api/orders/${order.id}/cancel`, {
            method: "POST",
            body: JSON.stringify({ transactionId: order.transactionId }),
          }).catch(() => { /* best effort; admin can still cancel to restock */ });
        }}
        endsAt={pendingEndsAt}
        onExpired={() => {
          setUpiOpen(false);
          setPendingUpi(null);
          clearPendingUpi();
          setExpiredNotice(true);
          notifyOrdersChanged();
        }}
        onPaid={(paidAt) => {
          clearPendingUpi();
          setUpiOpen(false);
          trackMetaPurchaseOnce(pendingUpi.id, { value: pendingUpi.total, contentIds: [pendingUpi.productId], contentName: pendingUpi.productName, numItems: pendingUpi.quantity });
          setConfirmed({ ...pendingUpi, status: isDigital ? "Delivered" : "Confirmed", paidAt });
          notifyOrdersChanged();
        }}
      />
    )}
    </>
  );
}

function ProductPage() {
  const { data: products, isLoading, isError } = useListProducts();
  const search = useSearch();
  const requestedProductId = new URLSearchParams(search).get("product")?.trim() || null;
  // Coming back from the UPI app can reload the page: reopen checkout if a payment is still in progress.
  const [isCheckoutOpen, setCheckoutOpen] = useState(() => !!loadPendingUpi());
  const trackEvent = useTrackAnalyticsEvent();
  const reviewData = useReviews();
  const buyButtonRef = useRef<HTMLDivElement>(null);
  const [showSticky, setShowSticky] = useState(false);
  const [showPreview, setShowPreview] = useState(false);
  const [selectedColor, setSelectedColor] = useState("");
  const [selectedSize, setSelectedSize] = useState("");
  const [selectedQuantity, setSelectedQuantity] = useState(1);
  const [variantError, setVariantError] = useState("");
  const product = requestedProductId
    ? products?.find((item) => item.id === requestedProductId)
    : products?.[0];
  const displayCurrency = useCurrencyDisplay();
  const displayMoney = (value: number) => formatDisplayCurrency(value, displayCurrency.currency, displayCurrency.rate);

  useEffect(() => {
    setSelectedColor(product?.colors?.[0] ?? "");
    setSelectedSize(product?.sizes?.[0] ?? "");
    setSelectedQuantity(1);
    setVariantError("");
    setShowPreview(false);
  }, [product?.id]);

  // When the visitor switches products, start the new product page from the top.
  const firstProductRender = useRef(true);
  useEffect(() => {
    if (!product?.id) return;
    if (firstProductRender.current) {
      firstProductRender.current = false;
      return;
    }
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, [product?.id]);

  useEffect(() => {
    const target = buyButtonRef.current;
    if (!target || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => setShowSticky(!entry.isIntersecting), { threshold: 0 });
    observer.observe(target);
    return () => observer.disconnect();
  }, [product?.id]);

  // Count one visit per viewed product. The store-wide visit total still goes up once per page view.
  const visitSentFor = useRef<string | null>(null);
  useEffect(() => {
    if (!product) return;
    if (visitSentFor.current === product.id) return;
    visitSentFor.current = product.id;
    trackEvent.mutate({ data: { type: "visit", productId: product.id } });
  }, [product?.id]);

  // Meta Pixel: product view + product-specific title / description / Open Graph tags.
  useEffect(() => {
    if (!product) return;
    const origin = window.location.origin;
    const firstImage = product.images?.[0] ?? "";
    const absoluteImage = firstImage
      ? (/^https?:\/\//i.test(firstImage) ? firstImage : `${origin}${firstImage.startsWith("/") ? "" : "/"}${firstImage}`)
      : `${origin}/brand/logo.png`;
    trackMeta("ViewContent", {
      content_ids: [product.id],
      content_name: product.name,
      content_category: product.category,
      content_type: "product",
      value: product.price,
      currency: "INR",
    });
    const canonicalUrl = storefrontUrl("/", `?product=${encodeURIComponent(product.id)}`);
    const inStock = product.productType === "digital" || product.stock > 0;
    setPageMeta({
      title: `${product.name} | BuyDo`,
      description: toMetaDescription(product.description || `Buy ${product.name} at BuyDo with secure UPI payment and instant delivery.`),
      image: absoluteImage,
      url: canonicalUrl,
      robots: "index, follow, max-image-preview:large",
      jsonLd: {
        "@context": "https://schema.org",
        "@type": "Product",
        name: product.name,
        description: product.description,
        image: [absoluteImage],
        category: product.category,
        brand: { "@type": "Brand", name: "BuyDo" },
        offers: {
          "@type": "Offer",
          url: canonicalUrl,
          priceCurrency: "INR",
          price: product.price,
          availability: inStock ? "https://schema.org/InStock" : "https://schema.org/OutOfStock",
          itemCondition: "https://schema.org/NewCondition",
          seller: { "@type": "Organization", name: "BuyDo", url: origin },
        },
      },
    });
  }, [product?.id]);

  if (isLoading) return <div className="sf-state" role="status"><div className="sf-spinner" /><span>Loading the store</span></div>;
  if (isError || !product) {
    const missingProductLink = !isError && !!requestedProductId;
    return (
      <div className="storefront sf">
        <AppHeader minimal />
        <div className="sf-state" role={isError ? "alert" : undefined}>
          <Package size={30} />
          <h2>{missingProductLink ? "This product isn't available" : "This product isn't available right now"}</h2>
          <p>{missingProductLink ? "The link may be old, or the product was removed from the store." : "We're updating the store. Please check back in a few minutes."}</p>
          {missingProductLink && (products?.length ?? 0) > 0 && <Link href="/" className="sf-state-link">Browse the store</Link>}
        </div>
      </div>
    );
  }

  const discountPercent = Math.round((1 - product.price / product.compareAtPrice) * 100);
  // With Buy 1 Get 1 every order needs two units, so a single unit left can't be sold.
  const isDigitalProduct = product.productType === "digital";
  const soldOut = isDigitalProduct ? false : product.stock < (product.bogoEnabled ? 2 : 1);
  const openCheckout = () => {
    if ((product.colors?.length && !selectedColor) || (product.sizes?.length && !selectedSize)) {
      setVariantError("Choose your options before continuing.");
      return;
    }
    trackEvent.mutate({ data: { type: "click", productId: product.id } });
    const checkoutValue = product.bundles?.find((bundle) => bundle.quantity === selectedQuantity)?.price ?? product.price * selectedQuantity;
    trackMeta("InitiateCheckout", {
      content_ids: [product.id],
      content_name: product.name,
      content_type: "product",
      contents: [{ id: product.id, quantity: selectedQuantity, item_price: Number((checkoutValue / selectedQuantity).toFixed(2)) }],
      num_items: selectedQuantity,
      value: checkoutValue,
      currency: "INR",
    });
    setCheckoutOpen(true);
  };
  const modes = payModes(product);
  const upiArrival = formatLongDate(getDeliveryDate(5));
  const codArrival = formatLongDate(getDeliveryDate(10));

  return (
    <div className="storefront sf">
      <div className="sf-topline">
        <span>{isDigitalProduct ? <><Download size={14} /> Instant digital delivery</> : <><Truck size={14} /> Free delivery on every order</>}</span>
        {!isDigitalProduct && <span><RotateCcw size={14} /> 7-day returns</span>}
      </div>
      <AppHeader />
      <main className="sf-main">
        <nav className="sf-crumbs" aria-label="Breadcrumb"><span>Home</span><ChevronRight size={13} /><span>{product.category}</span><ChevronRight size={13} /><strong>{product.name}</strong></nav>

        <div className="sf-product">
          <aside className="sf-product-intro" aria-label="Product summary">
            <span className="sf-kicker">{product.category}</span>
            <h1>{product.name}</h1>
            {reviewData.summary.count > 0 && (
              <a className="sf-rating" href="#ratings" aria-label={`Rated ${reviewData.summary.average} out of 5 from ${reviewData.summary.count} reviews`}>
                <span className="sf-stars"><Star size={13} fill="currentColor" /> {reviewData.summary.average.toFixed(1)}</span>
                <span>{reviewData.summary.count.toLocaleString("en-IN")} review{reviewData.summary.count === 1 ? "" : "s"}</span>
              </a>
            )}

            <div className="sf-price">
              <strong>{displayMoney(product.price)}</strong>
              <s>{displayMoney(product.compareAtPrice)}</s>
              {discountPercent > 0 && <span>{discountPercent}% off</span>}
            </div>
            <p className="sf-tax">Approximate local display price · orders and payments are charged in INR ({money(product.price)}).</p>
            {product.description && <p className="sf-product-description">{product.description}</p>}
          </aside>

          <ProductGallery product={product} onBuy={openCheckout} onPreview={() => setShowPreview(true)} />

          <section className="sf-buy" aria-label="Buy this product">
            {(product.colors?.length > 0 || product.sizes?.length > 0) && <div className={`sf-options${variantError ? " has-error" : ""}`}>
              {product.colors?.length > 0 && <fieldset><legend>Colour{selectedColor && ` · ${selectedColor}`}</legend><div className="sf-swatches">{product.colors.map((color, index) => <button key={color} type="button" className={selectedColor === color ? "selected" : ""} aria-label={`Select ${color}`} aria-pressed={selectedColor === color} onClick={() => { setSelectedColor(color); setVariantError(""); }} style={{ backgroundColor: ["#24221f", "#c89d73", "#a9b5b2", "#db885d"][index % 4], ...(product.colorImages?.[index] ? { backgroundImage: `url("${product.colorImages[index]}")` } : {}) }} />)}</div></fieldset>}
              {product.sizes?.length > 0 && <fieldset><legend>Size{selectedSize && ` · ${selectedSize}`}</legend><div className="sf-sizes">{product.sizes.map((size) => <button key={size} type="button" className={selectedSize === size ? "selected" : ""} aria-pressed={selectedSize === size} onClick={() => { setSelectedSize(size); setVariantError(""); }}>{size}</button>)}</div></fieldset>}
              {variantError && <p role="alert">{variantError}</p>}
            </div>}

            {!isDigitalProduct && (product.bundles?.length > 0 ? <div className="sf-bundle-list" aria-label="Choose a bundle">
              {!product.bundles.some((bundle) => bundle.quantity === 1) && <button type="button" className={selectedQuantity === 1 ? "selected" : ""} onClick={() => setSelectedQuantity(1)}><span className="sf-bundle-radio" /><span className="sf-bundle-info"><strong>Single item</strong><small>1 item · regular price</small></span><b>{displayMoney(product.price)}</b></button>}
              {product.bundles.map((bundle, index) => <button key={`${bundle.quantity}-${index}`} type="button" className={selectedQuantity === bundle.quantity ? "selected" : ""} disabled={bundle.quantity > (product.bogoEnabled ? Math.floor(product.stock / 2) : product.stock)} onClick={() => setSelectedQuantity(bundle.quantity)}>
                <span className="sf-bundle-radio" /><span className="sf-bundle-info"><strong>{bundle.label || `${bundle.quantity} pieces`}{bundle.badge && <small>{bundle.badge}</small>}</strong><small>{bundle.quantity} item{bundle.quantity === 1 ? "" : "s"} · save {Math.max(0, Math.round((1 - bundle.price / (product.price * bundle.quantity)) * 100))}%</small></span><b>{displayMoney(bundle.price)}</b>
              </button>)}
            </div> : <div className="sf-quantity"><span>Quantity</span><div><button type="button" aria-label="Decrease quantity" onClick={() => setSelectedQuantity((quantity) => Math.max(1, quantity - 1))}>−</button><strong>{selectedQuantity}</strong><button type="button" aria-label="Increase quantity" onClick={() => setSelectedQuantity((quantity) => Math.min(product.bogoEnabled ? Math.floor(product.stock / 2) : product.stock, quantity + 1))}>+</button></div><b>{displayMoney(product.price * selectedQuantity)}</b></div>)}

            <div className="sf-offers">
              <h2>Offers</h2>
              <ul>
                {isDigitalProduct && <li><Download size={16} /><span><strong>Instant download</strong> after payment</span></li>}
                {isDigitalProduct && <li><ShieldCheck size={16} /><span><strong>Secure UPI payment</strong></span></li>}
                {isDigitalProduct && <li><RotateCcw size={16} /><span><strong>Lifetime access</strong> to your purchases</span></li>}
              </ul>
            </div>

            <ul className="sf-points">
              {product.highlights.map((highlight) => <li key={highlight}><Check size={16} />{highlight}</li>)}
            </ul>

            {isDigitalProduct ? (
              <div className="sf-ship digital"><Download size={18} /><div><strong>Available immediately after payment</strong><span>Secure download link in My Orders</span></div></div>
            ) : (<div className="sf-ship">
              <Truck size={18} />
              <div>
                {modes.both ? (
                  <><strong>Delivery by {upiArrival} with UPI</strong><span>or by {codArrival} with cash on delivery</span></>
                ) : modes.upi ? (
                  <><strong>Delivery by {upiArrival}</strong><span>Pay by UPI</span></>
                ) : (
                  <><strong>Delivery by {codArrival}</strong><span>Cash on delivery</span></>
                )}
              </div>
            </div>)}

            {!isDigitalProduct && <p className={`sf-stock ${product.stock <= 10 ? "low" : ""}`}>
              {soldOut ? "Out of stock" : product.stock <= 10 ? `Only ${product.stock} left in stock` : "In stock"}
            </p>}

            {product.bogoEnabled && !soldOut && <BogoBadge className="sf-bogo-strip" />}
            <div className="sf-cta-wrap" ref={buyButtonRef}>
              {product.bogoEnabled && !soldOut && <BogoSticker className="sf-cta-sticker" />}
              <button className="sf-cta" onClick={openCheckout} disabled={soldOut}>{soldOut ? "Out of stock" : "Buy now"}</button>
            </div>
            <p className="sf-cta-note"><LockKeyhole size={13} /> {isDigitalProduct ? "Pay securely with UPI." : modes.both ? "Pay by UPI or cash on delivery." : modes.upi ? "Pay by UPI." : "Pay with cash on delivery."} No account needed.</p>

          </section>
        </div>


        <ReviewsSection data={reviewData} />

        <section className="sf-section" id="details">
          <h2>About this product</h2>
          <div className="sf-about">
            <p>{product.description}</p>
            <dl className="sf-table">
              <div><dt>Category</dt><dd>{product.category}</dd></div>
              <div><dt>Payment</dt><dd>{isDigitalProduct ? "UPI only" : modes.label}</dd></div>
              <div><dt>Delivery</dt><dd>{isDigitalProduct ? "Instant digital download after payment" : modes.both ? "About 5 days with UPI, about 10 days with cash on delivery" : modes.upi ? "About 5 days" : "About 10 days"}</dd></div>
              <div><dt>Access</dt><dd>{isDigitalProduct ? "Lifetime access via My Orders" : "7 days after delivery"}</dd></div>
            </dl>
          </div>
        </section>

        <section className="sf-section" id="delivery">
          <div className="sf-faq-layout">
            <div><span className="sf-kicker">HERE TO HELP</span><h2>Frequently asked questions</h2></div>
            <div className="sf-faq">
            <details open>
              <summary>How do I access my digital purchase?<ChevronRight size={16} /></summary>
              <p>After successful UPI payment, your digital product will be available instantly in the "My Orders" section. You can download it anytime from any device where you placed the order.</p>
            </details>
            <details>
              <summary>What payment methods are accepted?<ChevronRight size={16} /></summary>
              <p>We accept UPI payments via any UPI app (PhonePe, Google Pay, Paytm, BHIM, etc.). Payment is secure and processed instantly.</p>
            </details>
            <details>
              <summary>Can I get a refund for digital products?<ChevronRight size={16} /></summary>
              <p>Since digital products are delivered instantly and cannot be returned, refunds are generally not available. However, if there's a technical issue with the download, please contact support.</p>
            </details>
            <details>
              <summary>Do I need to create an account?<ChevronRight size={16} /></summary>
              <p>No account needed. Just provide your name and phone number during checkout. Your purchases are linked to your device and phone number.</p>
            </details>
            </div>
          </div>
        </section>

        {products && products.length > 1 && (
          <section className="sf-section sf-more" id="more-products">
            <div className="sf-more-head">
              <div>
                <span className="sf-kicker">KEEP EXPLORING</span>
                <h2>More products</h2>
              </div>
              <span className="sf-more-count">{products.length} products in the store</span>
            </div>
            <div className="sf-more-cards">
              {products.filter((item) => item.id !== product.id).map((item) => {
                const itemDiscount = item.compareAtPrice > item.price ? Math.round((1 - item.price / item.compareAtPrice) * 100) : 0;
                return (
                  <Link key={item.id} href={`/?product=${encodeURIComponent(item.id)}`} className="sf-more-card">
                    <span className="sf-more-media">
                      <img src={item.images[0]} alt={item.name} loading="lazy" />
                      {itemDiscount > 0 && <span className="sf-more-off">{itemDiscount}% off</span>}
                    </span>
                    <span className="sf-more-info">
                      <small>{item.category}</small>
                      <strong>{item.name}</strong>
                      <span className="sf-more-price">
                        <b>{displayMoney(item.price)}</b>
                        {item.compareAtPrice > item.price && <s>{displayMoney(item.compareAtPrice)}</s>}
                      </span>
                    </span>
                  </Link>
                );
              })}
            </div>
          </section>
        )}
      </main>

      <StoreFooter />

      {showSticky && <div className="sf-sticky">
        <div><small>Approx. · billed in INR</small><strong>{displayMoney(product.price)}</strong></div>
        <div className="sf-cta-wrap">
          {product.bogoEnabled && !soldOut && <BogoSticker className="sf-cta-sticker" />}
          <button className="sf-cta" onClick={openCheckout} disabled={soldOut}>{soldOut ? "Out of stock" : "Buy now"}</button>
        </div>
      </div>}
      {showPreview && isDigitalProduct && (
        <DigitalPreviewModal
          product={product}
          onClose={() => setShowPreview(false)}
          onBuy={() => { setShowPreview(false); openCheckout(); }}
        />
      )}
      {isCheckoutOpen && <PurchaseModal product={product} initialQuantity={selectedQuantity} selectedColor={selectedColor || undefined} selectedSize={selectedSize || undefined} onClose={() => setCheckoutOpen(false)} />}
    </div>
  );
}

function StatCard({ label, value, icon: Icon, trend, tone }: { label: string; value: string; icon: typeof Eye; trend: string; tone: string }) {
  return <div className="stat-card"><div className={`stat-icon ${tone}`}><Icon size={18} /></div><span>{label}</span><strong>{value}</strong><small className="stat-trend"><ArrowRight size={12} /> {trend}</small></div>;
}

function ProductEditor({ product, onClose }: { product?: Product; onClose: () => void }) {
  const queryClient = useQueryClient();
  const createProduct = useCreateProduct();
  const updateProduct = useUpdateProduct();
  const [form, setForm] = useState<ProductInput>({
    name: product?.name ?? "",
    category: product?.category ?? "General",
    description: product?.description ?? "",
    price: product?.price ?? 999,
    compareAtPrice: product?.compareAtPrice ?? 1499,
    rating: product?.rating ?? 4.5,
    reviewCount: product?.reviewCount ?? 0,
    stock: product?.stock ?? 20,
    images: product?.images ?? ["https://images.unsplash.com/photo-1523275335684-37898b6baf30?auto=format&fit=crop&w=1200&q=85"],
    highlights: product?.highlights ?? ["Thoughtful everyday design", "Fast delivery", "7-day easy returns"],
  });
  const saving = createProduct.isPending || updateProduct.isPending;
  const updateField = <K extends keyof ProductInput>(key: K, value: ProductInput[K]) => setForm((current) => ({ ...current, [key]: value }));
  const updateImage = (index: number, value: string) => {
    setForm((current) => ({
      ...current,
      images: current.images.map((image, imageIndex) => imageIndex === index ? value : image),
    }));
  };
  const addImage = () => setForm((current) => ({ ...current, images: [...current.images, ""] }));
  const removeImage = (index: number) => setForm((current) => ({
    ...current,
    images: current.images.length > 1 ? current.images.filter((_, imageIndex) => imageIndex !== index) : current.images,
  }));
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const payload: ProductUpdate = { ...form, images: form.images.filter((image) => image.trim().length > 0) };
    const options = { onSuccess: () => { queryClient.invalidateQueries({ queryKey: getListProductsQueryKey() }); onClose(); } };
    if (product) updateProduct.mutate({ productId: product.id, data: payload }, options);
    else createProduct.mutate({ data: { ...form, images: form.images.filter((image) => image.trim().length > 0) } }, options);
  };
  return (
    <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div className="editor-modal">
        <button className="modal-close" onClick={onClose} aria-label="Close editor"><X size={18} /></button>
        <span className="eyebrow">{product ? "Edit listing" : "New listing"}</span>
        <h2>{product ? "Tune your product." : "Add a new product."}</h2>
        <form onSubmit={submit}>
          <div className="field-grid">
            <label>Product name<input required value={form.name} onChange={(event) => updateField("name", event.target.value)} /></label>
            <label>Category<input required value={form.category} onChange={(event) => updateField("category", event.target.value)} /></label>
            <label>Price<input required type="number" min="0" value={form.price} onChange={(event) => updateField("price", Number(event.target.value))} /></label>
            <label>Compare at<input required type="number" min="0" value={form.compareAtPrice} onChange={(event) => updateField("compareAtPrice", Number(event.target.value))} /></label>
          </div>
          <label>Description<textarea required value={form.description} onChange={(event) => updateField("description", event.target.value)} /></label>
          <div className="field-grid">
            <label>Stock<input required type="number" min="0" value={form.stock} onChange={(event) => updateField("stock", Number(event.target.value))} /></label>
            <label>Rating<input required type="number" min="0" max="5" step="0.1" value={form.rating} onChange={(event) => updateField("rating", Number(event.target.value))} /></label>
          </div>
          <div className="images-editor">
            <div className="images-editor-heading">
              <div><span className="field-label">Product media</span><small>Add multiple image URLs or GIF URLs. The first item is the main gallery image.</small></div>
              <button type="button" className="secondary-button compact" onClick={addImage}><ImagePlus size={15} /> Add image</button>
            </div>
            {form.images.map((image, index) => (
              <div className="image-editor-row" key={`${index}-${image}`}>
                <span className="image-index">{String(index + 1).padStart(2, "0")}</span>
                <input required={index === 0} value={image} onChange={(event) => updateImage(index, event.target.value)} placeholder="https://.../product-image.jpg or .gif" />
                {image && <img src={image} alt="" />}
                <button type="button" className="image-remove" onClick={() => removeImage(index)} disabled={form.images.length === 1} aria-label={`Remove image ${index + 1}`}><Trash2 size={15} /></button>
              </div>
            ))}
          </div>
          <div className="editor-actions">
            <button type="button" className="secondary-button" onClick={onClose}>Cancel</button>
            <button className="primary-button" disabled={saving}>{saving ? "Saving..." : "Save listing"} <Check size={16} /></button>
          </div>
        </form>
      </div>
    </div>
  );
}

function AdminDashboard() {
  const [session, setSession] = useState<"loading" | "signed-out" | "signed-in">("loading");

  useEffect(() => {
    fetch("/api/admin/session", { credentials: "same-origin" })
      .then((response) => response.json() as Promise<{ authenticated?: boolean }>)
      .then((result) => setSession(result.authenticated ? "signed-in" : "signed-out"))
      .catch(() => setSession("signed-out"));
  }, []);

  if (session === "loading") return <div className="page-loader"><div className="loader-orb" /><span>Loading secure workspace...</span></div>;
  if (session === "signed-out") return <AdminAuthScreen onLogin={() => setSession("signed-in")} />;
  return <AdminWorkspace onLogout={() => setSession("signed-out")} />;
}

function AdminWorkspace({ onLogout }: { onLogout: () => void }) {
  const [, navigate] = useLocation();
  const [activeTab, setActiveTab] = useState<"overview" | "products" | "orders">("overview");
  const [editor, setEditor] = useState<Product | "new" | null>(null);
  const [mobileNav, setMobileNav] = useState(false);
  const queryClient = useQueryClient();
  const { data: products = [], isLoading: productsLoading } = useListProducts();
  const { data: orders = [], isLoading: ordersLoading } = useListOrders({ query: { queryKey: getListOrdersQueryKey() } });
  const { data: analytics } = useGetAnalyticsSummary({ query: { queryKey: getGetAnalyticsSummaryQueryKey() } });
  const updateOrder = useUpdateOrder();
  const deleteProduct = useDeleteProduct();

  const summary: AnalyticsSummary = analytics ?? { visits: 0, productClicks: 0, orders: 0, revenue: 0, conversionRate: 0, daily: [] };
  const nav = (tab: "overview" | "products" | "orders") => { setActiveTab(tab); setMobileNav(false); };
  const removeProduct = (product: Product) => {
    if (window.confirm(`Remove ${product.name} from the storefront?`)) {
      deleteProduct.mutate({ productId: product.id }, { onSuccess: () => queryClient.invalidateQueries({ queryKey: getListProductsQueryKey() }) });
    }
  };
  return <div className="admin-shell">
    <aside className={`admin-sidebar ${mobileNav ? "open" : ""}`}>
      <div className="sidebar-brand"><span className="sidebar-logo"><img src={`${import.meta.env.BASE_URL}brand/mark.png`} alt="" /></span><span>BuyDo<span className="brand-dot">.</span></span><button className="icon-button sidebar-close" onClick={() => setMobileNav(false)}><X size={18} /></button></div>
      <div className="workspace-pill"><span className="online-dot" /> Live workspace <ChevronRight size={14} /></div>
      <span className="sidebar-label">Operate</span>
      <nav className="admin-nav"><button className={activeTab === "overview" ? "active" : ""} onClick={() => nav("overview")}><LayoutDashboard size={17} /> Overview</button><button className={activeTab === "products" ? "active" : ""} onClick={() => nav("products")}><Tag size={17} /> Products <span>{products.length}</span></button><button className={activeTab === "orders" ? "active" : ""} onClick={() => nav("orders")}><ShoppingBag size={17} /> Orders <span>{orders.filter((order) => order.status === "Processing").length || ""}</span></button></nav>
      <span className="sidebar-label">Shortcuts</span>
      <button className="sidebar-shortcut" onClick={() => setEditor("new")}><Plus size={16} /> Add product</button>
      <div className="sidebar-bottom"><div className="operator-card"><span className="operator-avatar">AD</span><div><strong>Admin operator</strong><small>Full access</small></div><button onClick={async () => { await fetch("/api/admin/logout", { method: "POST", credentials: "same-origin" }); queryClient.clear(); onLogout(); }} aria-label="Sign out"><LockKeyhole size={14} /></button></div><button className="back-store" onClick={() => navigate("/")}><ArrowRight size={15} /> View storefront</button></div>
    </aside>
    <main className="admin-main">
      <header className="admin-topbar"><button className="icon-button admin-menu" onClick={() => setMobileNav(true)}><Menu size={20} /></button><div><span className="eyebrow">Sunday, Sep 20, 2026</span><h1>{activeTab === "overview" ? "Good morning, operator." : activeTab === "products" ? "Product catalog" : "Order operations"}</h1></div><div className="admin-top-actions"><button className="icon-button" onClick={() => { queryClient.invalidateQueries({ queryKey: getGetAnalyticsSummaryQueryKey() }); queryClient.invalidateQueries({ queryKey: getListOrdersQueryKey() }); }}><RefreshCcw size={17} /></button><span className="live-chip"><span className="online-dot" /> Live</span></div></header>
      {activeTab === "overview" && <div className="dashboard-content"><div className="stats-grid"><StatCard label="Store visits" value={summary.visits.toLocaleString("en-IN")} icon={Users} trend={getTrendText(summary.daily, "visits")} tone="purple" /><StatCard label="Product clicks" value={summary.productClicks.toLocaleString("en-IN")} icon={Eye} trend={getTrendText(summary.daily, "clicks")} tone="blue" /><StatCard label="Orders placed" value={summary.orders.toLocaleString("en-IN")} icon={ShoppingBag} trend={getTrendText(summary.daily, "orders")} tone="orange" /><StatCard label="Gross revenue" value={money(summary.revenue)} icon={BarChart3} trend={summary.daily.length ? "Updated from live data" : "No orders yet"} tone="green" /></div><div className="dashboard-grid"><section className="panel analytics-panel"><div className="panel-heading"><div><span className="eyebrow">Performance pulse</span><h2>Traffic is converting.</h2></div><span className="conversion-badge"><Sparkles size={13} /> {summary.conversionRate}% conversion</span></div><div className="chart"><div className="chart-y"><span>2k</span><span>1k</span><span>0</span></div><div className="chart-area">{(summary.daily.length ? summary.daily : [{ label: "Mon", visits: 0, clicks: 0, orders: 0 }]).map((day) => <div className="chart-col" key={day.label}><div className="bar-track"><span className="bar visits" style={{ height: `${Math.min(100, (day.visits / 2200) * 100)}%` }} /><span className="bar clicks" style={{ height: `${Math.min(100, (day.clicks / 1000) * 100)}%` }} /></div><small>{day.label}</small></div>)}</div></div><div className="chart-legend"><span><i className="legend-dot purple" /> Visits</span><span><i className="legend-dot blue" /> Product clicks</span></div></section><section className="panel activity-panel"><div className="panel-heading"><div><span className="eyebrow">Recent movement</span><h2>Latest orders</h2></div><button className="text-button" onClick={() => setActiveTab("orders")}>See all <ArrowRight size={14} /></button></div>{ordersLoading ? <div className="skeleton-lines" /> : orders.slice(0, 4).map((order) => <div className="activity-row" key={order.id}><span className="activity-avatar">{order.customerName.split(" ").map((part) => part[0]).join("").slice(0, 2)}</span><div><strong>{order.customerName}</strong><small>{order.productName} · {formatDate(order.createdAt)}</small></div><div className="activity-total"><strong>{money(order.total)}</strong><span className={`status ${order.status.toLowerCase()}`}>{order.status}</span></div></div>)}</section></div><section className="panel attention-panel"><div className="attention-icon"><Clock3 size={19} /></div><div><strong>{orders.filter((order) => order.status === "Processing").length || 0} orders need attention</strong><span>Keep fulfilment moving so customers receive the promised delivery.</span></div><button className="secondary-button" onClick={() => setActiveTab("orders")}>Review orders <ArrowRight size={15} /></button></section></div>}
       {activeTab === "products" && <div className="dashboard-content"><div className="page-toolbar"><div><p className="section-intro">Keep the storefront fresh and make every listing count.</p></div><button className="primary-button" onClick={() => setEditor("new")}><Plus size={17} /> Add product</button></div><section className="panel table-panel"><div className="table-heading"><div className="search-box"><Search size={16} /><input placeholder="Search products" /></div><span>{products.length} live listing{products.length === 1 ? "" : "s"}</span></div><div className="product-table">{productsLoading ? <div className="skeleton-lines large" /> : products.map((product) => <div className="product-row" key={product.id}><div className="product-media-cell"><img src={product.images[0]} alt="" /><span>{product.images.length} media</span></div><div className="product-cell-main"><strong>{product.name}</strong><span>{product.category}</span></div><div className="product-cell"><span className="cell-label">Price</span><strong>{money(product.price)}</strong></div><div className="product-cell"><span className="cell-label">Stock</span><strong className={product.stock < 10 ? "low-stock" : ""}>{product.stock} units</strong></div><div className="product-cell"><span className="cell-label">Rating</span><strong><Star size={13} fill="currentColor" /> {product.rating}</strong></div><div className="row-actions"><button onClick={() => setEditor(product)} aria-label={`Edit ${product.name}`}><Pencil size={15} /></button><button onClick={() => removeProduct(product)} aria-label={`Delete ${product.name}`}><Trash2 size={15} /></button></div></div>)}</div></section></div>}
      {activeTab === "orders" && <div className="dashboard-content"><div className="page-toolbar"><div><p className="section-intro">Track every order from confirmation to doorstep.</p></div><span className="orders-count"><ShoppingBag size={16} /> {orders.length} recent orders</span></div><section className="panel table-panel"><div className="table-heading"><div><span className="eyebrow">All orders</span><h2>Fulfilment queue</h2></div><div className="filter-chip">All statuses <ChevronRight size={14} /></div></div><div className="orders-table">{ordersLoading ? <div className="skeleton-lines large" /> : orders.map((order) => <div className="order-row" key={order.id}><div className="order-id"><strong>#{order.id}</strong><span>{formatDate(order.createdAt)}</span></div><div className="order-customer"><span className="activity-avatar">{order.customerName.slice(0, 2).toUpperCase()}</span><div><strong>{order.customerName}</strong><span>{order.customerContact}</span></div></div><div className="order-product"><strong>{order.productName}</strong><span>Qty {order.quantity} · {order.paymentMethod}</span></div><div className="order-total-cell"><strong>{money(order.total)}</strong><span>Delivery {formatDate(order.deliveryDate)}</span></div><select value={order.status} onChange={(event) => updateOrder.mutate({ orderId: order.id, data: { status: event.target.value as OrderStatus } }, { onSuccess: () => queryClient.invalidateQueries({ queryKey: getListOrdersQueryKey() }) })} className={`status-select ${order.status.toLowerCase()}`}><option value="Processing">Processing</option><option value="Confirmed">Confirmed</option><option value="Shipped">Shipped</option><option value="Delivered">Delivered</option><option value="Cancelled">Cancelled</option></select></div>)}</div></section></div>}
    </main>
    {editor && <ProductEditor product={editor === "new" ? undefined : editor} onClose={() => setEditor(null)} />}
  </div>;
}

function AdminAuthScreen({ onLogin }: { onLogin: () => void }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setPending(true);
    setError("");
    try {
      const response = await fetch("/api/admin/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ username, password }),
      });
      if (!response.ok) {
        const result = await response.json().catch(() => ({})) as { error?: string };
        throw new Error(result.error ?? "Unable to sign in");
      }
      onLogin();
    } catch (loginError) {
      setError(loginError instanceof Error ? loginError.message : "Unable to sign in");
    } finally {
      setPending(false);
    }
  };

  return <div className="admin-auth-screen"><div className="auth-heading"><img className="auth-logo" src={`${import.meta.env.BASE_URL}brand/logo.png`} alt="BuyDo" /><span className="eyebrow">Restricted workspace</span><h1>Operator sign in</h1><p>Use your admin username and password to manage the storefront, orders, and customer signals.</p><form onSubmit={submit} className="admin-login-form"><label>Username<input required autoComplete="username" value={username} onChange={(event) => setUsername(event.target.value)} placeholder="Admin username" /></label><label>Password<input required type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Admin password" /></label>{error && <span className="form-error">{error}</span>}<button className="primary-button wide" disabled={pending}>{pending ? "Signing in..." : "Sign in"} <ArrowRight size={17} /></button></form><span className="login-foot"><ShieldCheck size={14} /> Protected by BuyDo admin security</span></div></div>;
}

const SUPPORT_EMAIL = ((import.meta.env.VITE_SUPPORT_EMAIL as string | undefined) ?? "").trim() || "nikhilchaudharyoffical@gmail.com";

function LegalLayout({ title, kicker, children }: { title: string; kicker: string; children: ReactNode }) {
  const [, navigate] = useLocation();
  useEffect(() => {
    setPageMeta({
      title: `${title} | BuyDo`,
      description: `${title} for BuyDo — UPI payments, instant digital delivery, privacy and customer support.`,
      image: `${window.location.origin}/og-image.jpg`,
      url: storefrontUrl(window.location.pathname),
      robots: "index, follow",
    });
    window.scrollTo({ top: 0 });
  }, [title]);
  return (
    <div className="storefront sf">
      <AppHeader minimal />
      <main className="sf-main sf-legal">
        <nav className="sf-crumbs" aria-label="Breadcrumb">
          <button type="button" className="sf-crumb-link" onClick={() => navigate("/")}>Home</button>
          <ChevronRight size={13} />
          <strong>{title}</strong>
        </nav>
        <span className="sf-kicker">{kicker}</span>
        <h1>{title}</h1>
        <p className="sf-legal-updated">Last updated: 21 December 2026</p>
        <div className="sf-legal-body">{children}</div>
        <p className="sf-legal-contact">Questions, requests or complaints? Email <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>.</p>
      </main>
      <StoreFooter />
    </div>
  );
}

function PrivacyPolicyPage() {
  return (
    <LegalLayout title="Privacy Policy" kicker="Your data, explained">
      <p>BuyDo (&quot;we&quot;, &quot;us&quot;, &quot;our&quot;) runs this online store and delivers digital and physical products across India. This policy explains what information we collect when you visit or order from our store, how we use it, and the choices you have.</p>

      <h2>1. Information we collect</h2>
      <ul>
        <li><strong>Order details:</strong> your name, phone number, delivery address (for physical products), email address (only when needed for digital delivery or if you choose to provide it), the product you ordered, quantity and order amount.</li>
        <li><strong>Payment information:</strong> payments are made through UPI apps and your bank. We receive the UPI reference and confirmation status of the payment. We do not collect or store your UPI PIN, card number, CVV or bank credentials.</li>
        <li><strong>Device identifier:</strong> a random identifier is stored in your browser so you can view your orders and downloads under &quot;My Orders&quot; without creating an account. Only a hashed form of this identifier is stored on our server.</li>
        <li><strong>Usage and advertising data:</strong> pages you view, buttons you click, and technical data such as IP address, browser user agent, and Meta browser cookies (<code>_fbp</code>, <code>_fbc</code>) when you arrive from or interact with our Meta ads.</li>
        <li><strong>Support messages:</strong> anything you send us when you contact us for help.</li>
      </ul>

      <h2>2. How we use your information</h2>
      <ul>
        <li>To create, confirm, pack, deliver and support your orders, including providing digital downloads and processing returns or refunds.</li>
        <li>To prevent fraud, verify payments and keep our store secure.</li>
        <li>To understand how our store is used through aggregated, first-party visit and order statistics.</li>
        <li>To measure and improve our advertising on Meta platforms (Facebook and Instagram) and show relevant ads to people who may be interested in our products.</li>
        <li>To comply with applicable Indian laws, including tax and consumer protection requirements.</li>
      </ul>

      <h2>3. Meta Pixel and Conversions API</h2>
      <p>We use the Meta Pixel and the Meta Conversions API to measure the results of our ads and improve them. When you visit the store or complete an order, we and Meta may receive event data such as page views, product views, checkout starts and purchases, together with the order value and currency (INR).</p>
      <p>For server-side measurement, we send Meta the order details together with identifiers that are hashed with SHA-256 before sending (phone number, email address if provided, and name), plus browser cookie identifiers, IP address and user agent. Meta uses this data to match events to ad interactions and to report aggregated conversion statistics. We do not send your UPI PIN, bank details or any sensitive financial information to Meta.</p>
      <p>You can control personalised advertising through your Meta ad settings at <a href="https://www.facebook.com/adpreferences" target="_blank" rel="noreferrer noopener">facebook.com/adpreferences</a> and learn more at <a href="https://www.facebook.com/privacy/policy" target="_blank" rel="noreferrer noopener">Meta&apos;s Privacy Policy</a>. You can also block cookies in your browser; essential checkout features may still work, but ad measurement may be affected.</p>

      <h2>4. Cookies and local storage</h2>
      <p>We use browser local storage for essential store functions (your device identifier, saved checkout progress and completed-purchase flags). Meta may set its own cookies when the Pixel loads. We do not use third-party advertising networks other than Meta.</p>

      <h2>5. Sharing and service providers</h2>
      <p>We share information only with providers that help us run the store: our hosting and backend infrastructure providers (Vercel, Render, our database and file-storage provider), Meta Platforms for advertising measurement, and UPI/banking partners for payment confirmation. We may also disclose information if required by law or to protect our rights. We do not sell your personal information.</p>

      <h2>6. Retention and security</h2>
      <p>Order records are kept as long as needed to fulfil orders, handle returns and meet legal obligations. We use reasonable technical and organisational safeguards, including encrypted connections and hashed identifiers. No method of transmission or storage is completely secure, so please keep your device and browser safe.</p>

      <h2>7. Your rights</h2>
      <p>You can ask us to access, correct or delete your personal information, or to stop using it for advertising measurement, by emailing us at the address below. We will respond within a reasonable time and may need to verify your request before acting on it. You may also have rights under applicable Indian data protection law.</p>

      <h2>8. Children</h2>
      <p>Our store is not directed to children under 13, and we do not knowingly collect personal information from children. If you believe a child has provided us information, please contact us so we can remove it.</p>

      <h2>9. Changes to this policy</h2>
      <p>We may update this policy from time to time. The updated version will be posted on this page with a new &quot;Last updated&quot; date.</p>
    </LegalLayout>
  );
}

function TermsPage() {
  return (
    <LegalLayout title="Terms, Refunds & Contact" kicker="The simple rules of buying from BuyDo">
      <h2>1. About BuyDo</h2>
      <p>BuyDo is an Indian online store selling digital products and physical products. By placing an order on this website you agree to these terms. You must be at least 18 years old, or have permission from a parent or guardian, to place an order.</p>

      <h2>2. Orders and pricing</h2>
      <p>All orders and payments are processed in Indian Rupees (INR). Prices shown in other currencies are approximate display conversions; your bank or UPI app may apply its own exchange rate. We try to display accurate prices, stock and product details, and we may cancel an order if a product is unavailable or a pricing error is obvious. You will not be charged for a cancelled order.</p>

      <h2>3. Payment</h2>
      <p>Payments are accepted by UPI only. An order is confirmed once we receive and verify the payment. Each UPI order carries a unique payment reference and a limited payment window; unpaid orders are cancelled automatically. If money is received for an order that was cancelled or cannot be matched, we will contact you or refund it.</p>

      <h2>4. Digital products and downloads</h2>
      <p>Digital products are delivered instantly after payment is confirmed and can be downloaded from &quot;My Orders&quot; on the device used to place the order. Access is for your personal use and may be subject to a download limit. You agree not to copy, resell, share or redistribute digital files without our written permission.</p>
      <p>Because digital products are delivered immediately and cannot be returned, all sales of digital products are final and refunds are not available, except where there is a technical problem that prevents you from downloading a file you paid for and we cannot fix it. In that case, contact us within 7 days of purchase.</p>

      <h2>5. Physical products, delivery and returns</h2>
      <p>Delivery estimates are shown on each product page and at checkout: usually about 5 days after UPI payment and about 10 days for cash on delivery. These are estimates, not guarantees. Physical products can be returned within 7 days of delivery if they are unused, undamaged and in their original condition. To start a return, contact us with your order number. Refunds for approved returns are sent to the UPI ID you provide. Return shipping may be your responsibility unless the product arrived damaged or incorrect.</p>

      <h2>6. Cancellations</h2>
      <p>You can cancel an unpaid order from &quot;My Orders&quot; or by contacting us. Once a digital product has been delivered, or a physical order has been shipped, it cannot be cancelled.</p>

      <h2>7. Acceptable use</h2>
      <p>You agree not to misuse the store, attempt to interfere with its security or payment verification, place fraudulent orders, or use the store for any unlawful purpose.</p>

      <h2>8. Limitation of liability</h2>
      <p>We work hard to keep the store available and accurate, but we do not guarantee uninterrupted or error-free access. To the extent permitted by law, our total liability for any order is limited to the amount you paid for that order. Nothing in these terms limits rights you have under Indian consumer protection law.</p>

      <h2>9. Governing law</h2>
      <p>These terms are governed by the laws of India, and disputes are subject to the jurisdiction of the courts where the business operates.</p>

      <h2>10. Contact us</h2>
      <p>For order help, returns, refunds, privacy requests or any complaint, email us at <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>. We aim to respond within 2 business days. Please include your order number so we can help faster.</p>
    </LegalLayout>
  );
}

function Router() {
  return <ErrorBoundary><Switch><Route path="/" component={ProductPage} /><Route path="/privacy" component={PrivacyPolicyPage} /><Route path="/terms" component={TermsPage} /><Route path="/admin" component={BuyDoAdmin} /><Route component={NotFound} /></Switch></ErrorBoundary>;
}

export default function App() {
  useEffect(() => {
    // Meta Pixel loads on storefront pages only, never in the admin dashboard.
    if (window.location.pathname.startsWith("/admin")) {
      setRobotsMeta("noindex, nofollow");
    } else {
      initMetaPixel();
    }
    const ping = () => {
      void fetch("/api/healthz", { cache: "no-store" }).catch(() => undefined);
    };

    ping();
    const interval = window.setInterval(ping, 60_000);
    return () => window.clearInterval(interval);
  }, []);

  return <QueryClientProvider client={queryClient}><TooltipProvider><CurrencyProvider><WouterRouter base={basePath}><Router /></WouterRouter></CurrencyProvider><Toaster /></TooltipProvider></QueryClientProvider>;
}
