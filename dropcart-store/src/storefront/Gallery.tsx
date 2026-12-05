import { useRef, useState, type TouchEvent } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { Product } from "@workspace/api-client-react";

export function Gallery({ product }: { product: Product }) {
  const [active, setActive] = useState(0);
  const startX = useRef(0);
  const count = product.images.length;
  const current = Math.min(active, count - 1);
  const off = product.compareAtPrice > product.price ? Math.round((1 - product.price / product.compareAtPrice) * 100) : 0;
  const go = (index: number) => setActive(((index % count) + count) % count);
  const onTouchEnd = (event: TouchEvent) => {
    const delta = event.changedTouches[0].clientX - startX.current;
    if (Math.abs(delta) > 40) go(current + (delta < 0 ? 1 : -1));
  };

  return (
    <div className="gal">
      <div className="gal-stage" onTouchStart={(event) => { startX.current = event.touches[0].clientX; }} onTouchEnd={onTouchEnd}>
        <img key={current} src={product.images[current]} alt={`${product.name}, photo ${current + 1} of ${count}`} />
        {off > 0 && <span className="gal-off">Save {off}%</span>}
        {count > 1 && (
          <>
            <button type="button" className="gal-arrow prev" aria-label="Previous photo" onClick={() => go(current - 1)}><ChevronLeft size={20} /></button>
            <button type="button" className="gal-arrow next" aria-label="Next photo" onClick={() => go(current + 1)}><ChevronRight size={20} /></button>
            <span className="gal-count">{current + 1} / {count}</span>
          </>
        )}
      </div>
      {count > 1 && (
        <div className="gal-thumbs">
          {product.images.map((image, index) => (
            <button key={image + index} type="button" aria-label={`Show photo ${index + 1}`} aria-pressed={index === current} onClick={() => go(index)}>
              <img src={image} alt="" loading="lazy" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
