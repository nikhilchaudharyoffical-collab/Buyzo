import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowRight, Check, ChevronLeft, LockKeyhole, Printer, Truck, X } from "lucide-react";
import {
  OrderInputPaymentMethod,
  useCreateOrder,
  useTrackAnalyticsEvent,
  type Order,
  type Product,
} from "@workspace/api-client-react";
import { deviceHeaders, notifyOrdersChanged } from "@/lib/device";
import { US_STATES } from "./us-states";
import { DELIVERY_MAX_DAYS, POLICY_LINKS, daysFromNow, deliveryWindow, longDate, money, priceFor } from "@/lib/store-config";

const EMPTY = { name: "", phone: "", street: "", apt: "", city: "", state: "", zip: "" };

function Summary({ product, quantity, free, total, color, size }: { product: Product; quantity: number; free: number; total: number; color?: string | null; size?: string | null }) {
  return (
    <div className="sum">
      <div className="sum-item">
        <img src={product.images[0]} alt="" />
        <div><strong>{product.name}</strong><span>Qty {quantity}{free > 0 ? ` + ${free} free` : ""}</span>{(color || size) && <small className="sum-variant">{[color && `Color: ${color}`, size && `Size: ${size}`].filter(Boolean).join(" · ")}</small>}</div>
        <b>{money(total)}</b>
      </div>
      <dl>
        <div><dt>Shipping</dt><dd className="good">Free</dd></div>
        <div className="grand"><dt>Total</dt><dd>{money(total)}</dd></div>
      </dl>
    </div>
  );
}

export function Checkout({ product, initialQuantity, color, size, checkoutOpen, onClose }: {
  product: Product; initialQuantity: number; color?: string; size?: string; checkoutOpen: boolean; onClose: () => void;
}) {
  const [step, setStep] = useState<"shipping" | "payment">("shipping");
  const [form, setForm] = useState(EMPTY);
  const [order, setOrder] = useState<Order | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const createOrder = useCreateOrder({ request: { headers: deviceHeaders() } });
  const track = useTrackAnalyticsEvent();

  // Fills city and state from the ZIP code. If the lookup fails, the customer simply types them.
  const [zipNote, setZipNote] = useState("");
  const zip5 = form.zip.slice(0, 5);
  useEffect(() => {
    setZipNote("");
    if (zip5.length !== 5) return;
    const controller = new AbortController();
    fetch(`https://api.zippopotam.us/us/${zip5}`, { signal: controller.signal })
      .then(async (response) => {
        if (response.status === 404) { setZipNote("We couldn't find this ZIP code. Please check it."); return; }
        if (!response.ok) return;
        const data = (await response.json()) as { places?: { "place name": string; "state abbreviation": string }[] };
        const place = data.places?.[0];
        if (!place) return;
        setForm((current) => ({ ...current, city: place["place name"], state: place["state abbreviation"] }));
        setZipNote(`${place["place name"]}, ${place["state abbreviation"]}`);
      })
      .catch(() => { /* offline or blocked: manual entry still works */ });
    return () => controller.abort();
  }, [zip5]);

  const quantity = initialQuantity;
  const free = product.bogoEnabled ? quantity : 0;
  const total = priceFor(product, quantity);
  const address = [form.street, form.apt, `${form.city}, ${form.state} ${form.zip}`, "United States"]
    .map((line) => line.trim()).filter(Boolean).join("\n");

  useEffect(() => { panel.current?.scrollTo({ top: 0 }); }, [step, order]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", onKey); document.body.style.overflow = ""; };
  }, [onClose]);

  const field = (key: keyof typeof EMPTY, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label className="fld">
      <span>{label}</span>
      <input required value={form[key]} onChange={(event) => setForm({ ...form, [key]: event.target.value })} {...props} />
    </label>
  );

  const next = (event: FormEvent) => { event.preventDefault(); setStep("payment"); };

  // Used only while CHECKOUT_TEST_MODE is on. PayPal replaces this call.
  const placeTestOrder = () => {
    createOrder.mutate(
      {
        data: {
          productId: product.id,
          productName: product.name,
          color,
          size,
          quantity,
          total,
          paymentMethod: OrderInputPaymentMethod.PAYPAL,
          deliveryDate: daysFromNow(DELIVERY_MAX_DAYS).toISOString().slice(0, 10),
          customerName: form.name.trim(),
          customerContact: form.phone,
          address,
        },
      },
      {
        onSuccess: (created) => {
          setOrder(created);
          notifyOrdersChanged();
          track.mutate({ data: { type: "buy", productId: product.id } });
        },
      },
    );
  };

  return (
    <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div ref={panel} className="purchase-modal" role="dialog" aria-modal="true" aria-label="Checkout">
        <button className="modal-close" onClick={onClose} aria-label="Close checkout"><X size={18} /></button>
        {!order && (
          <ol className="co-steps" aria-label="Checkout progress">
            <li className={step === "shipping" ? "active" : "done"}><span>{step === "shipping" ? 1 : <Check size={11} />}</span>Shipping</li>
            <li className={step === "payment" ? "active" : ""}><span>2</span>Payment</li>
          </ol>
        )}

        {order ? (
          <div className="done-state">
            <div className="done-check"><Check size={32} /></div>
            <h2>Thank you, {order.customerName.split(" ")[0]}!</h2>
            <p>Test order <strong>#{order.id}</strong> was created. No payment was taken.</p>
            <div className="invoice-printable">
              <Summary product={product} quantity={order.quantity} free={order.freeQuantity ?? 0} total={order.total} color={order.color} size={order.size} />
              <p className="ship-to"><strong>Ship to</strong>{order.customerName}{"\n"}{order.address}</p>
              <p className="ship-to"><strong>Estimated delivery by</strong>{longDate(order.deliveryDate)}</p>
            </div>
            <div className="co-actions">
              <button className="btn ghost" onClick={() => window.print()}><Printer size={16} /> Print receipt</button>
              <button className="btn" onClick={onClose}>Continue shopping</button>
            </div>
          </div>
        ) : step === "shipping" ? (
          <>
            <h2>Where should we send it?</h2>
            <p className="co-lead">We currently ship within the United States. No account needed.</p>
            <Summary product={product} quantity={quantity} free={free} total={total} color={color} size={size} />
            <form onSubmit={next} className="co-form">
              {field("name", "Full name", { autoComplete: "name" })}
              {field("phone", "Phone number", { type: "tel", inputMode: "numeric", autoComplete: "tel-national", pattern: "[0-9]{10}", placeholder: "10-digit US number", title: "Enter a 10-digit US phone number", onChange: (event) => {
                let digits = event.currentTarget.value.replace(/\D/g, "");
                if (digits.length === 11 && digits.startsWith("1")) digits = digits.slice(1); // drop the +1 country code
                setForm({ ...form, phone: digits.slice(0, 10) });
              } })}
              {field("street", "Street address", { autoComplete: "address-line1" })}
              {field("apt", "Apartment, suite (optional)", { autoComplete: "address-line2", required: false })}
              <label className="fld">
                <span>ZIP code</span>
                <input required value={form.zip} autoComplete="postal-code" inputMode="numeric" placeholder="5 digits, e.g. 10001" pattern="[0-9]{5}(-[0-9]{4})?"
                  onInvalid={(event) => event.currentTarget.setCustomValidity("Enter a 5-digit US ZIP code, for example 10001.")}
                  onChange={(event) => {
                    event.currentTarget.setCustomValidity("");
                    const digits = event.currentTarget.value.replace(/\D/g, "").slice(0, 9);
                    setForm({ ...form, zip: digits.length > 5 ? `${digits.slice(0, 5)}-${digits.slice(5)}` : digits });
                  }} />
              </label>
              <small className="zip-note" aria-live="polite">{zipNote}</small>
              <div className="fld-row">
                {field("city", "City", { autoComplete: "address-level2" })}
                <label className="fld">
                  <span>State</span>
                  <select required value={form.state} autoComplete="address-level1" onChange={(event) => setForm({ ...form, state: event.target.value })}>
                    <option value="">Select</option>
                    {US_STATES.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
                  </select>
                </label>
              </div>
              <button className="btn wide">Continue to payment <ArrowRight size={17} /></button>
            </form>
          </>
        ) : (
          <>
            <h2>Payment</h2>
            <p className="co-lead">Estimated delivery {deliveryWindow()}.</p>
            <Summary product={product} quantity={quantity} free={free} total={total} color={color} size={size} />
            <p className="ship-to"><strong>Ship to</strong>{form.name}{"\n"}{address}</p>

            {/* PayPal goes here: render the PayPal Buttons into this element. */}
            <div id="paypal-button-container" className="pay-slot">
              <LockKeyhole size={18} />
              <div><strong>PayPal checkout is coming soon</strong><span>Online payments are being set up. You won't be charged.</span></div>
            </div>
            {checkoutOpen && (
              <button className="btn wide" onClick={placeTestOrder} disabled={createOrder.isPending}>
                {createOrder.isPending ? "Creating test order..." : "Place test order (no payment)"}
              </button>
            )}
            {createOrder.isError && <p className="form-error">{(createOrder.error as { data?: { error?: string } } | null)?.data?.error ?? "We couldn't place the order. Please try again."}</p>}
            <p className="co-legal">By ordering you agree to our <a href={POLICY_LINKS.terms.href} target="_blank" rel="noreferrer">Terms of Service</a> and <a href={POLICY_LINKS.privacy.href} target="_blank" rel="noreferrer">Privacy Policy</a>.</p>
            <button type="button" className="btn ghost wide" onClick={() => { createOrder.reset(); setStep("shipping"); }}><ChevronLeft size={16} /> Edit shipping details</button>
            <p className="co-legal"><Truck size={13} /> Free shipping on every order</p>
          </>
        )}
      </div>
    </div>
  );
}
