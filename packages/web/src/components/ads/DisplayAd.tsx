"use client";
import useSWR from "swr";
import { swrFetcher } from "@/lib/api";
import { API_URL } from "@/lib/constants";

type Placement = "leaderboard" | "rectangle" | "billboard";
interface Ad {
  id: string;
  imageUrl: string;
  mobileImageUrl: string | null;
  clickUrl: string | null;
  alt: string;
  advertiserName: string;
}

// Width and shape each spot is designed for.
const BOX: Record<Placement, string> = {
  leaderboard: "w-full max-w-[728px] aspect-[728/90]",
  rectangle: "w-full max-w-[300px] aspect-[300/250]",
  billboard: "w-full max-w-[970px] aspect-[970/250]",
};

const swr = { shouldRetryOnError: false, revalidateOnFocus: false, revalidateIfStale: false } as const;

/** A banner in one of the website's ad spots; nothing at all when none is running. */
export function DisplayAd({ placement, channel, className = "" }: { placement: Placement; channel?: string | null; className?: string }) {
  const key = `/api/image-ads/serve?placement=${placement}${channel ? `&channel=${encodeURIComponent(channel)}` : ""}`;
  const { data } = useSWR<{ ad: Ad | null }>(key, swrFetcher, swr);
  const ad = data?.ad;
  if (!ad) return null;
  const img = (
    <picture>
      {placement === "leaderboard" && ad.mobileImageUrl ? <source media="(max-width: 767px)" srcSet={ad.mobileImageUrl} /> : null}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={ad.imageUrl} alt={ad.alt} className="h-full w-full object-contain" loading="lazy" />
    </picture>
  );
  // A phone banner is 320×50: the box takes that shape when the phone image is used.
  const box = placement === "leaderboard" && ad.mobileImageUrl ? "w-full max-w-[320px] aspect-[320/50] md:max-w-[728px] md:aspect-[728/90]" : BOX[placement];
  return (
    <aside aria-label="Advertisement" className={`flex flex-col items-center ${className}`}>
      <div className={`${box} overflow-hidden bg-itv-surface`}>
        {ad.clickUrl ? (
          <a href={`${API_URL}/api/image-ads/${ad.id}/click`} target="_blank" rel="sponsored noopener" className="block h-full w-full">
            {img}
          </a>
        ) : (
          img
        )}
      </div>
      <p className="mt-1 text-[10px] uppercase tracking-[1.5px] text-itv-faint">Ad · {ad.advertiserName}</p>
    </aside>
  );
}

/** "Presented by" a channel's (or the network's) sponsor, with their logo. */
export function SponsorLogo({ channel, className = "" }: { channel?: string | null; className?: string }) {
  const key = `/api/image-ads/serve?placement=sponsor_logo${channel ? `&channel=${encodeURIComponent(channel)}` : ""}`;
  const { data } = useSWR<{ ad: Ad | null }>(key, swrFetcher, swr);
  const ad = data?.ad;
  if (!ad) return null;
  // eslint-disable-next-line @next/next/no-img-element
  const logo = <img src={ad.imageUrl} alt={ad.alt} className="h-8 w-auto max-w-[150px] object-contain" loading="lazy" />;
  return (
    <div className={`flex items-center gap-2 ${className}`}>
      <span className="text-[10px] uppercase tracking-[1.5px] text-itv-faint">Presented by</span>
      {ad.clickUrl ? (
        <a href={`${API_URL}/api/image-ads/${ad.id}/click`} target="_blank" rel="sponsored noopener">{logo}</a>
      ) : (
        logo
      )}
    </div>
  );
}
