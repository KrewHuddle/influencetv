"use client";
import { OffersList } from "@/components/shop/OffersList";

export default function MyOffersPage() {
  return (
    <div className="mx-auto max-w-2xl px-6 py-8">
      <h1 className="mb-1 font-display text-2xl">My offers</h1>
      <p className="mb-6 text-sm text-itv-muted">Offers you made on Haggle TV items. If a seller accepts, your saved card is charged.</p>
      <OffersList side="made" />
    </div>
  );
}
