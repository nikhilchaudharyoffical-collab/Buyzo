import { useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  BarChart3,
  Boxes,
  CalendarDays,
  Camera,
  Check,
  ChevronDown,
  ChevronUp,
  CircleDollarSign,
  Copy,
  Clock3,
  Database,
  Download,
  Eye,
  ImagePlus,
  KeyRound,
  LogOut,
  Mail,
  Package,
  Plus,
  Receipt,
  RefreshCw,
  MessageSquareText,
  RotateCcw,
  Search,
  ShoppingBag,
  Trash2,
  Users,
  Wallet,
  X,
} from "lucide-react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { toDataURL as qrToDataURL } from "qrcode";
import type { Order, OrderStatus, Product, ProductInput } from "@workspace/api-client-react";
import { OrderReceipt } from "./OrderReceipt";
import { ReturnsView, countReturnWork } from "./ReturnsView";
import { ReviewsView, type AdminReview } from "./ReviewsView";
import { FreshStart } from "./FreshStart";
import { InstagramPanel } from "./InstagramPanel";
import "./AdminApp.css";

type Kpis = {
  revenue: number;
  orders: number;
  units: number;
  aov: number;
  visits: number;
  clicks: number;
  conversion: number;
  clickRate: number;
  cancelRate: number;
  customers: number;
  newCustomers: number;
  repeatRate: number;
};

type Analytics = {
  days: number;
  generatedAt: string;
  today: { revenue: number; orders: number; visits: number; clicks: number; buyers: number; cod: number; upi: number };
  kpis: Kpis;
  previous: Kpis;
  series: { date: string; label: string; visits: number; clicks: number; orders: number; revenue: number }[];
  byStatus: { name: string; count: number }[];
  byPayment: { name: string; count: number; revenue: number }[];
  topProducts: { productId: string; name: string; units: number; revenue: number }[];
  hourly: { hour: number; label: string; orders: number }[];
  weekday: { name: string; orders: number; revenue: number }[];
  topCustomers: { name: string; contact: string; orders: number; spent: number }[];
  funnel: { name: string; value: number }[];
  inventory: { id: string; name: string; stock: number; soldInPeriod: number; perDay: number; daysLeft: number | null }[];
  inventoryValue: number;
  pendingOrders: number;
  bestDay: { label: string; revenue: number; orders: number } | null;
  projection: { next7Revenue: number };
};

type ProductKpis = Omit<Kpis, "newCustomers" | "repeatRate">;

type ProductAnalytics = {
  product: { id: string; name: string; category: string; productType: "physical" | "digital"; price: number; compareAtPrice: number; stock: number; image: string };
  days: number;
  from: string;
  to: string;
  generatedAt: string;
  kpis: ProductKpis;
  previous: ProductKpis;
  series: { date: string; label: string; visits: number; clicks: number; orders: number; revenue: number }[];
  byStatus: { name: string; count: number }[];
  byPayment: { name: string; count: number; revenue: number }[];
  recentOrders: Order[];
  allTime: { revenue: number; orders: number; units: number; visits: number; clicks: number; firstOrderAt: string | null; lastOrderAt: string | null };
  inventory: { productType: "physical" | "digital"; stock: number; soldInRange: number; perDay: number; daysLeft: number | null };
  reviews: { total: number; published: number; hidden: number; average: number; breakdown: Record<string, number> };
};

type Customer = {
  name: string;
  contact: string;
  address: string;
  addresses: string[];
  orders: number;
  spent: number;
  cancelled: number;
  firstOrder: string;
  lastOrder: string;
  orderIds: string[];
};

type DatabaseOverview = {
  products: number;
  orders: number;
  analyticsDays: number;
  oldestOrder: string | null;
  newestOrder: string | null;
  statuses: { status: string; count: number }[];
  sizes: { name: string; bytes: number }[];
};

type AdminTab = "overview" | "orders" | "returns" | "reviews" | "customers" | "products" | "productStats" | "instagram" | "currency" | "deliveries" | "data";
type ProductForm = ProductInput;
type ProductNumericField = "price" | "compareAtPrice" | "stock" | "rating" | "reviewCount";
type BundleDraft = { quantity: string; price: string; label: string; badge: string };
type ColorDraft = { name: string; image: string };
type DigitalAssetDraft = { name: string; key: string; instructions: string; uploading?: boolean };
type ProductDraft = Omit<ProductForm, ProductNumericField | "bundles" | "colors" | "colorImages" | "sizes" | "digitalAssets" | "previewImages" | "previewPageCount" | "codEnabled" | "upiEnabled"> & Record<ProductNumericField, string> & { bogoEnabled: boolean; reviewsEnabled: boolean; codEnabled: boolean; upiEnabled: boolean; productType: "physical" | "digital"; bundles: BundleDraft[]; colors: ColorDraft[]; sizesText: string; digitalAssets: DigitalAssetDraft[]; digitalDownloadLimit: string; previewImages: string[]; previewPageCount: string };

const palette = ["#4F6BED", "#8B5CF6", "#0EA5C6", "#F5A524", "#10B981"];
const currency = (amount: number) => `₹${amount.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const compact = (amount: number) => `₹${amount.toLocaleString("en-IN", { notation: "compact", maximumFractionDigits: 1 })}`;
const dateTime = (value: string | Date) => new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
const dateOnly = (value: string | Date) => new Intl.DateTimeFormat("en-US", { dateStyle: "medium" }).format(new Date(value));
const indiaDay = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const shiftDate = (day: string, offset: number) => new Date(Date.parse(`${day}T00:00:00.000Z`) + offset * 86_400_000).toISOString().slice(0, 10);

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    credentials: "same-origin",
    headers: { ...(init?.body ? { "Content-Type": "application/json" } : {}), ...init?.headers },
  });
  if (!response.ok) {
    const result = await response.json().catch(() => ({})) as { error?: string };
    throw new Error(result.error ?? `Request failed (${response.status})`);
  }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

function change(current: number, previous: number) {
  if (!previous) return current ? "New" : "No change";
  const percent = ((current - previous) / Math.abs(previous)) * 100;
  return `${percent > 0 ? "+" : ""}${percent.toFixed(1)}%`;
}

function useAnimatedNumber(value: number, duration = 650) {
  const [display, setDisplay] = useState(value);
  const previous = useRef(value);
  useEffect(() => {
    const from = previous.current;
    previous.current = value;
    if (from === value) {
      setDisplay(value);
      return;
    }
    let frame = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const progress = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - progress, 3);
      setDisplay(from + (value - from) * eased);
      if (progress < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [value, duration]);
  return display;
}

function Skeleton({ className = "", style }: { className?: string; style?: CSSProperties }) {
  return <div className={`bd-skeleton ${className}`} style={style} aria-hidden="true" />;
}

function DashboardSkeleton() {
  return (
    <div className="bd-content" role="status" aria-label="Loading live store analytics">
      <div className="bd-skeleton-grid">
        {Array.from({ length: 8 }, (_, index) => <Skeleton key={index} className="bd-skeleton-metric" />)}
      </div>
      <div className="bd-skeleton-grid two">
        <Skeleton className="bd-skeleton-panel" />
        <Skeleton className="bd-skeleton-panel" />
      </div>
    </div>
  );
}

function TableSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <div className="bd-table-wrap">
      <div className="bd-skeleton-table-stack" role="status" aria-label="Loading">
        {Array.from({ length: rows }, (_, index) => <Skeleton key={index} className="bd-skeleton-table" />)}
      </div>
    </div>
  );
}

function ListSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div className="bd-customer-list" role="status" aria-label="Loading">
      {Array.from({ length: rows }, (_, index) => <Skeleton key={index} className="bd-skeleton-row" style={{ margin: 8 }} />)}
    </div>
  );
}

function AdminApp() {
  const [authenticated, setAuthenticated] = useState<boolean | null>(null);
  const queryClient = useQueryClient();
  useEffect(() => {
    let mounted = true;
    const checkSession = () => {
      request<{ authenticated: boolean }>("/api/admin/session")
        .then(({ authenticated: active }) => {
          if (!mounted) return;
          if (!active) queryClient.clear();
          setAuthenticated(active);
        })
        .catch(() => {
          if (mounted) setAuthenticated(false);
        });
    };
    checkSession();
    const interval = window.setInterval(checkSession, 30_000);
    return () => {
      mounted = false;
      window.clearInterval(interval);
    };
  }, [queryClient]);

  if (authenticated === null) return <div className="bd-admin-loading">Checking admin session...</div>;
  if (!authenticated) return <SignIn onSignedIn={() => setAuthenticated(true)} />;
  return <AdminWorkspace onSignOut={() => setAuthenticated(false)} />;
}

function UserMenu({ onSignOut }: { onSignOut: () => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const handler = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);
  return (
    <div className="bd-user-menu" ref={ref}>
      <button className="bd-user-trigger" onClick={() => setOpen((value) => !value)} aria-expanded={open} aria-haspopup="menu">
        <span className="bd-user-avatar">A</span>
        <span className="bd-user-name">Admin</span>
        <ChevronDown size={14} className={open ? "rotated" : ""} />
      </button>
      {open && (
        <div className="bd-user-dropdown" role="menu">
          <div className="bd-user-dropdown-head"><span className="bd-user-avatar large">A</span><div><strong>Store Admin</strong><small>BuyDo Operations</small></div></div>
          <a href="/" role="menuitem"><Eye size={14} /> View storefront</a>
          <button onClick={() => { setOpen(false); onSignOut(); }} role="menuitem" className="danger"><LogOut size={14} /> Sign out</button>
        </div>
      )}
    </div>
  );
}

type LoginResponse = { authenticated?: boolean; twoFactorRequired?: boolean; twoFactorSetupRequired?: boolean };
type SetupStartResponse = { secret: string; otpauthUrl: string; account: string };
type SignInStep = "password" | "verify" | "setup" | "backup";

function QrCodeImage({ value }: { value: string }) {
  const [dataUrl, setDataUrl] = useState("");
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    setDataUrl("");
    setFailed(false);
    qrToDataURL(value, {
      errorCorrectionLevel: "M",
      margin: 1,
      width: 180,
      color: { dark: "#12172B", light: "#FFFFFF" },
    })
      .then((url) => {
        if (active) setDataUrl(url);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [value]);

  if (failed) return <div className="bd-qr-card bd-qr-fallback" role="alert">QR unavailable. Add the setup key manually in Google Authenticator.</div>;
  if (!dataUrl) return <div className="bd-qr-card bd-qr-loading" role="status">Generating QR code...</div>;
  return <div className="bd-qr-card"><img src={dataUrl} alt="Google Authenticator setup QR code" /></div>;
}

function SignIn({ onSignedIn }: { onSignedIn: () => void }) {
  const [step, setStep] = useState<SignInStep>("password");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [backupMode, setBackupMode] = useState(false);
  const [setup, setSetup] = useState<SetupStartResponse | null>(null);
  const [setupLoading, setSetupLoading] = useState(false);
  const [backupCodes, setBackupCodes] = useState<string[]>([]);
  const [copied, setCopied] = useState<"" | "codes" | "secret" | "failed">("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  const startSetup = async () => {
    setSetupLoading(true);
    setError("");
    try {
      const result = await request<SetupStartResponse>("/api/admin/2fa/setup/start", { method: "POST" });
      setSetup(result);
      setCode("");
      setStep("setup");
    } catch (setupError) {
      setError(setupError instanceof Error ? setupError.message : "Unable to start authenticator setup");
    } finally {
      setSetupLoading(false);
    }
  };

  const restart = async () => {
    await fetch("/api/admin/logout", { method: "POST", credentials: "same-origin" }).catch(() => undefined);
    setStep("password");
    setCode("");
    setPassword("");
    setBackupMode(false);
    setSetup(null);
    setBackupCodes([]);
    setError("");
    setCopied("");
  };

  const submitPassword = async (event: FormEvent) => {
    event.preventDefault();
    setPending(true);
    setError("");
    try {
      const result = await request<LoginResponse>("/api/admin/login", {
        method: "POST",
        body: JSON.stringify({ username, password }),
      });
      if (result.authenticated) {
        onSignedIn();
        return;
      }
      setPassword("");
      if (result.twoFactorRequired) {
        setCode("");
        setBackupMode(false);
        setSetup(null);
        setStep("verify");
        return;
      }
      if (result.twoFactorSetupRequired) {
        await startSetup();
        return;
      }
      throw new Error("Unexpected response from the server");
    } catch (loginError) {
      setError(loginError instanceof Error ? loginError.message : "Unable to sign in");
    } finally {
      setPending(false);
    }
  };

  const submitVerify = async (event: FormEvent) => {
    event.preventDefault();
    setPending(true);
    setError("");
    try {
      await request<{ authenticated: boolean }>("/api/admin/2fa/verify", {
        method: "POST",
        body: JSON.stringify({ code }),
      });
      setPending(false);
      onSignedIn();
    } catch (verifyError) {
      setError(verifyError instanceof Error ? verifyError.message : "Invalid authentication code");
      setPending(false);
    }
  };

  const submitSetup = async (event: FormEvent) => {
    event.preventDefault();
    setPending(true);
    setError("");
    try {
      const result = await request<{ backupCodes: string[] }>("/api/admin/2fa/setup/verify", {
        method: "POST",
        body: JSON.stringify({ code }),
      });
      setBackupCodes(result.backupCodes);
      setSetup(null);
      setCode("");
      setCopied("");
      setStep("backup");
    } catch (setupError) {
      setError(setupError instanceof Error ? setupError.message : "Unable to verify the code");
    } finally {
      setPending(false);
    }
  };

  const finishSetup = async () => {
    setPending(true);
    setError("");
    try {
      await request<{ authenticated: boolean }>("/api/admin/2fa/setup/finish", { method: "POST" });
      onSignedIn();
    } catch (finishError) {
      setError(finishError instanceof Error ? finishError.message : "Unable to finish sign-in");
    } finally {
      setPending(false);
    }
  };

  const copySecret = async () => {
    if (!setup) return;
    try {
      await navigator.clipboard.writeText(setup.secret);
      setCopied("secret");
    } catch {
      setCopied("failed");
    }
    window.setTimeout(() => setCopied(""), 1800);
  };

  const copyBackupCodes = async () => {
    try {
      await navigator.clipboard.writeText(backupCodes.join("\n"));
      setCopied("codes");
    } catch {
      setCopied("failed");
    }
    window.setTimeout(() => setCopied(""), 1800);
  };

  const copy = step === "password"
    ? { overline: "Store operations", title: "Admin sign in", text: "Manage orders, customers, inventory, and store performance." }
    : step === "verify"
      ? {
        overline: "Two-step verification",
        title: "Authenticator code",
        text: backupMode
          ? "Enter one of your saved backup codes to finish signing in."
          : "Open Google Authenticator and enter the current 6-digit code for BuyDo.",
      }
      : step === "setup"
        ? { overline: "Secure your admin account", title: "Set up Google Authenticator", text: "Scan the QR code with Google Authenticator, then enter the 6-digit code shown in the app." }
        : { overline: "Two-factor enabled", title: "Save your backup codes", text: "Use these one-time codes if you lose access to Google Authenticator. They are shown only once." };

  return (
    <main className="bd-admin-auth">
      <section className="bd-auth-form">
        <a className="bd-admin-brand" href="/">BuyDo<span>.</span></a>
        <span className="bd-overline">{copy.overline}</span>
        <h1>{copy.title}</h1>
        <p>{copy.text}</p>
        {step === "password" && (
          <form onSubmit={submitPassword}>
            <label>Username<input required autoComplete="username" value={username} onChange={(event) => setUsername(event.target.value)} /></label>
            <label>Password<input required type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} /></label>
            {error && <p className="bd-error">{error}</p>}
            <button className="bd-button primary" disabled={pending || setupLoading}>{pending || setupLoading ? "Signing in..." : "Sign in"}<ArrowRight size={16} /></button>
          </form>
        )}
        {step === "verify" && (
          <form onSubmit={submitVerify}>
            <label>{backupMode ? "Backup code" : "6-digit code"}
              <input
                required
                autoFocus
                autoComplete={backupMode ? "off" : "one-time-code"}
                inputMode={backupMode ? "text" : "numeric"}
                maxLength={backupMode ? 12 : 6}
                placeholder={backupMode ? "XXXX-XXXX" : "000000"}
                className={backupMode ? "bd-otp-input bd-otp-backup" : "bd-otp-input"}
                value={code}
                onChange={(event) => setCode(backupMode ? event.target.value.toUpperCase() : event.target.value.replace(/\D/g, ""))}
              />
            </label>
            {error && <p className="bd-error">{error}</p>}
            <button className="bd-button primary" disabled={pending}>{pending ? "Verifying..." : "Verify and sign in"}<ArrowRight size={16} /></button>
            <div className="bd-auth-links">
              <button type="button" className="bd-text-button" onClick={() => { setBackupMode((value) => !value); setCode(""); setError(""); }}>
                {backupMode ? "Use the 6-digit app code" : "Use a backup code instead"}
              </button>
              <button type="button" className="bd-text-button" onClick={() => void restart()} disabled={pending}>Start over</button>
            </div>
          </form>
        )}
        {step === "setup" && (
          setupLoading || !setup ? (
            <div className="bd-setup-loading" role="status">Generating your setup QR code...</div>
          ) : (
            <>
              <div className="bd-setup-grid">
                <QrCodeImage value={setup.otpauthUrl} />
                <div className="bd-setup-info">
                  <span className="bd-setup-step">1</span>
                  <strong>Scan with Google Authenticator</strong>
                  <p>Open the app, tap +, then choose Scan QR code.</p>
                  <span className="bd-setup-step">2</span>
                  <strong>Or enter this setup key</strong>
                  <div className="bd-secret-row">
                    <code className="bd-secret-key">{setup.secret.match(/.{1,4}/g)?.join(" ") ?? setup.secret}</code>
                    <button type="button" className="bd-strip-button" onClick={() => void copySecret()} aria-label="Copy setup key">
                      {copied === "secret" ? <Check size={13} /> : <Copy size={13} />}
                      {copied === "secret" ? "Copied" : copied === "failed" ? "Copy failed" : "Copy"}
                    </button>
                  </div>
                  <small className="bd-setup-note">Account: {setup.account} / time-based, 30 sec</small>
                </div>
              </div>
              <form onSubmit={submitSetup}>
                <label>Enter the 6-digit code from the app
                  <input
                    required
                    autoFocus
                    autoComplete="one-time-code"
                    inputMode="numeric"
                    maxLength={6}
                    placeholder="000000"
                    className="bd-otp-input"
                    value={code}
                    onChange={(event) => setCode(event.target.value.replace(/\D/g, ""))}
                  />
                </label>
                {error && <p className="bd-error">{error}</p>}
                <button className="bd-button primary" disabled={pending}>{pending ? "Verifying..." : "Verify and enable 2FA"}<ArrowRight size={16} /></button>
                <div className="bd-auth-links">
                  <button type="button" className="bd-text-button" onClick={() => void startSetup()} disabled={pending || setupLoading}>Get a new QR code</button>
                  <button type="button" className="bd-text-button" onClick={() => void restart()} disabled={pending}>Start over</button>
                </div>
              </form>
            </>
          )
        )}
        {step === "backup" && (
          <>
            <div className="bd-backup-codes" aria-label="Backup codes">
              {backupCodes.map((backupCode) => <code key={backupCode} className="bd-backup-code">{backupCode}</code>)}
            </div>
            {error && <p className="bd-error">{error}</p>}
            <div className="bd-backup-actions">
              <button type="button" className="bd-button secondary" onClick={() => void copyBackupCodes()}>
                {copied === "codes" ? <Check size={15} /> : <Copy size={15} />}
                {copied === "codes" ? "Copied all codes" : copied === "failed" ? "Copy failed" : "Copy all codes"}
              </button>
              <button type="button" className="bd-button primary" onClick={() => void finishSetup()} disabled={pending}>
                {pending ? "Finishing..." : "I saved these codes - continue"}<ArrowRight size={16} />
              </button>
            </div>
            <div className="bd-auth-links"><button type="button" className="bd-text-button" onClick={() => void restart()} disabled={pending}>Start over</button></div>
            <p className="bd-backup-warning"><KeyRound size={13} /> Store these offline somewhere safe. Each code works once and will not be shown again.</p>
          </>
        )}
      </section>
      <aside className="bd-auth-aside"><span>BUYDO / OPERATIONS</span><strong>Every order,<br />accounted for.</strong><small>Protected with two-step verification.</small></aside>
    </main>
  );
}

function AdminWorkspace({ onSignOut }: { onSignOut: () => void }) {
  const [tab, setTab] = useState<AdminTab>("overview");
  const [today] = useState(indiaDay);
  const [rangePreset, setRangePreset] = useState("30");
  const [fromDate, setFromDate] = useState(() => shiftDate(indiaDay(), -29));
  const [toDate, setToDate] = useState(today);
  const [search, setSearch] = useState("");
  const [statsProductId, setStatsProductId] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [notice, setNotice] = useState("");
  const queryClient = useQueryClient();
  const analytics = useQuery({ queryKey: ["admin", "analytics", fromDate, toDate], queryFn: () => request<Analytics>(`/api/admin/analytics?from=${fromDate}&to=${toDate}`), enabled: fromDate <= toDate && toDate <= today });
  const orders = useQuery({ queryKey: ["admin", "orders"], queryFn: () => request<Order[]>("/api/orders") });
  const payments = useQuery({ queryKey: ["admin", "payments"], queryFn: () => request<UnmatchedPayment[]>("/api/admin/payments"), refetchInterval: 20_000 });
  const listener = useQuery({ queryKey: ["admin", "listener"], queryFn: () => request<ListenerStatus>("/api/admin/listener"), refetchInterval: 60_000 });
  const reviews = useQuery({ queryKey: ["admin", "reviews"], queryFn: () => request<AdminReview[]>("/api/admin/reviews") });
  const settings = useQuery({ queryKey: ["admin", "settings"], queryFn: () => request<{ reviewsEnabled: boolean; digitalEmailEnabled: boolean; currencyRates: Record<string, number> }>("/api/admin/settings") });
  const customers = useQuery({ queryKey: ["admin", "customers"], queryFn: () => request<Customer[]>("/api/admin/customers") });
  const products = useQuery({ queryKey: ["admin", "products"], queryFn: () => request<Product[]>("/api/products") });
  const statsProduct = (products.data ?? []).find((item) => item.id === statsProductId) ?? products.data?.[0];
  const productAnalytics = useQuery({
    queryKey: ["admin", "product-analytics", statsProduct?.id, fromDate, toDate],
    queryFn: () => request<ProductAnalytics>(`/api/admin/products/${encodeURIComponent(statsProduct!.id)}/analytics?from=${fromDate}&to=${toDate}`),
    enabled: tab === "productStats" && !!statsProduct && fromDate <= toDate && toDate <= today,
  });
  const database = useQuery({ queryKey: ["admin", "database"], queryFn: () => request<DatabaseOverview>("/api/admin/db/overview") });

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["admin"] });
  const updateStatus = useMutation({
    mutationFn: ({ id, status }: { id: string; status: OrderStatus }) => request<Order>(`/api/orders/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ status }) }),
    onSuccess: () => { refresh(); setNotice("Order status updated."); },
  });
  const assignPayment = useMutation({
    mutationFn: ({ id, orderId }: { id: string; orderId: string }) => request(`/api/admin/payments/${encodeURIComponent(id)}/assign`, { method: "POST", body: JSON.stringify({ orderId }) }),
    onSuccess: () => { refresh(); setNotice("Payment assigned. The order is now confirmed."); },
  });
  const dismissPayment = useMutation({
    mutationFn: (id: string) => request(`/api/admin/payments/${encodeURIComponent(id)}/dismiss`, { method: "POST" }),
    onSuccess: () => { refresh(); setNotice("Payment dismissed."); },
  });
  const refundDone = useMutation({
    mutationFn: (id: string) => request(`/api/admin/orders/${encodeURIComponent(id)}/refund-done`, { method: "POST" }),
    onSuccess: () => { refresh(); setNotice("Refund marked as sent."); },
  });
  const returnDecision = useMutation({
    mutationFn: ({ id, decision }: { id: string; decision: "approve" | "reject" }) => request(`/api/admin/orders/${encodeURIComponent(id)}/return-decision`, { method: "POST", body: JSON.stringify({ decision }) }),
    onSuccess: (_data, variables) => { refresh(); setNotice(variables.decision === "approve" ? "Return approved. A refund is now pending." : "Return rejected."); },
  });
  const reviewVisibility = useMutation({
    mutationFn: ({ id, hidden }: { id: string; hidden: boolean }) => request(`/api/admin/reviews/${encodeURIComponent(id)}/visibility`, { method: "POST", body: JSON.stringify({ hidden }) }),
    onSuccess: (_data, variables) => { refresh(); setNotice(variables.hidden ? "Review hidden from the store." : "Review is live again."); },
  });
  const reviewsSwitch = useMutation({
    mutationFn: (reviewsEnabled: boolean) => request<{ reviewsEnabled: boolean }>("/api/admin/settings", { method: "PUT", body: JSON.stringify({ reviewsEnabled }) }),
    onSuccess: (data) => { refresh(); setNotice(data.reviewsEnabled ? "Review collection is ON for the store." : "Review collection is OFF for the store."); },
  });
  const digitalEmailSwitch = useMutation({
    mutationFn: (digitalEmailEnabled: boolean) => request<{ digitalEmailEnabled: boolean }>("/api/admin/settings", { method: "PUT", body: JSON.stringify({ digitalEmailEnabled }) }),
    onSuccess: (data) => { refresh(); setNotice(data.digitalEmailEnabled ? "Digital download emails are ON." : "Digital download emails are OFF. Downloads still work in My Orders."); },
  });
  const reviewDelete = useMutation({
    mutationFn: (id: string) => request(`/api/admin/reviews/${encodeURIComponent(id)}`, { method: "DELETE" }),
    onSuccess: () => { refresh(); setNotice("Review deleted."); },
  });
  const deleteOrder = useMutation({
    mutationFn: (id: string) => request(`/api/admin/orders/${encodeURIComponent(id)}`, { method: "DELETE" }),
    onSuccess: () => { refresh(); setSelected([]); setNotice("Order deleted."); },
  });
  const bulkDelete = useMutation({
    mutationFn: (ids: string[]) => request<{ deleted: number }>("/api/admin/orders/bulk-delete", { method: "POST", body: JSON.stringify({ ids }) }),
    onSuccess: (result) => { refresh(); setSelected([]); setNotice(`${result.deleted} order(s) deleted.`); },
  });
  const saveProduct = useMutation({
    mutationFn: ({ id, data }: { id?: string; data: ProductForm }) => id
      ? request<Product>(`/api/products/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(data) })
      : request<Product>("/api/products", { method: "POST", body: JSON.stringify(data) }),
    onSuccess: () => { refresh(); setNotice("Product saved."); },
  });
  const deleteProduct = useMutation({
    mutationFn: (id: string) => request(`/api/products/${encodeURIComponent(id)}`, { method: "DELETE" }),
    onSuccess: () => { refresh(); setNotice("Product removed from the catalog."); },
  });
  const purge = useMutation({
    mutationFn: (payload: Record<string, unknown>) => request<{ deleted: number }>("/api/admin/data/purge", { method: "POST", body: JSON.stringify(payload) }),
    onSuccess: (result) => { refresh(); setNotice(`${result.deleted} record(s) deleted.`); },
  });

  const matchingOrders = useMemo(() => (orders.data ?? []).filter((order) => {
    const needle = search.trim().toLowerCase();
    return !needle || [order.id, order.customerName, order.customerContact, order.productName, order.color ?? "", order.size ?? "", order.address, order.transactionId ?? ""].some((value) => value.toLowerCase().includes(needle));
  }), [orders.data, search]);
  const matchingCustomers = useMemo(() => (customers.data ?? []).filter((customer) => [customer.name, customer.contact, customer.address].some((value) => value.toLowerCase().includes(search.trim().toLowerCase()))), [customers.data, search]);

  const logout = async () => {
    await request("/api/admin/logout", { method: "POST" }).catch(() => undefined);
    queryClient.clear();
    onSignOut();
  };

  const selectRange = (value: string) => {
    setRangePreset(value);
    if (value !== "custom") {
      const rangeDays = Number(value);
      setToDate(today);
      setFromDate(shiftDate(today, -(rangeDays - 1)));
    }
  };

  const openProductStats = (productId: string) => {
    setStatsProductId(productId);
    setTab("productStats");
    setSearch("");
  };

  const tabs: { id: AdminTab; label: string; icon: typeof Activity }[] = [
    { id: "overview", label: "Overview", icon: BarChart3 },
    { id: "orders", label: "Orders", icon: ShoppingBag },
    { id: "returns", label: "Returns", icon: RotateCcw },
    { id: "reviews", label: "Reviews", icon: MessageSquareText },
    { id: "customers", label: "Customers", icon: Users },
    { id: "products", label: "Products", icon: Package },
    { id: "productStats", label: "Product stats", icon: Activity },
    { id: "instagram", label: "Instagram", icon: Camera },
    { id: "currency", label: "Currencies", icon: CircleDollarSign },
    { id: "deliveries", label: "Deliveries", icon: Mail },
    { id: "data", label: "Data tools", icon: Database },
  ];

  return (
    <div className="bd-admin">
      <aside className="bd-rail">
        <a className="bd-admin-brand" href="/">BuyDo<span>.</span></a>
        <div className="bd-rail-profile">
          <span className="bd-rail-avatar">A</span>
          <div><strong>Store Admin</strong><small>BuyDo Operations</small></div>
        </div>
        <div className="bd-rail-stats" aria-label="Today at a glance">
          <div><strong>{compact(analytics.data?.today.revenue ?? 0)}</strong><small>Today</small></div>
          <div><strong>{analytics.data?.today.orders ?? 0}</strong><small>Orders</small></div>
          <div><strong>{analytics.data?.today.visits ?? 0}</strong><small>Visits</small></div>
        </div>
        <span className="bd-rail-label">STORE</span>
        <nav>{tabs.map(({ id, label, icon: Icon }) => <button key={id} className={tab === id ? "active" : ""} onClick={() => { setTab(id); setSearch(""); }}><Icon size={17} />{label}{id === "orders" && (analytics.data?.pendingOrders ?? 0) > 0 && <b>{analytics.data?.pendingOrders}</b>}{id === "payments" && (payments.data?.length ?? 0) > 0 && <b>{payments.data?.length}</b>}{id === "returns" && countReturnWork(orders.data ?? []) > 0 && <b>{countReturnWork(orders.data ?? [])}</b>}</button>)}</nav>
        <div className="bd-rail-foot"><span className={database.isError ? "offline" : ""}><i />{database.isLoading ? "Checking database" : database.isError ? "Database unavailable" : "Database connected"}</span><a href="/">← View storefront</a></div>
      </aside>
      <main className="bd-main">
        <header className="bd-topbar">
          <div><span className="bd-overline">BUYDO / ADMIN</span><h1>{tabs.find((item) => item.id === tab)?.label}</h1></div>
          <div className="bd-top-actions">
            {(tab === "overview" || tab === "productStats") && <>
              <label className="bd-period"><CalendarDays size={15} /><select value={rangePreset} onChange={(event) => selectRange(event.target.value)}><option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option><option value="365">Last 365 days</option><option value="custom">Custom range</option></select><ChevronDown size={14} /></label>
              <label className="bd-date-filter"><span>From</span><input type="date" value={fromDate} max={toDate} onChange={(event) => { const value = event.target.value; setRangePreset("custom"); setFromDate(value); if (value > toDate) setToDate(value); }} /><span>To</span><input type="date" value={toDate} min={fromDate} max={today} onChange={(event) => { const value = event.target.value; setRangePreset("custom"); setToDate(value); if (value < fromDate) setFromDate(value); }} /></label>
            </>}
            <button className="bd-icon-button" onClick={refresh} aria-label="Refresh data" title="Refresh data"><RefreshCw size={16} /></button>
            <span className="bd-live"><i /> Live data</span>
            <UserMenu onSignOut={() => void logout()} />
          </div>
        </header>
        {notice && <div className="bd-notice"><Check size={15} />{notice}<button onClick={() => setNotice("")} aria-label="Dismiss"><X size={15} /></button></div>}
        {tab === "overview" && <Overview data={analytics.data} loading={analytics.isLoading} error={analytics.error} orders={orders.data ?? []} onNavigate={setTab} onRetry={() => { void analytics.refetch(); void orders.refetch(); }} />}
        {tab === "orders" && <OrdersView orders={matchingOrders} loading={orders.isLoading} error={orders.error} search={search} setSearch={setSearch} selected={selected} setSelected={setSelected} updateStatus={updateStatus.mutate} deleteOrder={deleteOrder.mutate} bulkDelete={bulkDelete.mutate} pending={updateStatus.isPending || deleteOrder.isPending || bulkDelete.isPending || refundDone.isPending || returnDecision.isPending} />}
        {tab === "returns" && <ReturnsView orders={orders.data ?? []} pending={refundDone.isPending || returnDecision.isPending} onReturnDecision={returnDecision.mutate} onRefundDone={refundDone.mutate} />}
        {tab === "reviews" && <ReviewsView reviewsEnabled={settings.data?.reviewsEnabled} onToggleReviews={reviewsSwitch.mutate} switching={reviewsSwitch.isPending} reviews={reviews.data ?? []} loading={reviews.isLoading} error={reviews.error} pending={reviewVisibility.isPending || reviewDelete.isPending} onVisibility={reviewVisibility.mutate} onDelete={reviewDelete.mutate} />}
        {tab === "customers" && <CustomersView customers={matchingCustomers} loading={customers.isLoading} error={customers.error} search={search} setSearch={setSearch} />}
        {tab === "products" && <ProductsView products={products.data ?? []} loading={products.isLoading} error={products.error} saveProduct={saveProduct.mutateAsync} deleteProduct={deleteProduct.mutate} pending={saveProduct.isPending || deleteProduct.isPending} onOpenStats={openProductStats} />}
        {tab === "productStats" && <ProductStatsView products={products.data ?? []} productId={statsProduct?.id ?? ""} onSelectProduct={setStatsProductId} data={productAnalytics.data} loading={products.isLoading || (productAnalytics.isLoading && !!statsProduct)} error={productAnalytics.error} onRetry={() => { void productAnalytics.refetch(); }} fromDate={fromDate} toDate={toDate} />}
        {tab === "instagram" && <InstagramPanel />}
        {tab === "currency" && <CurrencySettings rates={settings.data?.currencyRates} loading={settings.isLoading} error={settings.error} onSaved={() => { refresh(); setNotice("Currency rates saved. Storefront display prices are updated."); }} />}
        {tab === "deliveries" && <DigitalDeliverySettings enabled={settings.data?.digitalEmailEnabled ?? false} loading={settings.isLoading} switching={digitalEmailSwitch.isPending} onToggle={(enabled) => digitalEmailSwitch.mutate(enabled)} />}
        {tab === "data" && <DataTools database={database.data} loading={database.isLoading} error={database.error} purge={purge.mutateAsync} pending={purge.isPending} />}
        <footer className="bd-footer">BuyDo store operations <span>Updated {analytics.data?.generatedAt ? dateTime(analytics.data.generatedAt) : "when data loads"}</span></footer>
      </main>
    </div>
  );
}

function Metric({ label, value, delta, icon: Icon, format = "number" }: { label: string; value: number; delta?: string; icon: typeof Activity; format?: "number" | "money" | "percent" }) {
  const animated = useAnimatedNumber(value);
  const display = format === "money" ? currency(animated) : format === "percent" ? `${animated.toFixed(1)}%` : Math.round(animated).toLocaleString("en-IN");
  const positive = delta?.startsWith("+") || delta === "New";
  return <article className="bd-metric"><div className="bd-metric-head"><span>{label}</span><Icon size={17} /></div><strong>{display}</strong><small className={positive ? "up" : ""}>{delta ? <>{positive ? <ArrowUpRight size={13} /> : <ArrowDownRight size={13} />}{delta} vs previous period</> : "Live total"}</small></article>;
}

function Panel({ title, eyebrow, children, className = "" }: { title: string; eyebrow?: string; children: React.ReactNode; className?: string }) {
  return <section className={`bd-panel ${className}`}><header><div>{eyebrow && <span className="bd-overline">{eyebrow}</span>}<h2>{title}</h2></div></header>{children}</section>;
}

function Overview({ data, loading, error, orders, onNavigate, onRetry }: { data?: Analytics; loading: boolean; error: Error | null; orders: Order[]; onNavigate: (tab: AdminTab) => void; onRetry: () => void }) {
  if (loading) return <DashboardSkeleton />;
  if (error || !data) return <div className="bd-error-state"><div><span className="bd-overline">LIVE DATA UNAVAILABLE</span><strong>Overview could not load analytics.</strong><small>{error?.message ?? "The analytics endpoint returned no data."}</small></div><button className="bd-button secondary" onClick={onRetry}><RefreshCw size={14} /> Retry</button></div>;
  const k = data.kpis;
  const toShip = orders.filter((order) => order.status === "Processing" || order.status === "Confirmed").length;
  const returnWork = countReturnWork(orders);
  const lowStock = data.inventory.filter((item) => item.stock < 10).length;
  const todo = [
    { label: "Orders to ship", count: toShip, hint: "Send these to your supplier", icon: ShoppingBag, tab: "orders" as AdminTab },
    { label: "Returns & refunds", count: returnWork, hint: "Waiting for your decision", icon: RotateCcw, tab: "returns" as AdminTab },
    { label: "Low stock", count: lowStock, hint: "Products under 10 units", icon: Package, tab: "products" as AdminTab },
  ];
  return <div className="bd-content">
    <section className="bd-todo" aria-label="Needs attention">{todo.map(({ label, count, hint, icon: Icon, tab }) => <button key={label} className={count ? "hot" : ""} onClick={() => onNavigate(tab)}><Icon size={20} /><strong>{count}</strong><span>{label}<small>{count ? hint : "All clear"}</small></span><ArrowRight size={16} /></button>)}</section>
    <div className="bd-welcome"><div><span className="bd-overline">PERFORMANCE / {data.days} DAYS</span><h2>Your store, as it is.</h2><p>Every figure below is calculated from recorded BuyDo orders and visits.</p></div><div className="bd-projection"><span>7-day order value run-rate</span><strong>{currency(data.projection.next7Revenue)}</strong><small>Selected period daily average × 7</small></div></div>
    {k.orders === 0 && <div className="bd-range-note"><div><strong>No non-cancelled orders in this date range</strong><span>{orders.length ? `${orders.length} order record(s) exist in the database. Try the 365-day preset or choose an earlier custom range.` : "Orders will appear here after the first customer checkout."}</span></div><button className="bd-inline-link" onClick={() => onNavigate("orders")}>Open order records <ArrowRight size={14} /></button></div>}
    <section className="bd-today">
      <div className="bd-section-title"><span className="bd-overline">TODAY / INDIA STANDARD TIME</span><span>{dateOnly(new Date())}</span></div>
      <div className="bd-today-grid">
        <Metric label="Today's order value" value={data.today.revenue} icon={CircleDollarSign} format="money" />
        <Metric label="Orders" value={data.today.orders} icon={ShoppingBag} />
        <Metric label="Visits" value={data.today.visits} icon={Eye} />
        <Metric label="Product clicks" value={data.today.clicks} icon={Activity} />
        <Metric label="Buyers" value={data.today.buyers} icon={Users} />
        <Metric label="COD orders" value={data.today.cod} icon={Package} />
        <Metric label="UPI orders" value={data.today.upi} icon={CircleDollarSign} />
      </div>
    </section>
    <div className="bd-metrics">
      <Metric label="Period order value" value={k.revenue} delta={change(k.revenue, data.previous.revenue)} icon={CircleDollarSign} format="money" />
      <Metric label="Orders" value={k.orders} delta={change(k.orders, data.previous.orders)} icon={ShoppingBag} />
      <Metric label="Visits" value={k.visits} delta={change(k.visits, data.previous.visits)} icon={Eye} />
      <Metric label="Product clicks" value={k.clicks} delta={change(k.clicks, data.previous.clicks)} icon={Activity} />
      <Metric label="Buyers" value={k.customers} delta={change(k.customers, data.previous.customers)} icon={Users} />
      <Metric label="Conversion" value={k.conversion} delta={change(k.conversion, data.previous.conversion)} icon={BarChart3} format="percent" />
    </div>
    <p className="bd-data-note">Order value uses non-cancelled order totals. Online payments are not connected yet.</p>
    <div className="bd-charts-row">
      <Panel title="Order value and orders" eyebrow="DAILY TREND" className="bd-chart-panel">
        {data.series.every((point) => point.revenue === 0 && point.orders === 0) ? <EmptyState label="No orders in this period" /> : <div className="bd-chart"><ResponsiveContainer width="100%" height="100%"><AreaChart data={data.series} margin={{ top: 12, right: 8, left: 2, bottom: 0 }}><defs><linearGradient id="bd-revenue" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#4F6BED" stopOpacity={0.24} /><stop offset="95%" stopColor="#4F6BED" stopOpacity={0} /></linearGradient></defs><CartesianGrid vertical={false} stroke="#E7ECF6" /><XAxis dataKey="label" tickLine={false} axisLine={false} minTickGap={24} /><YAxis yAxisId="revenue" tickLine={false} axisLine={false} width={58} tickFormatter={(value: number) => `₹${value >= 1000 ? `${(value / 1000).toFixed(0)}k` : value}`} /><YAxis yAxisId="orders" orientation="right" tickLine={false} axisLine={false} width={30} allowDecimals={false} /><Tooltip formatter={(value: number, name: string) => [name === "Order value" ? currency(value) : value, name]} labelFormatter={(label) => `Date: ${label}`} /><Legend /><Area yAxisId="revenue" type="monotone" dataKey="revenue" name="Order value" stroke="#4F6BED" fill="url(#bd-revenue)" strokeWidth={2.5} /><Area yAxisId="orders" type="monotone" dataKey="orders" name="Orders" stroke="#8B5CF6" fill="transparent" strokeWidth={2} /></AreaChart></ResponsiveContainer></div>}
      </Panel>
      <Panel title="Traffic funnel" eyebrow="VISITS TO PURCHASE" className="bd-funnel-panel">
        <div className="bd-funnel-kpis"><div><strong>{k.clickRate.toFixed(1)}%</strong><span>visit to product click</span></div><div><strong>{k.conversion.toFixed(2)}%</strong><span>visit to order</span></div></div>
        <div className="bd-funnel">{data.funnel.map((step, index) => { const width = data.funnel[0]?.value ? Math.max(8, (step.value / data.funnel[0].value) * 100) : 8; return <div key={step.name}><span>{step.name}<b>{step.value.toLocaleString("en-US")}</b></span><i style={{ width: `${width}%`, background: palette[index] }} /></div>; })}</div>
      </Panel>
    </div>
    <div className="bd-charts-row bd-traffic-row">
      <Panel title="Visits and product clicks" eyebrow="TRAFFIC TREND" className="bd-chart-panel">
        {data.series.every((point) => point.visits === 0 && point.clicks === 0) ? <EmptyState label="No traffic recorded in this period" /> : <div className="bd-chart"><ResponsiveContainer width="100%" height="100%"><LineChart data={data.series} margin={{ top: 12, right: 12, left: 0, bottom: 0 }}><CartesianGrid vertical={false} stroke="#E7ECF6" /><XAxis dataKey="label" tickLine={false} axisLine={false} minTickGap={24} /><YAxis tickLine={false} axisLine={false} allowDecimals={false} /><Tooltip formatter={(value: number, name: string) => [value.toLocaleString("en-US"), name]} labelFormatter={(label) => `Date: ${label}`} /><Legend /><Line type="monotone" dataKey="visits" name="Visits" stroke="#0EA5C6" strokeWidth={2.5} dot={false} /><Line type="monotone" dataKey="clicks" name="Product clicks" stroke="#8B5CF6" strokeWidth={2} dot={false} /></LineChart></ResponsiveContainer></div>}
      </Panel>
    </div>
    <div className="bd-insights-grid">
      <Panel title="Best-selling products" eyebrow="BY REVENUE"><RankedList rows={data.topProducts.map((row) => ({ label: row.name, detail: `${row.units} units`, value: currency(row.revenue) }))} empty="No product sales in this period" /></Panel>
      <Panel title="Order status" eyebrow="FULFILMENT"><div className="bd-status-chart">{data.byStatus.some((item) => item.count) ? <><ResponsiveContainer width="46%" height={160}><PieChart><Pie data={data.byStatus.filter((item) => item.count)} dataKey="count" nameKey="name" innerRadius={44} outerRadius={69} paddingAngle={3}>{data.byStatus.filter((item) => item.count).map((item, index) => <Cell key={item.name} fill={palette[index % palette.length]} />)}</Pie><Tooltip /></PieChart></ResponsiveContainer><div className="bd-status-legend">{data.byStatus.filter((item) => item.count).map((item, index) => <span key={item.name}><i style={{ background: palette[index % palette.length] }} />{item.name}<b>{item.count}</b></span>)}</div></> : <EmptyState label="No orders recorded" />}</div></Panel>
      <Panel title="Demand by hour" eyebrow="ORDER ACTIVITY"><div className="bd-small-chart"><ResponsiveContainer width="100%" height="100%"><BarChart data={data.hourly} margin={{ top: 6, right: 2, left: -25, bottom: 0 }}><CartesianGrid vertical={false} stroke="#E7ECF6" /><XAxis dataKey="hour" tickLine={false} axisLine={false} tickFormatter={(hour: number) => hour % 6 === 0 ? `${hour}:00` : ""} /><YAxis tickLine={false} axisLine={false} allowDecimals={false} /><Tooltip labelFormatter={(hour) => `${hour}:00`} /><Bar dataKey="orders" name="Orders" fill="#4F6BED" radius={[4, 4, 0, 0]} /></BarChart></ResponsiveContainer></div></Panel>
    </div>
    <div className="bd-insights-grid lower">
      <Panel title="Customer and basket health" eyebrow="CUSTOMER ANALYSIS"><div className="bd-stat-lines"><div><span>Average order value</span><strong>{currency(k.aov)}</strong></div><div><span>Customers</span><strong>{k.customers.toLocaleString("en-US")}</strong></div><div><span>New customers</span><strong>{k.newCustomers.toLocaleString("en-US")}</strong></div><div><span>Repeat customer rate</span><strong>{k.repeatRate.toFixed(1)}%</strong></div><div><span>Cancelled order rate</span><strong>{k.cancelRate.toFixed(1)}%</strong></div><div><span>Units sold</span><strong>{k.units.toLocaleString("en-US")}</strong></div></div><button className="bd-inline-link" onClick={() => onNavigate("customers")}>View customer list <ArrowRight size={14} /></button></Panel>
      <Panel title="Inventory watch" eyebrow="STOCK COVER"><div className="bd-stock-list">{data.inventory.slice(0, 5).map((item) => <div key={item.id}><span><strong>{item.name}</strong><small>{item.soldInPeriod} sold · {item.stock} in stock</small></span><b className={item.daysLeft !== null && item.daysLeft < 14 ? "warning" : ""}>{item.daysLeft === null ? "No forecast" : `${item.daysLeft} days left`}</b></div>)}</div><div className="bd-stock-foot"><span>Inventory retail value</span><strong>{currency(data.inventoryValue)}</strong></div></Panel>
    </div>
    <div className="bd-insights-grid lower">
      <Panel title="Demand by weekday" eyebrow="ORDER PATTERN"><div className="bd-weekday-chart"><ResponsiveContainer width="100%" height="100%"><BarChart data={data.weekday} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}><CartesianGrid vertical={false} stroke="#E7ECF6" /><XAxis dataKey="name" tickLine={false} axisLine={false} /><YAxis tickLine={false} axisLine={false} allowDecimals={false} /><Tooltip formatter={(value: number, name: string) => [name === "Revenue" ? currency(value) : value, name]} /><Legend /><Bar dataKey="orders" name="Orders" fill="#8B5CF6" radius={[4, 4, 0, 0]} /><Bar dataKey="revenue" name="Revenue" fill="#0EA5C6" radius={[4, 4, 0, 0]} /></BarChart></ResponsiveContainer></div></Panel>
      <Panel title="Top customers" eyebrow="BY NET SPEND"><RankedList rows={data.topCustomers.map((row) => ({ label: row.name, detail: `${row.orders} orders · ${row.contact}`, value: currency(row.spent) }))} empty="No customers in this period" /></Panel>
    </div>
    <div className="bd-last-row"><span><Clock3 size={15} />{data.pendingOrders} orders waiting for processing</span><button className="bd-button secondary" onClick={() => onNavigate("orders")}>Open order queue <ArrowRight size={15} /></button><span className="bd-best-day">{data.bestDay ? `Best day: ${data.bestDay.label} · ${currency(data.bestDay.revenue)}` : "No top revenue day yet"}</span></div>
    <Panel title="Latest orders" eyebrow="RECENT ACTIVITY"><OrderTable rows={orders.slice(0, 5)} compact /></Panel>
  </div>;
}

function SearchField({ value, onChange, placeholder }: { value: string; onChange: (value: string) => void; placeholder: string }) {
  return <label className="bd-search"><Search size={16} /><input value={value} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} /></label>;
}

const ORDER_FILTERS = ["All", "Processing", "Confirmed", "Shipped", "Delivered", "Cancelled"] as const;

function OrdersView({ orders, loading, error, search, setSearch, selected, setSelected, updateStatus, deleteOrder, bulkDelete, pending }: { orders: Order[]; loading: boolean; error: Error | null; search: string; setSearch: (value: string) => void; selected: string[]; setSelected: (value: string[]) => void; updateStatus: (variables: { id: string; status: OrderStatus }) => void; deleteOrder: (id: string) => void; bulkDelete: (ids: string[]) => void; pending: boolean }) {
  const [status, setStatus] = useState<(typeof ORDER_FILTERS)[number]>("All");
  const shown = status === "All" ? orders : orders.filter((order) => order.status === status);
  const toggle = (id: string) => setSelected(selected.includes(id) ? selected.filter((item) => item !== id) : [...selected, id]);
  return <div className="bd-content">
    <div className="bd-page-intro"><div><h2>Order fulfilment</h2><p>Customer details and status for every order in the database.</p></div><a className="bd-button secondary" href="/api/admin/export/orders.csv"><Download size={15} /> Export CSV</a></div>
    <div className="bd-filters" role="group" aria-label="Filter by status">{ORDER_FILTERS.map((name) => <button key={name} aria-pressed={status === name} onClick={() => { setStatus(name); setSelected([]); }}>{name}<b>{name === "All" ? orders.length : orders.filter((order) => order.status === name).length}</b></button>)}</div>
    <div className="bd-list-toolbar"><SearchField value={search} onChange={setSearch} placeholder="Search ID, customer, phone, address, transaction..." />{selected.length > 0 && <button className="bd-button danger" disabled={pending} onClick={() => window.confirm(`Delete ${selected.length} selected order(s)? This cannot be undone.`) && bulkDelete(selected)}><Trash2 size={15} />Delete selected ({selected.length})</button>}<span>{shown.length} order{shown.length === 1 ? "" : "s"}</span></div>
    {loading ? <TableSkeleton rows={6} /> : error ? <div className="bd-state error">{error.message}</div> : <OrderTable rows={shown} selected={selected} onToggle={toggle} onStatus={updateStatus} onDelete={(id) => window.confirm("Permanently delete this order?") && deleteOrder(id)} pending={pending} />}
  </div>;
}

function OrderTable({ rows, compact = false, selected = [], onToggle, onStatus, onDelete, pending = false }: { rows: Order[]; compact?: boolean; selected?: string[]; onToggle?: (id: string) => void; onStatus?: (variables: { id: string; status: OrderStatus }) => void; onDelete?: (id: string) => void; pending?: boolean }) {
  const [receiptId, setReceiptId] = useState<string | null>(null);
  const receiptOrder = receiptId ? rows.find((order) => order.id === receiptId) : undefined;
  if (!rows.length) return <EmptyState label="No orders recorded yet" />;
  return <div className="bd-table-wrap">{receiptOrder && <OrderReceipt order={receiptOrder} onClose={() => setReceiptId(null)} onStatus={onStatus} pending={pending} />}<table className="bd-table"><thead><tr>{!compact && onToggle && <th><span className="sr-only">Select</span></th>}<th>Order</th><th>Customer</th><th>Product</th><th>Total</th><th>Status</th><th aria-label="Actions" /></tr></thead><tbody>{rows.map((order) => <tr key={order.id}>
    {!compact && onToggle && <td><input className="bd-check" type="checkbox" checked={selected.includes(order.id)} onChange={() => onToggle(order.id)} aria-label={`Select order ${order.id}`} /></td>}
    <td><strong>#{order.id}</strong><small>{dateTime(order.createdAt)}</small></td>
    <td><strong>{order.customerName}</strong><small>{order.customerContact}</small></td>
    <td><strong>{order.productName}</strong><small>{order.quantity} unit{order.quantity === 1 ? "" : "s"}{(order.freeQuantity ?? 0) > 0 ? ` + ${order.freeQuantity} free` : ""} · {order.paymentMethod}</small>{(order.color || order.size) && <small>{[order.color && `Color: ${order.color}`, order.size && `Size: ${order.size}`].filter(Boolean).join(" · ")}</small>}{order.transactionId && <small className="bd-txn">Txn {order.transactionId}</small>}<OrderFlags order={order} /><small className={order.paidAt ? "bd-paid" : "bd-unpaid"}>{order.paidAt ? `Paid ${dateTime(order.paidAt)}` : "Payment not received"}</small></td>
    <td><strong>{currency(order.total)}</strong><small>Delivery {dateOnly(order.deliveryDate)}</small></td>
    <td>{onStatus ? <select className={`bd-order-status ${order.status.toLowerCase()}`} value={order.status} disabled={pending} onChange={(event) => onStatus({ id: order.id, status: event.target.value as OrderStatus })}><option>Processing</option><option>Confirmed</option><option>Shipped</option><option>Delivered</option><option>Cancelled</option></select> : <span className={`bd-status-pill ${order.status.toLowerCase()}`}>{order.status}</span>}</td>
    <td><div className="bd-row-actions">{!compact && <SupplierCopy order={order} />}<button className="bd-button secondary compact" onClick={() => setReceiptId(order.id)} aria-label={`Open receipt for order ${order.id}`}><Receipt size={14} /> Receipt</button>{!compact && onDelete && <button className="bd-icon-button subtle-danger" onClick={() => onDelete(order.id)} disabled={pending} aria-label={`Delete order ${order.id}`} title="Delete order"><Trash2 size={15} /></button>}</div></td>
  </tr>)}</tbody></table></div>;
}

/** Copies everything a supplier needs to ship the order. */
function SupplierCopy({ order }: { order: Order }) {
  const [state, setState] = useState<"idle" | "done" | "failed">("idle");
  const copy = async () => {
    const units = order.quantity + (order.freeQuantity ?? 0);
    const text = [`Order #${order.id}`, `Product: ${order.productName}`, ...(order.color ? [`Color: ${order.color}`] : []), ...(order.size ? [`Size: ${order.size}`] : []), `Units to ship: ${units}`, "", order.customerName, order.address, `Phone: ${order.customerContact}`].join("\n");
    try { await navigator.clipboard.writeText(text); setState("done"); } catch { setState("failed"); }
    window.setTimeout(() => setState("idle"), 1800);
  };
  return <button type="button" className="bd-button secondary compact" onClick={() => void copy()}>{state === "done" ? <Check size={14} /> : <Copy size={14} />} {state === "done" ? "Copied" : state === "failed" ? "Copy failed" : "Supplier copy"}</button>;
}

/** Compact status chips for returns and refunds. The work itself happens in the Returns tab. */
function OrderFlags({ order }: { order: Order }) {
  const chips: { text: string; tone: "warn" | "ok" | "bad" }[] = [];
  if (order.returnStatus === "requested") chips.push({ text: "Return requested", tone: "warn" });
  if (order.returnStatus === "approved") chips.push({ text: "Return approved", tone: "ok" });
  if (order.returnStatus === "rejected") chips.push({ text: "Return rejected", tone: "bad" });
  if (order.refundStatus === "pending") chips.push({ text: "Refund due", tone: "warn" });
  if (order.refundStatus === "done") chips.push({ text: "Refunded", tone: "ok" });
  if (!chips.length) return null;
  return <span className="bd-chips">{chips.map((chip) => <span key={chip.text} className={`bd-chip ${chip.tone}`}>{chip.text}</span>)}</span>;
}

function ListenerBanner({ status, loading }: { status?: ListenerStatus; loading: boolean }) {
  if (loading || !status) return null;
  const minutes = status.lastSeen ? Math.floor((Date.now() - new Date(status.lastSeen).getTime()) / 60_000) : null;
  // The phone reports in about every 15 minutes, so 45 minutes of silence means something is wrong.
  let problem = "";
  if (minutes === null) problem = "The payment listener app has never connected. UPI payments will not be confirmed automatically.";
  else if (minutes > 45) problem = `The payment listener has been silent for ${minutes >= 120 ? `${Math.floor(minutes / 60)} hours` : `${minutes} minutes`}. Check that the Paytm phone is on, online, and the BuyDo Pay Listener app is running. UPI payments will not be confirmed until it is back.`;
  else if (status.listenerEnabled === false) problem = "Notification access is switched off for the BuyDo Pay Listener app. UPI payments will not be confirmed until you turn it back on.";
  if (!problem) return null;
  return <div className="bd-banner warn" role="alert"><strong>Payment listener problem</strong><span>{problem}</span></div>;
}

function PaymentsView({ payments, loading, error, orders, assign, dismiss, pending, actionError }: { payments: UnmatchedPayment[]; loading: boolean; error: Error | null; orders: Order[]; assign: (variables: { id: string; orderId: string }) => void; dismiss: (id: string) => void; pending: boolean; actionError: Error | null }) {
  const [choice, setChoice] = useState<Record<string, string>>({});
  return <div className="bd-content">
    <div className="bd-page-intro"><div><h2>Unmatched payments</h2><p>Money that reached Paytm but did not match any open UPI order (wrong amount, paid after the window, or not a store payment). Assign it to an order, or dismiss it.</p></div></div>
    {actionError && <div className="bd-state error">{actionError.message}</div>}
    {loading ? <ListSkeleton rows={3} /> : error ? <div className="bd-state error">{error.message}</div> : !payments.length ? <EmptyState label="No unmatched payments. Every payment found its order." /> : <div className="bd-pay-list">{payments.map((payment) => <div className="bd-pay-card" key={payment.id}>
      <div className="bd-pay-main"><strong>{currency(payment.amount)}</strong><span>from {payment.sender || "unknown"}</span><small>{dateTime(payment.postedAt)}</small><small>{payment.text}</small></div>
      <div className="bd-pay-actions">
        <select value={choice[payment.id] ?? ""} onChange={(event) => setChoice({ ...choice, [payment.id]: event.target.value })}>
          <option value="">Choose an unpaid UPI order…</option>
          {orders.map((order) => <option key={order.id} value={order.id}>#{order.id} · {order.customerName} · {currency(order.total)}</option>)}
        </select>
        <button className="bd-button" disabled={pending || !choice[payment.id]} onClick={() => assign({ id: payment.id, orderId: choice[payment.id] })}><Check size={14} /> Assign</button>
        <button className="bd-button secondary" disabled={pending} onClick={() => window.confirm("Dismiss this payment? It will leave this list.") && dismiss(payment.id)}>Dismiss</button>
      </div>
    </div>)}</div>}
  </div>;
}

function CustomersView({ customers, loading, error, search, setSearch }: { customers: Customer[]; loading: boolean; error: Error | null; search: string; setSearch: (value: string) => void }) {
  return <div className="bd-content">
    <div className="bd-page-intro"><div><h2>Customer records</h2><p>Grouped by checkout phone number. Details come directly from submitted orders.</p></div><span className="bd-data-stamp"><Users size={15} /> {customers.length} customers</span></div>
    <div className="bd-list-toolbar"><SearchField value={search} onChange={setSearch} placeholder="Search name, phone, or address..." /><span>{customers.length} matching records</span></div>
    {loading ? <ListSkeleton rows={5} /> : error ? <div className="bd-state error">{error.message}</div> : !customers.length ? <EmptyState label="No customers match this search" /> : <div className="bd-customer-list">{customers.map((customer) => <article className="bd-customer-row" key={customer.contact.toLowerCase()}><div className="bd-customer-main"><span className="bd-customer-avatar">{customer.name.slice(0, 1).toUpperCase()}</span><div><strong>{customer.name}</strong><a href={`tel:${customer.contact}`}>{customer.contact}</a><span>{customer.address}</span></div></div><div className="bd-customer-metric"><small>Orders</small><strong>{customer.orders}</strong></div><div className="bd-customer-metric"><small>Net spend</small><strong>{currency(customer.spent)}</strong></div><div className="bd-customer-metric"><small>Cancelled</small><strong>{customer.cancelled}</strong></div><div className="bd-customer-dates"><span>First order <b>{dateOnly(customer.firstOrder)}</b></span><span>Latest order <b>{dateOnly(customer.lastOrder)}</b></span></div></article>)}</div>}
  </div>;
}

function ProductImagePreview({ src, index }: { src: string; index: number }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);
  if (!src.trim() || failed) {
    return <div className="bd-image-preview empty"><ImagePlus size={19} /><span>{failed ? "Preview unavailable" : "Live preview"}</span></div>;
  }
  return <img className="bd-image-preview" src={src} alt={`Product image ${index + 1} preview`} onError={() => setFailed(true)} />;
}

function ColorPreview({ src }: { src: string }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);
  return src && !failed
    ? <img src={src} alt="" onError={() => setFailed(true)} />
    : <span className="bd-color-preview-fallback" aria-hidden="true">Color</span>;
}

function ProductStorefrontStrip({ product, onOpenStats }: { product: Product; onOpenStats: (productId: string) => void }) {
  const [state, setState] = useState<"idle" | "done" | "failed">("idle");
  const href = `${window.location.origin}/?product=${encodeURIComponent(product.id)}`;
  const copy = async () => {
    try { await navigator.clipboard.writeText(href); setState("done"); } catch { setState("failed"); }
    window.setTimeout(() => setState("idle"), 1800);
  };
  return (
    <div className="bd-product-strip">
      <a className="bd-product-link" href={href} target="_blank" rel="noreferrer" title="Open this product's storefront page in a new tab">
        <Eye size={13} />
        <span>{href.replace(/^https?:\/\//, "")}</span>
      </a>
      <button type="button" className="bd-strip-button" onClick={() => void copy()} aria-label={`Copy storefront link for ${product.name}`}>
        {state === "done" ? <Check size={13} /> : <Copy size={13} />}
        {state === "done" ? "Copied" : state === "failed" ? "Copy failed" : "Copy link"}
      </button>
      <button type="button" className="bd-strip-button" onClick={() => onOpenStats(product.id)}>
        <BarChart3 size={13} /> Statistics
      </button>
    </div>
  );
}

function ProductsView({ products, loading, error, saveProduct, deleteProduct, pending, onOpenStats }: { products: Product[]; loading: boolean; error: Error | null; saveProduct: (variables: { id?: string; data: ProductForm }) => Promise<Product>; deleteProduct: (id: string) => void; pending: boolean; onOpenStats: (productId: string) => void }) {
  const [form, setForm] = useState<ProductDraft | null>(null);
  const [editingId, setEditingId] = useState<string>();
  const [formError, setFormError] = useState("");
  const [previewUploading, setPreviewUploading] = useState(false);
  const startEdit = (product?: Product) => {
    setEditingId(product?.id);
    setForm({
      name: product?.name ?? "",
      category: product?.category ?? "General",
      productType: product?.productType ?? "physical",
      description: product?.description ?? "",
      price: product ? String(product.price) : "",
      compareAtPrice: product ? String(product.compareAtPrice) : "",
      stock: product ? String(product.stock) : "",
      rating: product ? String(product.rating) : "",
      reviewCount: product ? String(product.reviewCount) : "",
      images: product?.images.length ? [...product.images] : [""],
      highlights: product?.highlights.length ? [...product.highlights] : [""],
      bogoEnabled: product?.bogoEnabled ?? false,
      reviewsEnabled: product?.reviewsEnabled ?? true,
      codEnabled: product?.codEnabled ?? true,
      upiEnabled: product?.upiEnabled ?? true,
      bundles: (product?.bundles ?? []).map((bundle) => ({ quantity: String(bundle.quantity), price: String(bundle.price), label: bundle.label ?? "", badge: bundle.badge ?? "" })),
      colors: (product?.colors ?? []).map((name, index) => ({ name, image: product?.colorImages?.[index] ?? "" })),
      sizesText: (product?.sizes ?? []).join("\n"),
      digitalAssets: (product?.digitalAssets ?? []).map((asset) => ({ name: asset.name, key: asset.key, instructions: asset.instructions ?? "" })),
      digitalDownloadLimit: String(product?.digitalDownloadLimit ?? 0),
      previewImages: [...(product?.previewImages ?? [])],
      previewPageCount: String(product?.previewPageCount ?? 0),
    });
    setFormError("");
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!form) return;
    if (!form.codEnabled && !form.upiEnabled) {
      setFormError("Select at least one payment method: COD or UPI.");
      return;
    }
    if (form.productType === "digital") {
      if (!form.upiEnabled) {
        setFormError("Digital products require UPI payment.");
        return;
      }
      if (!form.digitalAssets.length || form.digitalAssets.some((asset) => !asset.key || !asset.name)) {
        setFormError("Add at least one uploaded digital file.");
        return;
      }
      const limit = Number(form.digitalDownloadLimit);
      if (!Number.isInteger(limit) || limit < 0 || limit > 1000) {
        setFormError("Download limit must be 0 (unlimited) or a whole number up to 1000.");
        return;
      }
      const previewCount = Number(form.previewPageCount);
      if (!Number.isInteger(previewCount) || previewCount < 0 || previewCount > form.previewImages.length) {
        setFormError("Free preview pages must be a whole number no greater than the uploaded page images.");
        return;
      }
    }
    const images = form.images.map((image) => image.trim()).filter(Boolean);
    if (!images.length) {
      setFormError("Add at least one product image URL.");
      return;
    }
    const bundles: { quantity: number; price: number; label?: string; badge?: string }[] = [];
    for (const [index, bundle] of form.bundles.entries()) {
      const quantity = Number(bundle.quantity);
      const price = Number(bundle.price);
      if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10) { setFormError(`Bundle ${index + 1}: quantity must be a whole number from 1 to 10.`); return; }
      if (!(price > 0)) { setFormError(`Bundle ${index + 1}: enter the total price for ${quantity} unit(s).`); return; }
      if (bundles.some((item) => item.quantity === quantity)) { setFormError(`Two bundles are for ${quantity} unit(s). Each bundle needs a different quantity.`); return; }
      bundles.push({ quantity, price, ...(bundle.label.trim() ? { label: bundle.label.trim() } : {}), ...(bundle.badge.trim() ? { badge: bundle.badge.trim() } : {}) });
    }
    bundles.sort((a, b) => a.quantity - b.quantity);
    const colorOptions = form.colors.filter((color) => color.name.trim() || color.image.trim());
    if (colorOptions.some((color) => !color.name.trim() || !color.image.trim())) {
      setFormError("Every color needs a name and a swatch image URL.");
      return;
    }
    if (colorOptions.length > 30 || colorOptions.some((color) => color.name.trim().length > 40)) {
      setFormError("Add up to 30 colors. Each color name can be up to 40 characters.");
      return;
    }
    const colorNames = colorOptions.map((color) => color.name.trim());
    if (new Set(colorNames.map((name) => name.toLowerCase())).size !== colorNames.length) {
      setFormError("Color names must be unique.");
      return;
    }
    const toOptions = (text: string) => {
      const seen = new Set<string>();
      return text.split("\n").map((value) => value.trim()).filter((value) => {
        const key = value.toLowerCase();
        if (!value || seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    };
    const sizes = toOptions(form.sizesText);
    if (sizes.some((value) => value.length > 40) || sizes.length > 30) {
      setFormError("Add up to 30 sizes. Each size can be up to 40 characters.");
      return;
    }
    try {
      await saveProduct({ id: editingId, data: {
        ...form,
        productType: form.productType,
        price: Number(form.price),
        compareAtPrice: Number(form.compareAtPrice),
        rating: Number(form.rating),
        reviewCount: Number(form.reviewCount),
        stock: form.productType === "digital" ? 0 : Number(form.stock),
        bogoEnabled: form.productType === "digital" ? false : form.bogoEnabled,
        codEnabled: form.productType === "digital" ? false : form.codEnabled,
        upiEnabled: form.productType === "digital" ? true : form.upiEnabled,
        bundles: form.productType === "digital" ? [] : bundles,
        colors: form.productType === "digital" ? [] : colorOptions.map((color) => color.name.trim()),
        colorImages: form.productType === "digital" ? [] : colorOptions.map((color) => color.image.trim()),
        sizes: form.productType === "digital" ? [] : sizes,
        digitalAssets: form.productType === "digital"
          ? form.digitalAssets.map((asset) => ({ name: asset.name.trim(), key: asset.key, ...(asset.instructions.trim() ? { instructions: asset.instructions.trim() } : {}) }))
          : [],
        digitalDownloadLimit: form.productType === "digital" ? Number(form.digitalDownloadLimit) : 0,
        previewImages: form.productType === "digital" ? form.previewImages : [],
        previewPageCount: form.productType === "digital" ? Number(form.previewPageCount) : 0,
        images,
        highlights: form.highlights.map((item) => item.trim()).filter(Boolean),
      } });
      setForm(null);
    } catch (saveError) {
      setFormError(saveError instanceof Error ? saveError.message : "Could not save product");
    }
  };
  const setTextList = (key: "images" | "highlights", value: string) => setForm((current) => current && ({ ...current, [key]: value.split("\n") }));
  const setImage = (index: number, value: string) => setForm((current) => current && ({ ...current, images: current.images.map((image, itemIndex) => itemIndex === index ? value : image) }));
  const addBundle = () => setForm((current) => current && ({ ...current, bundles: [...current.bundles, { quantity: String(current.bundles.length + 2), price: "", label: "", badge: "" }] }));
  const setBundle = (index: number, patch: Partial<BundleDraft>) => setForm((current) => current && ({ ...current, bundles: current.bundles.map((bundle, itemIndex) => itemIndex === index ? { ...bundle, ...patch } : bundle) }));
  const removeBundle = (index: number) => setForm((current) => current && ({ ...current, bundles: current.bundles.filter((_, itemIndex) => itemIndex !== index) }));
  const setColor = (index: number, patch: Partial<ColorDraft>) => setForm((current) => current && ({ ...current, colors: current.colors.map((color, itemIndex) => itemIndex === index ? { ...color, ...patch } : color) }));
  const addColor = () => setForm((current) => current && ({ ...current, colors: [...current.colors, { name: "", image: "" }] }));
  const removeColor = (index: number) => setForm((current) => current && ({ ...current, colors: current.colors.filter((_, itemIndex) => itemIndex !== index) }));
  const addImage = () => setForm((current) => current && ({ ...current, images: [...current.images, ""] }));
  const removeImage = (index: number) => setForm((current) => current && ({ ...current, images: current.images.length > 1 ? current.images.filter((_, itemIndex) => itemIndex !== index) : current.images }));
  const addDigitalAsset = () => setForm((current) => current && ({ ...current, digitalAssets: [...current.digitalAssets, { name: "", key: "", instructions: "" }] }));
  const removeDigitalAsset = (index: number) => setForm((current) => current && ({ ...current, digitalAssets: current.digitalAssets.filter((_, itemIndex) => itemIndex !== index) }));
  const setDigitalAsset = (index: number, patch: Partial<DigitalAssetDraft>) => setForm((current) => current && ({
    ...current,
    digitalAssets: current.digitalAssets.map((asset, itemIndex) => itemIndex === index ? { ...asset, ...patch } : asset),
  }));
  const uploadDigitalAsset = async (index: number, file: File) => {
    setDigitalAsset(index, { uploading: true });
    try {
      const prepared = await request<{ key: string; uploadUrl: string; filename: string }>("/api/admin/digital-upload", {
        method: "POST",
        body: JSON.stringify({ filename: file.name, contentType: file.type || "application/octet-stream", fileSize: file.size }),
      });
      const uploaded = await fetch(prepared.uploadUrl, { method: "PUT", headers: { "Content-Type": file.type || "application/octet-stream" }, body: file });
      if (!uploaded.ok) throw new Error(`Upload failed (${uploaded.status})`);
      setDigitalAsset(index, { name: file.name, key: prepared.key, uploading: false });
      setFormError("");
    } catch (error) {
      setDigitalAsset(index, { uploading: false });
      setFormError(error instanceof Error ? error.message : "Could not upload digital file");
    }
  };
  const uploadPreviewImages = async (files: FileList | null) => {
    if (!files?.length) return;
    const selected = Array.from(files);
    if (selected.length + (form?.previewImages.length ?? 0) > 30) {
      setFormError("Upload up to 30 preview page images per product.");
      return;
    }
    setPreviewUploading(true);
    try {
      for (const file of selected) {
        const contentType = file.type.toLowerCase();
        if (!["image/jpeg", "image/png", "image/webp"].includes(contentType)) {
          throw new Error("Preview pages must be JPG, PNG, or WebP images.");
        }
        const prepared = await request<{ key: string; uploadUrl: string }>("/api/admin/preview-upload", {
          method: "POST",
          body: JSON.stringify({ filename: file.name, contentType, fileSize: file.size }),
        });
        const uploaded = await fetch(prepared.uploadUrl, { method: "PUT", headers: { "Content-Type": contentType }, body: file });
        if (!uploaded.ok) throw new Error(`Preview image upload failed (${uploaded.status})`);
        setForm((current) => current && ({ ...current, previewImages: [...current.previewImages, prepared.key] }));
      }
      setFormError("");
    } catch (error) {
      setFormError(error instanceof Error ? error.message : "Could not upload preview images");
    } finally {
      setPreviewUploading(false);
    }
  };
  const movePreviewImage = (index: number, direction: -1 | 1) => setForm((current) => {
    if (!current) return current;
    const target = index + direction;
    if (target < 0 || target >= current.previewImages.length) return current;
    const previewImages = [...current.previewImages];
    [previewImages[index], previewImages[target]] = [previewImages[target], previewImages[index]];
    return { ...current, previewImages };
  });
  const removePreviewImage = (index: number) => setForm((current) => current && ({
    ...current,
    previewImages: current.previewImages.filter((_, itemIndex) => itemIndex !== index),
    previewPageCount: String(Math.min(Number(current.previewPageCount), current.previewImages.length - 1)),
  }));
  return <div className="bd-content">
    <div className="bd-page-intro"><div><h2>Product catalog</h2><p>Catalog data and available stock are managed live. Product and bundle prices are stored in INR (₹).</p></div><button className="bd-button primary" onClick={() => startEdit()}><Plus size={16} /> Add product</button></div>
    {loading ? <ListSkeleton rows={4} /> : error ? <div className="bd-state error">{error.message}</div> : <div className="bd-product-list">{products.map((product) => (
      <div className="bd-product-item" key={product.id}>
        <article className="bd-product-row">
          <img src={product.images[0]} alt="" />
          <div className="bd-product-info">
            <strong>{product.name}</strong>
            <small>{product.category} · {product.id}</small>
            <span className="bd-prod-flags">{product.codEnabled && <span className="bd-chip ok">COD</span>}{product.upiEnabled && <span className="bd-chip ok">UPI</span>}{product.bogoEnabled && <span className="bd-chip ok">Buy 1 Get 1</span>}{product.bundles?.length > 0 && <span className="bd-chip ok">{product.bundles.length} bundle{product.bundles.length > 1 ? "s" : ""}</span>}{product.colors?.length > 0 && <span className="bd-chip ok">{product.colors.length} color{product.colors.length > 1 ? "s" : ""}</span>}{product.sizes?.length > 0 && <span className="bd-chip ok">{product.sizes.length} size{product.sizes.length > 1 ? "s" : ""}</span>}{!product.reviewsEnabled && <span className="bd-chip bad">Reviews off</span>}</span>
          </div>
          <div><small>Price</small><strong>{currency(product.price)}</strong></div>
          <div><small>Available</small><strong className={product.stock < 10 ? "warning" : ""}>{product.stock}</strong></div>
          <button className="bd-button secondary compact" onClick={() => startEdit(product)}>Edit</button>
          <button className="bd-icon-button subtle-danger" aria-label={`Delete ${product.name}`} onClick={() => window.confirm(`Remove ${product.name} from the catalog? Existing orders stay in the database.`) && deleteProduct(product.id)} disabled={pending}><Trash2 size={15} /></button>
        </article>
        <ProductStorefrontStrip product={product} onOpenStats={onOpenStats} />
      </div>
    ))}{!products.length && <EmptyState label="No products in the catalog" />}</div>}
    {form && <div className="bd-modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && setForm(null)}><section className="bd-product-modal"><header><div><span className="bd-overline">CATALOG</span><h2>{editingId ? "Edit product" : "Add product"}</h2></div><button className="bd-icon-button" onClick={() => setForm(null)} aria-label="Close"><X size={17} /></button></header><form onSubmit={submit}>
      <section className="bd-switches" aria-label="Product type">
        <strong>Product type</strong>
        <div className="bd-product-type">
          <label className={form.productType === "physical" ? "active" : ""}>
            <input type="radio" name="productType" checked={form.productType === "physical"} onChange={() => setForm({ ...form, productType: "physical", codEnabled: true, upiEnabled: true })} />
            <Package size={18} /><span><strong>Physical product</strong><small>Ships to an address. Stock and COD/UPI apply.</small></span>
          </label>
          <label className={form.productType === "digital" ? "active" : ""}>
            <input type="radio" name="productType" checked={form.productType === "digital"} onChange={() => setForm({ ...form, productType: "digital", codEnabled: false, upiEnabled: true, stock: "0", bogoEnabled: false })} />
            <Download size={18} /><span><strong>Digital product</strong><small>Instant PDF, e-book or file delivery after UPI payment.</small></span>
          </label>
        </div>
      </section>
      {form.productType === "digital" && (
        <section className="bd-digital-editor">
          <header><div><strong>Digital files</strong><small>Upload PDF, ZIP or supported files to private Supabase Storage. Maximum 50 MB per file.</small></div><button type="button" className="bd-button secondary compact" onClick={addDigitalAsset} disabled={form.digitalAssets.length >= 20}><Plus size={14} /> Add file</button></header>
          {form.digitalAssets.map((asset, index) => (
            <div className="bd-digital-file" key={`digital-${index}`}>
              <label className="bd-digital-upload">
                <span>{asset.uploading ? "Uploading..." : asset.key ? "Replace file" : "Choose file"}</span>
                <input type="file" accept=".pdf,.zip,.epub,.png,.jpg,.jpeg,.webp,.mp3,.mp4,.doc,.docx,.txt" disabled={asset.uploading} onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = "";
                  if (file) void uploadDigitalAsset(index, file);
                }} />
              </label>
              <div className="bd-digital-details">
                <label><span>File name</span><input required value={asset.name} onChange={(event) => setDigitalAsset(index, { name: event.target.value })} placeholder="e.g. Complete guide.pdf" /></label>
                <label><span>Buyer instructions <small>optional</small></span><input maxLength={300} value={asset.instructions} onChange={(event) => setDigitalAsset(index, { instructions: event.target.value })} placeholder="e.g. Open the PDF on any device" /></label>
                {asset.key && <small className="bd-digital-ready">Uploaded securely</small>}
              </div>
              <button type="button" className="bd-icon-button subtle-danger" onClick={() => removeDigitalAsset(index)} aria-label={`Remove digital file ${asset.name || index + 1}`}><Trash2 size={15} /></button>
            </div>
          ))}
          {!form.digitalAssets.length && <p className="bd-digital-empty">No digital files yet. Add one or more files for this product.</p>}
          <div className="bd-form-grid"><label>Download limit<input type="number" min="0" max="1000" step="1" value={form.digitalDownloadLimit} onChange={(event) => setForm({ ...form, digitalDownloadLimit: event.target.value })} /><small>0 means unlimited downloads.</small></label></div>
          <section className="bd-preview-editor">
            <header><div><strong>Free book preview</strong><small>Upload page images in reading order. Only the selected first pages are shown publicly.</small></div>
              <label className="bd-button secondary compact"><ImagePlus size={14} /> {previewUploading ? "Uploading..." : "Add page images"}
                <input type="file" accept="image/jpeg,image/png,image/webp" multiple disabled={previewUploading || form.previewImages.length >= 30} onChange={(event) => { void uploadPreviewImages(event.target.files); event.target.value = ""; }} />
              </label>
            </header>
            <label className="bd-preview-count">Free pages to show<input type="number" min="0" max={form.previewImages.length} step="1" value={form.previewPageCount} onChange={(event) => setForm({ ...form, previewPageCount: event.target.value })} /><small>Choose 0 to hide the preview, or up to {form.previewImages.length} uploaded page images.</small></label>
            {form.previewImages.map((key, index) => <div className="bd-preview-page" key={key}>
              <span><strong>Page image {index + 1}</strong><small>{key.split("/").pop()}</small></span>
              <div><button type="button" className="bd-icon-button" onClick={() => movePreviewImage(index, -1)} disabled={index === 0} aria-label={`Move page ${index + 1} up`}><ChevronUp size={15} /></button><button type="button" className="bd-icon-button" onClick={() => movePreviewImage(index, 1)} disabled={index === form.previewImages.length - 1} aria-label={`Move page ${index + 1} down`}><ChevronDown size={15} /></button><button type="button" className="bd-icon-button subtle-danger" onClick={() => removePreviewImage(index)} aria-label={`Remove page image ${index + 1}`}><Trash2 size={15} /></button></div>
            </div>)}
            {!form.previewImages.length && <p className="bd-digital-empty">No page images uploaded. Add JPG, PNG, or WebP page images to offer a preview.</p>}
          </section>
        </section>
      )}
      <div className="bd-form-grid"><label>Name<input required value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} /></label><label>Category<input required value={form.category} onChange={(event) => setForm({ ...form, category: event.target.value })} /></label><label>Price<input required type="number" min="0" step="0.01" placeholder="e.g. 39.99" value={form.price} onChange={(event) => setForm({ ...form, price: event.target.value })} /></label><label>Compare-at price<input required type="number" min="0" step="0.01" placeholder="e.g. 69.99" value={form.compareAtPrice} onChange={(event) => setForm({ ...form, compareAtPrice: event.target.value })} /></label>{form.productType === "physical" && <label>Available stock<input required type="number" min="0" step="1" placeholder="e.g. 25" value={form.stock} onChange={(event) => setForm({ ...form, stock: event.target.value })} /></label>}<label>Rating<input required type="number" min="0" max="5" step="0.1" placeholder="0 to 5" value={form.rating} onChange={(event) => setForm({ ...form, rating: event.target.value })} /></label><label>Review count<input required type="number" min="0" step="1" placeholder="e.g. 0" value={form.reviewCount} onChange={(event) => setForm({ ...form, reviewCount: event.target.value })} /></label></div>
      <section className="bd-switches" aria-label="Product options">
        {form.productType === "physical" && <label className="bd-switch-row"><input type="checkbox" checked={form.bogoEnabled} onChange={(event) => setForm({ ...form, bogoEnabled: event.target.checked })} /><span className="bd-switch" aria-hidden="true" /><span><strong>Buy 1 Get 1 Free</strong><small>Every unit bought brings one free unit. Both come out of stock, and the customer sees it at billing.</small></span></label>}
        <label className="bd-switch-row"><input type="checkbox" checked={form.reviewsEnabled} onChange={(event) => setForm({ ...form, reviewsEnabled: event.target.checked })} /><span className="bd-switch" aria-hidden="true" /><span><strong>Accept customer reviews</strong><small>Delivered-order customers can review this product (the store-wide switch in the Reviews tab must also be on).</small></span></label>
      </section>
      <section className="bd-switches" aria-label="Accepted payment methods">
        <strong>Payment methods</strong>
        {form.productType === "physical" && <label className="bd-switch-row"><input type="checkbox" checked={form.codEnabled} onChange={(event) => setForm({ ...form, codEnabled: event.target.checked })} /><span className="bd-switch" aria-hidden="true" /><span><strong>Cash on delivery (COD)</strong><small>Allow customers to place this product as a COD order.</small></span></label>}
        <label className="bd-switch-row"><input type="checkbox" checked={form.upiEnabled} onChange={(event) => setForm({ ...form, upiEnabled: event.target.checked })} /><span className="bd-switch" aria-hidden="true" /><span><strong>UPI payment</strong><small>Allow customers to pay for this product using UPI.</small></span></label>
      </section>
      {form.productType === "physical" && <>
      <section className="bd-bundle-editor">
        <header><div><strong>Colors and sizes</strong><small>Optional. Colors need a swatch image URL; add sizes one per line.</small></div><button type="button" className="bd-button secondary compact" onClick={addColor} disabled={form.colors.length >= 30}><Plus size={14} /> Add color</button></header>
        {form.colors.map((color, index) => <div className="bd-color-row" key={`color-${index}`}><ColorPreview src={color.image} /><label><span>Color {index + 1}</span><input maxLength={40} placeholder="e.g. Midnight black" value={color.name} onChange={(event) => setColor(index, { name: event.target.value })} /></label><label><span>Swatch image URL</span><input type="url" placeholder="https://example.com/black-variant.jpg" value={color.image} onChange={(event) => setColor(index, { image: event.target.value })} /></label><button type="button" className="bd-icon-button subtle-danger" onClick={() => removeColor(index)} aria-label={`Remove color ${color.name || index + 1}`}><Trash2 size={15} /></button></div>)}
        <div className="bd-form-grid">
          <label>Sizes<textarea maxLength={1229} placeholder={"S\nM\nL\nXL"} value={form.sizesText} onChange={(event) => setForm({ ...form, sizesText: event.target.value })} /></label>
        </div>
      </section>
      <section className="bd-bundle-editor"><header><div><strong>Bundles</strong><small>Offers like "2 for ₹699". The price is the total for that many units. Leave empty for normal 1, 2, 3 quantity choices.</small></div><button type="button" className="bd-button secondary compact" onClick={addBundle} disabled={form.bundles.length >= 6}><Plus size={14} /> Add bundle</button></header>{form.bundles.map((bundle, index) => {
        const quantity = Number(bundle.quantity); const price = Number(bundle.price); const regular = Number(form.price) * quantity;
        const save = quantity > 0 && price > 0 && regular > price ? Math.round((1 - price / regular) * 100) : 0;
        return <div className="bd-bundle-row" key={`bundle-${index}`}><label><span>Units</span><input type="number" min="1" max="10" step="1" value={bundle.quantity} onChange={(event) => setBundle(index, { quantity: event.target.value })} /></label><label><span>Total price (₹)</span><input type="number" min="0" step="0.01" placeholder="e.g. 699" value={bundle.price} onChange={(event) => setBundle(index, { price: event.target.value })} /></label><label><span>Name <small>optional</small></span><input maxLength={40} placeholder="e.g. Family pack" value={bundle.label} onChange={(event) => setBundle(index, { label: event.target.value })} /></label><label><span>Badge <small>optional</small></span><input maxLength={24} placeholder="e.g. Most popular" value={bundle.badge} onChange={(event) => setBundle(index, { badge: event.target.value })} /></label><button type="button" className="bd-icon-button subtle-danger" onClick={() => removeBundle(index)} aria-label={`Remove bundle ${index + 1}`}><Trash2 size={15} /></button>{save > 0 && <small className="bd-bundle-save">Customer saves {save}% vs the normal price</small>}</div>;
      })}</section>
      </>}
      <label>Description<textarea required value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} /></label>
      <section className="bd-image-editor"><header><div><strong>Product images</strong><small>Paste an image URL to preview it. Each image has its own row.</small></div><button type="button" className="bd-button secondary compact" onClick={addImage}><ImagePlus size={14} /> Add image</button></header>{form.images.map((image, index) => <div className="bd-image-row" key={`image-${index}`}><ProductImagePreview src={image} index={index} /><label><span>Image {index + 1} URL</span><input type="url" value={image} onChange={(event) => setImage(index, event.target.value)} placeholder="https://example.com/product.jpg" /></label><button type="button" className="bd-icon-button subtle-danger" onClick={() => removeImage(index)} disabled={form.images.length === 1} aria-label={`Remove image ${index + 1}`} title="Remove image"><Trash2 size={15} /></button></div>)}</section>
      <label>Highlights <small>One per line</small><textarea value={form.highlights.join("\n")} onChange={(event) => setTextList("highlights", event.target.value)} /></label>
      {formError && <p className="bd-error">{formError}</p>}<footer><button type="button" className="bd-button secondary" onClick={() => setForm(null)}>Cancel</button><button className="bd-button primary" disabled={pending}>Save product <Check size={15} /></button></footer>
    </form></section></div>}
  </div>;
}

function ProductStatsView({ products, productId, onSelectProduct, data, loading, error, onRetry, fromDate, toDate }: {
  products: Product[];
  productId: string;
  onSelectProduct: (productId: string) => void;
  data?: ProductAnalytics;
  loading: boolean;
  error: Error | null;
  onRetry: () => void;
  fromDate: string;
  toDate: string;
}) {
  const [copyState, setCopyState] = useState<"idle" | "done" | "failed">("idle");
  const product = products.find((item) => item.id === productId) ?? products[0];
  const href = product ? `${window.location.origin}/?product=${encodeURIComponent(product.id)}` : "";
  useEffect(() => setCopyState("idle"), [productId]);
  const copy = async () => {
    if (!href) return;
    try { await navigator.clipboard.writeText(href); setCopyState("done"); } catch { setCopyState("failed"); }
    window.setTimeout(() => setCopyState("idle"), 1800);
  };
  const picker = (
    <label className="bd-product-picker">
      <Package size={15} />
      <select value={product?.id ?? ""} onChange={(event) => onSelectProduct(event.target.value)} aria-label="Choose a product" disabled={!products.length}>
        {products.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select>
      <ChevronDown size={14} />
    </label>
  );
  const intro = (text: string) => (
    <div className="bd-page-intro bd-product-stats-intro">
      <div><h2>Per-product performance</h2><p>{text}</p></div>
      {products.length > 0 && picker}
    </div>
  );

  if (loading) return <DashboardSkeleton />;
  if (!products.length) return <div className="bd-content">{intro("Add a product to the catalog and its orders, revenue and traffic will appear here.")}<EmptyState label="No products in the catalog yet" /></div>;
  if (error || !data || !product) return <div className="bd-content">{intro("Orders, revenue and traffic for one product at a time.")}<div className="bd-error-state"><div><span className="bd-overline">PRODUCT DATA UNAVAILABLE</span><strong>Product statistics could not load.</strong><small>{error?.message ?? "The product analytics endpoint returned no data."}</small></div><button className="bd-button secondary" onClick={onRetry}><RefreshCw size={14} /> Retry</button></div></div>;

  const k = data.kpis;
  const hasOrders = data.series.some((point) => point.revenue > 0 || point.orders > 0);
  const hasTraffic = data.series.some((point) => point.visits > 0 || point.clicks > 0);
  const info = data.product;
  const maxReview = Math.max(1, ...Object.values(data.reviews.breakdown));
  return <div className="bd-content">
    {intro("Orders, revenue and traffic for one product at a time. Product-level visits and clicks start from the day tracking went live.")}
    <section className="bd-panel bd-product-summary">
      <div className="bd-product-summary-main">
        {info.image ? <img src={info.image} alt="" /> : <span className="bd-product-summary-ph"><Package size={22} /></span>}
        <div>
          <span className="bd-overline">{info.category} / {info.id}</span>
          <h2>{info.name}</h2>
          <p>{info.productType === "digital" ? "Digital product" : `${info.stock} unit${info.stock === 1 ? "" : "s"} in stock`} / {currency(info.price)} / {fromDate} to {toDate}</p>
        </div>
      </div>
      <div className="bd-product-summary-actions">
        <a className="bd-button secondary compact" href={href} target="_blank" rel="noreferrer"><Eye size={14} /> Open product page</a>
        <button type="button" className="bd-button secondary compact" onClick={() => void copy()}>{copyState === "done" ? <Check size={14} /> : <Copy size={14} />} {copyState === "done" ? "Copied" : copyState === "failed" ? "Copy failed" : "Copy link"}</button>
      </div>
      <div className="bd-product-link-line"><span>{href}</span></div>
    </section>
    <div className="bd-metrics">
      <Metric label="Order value" value={k.revenue} delta={change(k.revenue, data.previous.revenue)} icon={CircleDollarSign} format="money" />
      <Metric label="Orders" value={k.orders} delta={change(k.orders, data.previous.orders)} icon={ShoppingBag} />
      <Metric label="Units sold" value={k.units} delta={change(k.units, data.previous.units)} icon={Package} />
      <Metric label="Visits" value={k.visits} delta={change(k.visits, data.previous.visits)} icon={Eye} />
      <Metric label="Product clicks" value={k.clicks} delta={change(k.clicks, data.previous.clicks)} icon={Activity} />
      <Metric label="Conversion" value={k.conversion} delta={change(k.conversion, data.previous.conversion)} icon={BarChart3} format="percent" />
    </div>
    <p className="bd-data-note">Order value counts non-cancelled orders for this product only. Visits and clicks were not tracked per product before this feature, so earlier traffic is not backfilled.</p>
    <div className="bd-charts-row">
      <Panel title="Order value and orders" eyebrow="DAILY TREND" className="bd-chart-panel">
        {!hasOrders ? <EmptyState label="No orders for this product in this period" /> : <div className="bd-chart"><ResponsiveContainer width="100%" height="100%"><AreaChart data={data.series} margin={{ top: 12, right: 8, left: 2, bottom: 0 }}><defs><linearGradient id="bd-product-revenue" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#4F6BED" stopOpacity={0.24} /><stop offset="95%" stopColor="#4F6BED" stopOpacity={0} /></linearGradient></defs><CartesianGrid vertical={false} stroke="#E7ECF6" /><XAxis dataKey="label" tickLine={false} axisLine={false} minTickGap={24} /><YAxis yAxisId="revenue" tickLine={false} axisLine={false} width={58} tickFormatter={(value: number) => `₹${value >= 1000 ? `${(value / 1000).toFixed(0)}k` : value}`} /><YAxis yAxisId="orders" orientation="right" tickLine={false} axisLine={false} width={30} allowDecimals={false} /><Tooltip formatter={(value: number, name: string) => [name === "Order value" ? currency(value) : value, name]} labelFormatter={(label) => `Date: ${label}`} /><Legend /><Area yAxisId="revenue" type="monotone" dataKey="revenue" name="Order value" stroke="#4F6BED" fill="url(#bd-product-revenue)" strokeWidth={2.5} /><Area yAxisId="orders" type="monotone" dataKey="orders" name="Orders" stroke="#8B5CF6" fill="transparent" strokeWidth={2} /></AreaChart></ResponsiveContainer></div>}
      </Panel>
      <Panel title="Visits and product clicks" eyebrow="TRAFFIC TREND" className="bd-chart-panel">
        {!hasTraffic ? <EmptyState label="No product traffic recorded in this period" /> : <div className="bd-chart"><ResponsiveContainer width="100%" height="100%"><LineChart data={data.series} margin={{ top: 12, right: 12, left: 0, bottom: 0 }}><CartesianGrid vertical={false} stroke="#E7ECF6" /><XAxis dataKey="label" tickLine={false} axisLine={false} minTickGap={24} /><YAxis tickLine={false} axisLine={false} allowDecimals={false} /><Tooltip formatter={(value: number, name: string) => [value.toLocaleString("en-US"), name]} labelFormatter={(label) => `Date: ${label}`} /><Legend /><Line type="monotone" dataKey="visits" name="Visits" stroke="#0EA5C6" strokeWidth={2.5} dot={false} /><Line type="monotone" dataKey="clicks" name="Product clicks" stroke="#8B5CF6" strokeWidth={2} dot={false} /></LineChart></ResponsiveContainer></div>}
      </Panel>
    </div>
    <div className="bd-insights-grid">
      <Panel title="Order status" eyebrow="FULFILMENT">
        <div className="bd-stat-lines">{data.byStatus.map((item) => <div key={item.name}><span>{item.name}</span><strong>{item.count}</strong></div>)}</div>
      </Panel>
      <Panel title="Payment mix" eyebrow="COD VS UPI">
        <div className="bd-stat-lines">{data.byPayment.map((item) => <div key={item.name}><span>{item.name} orders</span><strong>{item.count}</strong><span>{currency(item.revenue)}</span></div>)}</div>
      </Panel>
      <Panel title="Product health" eyebrow="STOCK & CONVERSION">
        <div className="bd-stat-lines">
          <div><span>Stock</span><strong>{info.productType === "digital" ? "Digital" : info.stock.toLocaleString("en-IN")}</strong></div>
          <div><span>Sold in range</span><strong>{data.inventory.soldInRange.toLocaleString("en-IN")}</strong></div>
          <div><span>Average per day</span><strong>{data.inventory.perDay.toLocaleString("en-IN")}</strong></div>
          <div><span>Stock cover</span><strong>{info.productType === "digital" ? "Unlimited" : data.inventory.daysLeft === null ? "No sales pace" : `${data.inventory.daysLeft} days`}</strong></div>
          <div><span>Average order value</span><strong>{currency(k.aov)}</strong></div>
          <div><span>Visit to click</span><strong>{k.clickRate.toFixed(1)}%</strong></div>
          <div><span>Cancelled orders</span><strong>{k.cancelRate.toFixed(1)}%</strong></div>
          <div><span>Buyers</span><strong>{k.customers.toLocaleString("en-IN")}</strong></div>
        </div>
      </Panel>
    </div>
    <div className="bd-insights-grid lower">
      <Panel title="All-time totals" eyebrow="SINCE FIRST ORDER">
        <div className="bd-stat-lines">
          <div><span>Revenue</span><strong>{currency(data.allTime.revenue)}</strong></div>
          <div><span>Orders</span><strong>{data.allTime.orders.toLocaleString("en-IN")}</strong></div>
          <div><span>Units sold</span><strong>{data.allTime.units.toLocaleString("en-IN")}</strong></div>
          <div><span>Tracked visits</span><strong>{data.allTime.visits.toLocaleString("en-IN")}</strong></div>
          <div><span>Tracked clicks</span><strong>{data.allTime.clicks.toLocaleString("en-IN")}</strong></div>
          <div><span>First order</span><strong>{data.allTime.firstOrderAt ? dateOnly(data.allTime.firstOrderAt) : "None yet"}</strong></div>
        </div>
      </Panel>
      <Panel title="Reviews" eyebrow="CUSTOMER FEEDBACK">
        <div className="bd-stat-lines">
          <div><span>Average rating</span><strong>{data.reviews.published ? `${data.reviews.average.toFixed(1)} / 5` : "No reviews"}</strong></div>
          <div><span>Published</span><strong>{data.reviews.published.toLocaleString("en-IN")}</strong></div>
          <div><span>Hidden</span><strong>{data.reviews.hidden.toLocaleString("en-IN")}</strong></div>
          <div><span>Total submitted</span><strong>{data.reviews.total.toLocaleString("en-IN")}</strong></div>
        </div>
        <div className="bd-review-bars">
          {["5", "4", "3", "2", "1"].map((star) => <div key={star}><span>{star} star</span><i><b style={{ width: `${Math.round(((data.reviews.breakdown[star] ?? 0) / maxReview) * 100)}%` }} /></i><strong>{data.reviews.breakdown[star] ?? 0}</strong></div>)}
        </div>
      </Panel>
    </div>
    <Panel title="Recent orders for this product" eyebrow="LATEST ORDERS">
      <OrderTable rows={data.recentOrders} compact />
    </Panel>
  </div>;
}

function DigitalDeliverySettings({ enabled, loading, switching, onToggle }: { enabled: boolean; loading: boolean; switching: boolean; onToggle: (enabled: boolean) => void }) {
  return (
    <div className="bd-content">
      <div className="bd-page-intro">
        <div><h2>Digital delivery</h2><p>Control Resend download emails separately from secure in-store downloads.</p></div>
      </div>
      {loading ? <ListSkeleton rows={2} /> : (
        <section className="bd-switches bd-delivery-settings">
          <label className="bd-switch-row">
            <input type="checkbox" checked={enabled} onChange={(event) => onToggle(event.target.checked)} disabled={switching} />
            <span className="bd-switch" aria-hidden="true" />
            <span>
              <strong>Send download email after payment</strong>
              <small>Requires RESEND_API_KEY, RESEND_FROM and a verified sending domain. Keep this off until DNS/domain verification is complete.</small>
            </span>
          </label>
          <div className="bd-delivery-fallback">
            <strong>{enabled ? "Email + in-store delivery ON" : "In-store delivery ON · Email OFF"}</strong>
            <p>Digital downloads always remain available on the confirmation screen and from My Orders after UPI payment is confirmed.</p>
          </div>
        </section>
      )}
    </div>
  );
}

const CURRENCY_NAMES: Record<string, string> = {
  INR: "Indian rupee", USD: "US dollar", EUR: "Euro", GBP: "British pound", CAD: "Canadian dollar",
  AUD: "Australian dollar", NZD: "New Zealand dollar", SGD: "Singapore dollar", AED: "UAE dirham",
  SAR: "Saudi riyal", JPY: "Japanese yen", CNY: "Chinese yuan", HKD: "Hong Kong dollar",
  PKR: "Pakistani rupee", BDT: "Bangladeshi taka", NPR: "Nepalese rupee", LKR: "Sri Lankan rupee",
  MYR: "Malaysian ringgit", IDR: "Indonesian rupiah", THB: "Thai baht", PHP: "Philippine peso",
  ZAR: "South African rand", CHF: "Swiss franc", KRW: "South Korean won", BRL: "Brazilian real", MXN: "Mexican peso",
};

function CurrencySettings({ rates, loading, error, onSaved }: { rates?: Record<string, number>; loading: boolean; error: Error | null; onSaved: () => void }) {
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false);
  const [saveError, setSaveError] = useState("");
  useEffect(() => {
    if (rates) setDraft(Object.fromEntries(Object.entries(rates).map(([code, rate]) => [code, String(rate)])));
  }, [rates]);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    setPending(true);
    setSaveError("");
    try {
      const currencyRates = Object.fromEntries(Object.entries(draft).map(([code, value]) => [code, Number(value)]));
      await request("/api/admin/currency-rates", { method: "PUT", body: JSON.stringify({ currencyRates }) });
      onSaved();
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "Could not save currency rates");
    } finally {
      setPending(false);
    }
  };

  return <div className="bd-content">
    <div className="bd-page-intro"><div><h2>Local display currencies</h2><p>Set the storefront display conversion for each currency. Product prices and payments remain in INR.</p></div><span className="bd-data-stamp"><CircleDollarSign size={15} /> INR is the source currency</span></div>
    <section className="bd-panel bd-currency-panel">
      <header><div><span className="bd-overline">MANUALLY CONFIGURED</span><h2>Exchange rates</h2></div></header>
      {loading ? <ListSkeleton rows={5} /> : error ? <div className="bd-state error">{error.message}</div> : <form onSubmit={save}>
        <p>Each value is how many units of that currency equal ₹1. Starter rates are prefilled; review and update them when needed. Rates are not automatically refreshed.</p>
        <div className="bd-currency-grid">{Object.entries(CURRENCY_NAMES).map(([code, name]) => <label key={code}><span><strong>{code}</strong><small>{name}</small></span><input aria-label={`${code} exchange rate`} type="number" min="0.000001" max="1000000" step="any" required disabled={code === "INR"} value={draft[code] ?? ""} onChange={(event) => setDraft((current) => ({ ...current, [code]: event.target.value }))} /></label>)}</div>
        <p className="bd-currency-note"><Check size={15} /> Checkout totals, UPI payment links, refunds, and recorded order amounts continue to use INR.</p>
        {saveError && <p className="bd-error">{saveError}</p>}
        <button className="bd-button primary" disabled={pending || loading}>{pending ? "Saving rates..." : "Save display rates"}<Check size={15} /></button>
      </form>}
    </section>
  </div>;
}

function DataTools({ database, loading, error, purge, pending }: { database?: DatabaseOverview; loading: boolean; error: Error | null; purge: (payload: Record<string, unknown>) => Promise<{ deleted: number }>; pending: boolean }) {
  const queryClient = useQueryClient();
  const [target, setTarget] = useState<"orders" | "analytics">("orders");
  const [age, setAge] = useState("30");
  const [status, setStatus] = useState("");
  const [confirmText, setConfirmText] = useState("");
  const [result, setResult] = useState("");
  const [all, setAll] = useState(false);
  const remove = async (event: FormEvent) => {
    event.preventDefault();
    if (confirmText !== "DELETE") return;
    setResult("");
    try {
      const payload: Record<string, unknown> = { target, confirm: confirmText };
      if (all) {
        payload.all = true;
      } else {
        payload.olderThanDays = Number(age);
        if (target === "orders" && status) payload.status = status;
      }
      const response = await purge(payload);
      if (response.deleted === 0) {
        setResult(`No ${target} records matched your filters. Nothing was deleted.`);
      } else {
        setResult(`${response.deleted} ${target} record(s) deleted.`);
      }
      setConfirmText("");
    } catch (purgeError) {
      setResult(purgeError instanceof Error ? `Error: ${purgeError.message}` : "Delete failed. Check your connection and try again.");
    }
  };
  return <div className="bd-content">
    <div className="bd-page-intro"><div><h2>Database and retention</h2><p>Inspect live table counts, then remove records with an explicit confirmation.</p></div><span className="bd-data-stamp"><Database size={15} /> Production database</span></div>
    {loading ? <div className="bd-skeleton-grid" role="status" aria-label="Reading database overview">{Array.from({ length: 5 }, (_, index) => <Skeleton key={index} className="bd-skeleton-metric" />)}</div> : error ? <div className="bd-state error">{error.message}</div> : database && <>
      <div className="bd-db-metrics"><div><span>Products</span><strong>{database.products}</strong></div><div><span>Orders</span><strong>{database.orders}</strong></div><div><span>Analytics days</span><strong>{database.analyticsDays}</strong></div><div><span>Oldest order</span><strong>{database.oldestOrder ? dateOnly(database.oldestOrder) : "None"}</strong></div><div><span>Latest order</span><strong>{database.newestOrder ? dateOnly(database.newestOrder) : "None"}</strong></div></div>
      <div className="bd-db-detail-grid"><Panel title="Orders by status" eyebrow="LIVE DATABASE"><div className="bd-stat-lines">{database.statuses.map((item) => <div key={item.status}><span>{item.status}</span><strong>{item.count}</strong></div>)}</div></Panel><Panel title="Table storage" eyebrow="POSTGRESQL"><div className="bd-stat-lines">{database.sizes.length ? database.sizes.map((item) => <div key={item.name}><span>{item.name}</span><strong>{(item.bytes / 1024).toFixed(1)} KB</strong></div>) : <p className="bd-muted">Storage size is unavailable for this database.</p>}</div></Panel></div>
    </>}
    <FreshStart request={request} onDone={() => queryClient.invalidateQueries()} />
    <section className="bd-danger-zone"><div><span className="bd-overline">DESTRUCTIVE ACTION</span><h2>Delete stored records</h2><p>Customer records are derived from orders. Deleting orders removes those records from customer views. This cannot be undone.</p></div>
      <form onSubmit={remove}>
        <label>Data type<select value={target} onChange={(event) => setTarget(event.target.value as "orders" | "analytics")}><option value="orders">Orders</option><option value="analytics">Daily analytics</option></select></label>
        <label className="bd-check-label"><input type="checkbox" checked={all} onChange={(event) => setAll(event.target.checked)} />Delete all {target}</label>
        {!all && <label>Older than<select value={age} onChange={(event) => setAge(event.target.value)}><option value="7">7 days</option><option value="30">30 days</option><option value="90">90 days</option><option value="180">180 days</option><option value="365">365 days</option></select></label>}
        {target === "orders" && !all && <label>Status filter<select value={status} onChange={(event) => setStatus(event.target.value)}><option value="">Any status</option><option>Processing</option><option>Confirmed</option><option>Shipped</option><option>Delivered</option><option>Cancelled</option></select></label>}
        <label>Type DELETE to confirm<input value={confirmText} onChange={(event) => setConfirmText(event.target.value)} autoComplete="off" /></label>
        <button className="bd-button danger" disabled={pending || confirmText !== "DELETE"}><Trash2 size={15} /> Delete matching data</button>
        {result && <p className={result.includes("deleted") ? "bd-success" : "bd-error"}>{result}</p>}
      </form>
    </section>
  </div>;
}

function RankedList({ rows, empty }: { rows: { label: string; detail: string; value: string }[]; empty: string }) {
  if (!rows.length) return <EmptyState label={empty} />;
  return <div className="bd-ranked">{rows.map((row, index) => <div key={row.label}><span className="bd-rank">{String(index + 1).padStart(2, "0")}</span><span className="bd-rank-name"><strong>{row.label}</strong><small>{row.detail}</small></span><b>{row.value}</b></div>)}</div>;
}

function EmptyState({ label }: { label: string }) {
  return <div className="bd-empty"><Boxes size={22} /><span>{label}</span></div>;
}

export { AdminApp };
