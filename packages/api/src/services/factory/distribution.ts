/**
 * Where a factory series airs. Chosen before it goes live: a collection lists
 * the destinations its series may go to, and a series can narrow that when it
 * is published (or later, from its publish panel).
 *
 *   transit_app   Transit TV app: the show gets a Transit category.
 *   influence_tv  Influence TV On Demand: browse, search, show pages and the
 *                 Transit TV channel feed on Roku, Fire TV, web and mobile.
 *   linear        eligible for scheduled (live) channels.
 *
 * The Transit TV app reads only /api/transit, which lists shows by their
 * Transit category. Every other public catalogue endpoint is an Influence TV
 * surface and applies `factoryVideoAllowed` / `factoryShowAllowed`.
 */
export const DESTINATIONS = ["transit_app", "influence_tv", "linear"] as const;
export type Destination = (typeof DESTINATIONS)[number];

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
 * collection allows; nothing chosen means the collection's own list.
 */
export function resolveDestinations(chosen: readonly string[] | null | undefined, allowed: readonly string[] | null | undefined): Destination[] {
  const ok = (allowed ?? []).filter((d): d is Destination => (DESTINATIONS as readonly string[]).includes(d));
  if (chosen == null) {
    if (!ok.length) throw new DestinationError("NO_DESTINATION", "The collection has no destinations; edit it under Programming first");
    return ok;
  }
  const picked = [...new Set(chosen)];
  const bad = picked.filter((d) => !(DESTINATIONS as readonly string[]).includes(d));
  if (bad.length) throw new DestinationError("DESTINATION_NOT_ALLOWED", `Unknown destination: ${bad.join(", ")}`);
  const denied = picked.filter((d) => !ok.includes(d as Destination));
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
