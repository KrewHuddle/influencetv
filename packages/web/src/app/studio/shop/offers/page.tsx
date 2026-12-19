"use client";
import { OffersList } from "@/components/shop/OffersList";

export default function SellerOffersPage() {
  return (
    <div className="px-6 py-6">
      <h1 className="mb-1 font-display text-2xl">Offers</h1>
      <p className="mb-6 text-sm text-itv-muted">
        Buyers&apos; offers on your Buy It Now items. Accept and their saved card is charged right away; offers expire after 24 hours.
      </p>
      <OffersList side="received" />
    </div>
  );
}
