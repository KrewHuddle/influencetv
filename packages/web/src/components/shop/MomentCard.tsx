"use client";
import { X } from "lucide-react";
import { useCartStore } from "@/store/cartStore";
import { useToast } from "@/components/ui/Toast";
import { useProductPanel } from "@/store/productPanelStore";
import { recordCardClick, retailerUrl, type Moment } from "@/lib/productCards";

const money = (c: number) => `$${(c / 100).toFixed(2)}`;

/**
 * The product card that slides up over a show while it keeps playing:
 * add to cart (Haggle TV items) or buy at the retailer (Amazon and the like).
 * Tapping the product opens its panel beside the show, not a new window.
 */
export function MomentCard({
  card,
  videoId,
  channelId,
  onDismiss,
}: {
  card: Moment;
  videoId?: string | null;
  channelId?: string | null;
  onDismiss: () => void;
}) {
  const add = useCartStore((s) => s.add);
  const { toast } = useToast();
  const linked = card.kind === "affiliate";
  const src = { videoId: videoId ?? null, channelId: channelId ?? null };
  const openPanel = useProductPanel((s) => s.open);
  const details = () => {
    recordCardClick(card);
    openPanel(card.productId, { ...src, promotionId: card.promotionId });
  };

  return (
    <div className="absolute bottom-4 left-1/2 z-20 flex w-[88%] max-w-md -translate-x-1/2 items-center gap-3 border-t-2 border-itv-accent bg-itv-surface/95 p-3 shadow-lg backdrop-blur">
      <button onClick={details} aria-label={`See ${card.title}`} className="shrink-0">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={card.thumbnailUrl || "/placeholder.svg"} alt="" className="h-14 w-14 bg-itv-bg object-contain" />
      </button>
      <button onClick={details} className="min-w-0 flex-1 text-left">
        {card.sponsored ? <p className="text-[10px] font-bold uppercase tracking-wide text-itv-faint">Sponsored</p> : null}
        <p className="truncate text-sm font-bold">{card.title}</p>
        <p className="text-[13px] font-bold text-itv-accent">
          {linked && !card.priceCents ? `See price at ${card.retailer || "the retailer"}` : money(card.priceCents)}
          <span className="ml-2 font-semibold text-itv-faint">Details ›</span>
        </p>
      </button>
      {linked ? (
        <a
          href={retailerUrl(card, src)}
          target="_blank"
          rel="noopener sponsored"
          onClick={() => recordCardClick(card)}
          className="shrink-0 bg-itv-accent px-3 py-2 text-xs font-extrabold text-itv-on-accent hover:brightness-110"
        >
          Buy at {card.retailer || "store"}
        </a>
      ) : (
        <button
          onClick={() => {
            recordCardClick(card);
            add({ productId: card.productId, title: card.title, priceCents: card.priceCents, quantity: 1, thumbnail: card.thumbnailUrl });
            toast({ title: "Added to cart", description: "Keep watching. Check out whenever you're ready." });
          }}
          className="shrink-0 bg-itv-accent px-3 py-2 text-xs font-extrabold text-itv-on-accent hover:brightness-110"
        >
          Add to cart
        </button>
      )}
      <button aria-label="Close" onClick={onDismiss} className="p-1.5 text-itv-faint hover:text-itv-text">
        <X size={16} />
      </button>
    </div>
  );
}
