"use client";
import { useEffect, useState } from "react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import useSWR from "swr";
import { swrFetcher } from "@/lib/api";
import { useCartStore } from "@/store/cartStore";
import { Button } from "@/components/ui/Button";
import { PriceTag } from "@/components/ui/PriceTag";
import { rememberSourceFromUrl, type HaggleSource } from "@/lib/haggleSource";
import { API_URL } from "@/lib/constants";
import { MakeOffer } from "@/components/shop/MakeOffer";
import { VariantPicker, cartItemFor, type ProductVariant } from "@/components/shop/VariantPicker";

interface Product {
  id: string;
  title: string;
  description: string | null;
  thumbnail_url: string | null;
  base_price_cents: number;
  compare_at_price_cents: number | null;
  seller_name: string | null;
  seller_id: string;
  kind?: "sold" | "affiliate";
  affiliate_network?: string | null;
  accepts_offers?: boolean;
}

export default function ProductDetailPage({
  params,
}: {
  params: { productId: string };
}) {
  const { productId } = params;
  const router = useRouter();
  const add = useCartStore((s) => s.add);
  const { data, error, mutate } = useSWR<{ product: Product; variants?: ProductVariant[] }>(
    `/api/shop/products/${productId}`,
    swrFetcher,
    { shouldRetryOnError: false }
  );
  const product = data?.product;
  const [source, setSource] = useState<HaggleSource>({});
  const variants = data?.variants ?? [];
  const [variantId, setVariantId] = useState<string | null>(null);
  const needsPick = variants.length > 1 && !variantId;
  useEffect(() => setSource(rememberSourceFromUrl()), []);

  if (error)
    return (
      <div className="flex flex-col items-start gap-3 p-8">
        <p className="text-sm text-itv-muted">Couldn&apos;t load this product.</p>
        <Button size="sm" variant="subtle" onClick={() => mutate()}>
          Try again
        </Button>
      </div>
    );

  if (!product)
    return <div className="p-8 text-sm text-itv-muted">Loading…</div>;

  const addToCart = (): boolean => {
    if (needsPick) return false;
    add(cartItemFor(product, variants, variantId ?? (variants.length === 1 ? variants[0].id : null)));
    return true;
  };

  return (
    <div className="mx-auto grid max-w-4xl gap-8 px-6 py-8 md:grid-cols-2">
      <div className="relative aspect-square overflow-hidden rounded-xl bg-itv-surface2">
        {product.thumbnail_url && (
          <Image
            src={product.thumbnail_url}
            alt={product.title}
            fill
            priority
            unoptimized /* sellers link images from their own stores */
            sizes="(max-width: 768px) 100vw, 480px"
            className="object-contain"
          />
        )}
      </div>
      <div>
        <h1 className="font-display text-2xl">{product.title}</h1>
        <p className="mt-1 text-sm text-itv-muted">by {product.seller_name}</p>
        <p className="my-4">
          {product.kind === "affiliate" && !product.base_price_cents ? (
            <span className="text-[15px] font-semibold text-itv-muted">See price at {product.affiliate_network || "the retailer"}</span>
          ) : (
            <PriceTag
              cents={product.base_price_cents}
              compareAtCents={product.compare_at_price_cents}
              size="lg"
            />
          )}
        </p>
        {product.kind !== "affiliate" && (
          <VariantPicker variants={variants} value={variantId} onChange={setVariantId} basePriceCents={product.base_price_cents} />
        )}
        {product.description && (
          <p className="mb-6 text-sm text-itv-muted">{product.description}</p>
        )}
        {product.kind === "affiliate" ? (
          <div>
            <a
              href={`${API_URL}/api/shop/products/${product.id}/out?${new URLSearchParams({
                ...(source.videoId ? { v: source.videoId } : {}),
                ...(source.channelId ? { c: source.channelId } : {}),
                src: "web",
              }).toString()}`}
              target="_blank"
              rel="noopener sponsored"
            >
              <Button>Buy at {product.affiliate_network || "the retailer"}</Button>
            </a>
            <p className="mt-2 text-[11px] text-itv-faint">
              Sold and shipped by the retailer. Influence TV may earn a commission.
            </p>
          </div>
        ) : (
        <div className="flex gap-2">
          <Button disabled={needsPick} onClick={() => addToCart()}>{needsPick ? "Pick a size" : "Add to Cart"}</Button>
          <Button
            variant="ghost"
            disabled={needsPick}
            onClick={() => {
              if (addToCart()) router.push("/shop/checkout");
            }}
          >
            Buy Now
          </Button>
        </div>
        )}
        {product.kind !== "affiliate" && product.accepts_offers && (
          <MakeOffer productId={product.id} priceCents={product.base_price_cents} />
        )}
      </div>
    </div>
  );
}
