"use client";
import { useEffect, useState } from "react";
import useSWR from "swr";
import { X } from "lucide-react";
import { swrFetcher } from "@/lib/api";
import { API_URL } from "@/lib/constants";
import { useCartStore } from "@/store/cartStore";
import { useProductPanel } from "@/store/productPanelStore";
import { useToast } from "@/components/ui/Toast";
import { Button } from "@/components/ui/Button";
import { PriceTag } from "@/components/ui/PriceTag";
import { MakeOffer } from "@/components/shop/MakeOffer";
import { VariantPicker, cartItemFor, type ProductVariant } from "@/components/shop/VariantPicker";

interface Product {
  id: string;
  title: string;
  description: string | null;
  thumbnail_url: string | null;
  image_urls: string[] | null;
  base_price_cents: number;
  compare_at_price_cents: number | null;
  seller_name: string | null;
  kind?: "sold" | "affiliate";
  affiliate_network?: string | null;
  accepts_offers?: boolean;
  status?: string;
}

/**
 * A product opened from a show: slides in at the side while the show keeps
 * playing, no new window. Haggle TV items go in the cart right here; for a
 * retailer's item (Amazon), only the final "Buy" leaves the site.
 */
export function ProductPanel() {
  const { productId, source, close } = useProductPanel();
  const add = useCartStore((s) => s.add);
  const toggleCart = useCartStore((s) => s.toggle);
  const inCart = useCartStore((s) => s.items.reduce((n, i) => n + i.quantity, 0));
  const { toast } = useToast();
  const { data, error } = useSWR<{ product: Product; variants?: ProductVariant[] }>(productId ? `/api/shop/products/${productId}` : null, swrFetcher, {
    shouldRetryOnError: false,
  });
  const [img, setImg] = useState(0);
  const [variantId, setVariantId] = useState<string | null>(null);
  useEffect(() => {
    setImg(0);
    setVariantId(null);
  }, [productId]);
  const variants = data?.variants ?? [];
  const needsPick = variants.length > 1 && !variantId;
  useEffect(() => {
    if (!productId) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [productId, close]);

  if (!productId) return null;
  const p = data?.product;
  const images = p ? [p.thumbnail_url, ...(p.image_urls ?? [])].filter((u, i, a): u is string => !!u && a.indexOf(u) === i) : [];
  const outUrl = p
    ? `${API_URL}/api/shop/products/${p.id}/out?${new URLSearchParams({
        ...(source.videoId ? { v: source.videoId } : {}),
        ...(source.channelId ? { c: source.channelId } : {}),
        src: "panel",
      }).toString()}`
    : "#";

  return (
    <aside
      role="dialog"
      aria-label={p?.title ?? "Product"}
      className="fixed inset-x-0 bottom-0 z-drawer max-h-[70vh] overflow-y-auto border-t border-itv-border bg-itv-surface shadow-card md:inset-x-auto md:bottom-auto md:right-0 md:top-[var(--topbar-h)] md:h-[calc(100vh-var(--topbar-h))] md:max-h-none md:w-[380px] md:border-l md:border-t-0"
    >
      <div className="sticky top-0 flex items-center justify-between border-b border-itv-border bg-itv-surface px-4 py-3">
        <p className="text-[11px] font-bold uppercase tracking-wide text-itv-faint">
          {source.promotionId ? "Sponsored · " : ""}Shop while you watch
        </p>
        <button aria-label="Close" onClick={close} className="p-1 text-itv-faint hover:text-itv-text">
          <X size={18} />
        </button>
      </div>

      {error ? (
        <p className="p-4 text-sm text-itv-muted">Couldn&apos;t load this product.</p>
      ) : !p ? (
        <p className="p-4 text-sm text-itv-muted">Loading…</p>
      ) : (
        <div className="p-4">
          {images.length ? (
            <>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={images[img]} alt={p.title} className="aspect-square w-full bg-itv-surface2 object-contain" />
              {images.length > 1 && (
                <div className="mt-2 flex gap-2 overflow-x-auto">
                  {images.map((u, i) => (
                    <button key={u} onClick={() => setImg(i)} aria-label={`Image ${i + 1}`} className={`shrink-0 border ${i === img ? "border-itv-accent" : "border-itv-border"}`}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={u} alt="" className="h-14 w-14 bg-itv-surface2 object-contain" />
                    </button>
                  ))}
                </div>
              )}
            </>
          ) : null}

          <h2 className="mt-4 text-lg font-extrabold leading-snug">{p.title}</h2>
          {p.seller_name ? <p className="text-[12px] text-itv-muted">by {p.seller_name}</p> : null}
          <div className="my-3">
            {p.kind === "affiliate" && !p.base_price_cents ? (
              <span className="text-sm font-semibold text-itv-muted">See price at {p.affiliate_network || "the retailer"}</span>
            ) : (
              <PriceTag cents={p.base_price_cents} compareAtCents={p.compare_at_price_cents} />
            )}
          </div>

          {p.kind === "affiliate" ? (
            <>
              <a href={outUrl} target="_blank" rel="noopener sponsored" className="block">
                <Button className="w-full">Buy at {p.affiliate_network || "the retailer"}</Button>
              </a>
              <p className="mt-2 text-[11px] text-itv-faint">
                Sold and shipped by {p.affiliate_network || "the retailer"}; checkout opens there and the show keeps playing here.
                Influence TV may earn a commission.
              </p>
            </>
          ) : (
            <>
              <VariantPicker variants={variants} value={variantId} onChange={setVariantId} basePriceCents={p.base_price_cents} />
              <Button
                className="w-full"
                disabled={needsPick}
                onClick={() => {
                  add(cartItemFor(p, variants, variantId ?? (variants.length === 1 ? variants[0].id : null)));
                  toast({ title: "Added to cart", description: "Keep watching. Check out whenever you're ready." });
                }}
              >
                {needsPick ? "Pick a size" : "Add to cart"}
              </Button>
              {inCart > 0 && (
                <button onClick={() => toggleCart(true)} className="mt-2 w-full text-center text-[13px] font-bold text-itv-accent hover:underline">
                  View cart ({inCart}) and check out
                </button>
              )}
              {p.accepts_offers && <MakeOffer productId={p.id} priceCents={p.base_price_cents} />}
            </>
          )}

          {p.description && <p className="mt-5 whitespace-pre-line text-sm text-itv-muted">{p.description}</p>}
        </div>
      )}
    </aside>
  );
}
