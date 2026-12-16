import { query } from "../config/database";
import { pushNewEpisodes } from "./push";

// Held videos: finished, hidden, and waiting for a release (migration 056).

interface Released { id: string; show_id: string | null; title: string }

/** Released rows go public now, count as new, and alert the phones. */
const RELEASE = `hold_release = FALSE, release_at = NULL, updated_at = NOW(),
  published_at = CASE WHEN status = 'scheduled' THEN NOW() ELSE published_at END,
  show_added_at = CASE WHEN status = 'scheduled' AND show_id IS NOT NULL THEN NOW() ELSE show_added_at END,
  status = CASE WHEN status = 'scheduled' THEN 'ready'::video_status ELSE status END`;

async function tellPhones(rows: Released[]): Promise<void> {
  const byShow = new Map<string, string[]>();
  for (const r of rows) if (r.show_id) byShow.set(r.show_id, [...(byShow.get(r.show_id) ?? []), r.id]);
  for (const [showId, ids] of byShow) await pushNewEpisodes(showId, ids);
}

/**
 * Release one video now. Still processing: the hold comes off and it goes
 * public as soon as it finishes. Returns whether it is public already.
 */
export async function releaseNow(videoId: string): Promise<{ live: boolean } | null> {
  const { rows } = await query<Released & { status: string }>(
    `UPDATE videos SET ${RELEASE} WHERE id = $1 AND hold_release RETURNING id, show_id, title, status`,
    [videoId]
  );
  if (!rows[0]) return null;
  const live = rows[0].status === "ready";
  if (live) await tellPhones(rows);
  return { live };
}

/** Release everything whose time has come. Safe to run from two workers at once. */
export async function releaseDue(): Promise<number> {
  const { rows } = await query<Released>(
    `UPDATE videos SET ${RELEASE}
      WHERE hold_release AND release_at <= NOW() AND status = 'scheduled' RETURNING id, show_id, title`
  );
  await tellPhones(rows);
  return rows.length;
}
