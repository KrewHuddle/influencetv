import { apportion, sharePercent, splitShares } from "../services/adShares";

describe("ad share", () => {
  it("is 50% for channels that pay to be on the platform and 40% otherwise", () => {
    expect(sharePercent({ is_paying: true, ad_share_percent: null })).toBe(50);
    expect(sharePercent({ is_paying: false, ad_share_percent: null })).toBe(40);
  });
  it("uses a channel's custom share when one is set, including zero", () => {
    expect(sharePercent({ is_paying: false, ad_share_percent: 65 })).toBe(65);
    expect(sharePercent({ is_paying: true, ad_share_percent: 0 })).toBe(0);
  });
  it("gives each channel its percent of what was earned there, rounded down", () => {
    expect(splitShares([{ channelId: "a", cents: 50_000, percent: 50 }, { channelId: "b", cents: 333, percent: 40 }]))
      .toEqual([{ channelId: "a", percent: 50, cents: 25_000 }, { channelId: "b", percent: 40, cents: 133 }]);
  });
  it("leaves out channels with nothing earned or a zero share", () => {
    expect(splitShares([{ channelId: "a", cents: 0, percent: 50 }, { channelId: "b", cents: 900, percent: 0 }])).toEqual([]);
  });
  it("splits an invoice by where views were served without exceeding the total", () => {
    const parts = apportion(10_000, [{ channelId: "a", revenue: 3 }, { channelId: "b", revenue: 1 }, { channelId: "c", revenue: 3 }]);
    expect(parts).toEqual([{ channelId: "a", cents: 4285 }, { channelId: "b", cents: 1428 }, { channelId: "c", cents: 4285 }]);
    expect(parts.reduce((n, p) => n + p.cents, 0)).toBeLessThanOrEqual(10_000);
  });
  it("splits nothing when no views were served", () => {
    expect(apportion(10_000, [])).toEqual([]);
  });
});
