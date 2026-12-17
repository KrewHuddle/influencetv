import { searchTerms } from "../utils/searchTerms";

describe("video search words", () => {
  it("matches each word on its own, so punctuation between them doesn't matter", () => {
    expect(searchTerms("sunday nights feature film")).toEqual(["%sunday%", "%nights%", "%feature%", "%film%"]);
    expect(searchTerms("Sunday Nights | Feature Film")).toEqual(["%Sunday%", "%Nights%", "%Feature%", "%Film%"]);
  });
  it("gives nothing for a blank search", () => {
    expect(searchTerms("   ")).toEqual([]);
  });
  it("takes % and _ as typed, not as wildcards", () => {
    expect(searchTerms("100% a_b")).toEqual(["%100\\%%", "%a\\_b%"]);
  });
});
