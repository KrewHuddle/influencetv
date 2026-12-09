"use client";
import useSWR from "swr";
import { swrFetcher } from "@/lib/api";
import { AdSales } from "@/components/ads/AdSales";
import { AdOrders } from "@/components/ads/AdOrders";
import { ImageAds } from "@/components/ads/ImageAds";

interface Report {
  totals: { impressions: number; revenueCents: number };
}
const dollars = (c?: number | null) => `$${((c ?? 0) / 100).toFixed(2)}`;

export default function AdminAdsPage() {
  const { data: report } = useSWR<Report>("/api/ads/report", swrFetcher, { shouldRetryOnError: false });
  return (
    <div className="px-6 py-6">
      <h1 className="text-[22px] font-black">Ad Sales</h1>
      <p className="mb-6 mt-1 text-[13px] text-itv-muted">
        Sponsorships, video ads and image ads across the network. Each channel&rsquo;s team sells its own from the Ads tab in its studio.
      </p>
      <div className="mb-6 grid grid-cols-2 gap-px bg-itv-border md:max-w-md">
        <div className="bg-itv-surface p-4">
          <p className="text-[9px] font-extrabold uppercase tracking-[2px] text-itv-faint">Ad views served</p>
          <p className="mt-2 text-[26px] font-black">{(report?.totals.impressions ?? 0).toLocaleString()}</p>
        </div>
        <div className="bg-itv-surface p-4">
          <p className="text-[9px] font-extrabold uppercase tracking-[2px] text-itv-faint">Value of views served</p>
          <p className="mt-2 text-[26px] font-black">{dollars(report?.totals.revenueCents)}</p>
        </div>
      </div>
      <AdOrders />
      <AdSales />
      <ImageAds />
    </div>
  );
}
