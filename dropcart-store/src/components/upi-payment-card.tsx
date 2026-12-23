import { useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { Check, Clock3, Copy, Download, Plus, RefreshCcw, Smartphone } from "lucide-react";
import { customFetch, type Order } from "@workspace/api-client-react";
import { qrMatrix } from "@/lib/qr";
import { PayIcon } from "@/components/pay-icons";
import { UPI_PAYEE_NAME, UPI_VPA, UPI_WINDOW_SECONDS, upiLinks, upiNote } from "@/lib/upi";

const RING_R = 21;
const RING_C = 2 * Math.PI * RING_R;

const money = (value: number) => `₹${value.toLocaleString("en-IN", { minimumFractionDigits: Number.isInteger(value) ? 0 : 2, maximumFractionDigits: 2 })}`;
const isPhone = () => typeof navigator !== "undefined" && /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Fallback for browsers/contexts without the async clipboard API
    try {
      const field = document.createElement("textarea");
      field.value = text;
      field.style.position = "fixed";
      field.style.opacity = "0";
      document.body.appendChild(field);
      field.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(field);
      return ok;
    } catch {
      return false;
    }
  }
}

function UpiQr({ value }: { value: string }) {
  const { path, size } = useMemo(() => {
    const matrix = qrMatrix(value);
    const quiet = 4;
    let d = "";
    matrix.forEach((row, y) => {
      let x = 0;
      while (x < row.length) {
        if (!row[x]) {
          x++;
          continue;
        }
        let end = x;
        while (end < row.length && row[end]) end++;
        d += `M${x + quiet} ${y + quiet}h${end - x}v1h-${end - x}z`;
        x = end;
      }
    });
    return { path: d, size: matrix.length + quiet * 2 };
  }, [value]);
  return (
    <svg viewBox={`0 0 ${size} ${size}`} shapeRendering="crispEdges" role="img" aria-label="UPI payment QR code">
      <rect width={size} height={size} fill="#fff" />
      <path d={path} fill="#15171d" />
    </svg>
  );
}

const APPS = [
  { key: "phonepe", name: "PhonePe" },
  { key: "gpay", name: "Google Pay" },
  { key: "paytm", name: "Paytm" },
] as const;

// UPI apps don't accept more than this from a QR picked from the gallery (personal UPI IDs).
const GALLERY_QR_LIMIT = 2000;

/** Draws the payment QR as a PNG and saves it, so it can be picked from the gallery inside a UPI app. */
function saveQrImage(value: string, fileName: string) {
  const matrix = qrMatrix(value);
  const cell = 12;
  const quiet = 4;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = (matrix.length + quiet * 2) * cell;
  const ctx = canvas.getContext("2d");
  if (!ctx) return false;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#000";
  matrix.forEach((row, y) => row.forEach((on, x) => { if (on) ctx.fillRect((x + quiet) * cell, (y + quiet) * cell, cell, cell); }));
  const link = document.createElement("a");
  link.href = canvas.toDataURL("image/png");
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  return true;
}

// Blue verified badge (starburst with a white tick) shown next to the payee name.
function VerifiedTick() {
  return (
    <span className="upi-verified-badge" role="img" aria-label="Verified">
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path
          d="M12 1.4l2.5 1.9 3.1-.3 1.1 2.9 2.9 1.1-.3 3.1 1.9 2.5-1.9 2.5.3 3.1-2.9 1.1-1.1 2.9-3.1-.3L12 22.6l-2.5-1.9-3.1.3-1.1-2.9-2.9-1.1.3-3.1L.8 12l1.9-2.5-.3-3.1 2.9-1.1 1.1-2.9 3.1.3L12 1.4z"
          fill="#1d9bf0"
        />
        <path d="M7.6 12.3l2.8 2.8 6-6.2" fill="none" stroke="#fff" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </span>
  );
}

export function UpiPaymentCard({
  order,
  onCancel,
  onPaid,
  onExpired,
  endsAt: initialEndsAt,
}: {
  order: Order;
  /** Set when the card is reopened after a page reload, so the timer keeps running from where it was. */
  endsAt?: number;
  onCancel: () => void;
  onPaid: (paidAt: string | null) => void;
  /** The server cancelled the unpaid order (window over). */
  onExpired?: () => void;
}) {
  // The 7 minute window starts as soon as this card opens, whichever way the customer pays.
  const [endsAt, setEndsAt] = useState(() => initialEndsAt ?? Date.now() + UPI_WINDOW_SECONDS * 1000);
  const [now, setNow] = useState(() => Date.now());
  const [hint, setHint] = useState("");
  const [copied, setCopied] = useState(false);
  const [copiedId, setCopiedId] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(timer);
  }, []);

  const remaining = Math.max(0, Math.ceil((endsAt - now) / 1000));
  const expired = remaining === 0;
  const mm = String(Math.floor(remaining / 60)).padStart(2, "0");
  const ss = String(remaining % 60).padStart(2, "0");
  const progress = (remaining / UPI_WINDOW_SECONDS) * 100;

  // Amount comes from the order the server created, and is fixed inside the links.
  // The note is a friendly fixed text. The payment is recognised by its exact amount, not by the note.
  // `tr` identifies this order and `url` is the callback that brings the customer back to the store after paying.
  const links = useMemo(
    () =>
      upiLinks(order.total, {
        orderId: order.transactionId ?? "",
        returnUrl: typeof window !== "undefined" ? `${window.location.origin}${window.location.pathname}` : undefined,
      }),
    [order.total, order.transactionId],
  );
  const note = upiNote();

  // Razorpay: ask the server for this order's payment link. null = still asking.
  const [gateway, setGateway] = useState<{ enabled: boolean; url?: string; failed?: boolean } | null>(null);
  const openedKey = `buydo.rzp.${order.id}`;
  const loadLink = async () => {
    setGateway(null);
    try {
      const result = await customFetch<{ enabled: boolean; url?: string }>(`/api/orders/${encodeURIComponent(order.id)}/payment-link`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ transactionId: order.transactionId }),
      });
      setGateway(result);
      // Go straight to the payment page once. Coming back without paying must not bounce the customer again.
      if (result.enabled && result.url) {
        try {
          if (!window.sessionStorage.getItem(openedKey)) {
            window.sessionStorage.setItem(openedKey, "1");
            window.location.assign(result.url);
          }
        } catch { /* no storage: the Pay button still works */ }
      }
    } catch {
      setGateway({ enabled: true, failed: true });
    }
  };
  useEffect(() => {
    void loadLink();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [order.id]);

  const openApp = (event: MouseEvent<HTMLAnchorElement>) => {
    if (!isPhone()) {
      event.preventDefault();
      setHint("App buttons work on your phone. On this device, scan the QR code with your phone's UPI app.");
    }
  };

  const copyNote = async () => {
    if (await copyText(note)) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    }
  };

  const copyId = async () => {
    if (await copyText(UPI_VPA)) {
      setCopiedId(true);
      window.setTimeout(() => setCopiedId(false), 1800);
    }
  };

  const onPhone = isPhone();
  const byQr = order.total <= GALLERY_QR_LIMIT;
  const [saved, setSaved] = useState(false);
  // One tap comes first. The backup steps open once the customer has tried an app button, or on request.
  const [showBackup, setShowBackup] = useState(false);
  const saveQr = () => {
    if (saveQrImage(links.plainQr, `upi-qr-${order.total.toFixed(2)}.png`)) setSaved(true);
  };

  // Short success moment, then hand over to the parent (which shows the order confirmation)
  const markPaid = (paidAt: string | null) => {
    setSubmitted(true);
    window.setTimeout(() => onPaid(paidAt), 1700);
  };

  // The money is confirmed by the server (it sees the Paytm "received" notification). Ask every few seconds.
  const [checking, setChecking] = useState(false);
  const [returningFromApp, setReturningFromApp] = useState(false);
  const paidRef = useRef(false);
  const failures = useRef(0);
  const resumeTimer = useRef<number | null>(null);
  const checkPaid = async (manual = false) => {
    if (paidRef.current || !order.transactionId) return;
    if (!manual && (document.visibilityState === "hidden" || resumeTimer.current !== null)) return;
    if (manual && resumeTimer.current !== null) {
      window.clearTimeout(resumeTimer.current);
      resumeTimer.current = null;
      setReturningFromApp(false);
    }
    if (manual) setChecking(true);
    try {
      const result = await customFetch<{ paid: boolean; status?: string; paidAt?: string | null }>(
        `/api/orders/${encodeURIComponent(order.id)}/payment-status?transactionId=${encodeURIComponent(order.transactionId)}&t=${Date.now()}`,
        { cache: "no-store" },
      );
      failures.current = 0;
      if (result.paid && !paidRef.current) {
        paidRef.current = true;
        markPaid(result.paidAt ?? null);
      } else if (!result.paid && result.status === "Cancelled" && onExpired) {
        paidRef.current = true; // stop polling
        onExpired();
      } else if (manual && !result.paid) {
        setHint("We haven't received your payment yet. It usually shows up within a few seconds, please keep this window open.");
      }
    } catch {
      // A few failed checks in a row means the customer should know, instead of waiting silently.
      failures.current += 1;
      if (manual || failures.current >= 3) setHint("Couldn't check your payment right now. Please keep this window open or tap \"I've paid\" to try again.");
    } finally {
      if (manual) setChecking(false);
    }
  };
  useEffect(() => {
    const checkAfterResume = () => {
      if (document.visibilityState !== "visible") return;
      if (resumeTimer.current !== null) return;
      setReturningFromApp(true);
      resumeTimer.current = window.setTimeout(() => {
        resumeTimer.current = null;
        setReturningFromApp(false);
        void checkPaid();
      }, 1700);
    };
    const timer = window.setInterval(() => void checkPaid(), 3000);
    document.addEventListener("visibilitychange", checkAfterResume);
    window.addEventListener("focus", checkAfterResume);
    // Mobile browsers sometimes restore the page from the back-forward cache instead of firing focus/visibility.
    window.addEventListener("pageshow", checkAfterResume);
    window.addEventListener("online", checkAfterResume);
    checkAfterResume();
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", checkAfterResume);
      window.removeEventListener("focus", checkAfterResume);
      window.removeEventListener("pageshow", checkAfterResume);
      window.removeEventListener("online", checkAfterResume);
      if (resumeTimer.current !== null) window.clearTimeout(resumeTimer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [order.id, order.transactionId]);

  const restart = () => {
    setEndsAt(Date.now() + UPI_WINDOW_SECONDS * 1000);
    setNow(Date.now());
    setHint("");
  };

  return (
    <div className="modal-backdrop upi-layer" role="dialog" aria-modal="true" aria-label="Pay with UPI">
      <div className="upi-card">
        {submitted ? (
          <div className="upi-done">
            <svg className="upi-done-check" viewBox="0 0 64 64" aria-hidden="true">
              <circle cx="32" cy="32" r="28" />
              <path d="M20 33l8 8 17-19" />
            </svg>
            <strong>Thank you!</strong>
            <p>Payment confirmed. Completing your order...</p>
          </div>
        ) : (
          <>
            <div className="upi-top">
              <div className="upi-title-block">
                <span className="upi-title"><PayIcon brand="upi" size={22} /> Pay with UPI</span>
                <small>Order #{order.id}</small>
              </div>
              <span className={`upi-timer ${remaining <= 60 ? "low" : ""} ${expired ? "expired" : ""}`}>
                <svg className="upi-ring" viewBox="0 0 52 52" aria-hidden="true">
                  <defs>
                    <linearGradient id="upiRingOk" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#E2C17E" /><stop offset="1" stopColor="#A9843F" /></linearGradient>
                    <linearGradient id="upiRingLow" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#E2A184" /><stop offset="1" stopColor="#C2603F" /></linearGradient>
                  </defs>
                  <circle className="track" cx="26" cy="26" r={RING_R} />
                  <circle
                    className="bar"
                    cx="26"
                    cy="26"
                    r={RING_R}
                    stroke={remaining <= 60 ? "url(#upiRingLow)" : "url(#upiRingOk)"}
                    strokeDasharray={RING_C}
                    strokeDashoffset={RING_C * (1 - remaining / UPI_WINDOW_SECONDS)}
                    transform="rotate(-90 26 26)"
                  />
                </svg>
                <b>{mm}:{ss}</b>
              </span>
            </div>

            <div className="upi-amount">
              <small>Total amount to pay</small>
              <strong>{money(order.total)}</strong>
            </div>

            <div className="upi-order-summary">
              <div>
                <small>Order</small>
                <strong>{order.productName}</strong>
              </div>
              {(order.color || order.size || order.quantity) && (
                <p>{[order.quantity > 1 && `Qty ${order.quantity}`, order.color && `Colour ${order.color}`, order.size && `Size ${order.size}`].filter(Boolean).join(" · ")}</p>
              )}
            </div>

            {expired ? (
              <div className="upi-expired">
                <Clock3 size={26} />
                <strong>Payment window closed</strong>
                <p>We didn't receive your payment in time. You can try again for the same order.</p>
                <button type="button" className="primary-button wide" onClick={restart}><RefreshCcw size={16} /> Try again</button>
              </div>
            ) : gateway === null ? (
              <div className="upi-wait"><span className="upi-radar" /> Opening secure payment...</div>
            ) : gateway.enabled ? (
              <>
                {gateway.url ? (
                  <a className="upi-step-button upi-gateway-pay" href={gateway.url}>Pay {money(order.total)}</a>
                ) : (
                  <button type="button" className="upi-step-button upi-gateway-pay" onClick={() => void loadLink()}><RefreshCcw size={15} /> Payment page didn't load. Try again</button>
                )}
                <p className="upi-secure">Secure payment by Razorpay. You'll come back here automatically after paying.</p>
                {hint && <p className="upi-hint">{hint}</p>}
                <div className="upi-wait"><span className="upi-radar" /> {returningFromApp ? "Checking your payment..." : "Waiting for your payment..."}</div>
              </>
            ) : (
              <>
                <div className="upi-qr-block">
                  <div className="upi-qr">
                    <UpiQr value={onPhone ? links.plainQr : links.qr} />
                    <i className="c tl" /><i className="c tr" /><i className="c bl" /><i className="c br" />
                  </div>
                  <div className="upi-payee">
                    <strong>{UPI_PAYEE_NAME}</strong>
                    <VerifiedTick />
                  </div>
                  <p>Scan with any UPI app from another phone</p>
                </div>

                <div className="upi-divider"><span><Smartphone size={12} /> or pay on this phone</span></div>

                <div className="upi-apps">
                  {APPS.map((app) => (
                    <a key={app.key} className="upi-app" href={links[app.key]} onClick={(event) => { openApp(event); if (onPhone) setShowBackup(true); }}>
                      <span className="upi-app-plate"><PayIcon brand={app.key} size={40} /></span>
                      <strong>{app.name}</strong>
                    </a>
                  ))}
                  <a className="upi-app" href={links.generic} onClick={(event) => { openApp(event); if (onPhone) setShowBackup(true); }} aria-label="Choose another UPI app installed on your phone">
                    <span className="upi-app-plate upi-app-plus"><Plus size={22} /></span>
                    <strong>More</strong>
                  </a>
                </div>

                {onPhone && !showBackup && (
                  <button type="button" className="upi-backup-toggle" onClick={() => setShowBackup(true)}>Payment not working? Try this</button>
                )}
                {onPhone && showBackup && (
                  <>
                    <p className="upi-backup-title">App showed an error? Pay this way:</p>
                    <div className="upi-step">
                      <b>1</b>
                      {byQr ? (
                        <button type="button" className="upi-step-button" onClick={saveQr}>
                          {saved ? <><Check size={15} /> QR saved</> : <><Download size={15} /> Save QR code</>}
                        </button>
                      ) : (
                        <button type="button" className="upi-step-button" onClick={copyId}>
                          {copiedId ? <><Check size={15} /> UPI ID copied</> : <><Copy size={15} /> Copy UPI ID</>}
                        </button>
                      )}
                    </div>
                    <div className="upi-step">
                      <b>2</b>
                      <span>
                        {byQr
                          ? <>Open your UPI app, tap <strong>Scan QR</strong>, choose the <strong>gallery</strong> icon and pick the saved QR. Then come back here.</>
                          : <>Open your UPI app, tap <strong>pay to UPI ID</strong>, paste it and enter exactly <strong>{money(order.total)}</strong>. Then come back here.</>}
                      </span>
                    </div>
                    {byQr && <p className="upi-step-tip">QR not saving? Take a screenshot of this screen and pick that instead.</p>}
                  </>
                )}
                {hint && <p className="upi-hint">{hint}</p>}

                <dl className="upi-details">
                  <div><dt>Paying to</dt><dd>{UPI_PAYEE_NAME}</dd></div>
                  <div>
                    <dt>UPI ID</dt>
                    <dd className="upi-note">
                      <span>{UPI_VPA}</span>
                      <button type="button" className="upi-copy" onClick={copyId} aria-label="Copy UPI ID">
                        {copiedId ? <><Check size={12} /> Copied</> : <><Copy size={12} /> Copy</>}
                      </button>
                    </dd>
                  </div>
                  <div>
                    <dt>Note</dt>
                    <dd className="upi-note">
                      <span>{note}</span>
                      <button type="button" className="upi-copy" onClick={copyNote} aria-label="Copy note">
                        {copied ? <><Check size={12} /> Copied</> : <><Copy size={12} /> Copy</>}
                      </button>
                    </dd>
                  </div>
                </dl>
                <p className="upi-secure">Pay the exact amount shown (including paise). It is pre-filled in the app and is used to match your payment.</p>

                <div className="upi-wait"><span className="upi-radar" /> {returningFromApp ? "Checking your payment..." : "Waiting for your payment..."}</div>
              </>
            )}

            <div className="upi-actions">
              {!expired && <button type="button" className="upi-paid" disabled={checking} onClick={() => void checkPaid(true)}>{checking ? "Checking..." : "I've paid"}</button>}
              <button type="button" className="upi-cancel" onClick={onCancel}>Cancel payment</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
