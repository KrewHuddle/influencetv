"use client";

export interface ProductVariant {
  id: string;
  name: string | null;
  price_cents: number | null;
}

/**
 * Sizes and colors (e.g. "Black / L"), as buttons. Print-on-demand items with
 * more than one choice need one picked before they go in the cart.
 */
export function VariantPicker({
  variants,
  value,
  onChange,
  basePriceCents,
}: {
  variants: ProductVariant[];
  value: string | null;
  onChange: (id: string) => void;
  basePriceCents: number;
}) {
  if (variants.length < 2) return null;
  const prices = new Set(variants.map((v) => v.price_cents ?? basePriceCents));
  return (
    <div className="my-4">
      <p className="mb-1.5 text-xs font-medium uppercase tracking-wide text-itv-muted">Size / option</p>
      <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Size or option">
        {variants.map((v) => {
          const on = v.id === value;
          return (
            <button
              key={v.id}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => onChange(v.id)}
              className={`rounded-lg border px-3 py-1.5 text-sm transition-colors ${
                on ? "border-itv-accent bg-itv-surface2 text-itv-text" : "border-itv-border text-itv-muted hover:border-itv-muted"
              }`}
            >
              {v.name ?? "Option"}
              {prices.size > 1 && <span className="ml-1.5 text-xs text-itv-faint">${((v.price_cents ?? basePriceCents) / 100).toFixed(2)}</span>}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** The cart item for a product in the chosen size (or the product itself). */
export function cartItemFor(
  p: { id: string; title: string; base_price_cents: number; thumbnail_url: string | null; is_digital?: boolean },
  variants: ProductVariant[],
  variantId: string | null
) {
  const v = variants.find((x) => x.id === variantId);
  return {
    productId: p.id,
    ...(v ? { variantId: v.id } : {}),
    title: v?.name ? `${p.title} — ${v.name}` : p.title,
    priceCents: v?.price_cents ?? p.base_price_cents,
    quantity: 1,
    thumbnail: p.thumbnail_url,
    digital: p.is_digital,
  };
}
