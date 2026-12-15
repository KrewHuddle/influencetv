/**
 * Where a factory series airs. Micro-series are made for the Transit TV app
 * and air nowhere else: a collection's `destinations` and a series' override
 * may name `transit_app` only (migration 051 enforces it in the database, and
 * `resolveDestinations` / the zod schemas refuse anything else).
 *
 *   transit_app   Transit TV app: the show gets a Transit category.
 *   influence_tv  Influence TV On Demand: browse, search, show pages and the
 *                 Transit TV channel feed on Roku, Fire TV, web and mobile.
 *   linear        eligible for scheduled (live) channels.
 *
 * `influence_tv` and `linear` stay as names so the catalogue gates
 * (`factoryVideoAllowed` / `factoryShowAllowed`) and the linear scheduler keep
 * asking for them; no factory collection can hold them any more, so those
 * surfaces never list a factory series.
 *
 * The Transit TV app reads only /api/transit, which lists shows by their
 * Transit category; a show without one is invisible there, so a collection
 * going to the app must have a category (TRANSIT_CATEGORY_REQUIRED).
 */
export const DESTINATIONS = ["transit_app", "influence_tv", "linear"] as const;
export type Destination = (typeof DESTINATIONS)[number];

/** The destinations a factory collection or series may actually use. */
export const FACTORY_DESTINATIONS = ["transit_app"] as const;
export type FactoryDestination = (typeof FACTORY_DESTINATIONS)[number];

export const TRANSIT_CATEGORIES = ["drama", "motivation", "business", "cooking", "faith"] as const;
export type TransitCategory = (typeof TRANSIT_CATEGORIES)[number];

export const TRANSIT_CATEGORY_REQUIRED = "TRANSIT_CATEGORY_REQUIRED";
export const TRANSIT_CATEGORY_MESSAGE = "A collection in the Transit TV app needs a Transit category (drama, motivation, business, cooking or faith); set it under Programming";

/** True when these destinations put the show in the Transit TV app, which needs a category. */
export const needsTransitCategory = (destinations: readonly string[]): boolean => destinations.includes("transit_app");

export const DESTINATION_LABELS: Record<Destination, string> = {
  transit_app: "Transit TV app",
  influence_tv: "Influence TV On Demand",
  linear: "Linear channels",
};

export class DestinationError extends Error {
  constructor(public code: "NO_DESTINATION" | "DESTINATION_NOT_ALLOWED", message: string, public extra?: Record<string, unknown>) {
    super(message);
  }
}

/**
 * The destinations a series goes to: the ones chosen, checked against what its
 * collection allows; nothing chosen means the collection's own list. Only
 * `transit_app` can come out: a collection row that still names another
 * destination (before migration 051) is read as if it did not.
 */
export function resolveDestinations(chosen: readonly string[] | null | undefined, allowed: readonly string[] | null | undefined): Destination[] {
  const ok = (allowed ?? []).filter((d): d is FactoryDestination => (FACTORY_DESTINATIONS as readonly string[]).includes(d));
  if (chosen == null) {
    if (!ok.length) throw new DestinationError("NO_DESTINATION", "The collection has no destinations; edit it under Programming first");
    return ok;
  }
  const picked = [...new Set(chosen)];
  const bad = picked.filter((d) => !(DESTINATIONS as readonly string[]).includes(d));
  if (bad.length) throw new DestinationError("DESTINATION_NOT_ALLOWED", `Unknown destination: ${bad.join(", ")}`);
  const offApp = picked.filter((d) => !(FACTORY_DESTINATIONS as readonly string[]).includes(d));
  if (offApp.length) {
    throw new DestinationError("DESTINATION_NOT_ALLOWED",
      `Micro-series air only in the Transit TV app, not ${offApp.map((d) => DESTINATION_LABELS[d as Destination]).join(", ")}`,
      { denied: offApp, allowed: ok });
  }
  const denied = picked.filter((d) => !(ok as readonly string[]).includes(d));
  if (denied.length) {
    throw new DestinationError("DESTINATION_NOT_ALLOWED",
      `The collection does not go to ${denied.map((d) => DESTINATION_LABELS[d as Destination]).join(", ")}; allow it under Programming first`,
      { denied, allowed: ok });
  }
  if (!picked.length) throw new DestinationError("NO_DESTINATION", "Pick at least one destination");
  return picked as Destination[];
}

/** SQL: a series' effective destinations (`s` = micro_series alias, `pc` = its collection). */
export const effectiveDestinations = (s = "s", pc = "pc") => `COALESCE(${s}.destinations, ${pc}.destinations, '{}'::text[])`;

/**
 * SQL condition: the video is not a factory episode, or its series goes to
 * `dest`. `v` is the videos alias.
 */
export const factoryVideoAllowed = (dest: Destination, v = "v") =>
  `(${v}.factory_episode_id IS NULL OR EXISTS (
     SELECT 1 FROM micro_episodes fe JOIN micro_series fs ON fs.id = fe.series_id
     LEFT JOIN programming_collections fpc ON fpc.id = fs.collection_id
     WHERE fe.id = ${v}.factory_episode_id AND '${dest}' = ANY(${effectiveDestinations("fs", "fpc")})))`;

/** SQL condition: the show is not a factory show, or its series goes to `dest`. `s` is the shows alias. */
export const factoryShowAllowed = (dest: Destination, s = "s") =>
  `(NOT EXISTS (SELECT 1 FROM micro_series fs WHERE fs.show_id = ${s}.id) OR EXISTS (
     SELECT 1 FROM micro_series fs LEFT JOIN programming_collections fpc ON fpc.id = fs.collection_id
     WHERE fs.show_id = ${s}.id AND '${dest}' = ANY(${effectiveDestinations("fs", "fpc")})))`;

/** What a factory show's row should look like for these destinations. */
export function showStateFor(destinations: readonly string[], transitCategory: string | null): { status: "published" | "draft"; transit_category: string | null } {
  const inApp = destinations.includes("transit_app");
  const onDemand = inApp || destinations.includes("influence_tv");
  return { status: onDemand ? "published" : "draft", transit_category: inApp ? transitCategory : null };
}
