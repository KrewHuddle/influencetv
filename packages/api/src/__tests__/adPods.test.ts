import { midrollPoints } from "../services/adPods";

describe("midrollPoints", () => {
  it("breaks a 1-hour show about every 12 minutes", () => {
    expect(midrollPoints(3600, null)).toEqual([720, 1440, 2160, 2880]);
  });
  it("snaps to a natural pause within two minutes", () => {
    expect(midrollPoints(3600, [700, 1500, 2100, 2900])).toEqual([700, 1500, 2100, 2900]);
  });
  it("ignores pauses too far from the mark", () => {
    expect(midrollPoints(3600, [1000])[0]).toBe(720);
  });
  it("leaves short shows alone and keeps the last five minutes clear", () => {
    expect(midrollPoints(900, null)).toEqual([]);
    expect(midrollPoints(1000, null)).toEqual([]);
    expect(midrollPoints(1500, null)).toEqual([720]);
  });
});
