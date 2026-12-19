import { TRANSIT } from "../config/pricing";
import { isUuid } from "../middleware/channelAccess";
import { CHANNEL, TIME, ToolError, channelOf, need, obj, str, type AiTool, type ToolContext } from "./aiToolKit";

// Adding videos from Google Drive, filing them into shows on either network,
// and releasing them. An imported video is hidden until it is released.

type Row = Record<string, unknown>;
const VIDEO = str("Video id, from import_from_drive, list_waiting_videos, get_show or list_videos");
const SHOW = str("Show title, slug or id, from list_shows");
const RELEASE = `"hold" keeps it hidden until someone releases it, "now" makes it public as soon as it is processed, or a future time: ${TIME}`;
const list = (description: string) => ({ type: "array", items: { type: "string" }, description });
const pick = (a: Row, keys: string[]): Row => Object.fromEntries(keys.filter((k) => a[k] !== undefined).map((k) => [k, a[k]]));

const videoView = (v: Row) => ({
  id: v.id, title: v.title, state: STATES[String(v.status)] ?? v.status,
  processingPercent: v.processing_percent, releaseAt: v.release_at ?? undefined,
  problem: v.import_error ?? v.rejection_reason ?? undefined,
  seconds: v.duration_seconds, vertical: v.is_vertical, description: v.description, tags: v.tags, genre: v.genre, rating: v.rating,
  show: v.show_id ? { id: v.show_id, title: v.show_title, season: v.season_number, episode: v.episode_number, published: v.show_status === "published" } : undefined,
});
const STATES: Record<string, string> = {
  uploading: "copying or waiting to process", processing: "processing", scheduled: "finished, hidden until released",
  ready: "public", failed: "failed", rejected: "hidden or removed",
};

interface ShowRef { id: string; title: string; slug: string; channelId: string; channel: string }

/** Every show on one channel, or on every channel the person can work on. */
async function shows(ctx: ToolContext, args: Row): Promise<(ShowRef & Row)[]> {
  const rows: { id: string; slug: string }[] = args.channel
    ? [await channelOf(args)]
    : (await ctx.api("GET", "/api/portal/channels")).channels;
  const out: (ShowRef & Row)[] = [];
  for (const c of rows) {
    for (const s of (await ctx.api("GET", `/api/shows/studio/channel/${c.id}`)) as Row[]) {
      out.push({ ...s, id: String(s.id), title: String(s.title), slug: String(s.slug), channelId: c.id, channel: c.slug });
    }
  }
  return out;
}

async function showOf(ctx: ToolContext, args: Row): Promise<ShowRef> {
  const ref = need(args, "show").toLowerCase();
  if (isUuid(ref)) {
    const s = (await ctx.api("GET", `/api/shows/studio/${ref}`)) as Row;
    return { id: ref, title: String(s.title), slug: String(s.slug), channelId: String(s.channel_id), channel: "" };
  }
  const hits = (await shows(ctx, args)).filter((s) => s.slug.toLowerCase() === ref || s.title.toLowerCase() === ref);
  if (!hits.length) throw new ToolError(`No show "${args.show}". Use list_shows to see them.`);
  if (hits.length > 1) throw new ToolError(`More than one show is called that. Use an id: ${hits.map((s) => `${s.id} (${s.channel})`).join(", ")}`);
  return hits[0];
}

export const aiContentTools: AiTool[] = [
  {
    name: "list_drive_folder",
    description: "Videos and subfolders in a Google Drive folder that is shared with the platform, newest first. importedAs is set when a file is already in the library.",
    inputSchema: obj({ link: str("The folder's Google Drive link or id") }, ["link"]),
    run: (ctx, a) => ctx.api("GET", `/api/library/drive-folder?link=${encodeURIComponent(need(a, "link"))}`),
  },
  {
    name: "import_from_drive",
    description:
      "Copy one video from Google Drive into the library and process it. It stays hidden until released unless you say otherwise. Returns the video id; check video_status for progress (a long video can take an hour or more). The same file is never imported twice.",
    writes: true,
    inputSchema: obj(
      {
        link: str("The file's Google Drive link or id"),
        title: str("Title viewers will see"),
        description: str("Optional. Description viewers will see."),
        channel: { ...CHANNEL, description: "Channel slug or id the video belongs to. Use transit-tv for Transit TV." },
        type: { type: "string", enum: ["episode", "movie", "clip", "live_recording"], description: "Default episode." },
        rating: { type: "string", enum: ["G", "PG", "PG-13", "TV-14", "TV-MA"], description: "Default PG." },
        genre: str("Optional."),
        tags: list("Optional. Up to 20."),
        release: str(`Default "hold". ${RELEASE}`),
      },
      ["link", "title", "channel"]
    ),
    run: async (ctx, a) => {
      const c = await channelOf(a);
      return ctx.api("POST", "/api/library/drive-import", {
        ...pick(a, ["link", "title", "description", "type", "rating", "genre", "tags", "release"]), channelId: c.id,
      });
    },
  },
  {
    name: "video_status",
    description: "Where one video is up to: copying, processing, waiting for release, public or failed (and why), with its details and show.",
    inputSchema: obj({ videoId: VIDEO }, ["videoId"]),
    run: async (ctx, a) => videoView((await ctx.api("GET", `/api/library/videos/${encodeURIComponent(need(a, "videoId"))}`)) as Row),
  },
  {
    name: "list_waiting_videos",
    description: "Every video not released yet, with its release time if it has one. Start here to report what needs the person's approval.",
    inputSchema: obj({}, []),
    run: async (ctx) => ({ videos: ((await ctx.api("GET", "/api/library/waiting")) as { videos: Row[] }).videos.map(videoView) }),
  },
  {
    name: "release_video",
    description:
      `Make a hidden video public, or set when it goes out. This also sends the "new episode" phone alert if it is in a published show, and can't be unsent. Only for a video, or a plan, the person has approved.`,
    writes: true,
    destructive: true,
    inputSchema: obj({ videoId: VIDEO, when: str(RELEASE) }, ["videoId", "when"]),
    run: (ctx, a) => ctx.api("POST", `/api/library/videos/${encodeURIComponent(need(a, "videoId"))}/release`, { when: need(a, "when") }),
  },
  {
    name: "update_video",
    description: "Change a video's title, description, rating or tags. Only what you send changes.",
    writes: true,
    inputSchema: obj(
      { videoId: VIDEO, title: str("New title"), description: str("New description"), rating: { type: "string", enum: ["G", "PG", "PG-13", "TV-14", "TV-MA"] }, tags: list("Replaces all tags") },
      ["videoId"]
    ),
    run: (ctx, a) => ctx.api("PATCH", `/api/videos/${encodeURIComponent(need(a, "videoId"))}`, pick(a, ["title", "description", "rating", "tags"])),
  },
  {
    name: "set_artwork",
    description: "Set a video's thumbnail, or a show's poster or banner, from a public https image address (JPG, PNG or WebP, up to 10 MB).",
    writes: true,
    inputSchema: obj(
      {
        kind: { type: "string", enum: ["thumbnail", "poster", "banner"], description: "thumbnail needs videoId; poster and banner need show" },
        imageUrl: str("Public https address of the image"),
        videoId: VIDEO,
        show: SHOW,
      },
      ["kind", "imageUrl"]
    ),
    run: async (ctx, a) => {
      const url = need(a, "imageUrl");
      if (a.kind === "thumbnail") return ctx.api("POST", `/api/videos/${encodeURIComponent(need(a, "videoId"))}/thumbnail`, { url });
      if (a.kind !== "poster" && a.kind !== "banner") throw new ToolError("kind must be thumbnail, poster or banner");
      return ctx.api("POST", `/api/shows/studio/${(await showOf(ctx, a)).id}/art/${a.kind}`, { url });
    },
  },
  {
    name: "list_shows",
    description: "Shows, with their channel, whether they are published, and how many seasons and episodes they have.",
    inputSchema: obj({ channel: { ...CHANNEL, description: "Optional. Only this channel's shows. Use transit-tv for Transit TV." } }, []),
    run: async (ctx, a) => ({
      shows: (await shows(ctx, a)).map((s) => ({
        id: s.id, title: s.title, slug: s.slug, channel: s.channel, published: s.status === "published", seasons: s.season_count, episodes: s.episode_count,
      })),
    }),
  },
  {
    name: "get_show",
    description: "A show's details and all its episodes in order, including hidden ones.",
    inputSchema: obj({ show: SHOW }, ["show"]),
    run: async (ctx, a) => {
      const s = (await ctx.api("GET", `/api/shows/studio/${(await showOf(ctx, a)).id}`)) as Row & { seasons: (Row & { episodes: Row[] })[]; episodes: Row[] };
      const ep = (e: Row) => ({ videoId: e.id, episode: e.episode_number, title: e.title, state: STATES[String(e.status)] ?? e.status, seconds: e.duration_seconds });
      return {
        id: s.id, title: s.title, slug: s.slug, description: s.description, genre: s.genre, published: s.status === "published",
        poster: s.poster_url, banner: s.banner_url,
        seasons: s.seasons.map((x) => ({ season: x.number, title: x.title, episodes: x.episodes.map(ep) })),
        episodesWithoutSeason: s.episodes.map(ep),
      };
    },
  },
  {
    name: "create_show",
    description: "Start a new show on a channel. It begins as a draft viewers can't see; publish it with update_show once it has an episode. For Transit TV, also use set_transit_options.",
    writes: true,
    inputSchema: obj({ channel: CHANNEL, title: str("Show title"), description: str("Optional."), genre: str("Optional.") }, ["channel", "title"]),
    run: async (ctx, a) => {
      const c = await channelOf(a);
      const same = (await shows(ctx, { channel: c.slug })).find((s) => s.title.toLowerCase() === need(a, "title").trim().toLowerCase());
      if (same) throw new ToolError(`${c.name} already has a show called "${same.title}" (${same.id})`);
      const s = (await ctx.api("POST", `/api/shows/studio/channel/${c.id}`, pick(a, ["title", "description", "genre"]))) as Row;
      return { id: s.id, title: s.title, slug: s.slug, published: false };
    },
  },
  {
    name: "update_show",
    description: "Change a show's title, description or genre, or publish it (true) or turn it back into a draft (false). Only what you send changes. A new title also changes the show's web address.",
    writes: true,
    inputSchema: obj({ show: SHOW, title: str("New title"), description: str("New description"), genre: str("New genre"), published: { type: "boolean" } }, ["show"]),
    run: async (ctx, a) => {
      const body = pick(a, ["title", "description", "genre"]);
      if (typeof a.published === "boolean") body.status = a.published ? "published" : "draft";
      const s = (await ctx.api("PATCH", `/api/shows/studio/${(await showOf(ctx, a)).id}`, body)) as Row;
      return { id: s.id, title: s.title, slug: s.slug, published: s.status === "published" };
    },
  },
  {
    name: "add_episode",
    description: "Put a video into a show as an episode, on either network. Without an episode number it goes after the last one. A hidden video can be added now and released later.",
    writes: true,
    inputSchema: obj(
      { show: SHOW, videoId: VIDEO, season: { type: "number", description: "Optional. Made if the show doesn't have it." }, episode: { type: "number", description: "Optional." } },
      ["show", "videoId"]
    ),
    run: async (ctx, a) => {
      const s = await showOf(ctx, a);
      return ctx.api("POST", `/api/shows/studio/${s.id}/episodes`, { videoId: need(a, "videoId"), seasonNumber: a.season, episodeNumber: a.episode });
    },
  },
  {
    name: "transit_overview",
    description: "Transit TV: coin sales, unlocks, active passes and top shows for the last 30 days, and every show's Transit settings. Network staff only.",
    inputSchema: obj({}, []),
    run: async (ctx) => {
      const [overview, settings] = await Promise.all([ctx.api("GET", "/api/transit/admin/overview"), ctx.api("GET", "/api/transit/admin/shows")]);
      return { ...overview, shows: (settings.shows as Row[]).filter((s) => s.transit_category), categories: settings.categories, genres: settings.genres };
    },
  },
  {
    name: "set_transit_options",
    description:
      "How a show appears in the Transit TV app. It needs a category to appear at all. The first freeEpisodes are free and the rest cost coinPrice each; changing those changes what viewers pay, so use the person's numbers. Network staff only.",
    writes: true,
    inputSchema: obj(
      {
        show: SHOW,
        category: { type: "string", enum: TRANSIT.categories.map((c) => c.id) },
        genres: { type: "array", items: { type: "string", enum: TRANSIT.genres.map((g) => g.id) }, description: "Up to 4" },
        tags: list("Up to 12. Replaces all tags."),
        freeEpisodes: { type: "number", description: "How many episodes are free" },
        coinPrice: { type: "number", description: "Coins per episode after the free ones" },
        featuredRank: { type: "number", description: "1 is first in the home carousel" },
      },
      ["show"]
    ),
    run: async (ctx, a) =>
      ctx.api("PATCH", `/api/transit/admin/shows/${(await showOf(ctx, a)).id}`, pick(a, ["category", "genres", "tags", "freeEpisodes", "coinPrice", "featuredRank"])),
  },
  {
    name: "list_upcoming_events",
    description:
      "Haggle TV events coming up or live now (launch nights, new-seller showcases): title, time, featured sellers, RSVP count, cover image, the public link and a ready-to-post social caption. For the Marketing Bot: post each event with its link a few days before, the day before and when it goes live.",
    inputSchema: obj({}, []),
    run: async (ctx) => {
      const r = await ctx.api("GET", "/api/events");
      const events = (r.events as Row[]) ?? [];
      // The detail has the caption and calendar links.
      return Promise.all(
        events.map(async (e) => {
          const d = await ctx.api("GET", `/api/events/${String(e.slug)}`).catch(() => null);
          const ev = (d?.event ?? {}) as Row;
          return {
            title: e.title, tagline: e.tagline, startsAt: e.startsAt, endsAt: e.endsAt, live: e.phase === "live",
            sellers: ((e.sellers as Row[]) ?? []).map((s) => s.name), rsvps: e.rsvpCount, coverImage: e.coverUrl,
            link: ev.url, caption: ev.shareText,
          };
        })
      );
    },
  },
];
