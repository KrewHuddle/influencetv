import { DestinationError, factoryShowAllowed, factoryVideoAllowed, resolveDestinations, showStateFor } from "../services/factory/distribution";

describe("factory destinations", () => {
  it("defaults to the collection's list when nothing is chosen (Transit-only since migration 051)", () => {
    expect(resolveDestinations(null, ["transit_app"])).toEqual(["transit_app"]);
    expect(resolveDestinations(undefined, ["transit_app", "linear"])).toEqual(["transit_app"]);
  });

  it("keeps a choice inside the collection's list; only the Transit TV app can be chosen", () => {
    expect(resolveDestinations(["transit_app"], ["transit_app", "influence_tv", "linear"])).toEqual(["transit_app"]);
    expect(resolveDestinations(["transit_app", "transit_app"], ["transit_app", "linear"])).toEqual(["transit_app"]);
    expect(() => resolveDestinations(["linear", "linear"], ["transit_app", "linear"])).toThrow(/only in the Transit TV app/);
  });

  it("refuses a destination the collection does not allow", () => {
    expect(() => resolveDestinations(["influence_tv"], ["transit_app"])).toThrow(DestinationError);
    try {
      resolveDestinations(["influence_tv", "linear"], ["transit_app"]);
    } catch (e) {
      expect((e as DestinationError).code).toBe("DESTINATION_NOT_ALLOWED");
      expect((e as DestinationError).extra).toEqual({ denied: ["influence_tv", "linear"], allowed: ["transit_app"] });
    }
  });

  it("refuses an empty or unknown choice, and a collection that goes nowhere", () => {
    expect(() => resolveDestinations([], ["transit_app"])).toThrow(/at least one/);
    expect(() => resolveDestinations(["youtube"], ["transit_app"])).toThrow(/Unknown destination/);
    expect(() => resolveDestinations(null, [])).toThrow(/no destinations/);
    expect(() => resolveDestinations(null, null)).toThrow(DestinationError);
  });

  it("publishes the show only for on-demand destinations and sets the Transit category only for the app", () => {
    expect(showStateFor(["transit_app"], "drama")).toEqual({ status: "published", transit_category: "drama" });
    expect(showStateFor(["influence_tv"], "drama")).toEqual({ status: "published", transit_category: null });
    expect(showStateFor(["linear"], "drama")).toEqual({ status: "draft", transit_category: null });
    expect(showStateFor(["transit_app", "linear"], null)).toEqual({ status: "published", transit_category: null });
  });

  it("builds SQL that lets non-factory titles through and checks the series' destinations", () => {
    const v = factoryVideoAllowed("influence_tv");
    expect(v).toContain("v.factory_episode_id IS NULL");
    expect(v).toContain("'influence_tv' = ANY(COALESCE(fs.destinations, fpc.destinations, '{}'::text[]))");
    const s = factoryShowAllowed("influence_tv", "sh");
    expect(s).toContain("fs.show_id = sh.id");
    expect(factoryVideoAllowed("linear", "x")).toContain("x.factory_episode_id");
  });
});
