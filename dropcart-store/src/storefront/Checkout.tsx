import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowRight, Check, ChevronLeft, LockKeyhole, Printer, Truck, X } from "lucide-react";
import {
  OrderInputPaymentMethod,
  useCreateOrder,
  useTrackAnalyticsEvent,
  type Order,
  type OrderInput,
  type Product,
} from "@workspace/api-client-react";
import { deviceHeaders, notifyOrdersChanged } from "@/lib/device";
import { DELIVERY_MAX_DAYS, POLICY_LINKS, daysFromNow, deliveryWindow, longDate, money } from "@/lib/store-config";

const EMPTY = { name: "", phone: "", street: "", apt: "", city: "", state: "", zip: "" };

function Summary({ product, quantity, free, total }: { product: Product; quantity: number; free: number; total: number }) {
  return (
    <div className="sum">
      <div className="sum-item">
        <img src={product.images[0]} alt="" />
        <div><strong>{product.name}</strong><span>Qty {quantity}{free > 0 ? ` + ${free} free` : ""}</span></div>
        <b>{money(total)}</b>
      </div>
      <dl>
        <div><dt>Shipping</dt><dd className="good">Free</dd></div>
        <div className="grand"><dt>Total</dt><dd>{money(total)}</dd></div>
      </dl>
    </div>
  );
}

export function Checkout({ product, initialQuantity, checkoutOpen, onClose }: {
  product: Product; initialQuantity: number; checkoutOpen: boolean; onClose: () => void;
}) {
  const [step, setStep] = useState<"shipping" | "payment">("shipping");
  const [form, setForm] = useState(EMPTY);
  const [order, setOrder] = useState<Order | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const createOrder = useCreateOrder({ request: { headers: deviceHeaders() } });
  const track = useTrackAnalyticsEvent();

  const quantity = initialQuantity;
  const free = product.bogoEnabled ? quantity : 0;
  const total = Math.round(product.price * quantity * 100) / 100;
  const address = [form.street, form.apt, `${form.city}, ${form.state.toUpperCase()} ${form.zip}`, "United States"]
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
          quantity,
          total,
          paymentMethod: OrderInputPaymentMethod.PAYPAL,
          deliveryDate: daysFromNow(DELIVERY_MAX_DAYS).toISOString().slice(0, 10),
          customerName: form.name.trim(),
          customerContact: form.phone,
          address,
        } as OrderInput,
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
              <Summary product={product} quantity={order.quantity} free={order.freeQuantity ?? 0} total={order.total} />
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
            <Summary product={product} quantity={quantity} free={free} total={total} />
            <form onSubmit={next} className="co-form">
              {field("name", "Full name", { autoComplete: "name" })}
              {field("phone", "Phone number", { type: "tel", inputMode: "numeric", autoComplete: "tel-national", pattern: "[0-9]{10}", maxLength: 10, placeholder: "10 digits", onChange: (event) => setForm({ ...form, phone: event.currentTarget.value.replace(/\D/g, "").slice(0, 10) }) })}
              {field("street", "Street address", { autoComplete: "address-line1" })}
              {field("apt", "Apartment, suite (optional)", { autoComplete: "address-line2", required: false })}
              {field("city", "City", { autoComplete: "address-level2" })}
              <div className="fld-row">
                {field("state", "State", { autoComplete: "address-level1", pattern: "[A-Za-z]{2}", maxLength: 2, placeholder: "CA", title: "Two-letter state code" })}
                {field("zip", "ZIP code", { autoComplete: "postal-code", inputMode: "numeric", pattern: "[0-9]{5}(-[0-9]{4})?", maxLength: 10 })}
              </div>
              <button className="btn wide">Continue to payment <ArrowRight size={17} /></button>
            </form>
          </>
        ) : (
          <>
            <h2>Payment</h2>
            <p className="co-lead">Estimated delivery {deliveryWindow()}.</p>
            <Summary product={product} quantity={quantity} free={free} total={total} />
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
