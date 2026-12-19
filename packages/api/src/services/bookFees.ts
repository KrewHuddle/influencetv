import { PLATFORM_FEE, REFERRAL_PART_OF_FEE } from "../config/stripe";

export const BOOK_FORMATS = ["print", "signed", "ebook", "audiobook"] as const;
export type BookFormat = (typeof BOOK_FORMATS)[number];

export const isDigitalFormat = (f: BookFormat): boolean => f === "ebook" || f === "audiobook";

/** The network's fee on a book format, as the percent stored on its product (12 print, 10 digital). */
export const formatFeePercent = (f: BookFormat): number =>
  Math.round((isDigitalFormat(f) ? PLATFORM_FEE.digitalBook : PLATFORM_FEE.shop) * 10000) / 100;

/** A product's fee as a fraction (its platform_fee_percent), or the shop default. */
export function feeRateOf(percent: string | number | null | undefined): number {
  const n = Number(percent);
  return percent != null && percent !== "" && Number.isFinite(n) && n >= 0 && n <= 50 ? n / 100 : PLATFORM_FEE.shop;
}

/** The creator's cut of an order's network fee (half of it), in whole cents. */
export const referralCut = (platformFeeCents: number): number => Math.floor(Math.max(0, platformFeeCents) * REFERRAL_PART_OF_FEE);
