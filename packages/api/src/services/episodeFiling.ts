import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
import { TRANSIT, type TransitCategory } from "../config/pricing";
import { AppError, forbidden, notFound } from "../middleware/errorHandler";

// Filing an uploaded video as a numbered episode of a Transit TV show, for a
// production tool that uploads with a personal access key (the studio that
// makes the network's micro dramas). The tool names its series with a stable
// key of its own; the show is found by that key, or made the first time.

export interface FileEpisodeInput {
  videoId: string;
  /** The uploader's own id for the series. Stays the same when the title changes. */
  showKey: string;
  showTitle: string;
  showDescription?: string | null;
  category: TransitCategory;
  seasonNumber: number;
  episodeNumber: number;
  /** Episodes 1..N are free and the rest cost coins. Only used when the show is first made. */
  freeEpisodes?: number | null;
}

export interface FiledEpisode { videoId: string; showId: string; showSlug: string; seasonId: string; createdShow: boolean }

const kebab = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

/** The slug's ending that marks a show as belonging to `showKey`. */
export const showKeySuffix = (showKey: string) => `-${createHash("sha256").update(showKey).digest("hex").slice(0, 10)}`;
export const showSlugFor = (title: string, showKey: string) => `${kebab(title).slice(0, 80) || "show"}${showKeySuffix(showKey)}`;

export async function fileEpisode(
  c: PoolClient, user: { id: string; role: string }, input: FileEpisodeInput,
): Promise<FiledEpisode> {
  const channel = (await c.query<{ id: string; member: boolean }>(
    `SELECT ch.id, EXISTS (SELECT 1 FROM channel_members m WHERE m.channel_id = ch.id AND m.user_id = $1) AS member
       FROM channels ch WHERE ch.slug = 'transit-tv'`, [user.id],
  )).rows[0];
  if (!channel) throw new AppError(422, "There is no Transit TV channel to file episodes under", "NO_CHANNEL");
  if (user.role !== "super_admin" && !channel.member) throw forbidden("Only the Transit TV channel's team can file its episodes");

  const video = (await c.query<{ id: string; creator_id: string; status: string }>(
    "SELECT id, creator_id, status FROM videos WHERE id = $1 FOR UPDATE", [input.videoId],
  )).rows[0];
  if (!video) throw notFound("Video not found");
  if (video.creator_id !== user.id && user.role !== "super_admin") throw forbidden("Not the owner");
  if (video.status === "rejected") throw new AppError(409, "That video was removed", "VIDEO_REMOVED");

  // The show: by the uploader's key, whatever its title has become since.
  const suffix = showKeySuffix(input.showKey);
  let show = (await c.query<{ id: string; slug: string }>(
    "SELECT id, slug FROM shows WHERE channel_id = $1 AND right(slug, $3) = $2 FOR UPDATE", [channel.id, suffix, suffix.length],
  )).rows[0];
  const createdShow = !show;
  if (!show) {
    show = (await c.query<{ id: string; slug: string }>(
      `INSERT INTO shows (channel_id, title, slug, description, genre, status, transit_category, free_episodes, created_by)
       VALUES ($1, $2, $3, $4, $5, 'published', $6, $7, $8) RETURNING id, slug`,
      [channel.id, input.showTitle.slice(0, 200), showSlugFor(input.showTitle, input.showKey), input.showDescription?.slice(0, 4000) ?? null,
        TRANSIT.categories.find((x) => x.id === input.category)?.name ?? null, input.category, input.freeEpisodes ?? null, user.id],
    )).rows[0];
  }

  const season = (await c.query<{ id: string }>(
    `INSERT INTO show_seasons (show_id, number) VALUES ($1, $2)
     ON CONFLICT (show_id, number) DO UPDATE SET number = EXCLUDED.number RETURNING id`,
    [show.id, input.seasonNumber],
  )).rows[0];

  // One video per episode number: a second file for the same episode is a mistake to report, not to hide.
  const taken = (await c.query<{ id: string }>(
    `SELECT id FROM videos WHERE show_id = $1 AND season_id = $2 AND episode_number = $3 AND id <> $4 AND status <> 'rejected' LIMIT 1`,
    [show.id, season.id, input.episodeNumber, input.videoId],
  )).rows[0];
  if (taken) {
    throw new AppError(409, `Season ${input.seasonNumber} episode ${input.episodeNumber} of this show is already another video`, "EPISODE_TAKEN", { videoId: taken.id });
  }

  await c.query(
    `UPDATE videos SET show_id = $2, season_id = $3, episode_number = $4, channel_id = $5, type = 'episode', updated_at = NOW() WHERE id = $1`,
    [input.videoId, show.id, season.id, input.episodeNumber, channel.id],
  );
  return { videoId: input.videoId, showId: show.id, showSlug: show.slug, seasonId: season.id, createdShow };
}
