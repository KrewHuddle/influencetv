// config/stripe reads the environment; only its fee table is used here.
jest.mock("../config/stripe", () => ({
  PLATFORM_FEE: { shop: 0.12, digitalBook: 0.1 },
  REFERRAL_PART_OF_FEE: 0.5,
}));

import { feeRateOf, formatFeePercent, referralCut } from "../services/bookFees";

describe("book fees", () => {
  it("charges 12% on print and signed copies, 10% on ebooks and audiobooks", () => {
    expect(formatFeePercent("print")).toBe(12);
    expect(formatFeePercent("signed")).toBe(12);
    expect(formatFeePercent("ebook")).toBe(10);
    expect(formatFeePercent("audiobook")).toBe(10);
  });

  it("reads a product's stored percent, falling back to the shop fee", () => {
    expect(feeRateOf("10.00")).toBeCloseTo(0.1);
    expect(feeRateOf(12)).toBeCloseTo(0.12);
    expect(feeRateOf(null)).toBeCloseTo(0.12);
    expect(feeRateOf("")).toBeCloseTo(0.12);
    expect(feeRateOf("abc")).toBeCloseTo(0.12);
  });

  it("gives the selling creator half the network's fee", () => {
    // $20 print book: $2.40 fee → $1.20 (6%). $20 ebook: $2.00 fee → $1.00 (5%).
    expect(referralCut(240)).toBe(120);
    expect(referralCut(200)).toBe(100);
    expect(referralCut(-5)).toBe(0);
  });
});
