"use client";
import { useEffect, useState } from "react";
import QRCode from "qrcode";

/** Haggle on the TV: products with a QR code to buy on your phone. */

export interface TVProduct {
  product_id: string;
  title: string;
  base_price_cents: number;
  thumbnail_url?: string | null;
}

const SITE = "https://influencetvnetwork.com";
const money = (c: number) => `$${(c / 100).toFixed(2)}`;

function Qr({ url }: { url: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    QRCode.toDataURL(url, { margin: 1, width: 240 })
      .then(setSrc)
      .catch(() => setSrc(null));
  }, [url]);
  // eslint-disable-next-line @next/next/no-img-element
  return src ? <img src={src} alt="" className="h-[8vw] w-[8vw] bg-white p-[0.3vw]" /> : <div className="h-[8vw] w-[8vw] bg-white" />;
}

/** The small corner tag saying there's something to buy. */
export function TVShopTag({ count }: { count: number }) {
  return (
    <div className="pointer-events-none fixed right-[4vw] top-[4vw] z-30 bg-itv-accent px-[1vw] py-[0.5vw] text-[1.1vw] font-bold">
      Shop this video ({count}) ▼
    </div>
  );
}

export function TVShopPanel({ products, videoId }: { products: TVProduct[]; videoId?: string }) {
  return (
    <div className="pointer-events-none fixed inset-y-0 right-0 z-30 flex w-[30vw] flex-col gap-[1.2vw] bg-black/95 px-[2vw] py-[4vw]">
      <p className="itv-eyebrow text-[1vw] text-itv-accent">Shop this video</p>
      <p className="text-[1.2vw] text-itv-muted">Scan with your phone camera to buy.</p>
      {products.slice(0, 3).map((p) => (
        <div key={p.product_id} className="flex items-center gap-[1.2vw]">
          <Qr url={`${SITE}/shop/product/${p.product_id}?${videoId ? `v=${videoId}&` : ""}src=tv`} />
          <div className="min-w-0">
            <p className="line-clamp-2 text-[1.3vw] font-semibold">{p.title}</p>
            <p className="mt-[0.3vw] text-[1.3vw] font-bold text-itv-cyan">{money(p.base_price_cents)}</p>
          </div>
        </div>
      ))}
      <p className="mt-auto text-[1vw] text-itv-muted">▲ Hide</p>
    </div>
  );
}

/** "Scan to give" for church and ministry channels that take gifts. */
export function TVGiveTag({ slug, name }: { slug: string; name: string }) {
  return (
    <div className="pointer-events-none fixed bottom-[4vw] right-[4vw] z-30 flex items-center gap-[1vw] bg-black/85 p-[0.8vw]">
      <Qr url={`${SITE}/give/${slug}?src=tv`} />
      <div className="max-w-[14vw]">
        <p className="itv-eyebrow text-[0.9vw] text-itv-accent">Scan to give</p>
        <p className="mt-[0.3vw] text-[1.1vw] font-semibold leading-tight">Support {name}</p>
      </div>
    </div>
  );
}

/** On a live channel: "scan to buy" for the product tagged on what is airing. */
export function TVBuyTag({ product, videoId }: { product: TVProduct; videoId: string }) {
  return (
    <div className="pointer-events-none fixed bottom-[4vw] left-[4vw] z-30 flex items-center gap-[1vw] bg-black/85 p-[0.8vw]">
      <Qr url={`${SITE}/shop/product/${product.product_id}?v=${videoId}&src=tv`} />
      <div className="max-w-[16vw]">
        <p className="itv-eyebrow text-[0.9vw] text-itv-accent">Scan to buy</p>
        <p className="mt-[0.3vw] line-clamp-2 text-[1.1vw] font-semibold leading-tight">{product.title}</p>
        <p className="mt-[0.2vw] text-[1.1vw] font-bold text-itv-cyan">{money(product.base_price_cents)}</p>
      </div>
    </div>
  );
}
