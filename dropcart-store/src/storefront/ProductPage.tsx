import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowRight, Check, Gift, LockKeyhole, Package, PackageCheck, Plus, RotateCcw, ShieldCheck, Star, Truck } from "lucide-react";
import { customFetch, useListProducts, useTrackAnalyticsEvent, type Product } from "@workspace/api-client-react";
import { MyOrdersButton } from "@/components/my-orders";
import { ReviewsSection } from "@/components/reviews";
import { useReviews } from "@/lib/reviews";
import { DELIVERY_MAX_DAYS, DELIVERY_MIN_DAYS, POLICY_LINKS, RETURN_DAYS, daysFromNow, deliveryWindow, money, priceFor, shortDate } from "@/lib/store-config";
import { Gallery } from "./Gallery";
import { Checkout } from "./Checkout";

const logo = `${import.meta.env.BASE_URL}brand/logo.png`;

export function ProductPage() {
  const { data: products, isLoading, isError } = useListProducts();
  const track = useTrackAnalyticsEvent();
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(() => new URLSearchParams(window.location.search).get("p"));

  const visitSent = useRef(false);
  useEffect(() => {
    if (visitSent.current) return;
    visitSent.current = true;
    track.mutate({ data: { type: "visit", productId: null } });
    customFetch<{ checkoutOpen: boolean }>("/api/checkout/config")
      .then((config) => setCheckoutOpen(config.checkoutOpen))
      .catch(() => { /* stays closed */ });
  }, []);

  // Browser back/forward moves between products.
  useEffect(() => {
    const onPop = () => setSelectedId(new URLSearchParams(window.location.search).get("p"));
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  if (isLoading) return <div className="sf-state" role="status"><div className="sf-spinner" /><span>Loading the store</span></div>;
  if (isError || !products?.length) return <div className="sf-state"><Package size={30} /><h2>This product isn't available right now</h2><p>We're updating the store. Please check back in a few minutes.</p></div>;

  const product = products.find((item) => item.id === selectedId) ?? products[0];
  const others = products.filter((item) => item.id !== product.id);
  const select = (id: string) => {
    window.history.pushState(null, "", `?p=${encodeURIComponent(id)}`);
    setSelectedId(id);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };
  return <ProductView key={product.id} product={product} others={others} checkoutOpen={checkoutOpen} onSelect={select} onBuyClick={() => track.mutate({ data: { type: "click", productId: product.id } })} />;
}

function ProductView({ product, others, checkoutOpen, onSelect, onBuyClick }: { product: Product; others: Product[]; checkoutOpen: boolean; onSelect: (id: string) => void; onBuyClick: () => void }) {
  const reviews = useReviews(product.id);
  const [quantity, setQuantity] = useState(1);
  const [selectedColor, setSelectedColor] = useState(product.colors[0] ?? "");
  const [selectedSize, setSelectedSize] = useState(product.sizes[0] ?? "");
  const [open, setOpen] = useState(false);
  const [showSticky, setShowSticky] = useState(false);
  const cta = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => setOpen(false), []);

  // The bottom buy bar appears once the main button has scrolled out of view.
  useEffect(() => {
    const onScroll = () => setShowSticky((cta.current?.getBoundingClientRect().bottom ?? 1) < 0);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  const perUnit = product.bogoEnabled ? 2 : 1; // units shipped for every unit bought
  const maxQuantity = Math.floor(product.stock / perUnit);
  const soldOut = maxQuantity < 1;
  const bundles = [...(product.bundles ?? [])].sort((a, b) => a.quantity - b.quantity);
  const hasBundles = bundles.length > 0;
  const maxPick = Math.min(10, Math.max(1, maxQuantity));
  const choices = bundles.map((item) => item.quantity).filter((n) => n <= maxPick);
  if (!choices.length) choices.push(1);
  const chosen = hasBundles ? (choices.includes(quantity) ? quantity : choices[0]) : Math.min(Math.max(quantity, 1), maxPick);
  const total = priceFor(product, chosen);
  const fullPrice = product.compareAtPrice * chosen;
  const saving = Math.max(0, fullPrice - total);
  const missingOptions = (product.colors.length > 0 && !selectedColor) || (product.sizes.length > 0 && !selectedSize);
  const purchaseDisabled = soldOut || missingOptions;
  const buy = () => {
    if (missingOptions) return;
    onBuyClick();
    setOpen(true);
  };

  const faqs = [
    ["How long does shipping take?", `Orders usually arrive in ${DELIVERY_MIN_DAYS} to ${DELIVERY_MAX_DAYS} days. Shipping is free.`],
    ["Can I return it?", `Yes. You can request a return within ${RETURN_DAYS} days of delivery from My orders.`],
    ["How do I track or cancel my order?", "Open My orders at the top of the page on the device you ordered from. No login needed."],
    ["How do refunds work?", "Once a return is approved, the refund goes back to your original payment method."],
  ];

  return (
    <div className="sf">
      <div className="topline">
        <span><Truck size={14} /> Free US shipping</span>
        <span><RotateCcw size={14} /> {RETURN_DAYS}-day returns</span>
        {product.bogoEnabled && <span className="hot"><Gift size={14} /> Buy 1, Get 1 Free</span>}
      </div>
      <header className="hdr">
        <div className="wrap hdr-in">
          <a href={import.meta.env.BASE_URL} className="hdr-logo"><img src={logo} alt="BuyDo" /></a>
          <nav aria-label="Page sections"><a href="#why">Why you'll love it</a><a href="#ratings">Reviews</a><a href="#faq">FAQ</a></nav>
          <div className="hdr-end"><MyOrdersButton /><button className="btn small" onClick={buy} disabled={purchaseDisabled}>Buy now</button></div>
        </div>
      </header>

      <main>
        <section className="hero wrap">
          <div className="product-gallery-column">
            <Gallery product={product} />
            {(product.colors.length > 0 || product.sizes.length > 0) && (
              <div className="variant-options">
                {product.colors.length > 0 && (
                  <section className="variant-group" aria-labelledby="color-label">
                    <h2 id="color-label">Color{selectedColor ? `: ${selectedColor}` : ""}</h2>
                    <div className="variant-colors">
                      {product.colors.map((color, index) => {
                        const image = product.colorImages?.[index];
                        return (
                          <button
                            key={color}
                            type="button"
                            className={image ? "variant-color" : "variant-color image-failed"}
                            aria-label={`Choose ${color}`}
                            aria-pressed={selectedColor === color}
                            onClick={() => setSelectedColor(color)}
                          >
                            {image
                              ? <img src={image} alt="" onError={(event) => { event.currentTarget.style.display = "none"; event.currentTarget.parentElement?.classList.add("image-failed"); }} />
                              : null}
                            <span className="variant-color-fallback" aria-hidden="true">{color.slice(0, 1)}</span>
                          </button>
                        );
                      })}
                    </div>
                  </section>
                )}
                {product.sizes.length > 0 && (
                  <section className="variant-group" aria-labelledby="size-label">
                    <h2 id="size-label">Size{selectedSize ? `: ${selectedSize}` : ""}</h2>
                    <div className="variant-sizes">
                      {product.sizes.map((size) => (
                        <button key={size} type="button" aria-pressed={selectedSize === size} onClick={() => setSelectedSize(size)}>{size}</button>
                      ))}
                    </div>
                  </section>
                )}
                {missingOptions && <small className="variant-hint">Choose {product.colors.length > 0 && !selectedColor ? "a color" : ""}{product.colors.length > 0 && !selectedColor && product.sizes.length > 0 && !selectedSize ? " and " : ""}{product.sizes.length > 0 && !selectedSize ? "a size" : ""} to continue.</small>}
              </div>
            )}
          </div>
          <div className="buy">
            <span className="kicker">{product.category}</span>
            <h1>{product.name}</h1>
            {reviews.summary.count > 0 && (
              <a className="rating" href="#ratings"><Star size={15} fill="currentColor" /> <b>{reviews.summary.average.toFixed(1)}</b> · {reviews.summary.count} verified review{reviews.summary.count === 1 ? "" : "s"}</a>
            )}
            <div className="price">
              <strong>{money(hasBundles ? total : product.price)}</strong>
              {saving > 0 && <><s>{money(hasBundles ? fullPrice : product.compareAtPrice)}</s><span>You save {money(saving)}</span></>}
            </div>
            <p className="lead">{product.description}</p>
            <ul className="ticks">{product.highlights.map((item) => <li key={item}><Check size={14} />{item}</li>)}</ul>

            {!soldOut && hasBundles && (
              <fieldset className="packs">
                <legend>{hasBundles ? "Choose your bundle" : product.bogoEnabled ? "Choose your free-gift bundle" : "Choose quantity"}</legend>
                {choices.map((n) => {
                  const bundle = bundles.find((item) => item.quantity === n);
                  const price = priceFor(product, n);
                  const each = price / n;
                  return (
                    <label key={n} className={n === chosen ? "on" : ""}>
                      <input type="radio" name="pack" checked={n === chosen} onChange={() => setQuantity(n)} />
                      <span>
                        <b>{bundle?.label || (product.bogoEnabled ? `Buy ${n}, get ${n} free` : `${n} item${n > 1 ? "s" : ""}`)}{bundle?.badge && <em className="pack-badge">{bundle.badge}</em>}</b>
                        <small>{hasBundles && n > 1 ? `${money(each)} each · ` : ""}{n * perUnit} item{n * perUnit > 1 ? "s" : ""} shipped free</small>
                      </span>
                      <strong>{money(price)}</strong>
                    </label>
                  );
                })}
              </fieldset>
            )}

            {!soldOut && !hasBundles && (
              <div className="qty" role="group" aria-label="Quantity">
                <span>Quantity{product.bogoEnabled && <small>Buy {chosen}, get {chosen} free</small>}</span>
                <div><button type="button" onClick={() => setQuantity(chosen - 1)} disabled={chosen <= 1} aria-label="Less">−</button><b>{chosen}</b><button type="button" onClick={() => setQuantity(chosen + 1)} disabled={chosen >= maxPick} aria-label="More">+</button></div>
              </div>
            )}

            {product.stock <= 10 && !soldOut && <p className="low">Only {product.stock} left in stock</p>}
            <button ref={cta} className="btn wide big" onClick={buy} disabled={purchaseDisabled}>
              {soldOut ? "Sold out" : <>Buy now · {money(total)} <ArrowRight size={19} /></>}
            </button>
            <p className="cta-note"><LockKeyhole size={13} /> {checkoutOpen ? "Test mode: no payment is taken" : "PayPal checkout coming soon"}</p>

            <ol className="track" aria-label="Delivery timeline">
              <li><i><Package size={16} /></i><b>Order today</b><span>{shortDate(new Date())}</span></li>
              <li><i><Truck size={16} /></i><b>On its way</b><span>Free shipping</span></li>
              <li><i><PackageCheck size={16} /></i><b>Delivered</b><span>{deliveryWindow()}</span></li>
            </ol>
          </div>
        </section>

        <section className="why" id="why">
          <div className="wrap">
            <h2>Why you'll love it</h2>
            <div className="why-grid">
              {product.highlights.slice(0, 4).map((item, index) => (
                <article key={item}>
                  <img src={product.images[(index + 1) % product.images.length]} alt="" loading="lazy" />
                  <div><span>0{index + 1}</span><h3>{item}</h3></div>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section className="wrap perks">
          <article><Truck size={24} /><h3>Free shipping</h3><p>No delivery fee added at checkout.</p></article>
          <article><RotateCcw size={24} /><h3>{RETURN_DAYS}-day returns</h3><p>Request a return from My orders.</p></article>
          <article><ShieldCheck size={24} /><h3>Order tracking</h3><p>Follow every step without making an account.</p></article>
        </section>

        <div className="wrap"><ReviewsSection data={reviews} /></div>

        {others.length > 0 && (
          <section className="wrap more" aria-label="More products">
            <h2>More products</h2>
            <div className="more-grid">
              {others.map((item) => (
                <button key={item.id} type="button" className="more-card" onClick={() => onSelect(item.id)}>
                  <img src={item.images[0]} alt="" loading="lazy" />
                  <span>{item.name}</span>
                </button>
              ))}
            </div>
          </section>
        )}

        <section className="wrap faq" id="faq">
          <h2>Questions, answered</h2>
          <div>{faqs.map(([q, a]) => <details key={q}><summary>{q}<Plus size={18} /></summary><p>{a}</p></details>)}</div>
        </section>

        <section className="wrap">
          <div className="band">
            <div>
              <h2>{product.bogoEnabled ? "One for you. One free to share." : "Ready when you are."}</h2>
              <p>Order today, estimated delivery by {shortDate(daysFromNow(DELIVERY_MAX_DAYS))}.</p>
            </div>
            <button className="btn big" onClick={buy} disabled={soldOut}>{soldOut ? "Sold out" : <>Get yours · {money(hasBundles ? total : product.price)} <ArrowRight size={19} /></>}</button>
          </div>
        </section>
      </main>

      <footer className="ftr">
        <div className="wrap ftr-in">
          <div><span className="ftr-logo"><img src={logo} alt="BuyDo" /></span><p>Free US shipping and {RETURN_DAYS}-day returns.</p></div>
          <nav aria-label="Policies">
            <h4>Policies</h4>
            {Object.values(POLICY_LINKS).map((link) => <a key={link.href} href={link.href}>{link.label}</a>)}
          </nav>
          <small>© {new Date().getFullYear()} BuyDo. All rights reserved.</small>
        </div>
      </footer>

      <div className={`sticky ${showSticky && !open ? "show" : ""}`}>
        <img src={product.images[0]} alt="" />
        <div><b>{product.name}</b><span>{money(total)}{saving > 0 && <s>{money(fullPrice)}</s>}</span></div>
        <button className="btn" onClick={buy} disabled={purchaseDisabled}>{soldOut ? "Sold out" : "Buy now"}</button>
      </div>

      {open && <Checkout product={product} initialQuantity={chosen} color={selectedColor || undefined} size={selectedSize || undefined} checkoutOpen={checkoutOpen} onClose={close} />}
    </div>
  );
}
