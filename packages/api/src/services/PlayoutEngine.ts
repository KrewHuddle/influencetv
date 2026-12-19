import { spawn, type ChildProcess } from "child_process";
import { mkdir, readdir, rm, stat } from "fs/promises";
import { existsSync } from "fs";
import { join } from "path";
import { query } from "../config/database";
import { redisClient } from "../config/redis";
import { buckets, liveHlsUrl } from "../config/storage";
import { downloadToFile } from "../utils/s3";
import { getIo, rooms } from "../sockets";
import { adDecisionEngine } from "./AdDecisionEngine";
import { fillsGaps } from "./planLimits";
import { liveFeedInStat } from "./liveFeed";

const VOD_CACHE = "/tmp/apex-vod";
const CACHE_LIMIT_BYTES = 20 * 1024 * 1024 * 1024; // 20GB
const GAP_FILLER_THRESHOLD = 30; // seconds
/** On channels running filler, a house promo between videos about this often. */
const PROMO_EVERY_MS = 15 * 60_000;
const NOWPLAYING_TTL = 300;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface ScheduleItem {
  id: string;
  video_id: string | null;
  title: string;
  start_time: Date;
  end_time: Date;
  s3_original_key: string | null;
  s3_mezzanine_key?: string | null;
  youtube_video_id?: string | null;
  replacing_since?: Date | null;
  hls_url: string | null;
  thumbnail_url: string | null;
  slug: string;
  is_ad_break?: boolean;
  ad_pod_id?: string | null;
  is_live?: boolean;
  stream_key?: string | null;
  duration_seconds?: number | null;
  /** The slot airs the video from this many seconds in (a show split by ad breaks). */
  video_offset_seconds?: number | null;
}

/** One thing in an ad break, for the on-screen counter. */
interface PodEntry {
  kind: "ad" | "promo";
  advertiserName: string | null;
  startsAt: number;
  durationSeconds: number;
}

/** Drives one channel's continuous playout to rtmp://localhost/vod/{slug}. */
export class PlayoutEngine {
  private isRunning = false;
  private lastPromoAt = Date.now();
  private currentProcess: ChildProcess | null = null;
  private cutPoll: NodeJS.Timeout | null = null;
  private currentItemId: string | null = null;

  constructor(
    public readonly channelId: string,
    private slug = ""
  ) {}

  async start(): Promise<void> {
    if (this.isRunning) return;
    const { rows } = await query<{ slug: string }>(
      "SELECT slug FROM channels WHERE id = $1",
      [this.channelId]
    );
    if (!rows[0]) throw new Error(`Channel ${this.channelId} not found`);
    this.slug = rows[0].slug;
    this.isRunning = true;
    // Publish where viewers fetch this channel's stream. nginx's "ready"
    // callback only knows live ingests (keyed by stream key), not playout.
    await query("UPDATE channels SET status='active', hls_output_url=$2 WHERE id=$1", [
      this.channelId,
      liveHlsUrl(this.slug),
    ]);
    this.safeEmit(rooms.admin(), "channel-online", { channelId: this.channelId });
    // "Go live now" / "End live" change the schedule under whatever is airing.
    // They leave a cut request; stop the current item so the loop re-reads
    // the schedule at once instead of at the item's old end time.
    this.cutPoll = setInterval(() => {
      void redisClient
        .getdel(`playout:cut:${this.channelId}`)
        .then((v) => {
          if (v) this.currentProcess?.kill("SIGTERM");
        })
        .catch(() => undefined);
    }, 1000);
    void this.mainLoop();
  }

  async stop(markOffline = true): Promise<void> {
    this.isRunning = false;
    if (this.cutPoll) clearInterval(this.cutPoll);
    await this.killCurrent();
    if (markOffline) {
      await query("UPDATE channels SET status='offline' WHERE id=$1", [this.channelId]);
    }
    await redisClient.del(`nowplaying:${this.channelId}`);
  }

  private async killCurrent(): Promise<void> {
    const proc = this.currentProcess;
    if (!proc) return;
    proc.kill("SIGTERM");
    await Promise.race([
      new Promise<void>((r) => proc.once("close", () => r())),
      sleep(5000),
    ]);
    if (!proc.killed) proc.kill("SIGKILL");
    this.currentProcess = null;
  }

  private async mainLoop(): Promise<void> {
    while (this.isRunning) {
      try {
        const item = await this.currentScheduleItem();
        if (item) {
          if (item.is_ad_break) {
            await this.playAdBreak(item);
          } else if (item.is_live) {
            await this.playLive(item);
          } else {
            await this.playItem(item);
          }
        } else {
          // Gap. Long gaps get filler; short gaps (or no suitable filler) get
          // the slate — the output never goes dark.
          const next = await this.nextScheduleItem();
          const nextStartMs = next ? new Date(next.start_time).getTime() : null;
          const untilNext = nextStartMs ? (nextStartMs - Date.now()) / 1000 : Infinity;
          // Channel Plus (and network channels) fill gaps with videos, so they
          // are on 24/7; Channel Pro holds the "be right back" card instead.
          if (untilNext > GAP_FILLER_THRESHOLD && (await fillsGaps(this.channelId).catch(() => true))) {
            // Channels that run on filler (little or no schedule) get a house
            // promo between videos about every 15 minutes, like a break.
            if (Date.now() - this.lastPromoAt > PROMO_EVERY_MS) {
              this.lastPromoAt = Date.now();
              const [promo] = await this.pickPromos(120, true);
              const src = promo ? this.sourceFor(promo) : null;
              if (promo?.video_id && src && untilNext > (promo.duration_seconds ?? 30) + 5) {
                const p = await this.downloadVOD(promo.video_id, src.key, src.bucket);
                await this.streamFile(p, 0, Date.now() + ((promo.duration_seconds ?? 30) + 2) * 1000, promo.id);
                continue;
              }
            }
            // If something gets scheduled for right now while it plays, cut to it.
            if (await this.playFiller(nextStartMs ?? Infinity, async () => Boolean(await this.currentScheduleItem()))) {
              continue;
            }
          }
          // Hold slate until the next item starts; with nothing scheduled,
          // re-check the schedule every 60s.
          const holdUntil = Math.min(
            nextStartMs ?? Date.now() + 60_000,
            Date.now() + 5 * 60_000
          );
          await this.playSlate(holdUntil);
        }
      } catch (err) {
        // eslint-disable-next-line no-console
        console.error(`[playout ${this.slug}] loop error:`, (err as Error).message);
        await sleep(2000);
      }
    }
  }

  private async currentScheduleItem(): Promise<ScheduleItem | null> {
    const { rows } = await query<ScheduleItem>(
      `SELECT s.id, s.video_id, s.title, s.start_time, s.end_time,
              s.is_ad_break, s.ad_pod_id, s.is_live, c.stream_key, s.video_offset_seconds,
              v.s3_original_key, v.s3_mezzanine_key, v.youtube_video_id, v.replacing_since,
              v.hls_url, v.thumbnail_url, c.slug
       FROM schedule s
       JOIN channels c ON c.id = s.channel_id
       LEFT JOIN videos v ON v.id = s.video_id
       WHERE s.channel_id = $1 AND s.start_time <= NOW() AND s.end_time > NOW()
       ORDER BY s.start_time ASC LIMIT 1`,
      [this.channelId]
    );
    return rows[0] ?? null;
  }

  private async nextScheduleItem(): Promise<ScheduleItem | null> {
    const { rows } = await query<ScheduleItem>(
      `SELECT s.id, s.video_id, s.title, s.start_time, s.end_time,
              v.s3_original_key, v.hls_url, v.thumbnail_url, c.slug
       FROM schedule s
       JOIN channels c ON c.id = s.channel_id
       LEFT JOIN videos v ON v.id = s.video_id
       WHERE s.channel_id = $1 AND s.start_time > NOW()
       ORDER BY s.start_time ASC LIMIT 1`,
      [this.channelId]
    );
    return rows[0] ?? null;
  }

  /** Curated filler first (channels.filler_playlist_id), then any free ready
   *  video. Premium / patron-exclusive content never airs as filler. */
  private async pickFiller(): Promise<ScheduleItem | null> {
    const { rows: curated } = await query<ScheduleItem>(
      `SELECT v.id AS video_id, v.title, v.s3_original_key, v.s3_mezzanine_key,
              v.hls_url, v.thumbnail_url, c.slug, v.duration_seconds,
              NOW() AS start_time, NOW() + interval '5 minutes' AS end_time,
              gen_random_uuid() AS id
       FROM channels c
       JOIN playlist_items pi ON pi.playlist_id = c.filler_playlist_id
       JOIN videos v ON v.id = pi.video_id
       WHERE c.id = $1 AND v.status='ready'
         AND NOT v.is_premium AND NOT v.is_patron_exclusive
         AND (v.s3_mezzanine_key IS NOT NULL OR v.s3_original_key IS NOT NULL)
       ORDER BY random() LIMIT 1`,
      [this.channelId]
    );
    if (curated[0]) return curated[0];

    // A channel with its own holding picture (e.g. Haggle TV) fills gaps only
    // with its own videos (show replays), then the holding picture; never
    // with whatever else is in the network library.
    const ownOnly = this.slug ? existsSync(this.slatePath()) : false;
    const { rows } = await query<ScheduleItem>(
      `SELECT v.id AS video_id, v.title, v.s3_original_key, v.s3_mezzanine_key,
              v.hls_url, v.thumbnail_url, c.slug, v.duration_seconds,
              NOW() AS start_time, NOW() + interval '5 minutes' AS end_time,
              gen_random_uuid() AS id
       FROM videos v CROSS JOIN channels c
       WHERE c.id = $1 AND v.status='ready'
         AND NOT v.is_premium AND NOT v.is_patron_exclusive
         AND (v.s3_mezzanine_key IS NOT NULL OR v.s3_original_key IS NOT NULL)
         -- Not upright phone clips, and not an advertiser's spot.
         AND v.is_vertical IS NOT TRUE
         AND NOT EXISTS (SELECT 1 FROM ad_campaigns ac WHERE ac.video_id = v.id)
         AND ($2::boolean IS FALSE OR v.channel_id = c.id)
       ORDER BY random() LIMIT 1`,
      [this.channelId, ownOnly]
    );
    return rows[0] ?? null;
  }

  /**
   * Resolve the playout source for an item: prefer the permanent normalized
   * mezzanine (assets bucket) over the raw upload (uploads bucket, 24h TTL).
   * A YouTube title airs from its original file once that file is processed;
   * its raw upload is never streamed while it is still being processed.
   */
  private sourceFor(item: {
    s3_mezzanine_key?: string | null;
    s3_original_key: string | null;
    youtube_video_id?: string | null;
    replacing_since?: Date | null;
  }): { key: string; bucket: string } | null {
    if (item.s3_mezzanine_key) return { key: item.s3_mezzanine_key, bucket: buckets.assets };
    if (item.s3_original_key && !item.youtube_video_id && !item.replacing_since) {
      return { key: item.s3_original_key, bucket: buckets.uploads };
    }
    return null;
  }

  /**
   * Play one filler video, whole or up to `untilMs`, whichever comes first.
   * `shouldCut` is checked every 15s; when it says so the video is cut short.
   * Returns false when there is no filler to play.
   */
  private async playFiller(untilMs: number, shouldCut: () => Promise<boolean>): Promise<boolean> {
    const filler = await this.pickFiller();
    if (!filler) return false;
    // The whole video, so an unscheduled channel runs as a continuous shuffle
    // instead of five-minute pieces.
    const length = (filler.duration_seconds ?? 300) * 1000;
    filler.end_time = new Date(Math.min(untilMs, Date.now() + length + 2000));
    const guard = setInterval(() => {
      void shouldCut()
        .then((cut) => { if (cut) this.currentProcess?.kill("SIGTERM"); })
        .catch(() => undefined);
    }, 15_000);
    try {
      await this.playItem(filler, true);
    } finally {
      clearInterval(guard);
    }
    return true;
  }

  private async playItem(item: ScheduleItem, isFiller = false): Promise<void> {
    const src = this.sourceFor(item);
    if (!item.video_id || !src) {
      // No file to stream: a YouTube title (the website plays it from YouTube
      // at the right moment) or a broken asset. TV apps watch this stream, so
      // channels that fill gaps play filler through the slot rather than
      // holding the "be right back" card. Cut away when the slot changes.
      const endMs = new Date(item.end_time).getTime();
      if (
        (await fillsGaps(this.channelId).catch(() => true)) &&
        (await this.playFiller(endMs, async () => (await this.currentScheduleItem())?.id !== item.id))
      ) {
        return;
      }
      // Otherwise slate through the item (capped so we re-check in case the
      // asset becomes available mid-slot).
      await this.playSlate(
        Math.min(new Date(item.end_time).getTime(), Date.now() + 5 * 60_000)
      );
      return;
    }
    const localPath = await this.downloadVOD(item.video_id, src.key, src.bucket);
    const seek = isFiller
      ? 0
      : (item.video_offset_seconds ?? 0) + Math.max(0, Math.floor((Date.now() - new Date(item.start_time).getTime()) / 1000));

    await this.broadcastNowPlaying(item, seek);
    await this.streamFile(localPath, seek, new Date(item.end_time).getTime(), item.id);
  }

  /**
   * A scheduled live show. While the channel's live feed is publishing
   * (rtmp live/<stream_key>, e.g. from OBS), relay it into the channel's
   * output; whenever it is not, hold the slate and look again every few
   * seconds. The feed can start late, drop and come back: the channel never
   * goes dark and returns to the schedule when the slot ends.
   */
  private async playLive(item: ScheduleItem): Promise<void> {
    const endMs = new Date(item.end_time).getTime();
    let announced = false;
    while (this.isRunning && Date.now() < endMs - 1000) {
      // "Take a break now" from the schedule screen: air ads, then come back.
      const breakSeconds = await this.takeBreakRequest();
      if (breakSeconds) {
        const breakEnd = Math.min(endMs, Date.now() + breakSeconds * 1000);
        await this.playAdBreak({ ...item, end_time: new Date(breakEnd) });
        announced = false;
        continue;
      }
      if (item.stream_key && (await this.liveFeedUp(item.stream_key))) {
        if (!announced) {
          await this.broadcastNowPlaying(item, 0, true);
          announced = true;
        }
        await this.relayLive(item.stream_key, endMs, item.id);
      } else {
        await this.playSlate(Math.min(endMs, Date.now() + 6000));
      }
    }
  }

  /** Collect a pending break request for this channel, if any (seconds). */
  private async takeBreakRequest(peek = false): Promise<number> {
    try {
      const key = `playout:break:${this.channelId}`;
      const v = await redisClient.get(key);
      if (v && !peek) await redisClient.del(key);
      return v ? Number(v) || 0 : 0;
    } catch {
      return 0;
    }
  }

  /** Is anyone publishing to live/<key>? Read from nginx-rtmp's stat page. */
  private async liveFeedUp(key: string): Promise<boolean> {
    try {
      const res = await fetch(process.env.RTMP_STAT_URL ?? "http://127.0.0.1/stat", {
        signal: AbortSignal.timeout(3000),
      });
      return liveFeedInStat(await res.text(), key);
    } catch {
      return false;
    }
  }

  /** Copy the live feed into the channel output until it ends or the slot does. */
  private relayLive(key: string, endMs: number, itemId: string): Promise<void> {
    return new Promise<void>((resolve) => {
      const proc = spawn(
        "ffmpeg",
        [
          "-rw_timeout", "8000000", // give up if the feed stalls for 8s
          "-i", `rtmp://localhost/live/${key}`,
          "-c", "copy",
          "-f", "flv",
          `rtmp://localhost/vod/${this.slug}`,
        ],
        { stdio: ["ignore", "ignore", "ignore"] }
      );
      this.currentProcess = proc;
      this.currentItemId = itemId;
      const watchdog = setInterval(() => {
        if (!this.isRunning || Date.now() >= endMs) {
          clearInterval(watchdog);
          proc.kill("SIGTERM");
          return;
        }
        // A break was requested: stop relaying so playLive can air it.
        void this.takeBreakRequest(true).then((s) => {
          if (s) {
            clearInterval(watchdog);
            proc.kill("SIGTERM");
          }
        });
      }, 1000);
      const done = () => {
        clearInterval(watchdog);
        this.currentProcess = null;
        resolve();
      };
      proc.on("close", done);
      proc.on("error", done);
    });
  }

  /**
   * Play a scheduled ad break: fill its duration with creatives chosen by the
   * ad decision engine, count impressions × concurrent viewers, and fall back
   * to filler (never dead air) when no ad is eligible. Each creative is a fresh
   * ffmpeg push, so nginx-rtmp emits an HLS discontinuity at the boundary.
   * (Frame-accurate SCTE-35 splicing is a later production upgrade.)
   */
  private async playAdBreak(item: ScheduleItem): Promise<void> {
    const endMs = new Date(item.end_time).getTime();
    const target = Math.max(1, Math.floor((endMs - Date.now()) / 1000));
    // The show the break interrupts (for ads aimed at one show).
    const prev = await query<{ video_id: string }>(
      `SELECT video_id FROM schedule
        WHERE channel_id = $1 AND end_time <= $2 AND NOT is_ad_break AND video_id IS NOT NULL
        ORDER BY end_time DESC LIMIT 1`,
      [this.channelId, item.start_time]
    ).catch(() => null);
    const selections = await adDecisionEngine.selectAdsForBreak(target, this.channelId, prev?.rows[0]?.video_id ?? null);

    if (selections.length === 0) {
      // No eligible ad: house promos first, then filler, never dead air.
      const promos = await this.pickPromos(target);
      if (promos.length) {
        let t = Date.now();
        await this.broadcastAdBreak(
          endMs,
          promos.map((pr) => {
            const e: PodEntry = { kind: "promo", advertiserName: null, startsAt: t, durationSeconds: pr.duration_seconds ?? 30 };
            t += e.durationSeconds * 1000;
            return e;
          })
        );
        for (const pr of promos) {
          if (!this.isRunning || Date.now() >= endMs - 2000) break;
          const src = this.sourceFor(pr);
          if (!pr.video_id || !src) continue;
          const p = await this.downloadVOD(pr.video_id, src.key, src.bucket);
          await this.streamFile(p, 0, endMs, item.id);
        }
        if (this.isRunning && Date.now() < endMs - 1000) await this.playSlate(endMs);
        return;
      }
      const filler = await this.pickFiller();
      const fillerSrc = filler ? this.sourceFor(filler) : null;
      if (filler?.video_id && fillerSrc) {
        const p = await this.downloadVOD(filler.video_id, fillerSrc.key, fillerSrc.bucket);
        await this.streamFile(p, 0, endMs, item.id);
      } else {
        await this.playSlate(endMs);
      }
      return;
    }

    // Impression = one per concurrent viewer, counted once as the break starts.
    const viewers = await this.currentViewerCount();
    // Ad money follows the show: credit the home channel of the program this
    // break sits in or follows, wherever it is airing (e.g. on the main channel).
    const home = await query<{ channel_id: string | null }>(
      `SELECT v.channel_id
         FROM schedule s JOIN videos v ON v.id = s.video_id
        WHERE s.channel_id = $1 AND s.start_time <= $2 AND NOT s.is_ad_break
        ORDER BY s.start_time DESC LIMIT 1`,
      [this.channelId, item.start_time]
    ).catch(() => null);
    const creditTo = home?.rows[0]?.channel_id ?? this.channelId;
    await adDecisionEngine.recordImpressions(selections, viewers, "linear", creditTo);

    // The break as viewers will see it: the ads, then house promos for any
    // time the ads leave over (Tubi-style pod, never a gap).
    const startMs = Date.now();
    const adSeconds = selections.reduce((n, s) => n + s.durationSeconds, 0);
    const promos = await this.pickPromos(Math.floor((endMs - startMs) / 1000) - adSeconds);
    const pod: PodEntry[] = [];
    let t = startMs;
    for (const sel of selections) {
      pod.push({ kind: "ad", advertiserName: sel.advertiserName, startsAt: t, durationSeconds: sel.durationSeconds });
      t += sel.durationSeconds * 1000;
    }
    for (const pr of promos) {
      pod.push({ kind: "promo", advertiserName: null, startsAt: t, durationSeconds: pr.duration_seconds ?? 30 });
      t += (pr.duration_seconds ?? 30) * 1000;
    }
    await this.broadcastAdBreak(endMs, pod);

    for (const sel of selections) {
      if (!this.isRunning || Date.now() >= endMs) break;
      // Ads air from the permanent playout copy; the raw upload is only kept 24h.
      const src = sel.s3MezzanineKey
        ? { key: sel.s3MezzanineKey, bucket: buckets.assets }
        : sel.s3OriginalKey
          ? { key: sel.s3OriginalKey, bucket: buckets.uploads }
          : null;
      if (!src) continue;
      const p = await this.downloadVOD(sel.creativeVideoId, src.key, src.bucket);
      await this.streamFile(p, 0, endMs, item.id);
    }
    for (const pr of promos) {
      if (!this.isRunning || Date.now() >= endMs - 2000) break;
      const src = this.sourceFor(pr);
      if (!pr.video_id || !src) continue;
      const p = await this.downloadVOD(pr.video_id, src.key, src.bucket);
      await this.streamFile(p, 0, endMs, item.id);
    }
    // Under five seconds left (or no promos at all): the break card.
    if (this.isRunning && Date.now() < endMs - 1000) await this.playSlate(endMs);
  }

  /** House promos (videos tagged "promo", two minutes or shorter) to fill
   *  what is left of an ad break, in random order. */
  private async pickPromos(seconds: number, single = false): Promise<ScheduleItem[]> {
    if (seconds < 5) return [];
    const { rows } = await query<ScheduleItem>(
      `SELECT v.id AS video_id, v.title, v.s3_original_key, v.s3_mezzanine_key,
              v.hls_url, v.thumbnail_url, c.slug, v.duration_seconds,
              NOW() AS start_time, NOW() AS end_time, gen_random_uuid() AS id
       FROM videos v CROSS JOIN channels c
       WHERE c.id = $1 AND v.status = 'ready' AND v.duration_seconds BETWEEN 5 AND 120
         AND 'promo' = ANY(COALESCE(v.tags, '{}'))
         AND (v.s3_mezzanine_key IS NOT NULL OR v.s3_original_key IS NOT NULL)
         AND v.is_vertical IS NOT TRUE
       ORDER BY random() LIMIT 8`,
      [this.channelId]
    ).catch(() => ({ rows: [] as ScheduleItem[] }));
    const out: ScheduleItem[] = [];
    let left = seconds;
    for (const v of rows) {
      const d = v.duration_seconds ?? 30;
      if (d <= left + 3) {
        out.push(v);
        left -= d;
      }
      if (left < 5 || single) break;
    }
    return out;
  }

  /**
   * Push a branded stand-by slate to the RTMP target until `untilMs`. The
   * slate is synthesized with lavfi (solid card + silent audio) so it needs no
   * asset and keeps HLS segments advancing — a frozen output means stale
   * segments and broken players. Set SLATE_PATH to a local MP4 for a custom
   * branded slate instead. drawtext depends on ffmpeg's fontconfig build; if
   * the text pass dies instantly we fall back to a plain card for the rest of
   * the process lifetime.
   */
  private async playSlate(untilMs: number): Promise<void> {
    const remaining = untilMs - Date.now();
    if (remaining < 1500) {
      await sleep(Math.max(0, remaining));
      return;
    }
    const startedAt = Date.now();
    await new Promise<void>((resolve) => {
      const proc = spawn("ffmpeg", this.buildSlateArgs(PlayoutEngine.slateTextOk), {
        stdio: ["ignore", "ignore", "ignore"],
      });
      this.currentProcess = proc;

      const watchdog = setInterval(() => {
        if (!this.isRunning || Date.now() >= untilMs) {
          clearInterval(watchdog);
          proc.kill("SIGTERM");
        }
      }, 1000);

      const done = () => {
        clearInterval(watchdog);
        this.currentProcess = null;
        resolve();
      };
      proc.on("close", done);
      proc.on("error", done);
    });

    // Died within 3s with time still left → likely the drawtext/fontconfig
    // pass failing. Retry once without text; remember for future slates.
    if (
      PlayoutEngine.slateTextOk &&
      !process.env.SLATE_PATH &&
      Date.now() - startedAt < 3000 &&
      Date.now() < untilMs - 1500 &&
      this.isRunning
    ) {
      PlayoutEngine.slateTextOk = false;
      await this.playSlate(untilMs);
    }
  }

  private static slateTextOk = true;

  /** This channel's own holding picture, if it has one. */
  private slatePath(): string {
    return join(__dirname, "../../../web/public/art/channels", `${this.slug}-slate.jpg`);
  }

  private buildSlateArgs(withText: boolean): string[] {
    const out = `rtmp://localhost/vod/${this.slug}`;
    const custom = process.env.SLATE_PATH;
    if (custom && existsSync(custom)) {
      return [
        "-stream_loop", "-1", "-re", "-i", custom,
        "-c:v", "libx264", "-preset", "ultrafast", "-b:v", "800k", "-g", "60",
        "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-b:a", "96k",
        "-f", "flv", out,
      ];
    }
    // A channel can have its own holding picture: art/channels/<slug>-slate.jpg
    // in the website's public folder (shipped with the repo).
    const still = this.slatePath();
    if (this.slug && existsSync(still)) {
      return [
        "-re", "-loop", "1", "-framerate", "30", "-i", still,
        "-f", "lavfi", "-i", "anullsrc=r=44100:cl=stereo",
        "-vf", "scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2,format=yuv420p",
        "-c:v", "libx264", "-preset", "ultrafast", "-tune", "stillimage", "-b:v", "800k", "-g", "60",
        "-c:a", "aac", "-b:a", "96k",
        "-f", "flv", out,
      ];
    }
    const text = withText
      ? [
          "-vf",
          "drawtext=text='INFLUENCE TV':fontcolor=white@0.92:fontsize=56:x=(w-text_w)/2:y=(h-text_h)/2-44," +
            "drawtext=text='BE RIGHT BACK':fontcolor=white@0.55:fontsize=26:x=(w-text_w)/2:y=(h-text_h)/2+40",
        ]
      : [];
    return [
      "-re",
      "-f", "lavfi", "-i", "color=c=0x141417:s=1280x720:r=30",
      "-f", "lavfi", "-i", "anullsrc=r=44100:cl=stereo",
      ...text,
      "-c:v", "libx264", "-preset", "ultrafast", "-b:v", "800k", "-g", "60",
      "-pix_fmt", "yuv420p",
      "-c:a", "aac", "-b:a", "96k",
      "-f", "flv", out,
    ];
  }

  /** Spawn ffmpeg to push a local file to the channel's RTMP target, resolving
   *  when it closes or the scheduled end_time passes. */
  private streamFile(
    localPath: string,
    seek: number,
    endMs: number,
    itemId: string
  ): Promise<void> {
    return new Promise<void>((resolve) => {
      // Never pipe ffmpeg's output without reading it: its progress lines fill
      // the pipe after a few minutes and ffmpeg then blocks forever, which
      // freezes the channel mid-program while the process still looks alive.
      const proc = spawn("ffmpeg", this.buildFFmpegArgs(localPath, seek), {
        stdio: ["ignore", "ignore", "ignore"],
      });
      this.currentProcess = proc;
      this.currentItemId = itemId;

      const watchdog = setInterval(() => {
        if (!this.isRunning || Date.now() >= endMs) {
          clearInterval(watchdog);
          proc.kill("SIGTERM");
        }
      }, 1000);

      proc.on("close", () => {
        clearInterval(watchdog);
        this.currentProcess = null;
        resolve();
      });
      proc.on("error", () => {
        clearInterval(watchdog);
        this.currentProcess = null;
        resolve();
      });
    });
  }

  private async currentViewerCount(): Promise<number> {
    try {
      const { rows } = await query<{ viewer_count: number }>(
        "SELECT viewer_count FROM channels WHERE id = $1",
        [this.channelId]
      );
      return rows[0]?.viewer_count ?? 0;
    } catch {
      return 0;
    }
  }

  private async broadcastAdBreak(endMs: number, pod: PodEntry[] = []): Promise<void> {
    const payload = {
      event: "ad-break",
      title: "Advertisement",
      startTime: new Date().toISOString(),
      endTime: new Date(endMs).toISOString(),
      // What plays in the break and when, for the "Ad 1 of 3 · 0:45" counter.
      pod: pod.map((p) => ({ ...p, startsAt: new Date(p.startsAt).toISOString() })),
    };
    await redisClient
      .set(`nowplaying:${this.channelId}`, JSON.stringify({ ...payload, adBreak: true }), "EX", NOWPLAYING_TTL)
      .catch(() => undefined);
    this.safeEmit(rooms.channel(this.channelId), "ad-break", payload);
  }

  private buildFFmpegArgs(localPath: string, seekOffset: number): string[] {
    return [
      "-nostats", "-loglevel", "error",
      "-re",
      "-ss", String(seekOffset),
      "-i", localPath,
      "-c", "copy",
      "-f", "flv",
      `rtmp://localhost/vod/${this.slug}`,
    ];
  }

  private async broadcastNowPlaying(item: ScheduleItem, elapsed: number, isLive = false): Promise<void> {
    const payload = {
      event: "now-playing",
      videoId: item.video_id,
      title: item.title,
      startTime: item.start_time,
      endTime: item.end_time,
      thumbnail: item.thumbnail_url,
      isLive,
      elapsedSeconds: elapsed,
    };
    await redisClient.set(
      `nowplaying:${this.channelId}`,
      JSON.stringify(payload),
      "EX", NOWPLAYING_TTL
    );
    await query(
      "UPDATE channels SET current_video_id=$1, current_program_start=$2 WHERE id=$3",
      [item.video_id, item.start_time, this.channelId]
    );
    this.safeEmit(rooms.channel(this.channelId), "now-playing", payload);
  }

  // ── VOD cache with 20GB LRU eviction ──
  private async downloadVOD(
    videoId: string,
    s3Key: string,
    bucket: string = buckets.uploads
  ): Promise<string> {
    await mkdir(VOD_CACHE, { recursive: true });
    // videoId is a DB UUID; strip anything but hex/dash so the cache path can
    // never escape VOD_CACHE (defence-in-depth against path traversal).
    const safeId = videoId.replace(/[^a-fA-F0-9-]/g, "");
    const dest = join(VOD_CACHE, `${safeId}.mp4`);
    if (existsSync(dest)) return dest;
    await this.evictIfNeeded();
    await downloadToFile(bucket, s3Key, dest);
    return dest;
  }

  private async evictIfNeeded(): Promise<void> {
    const entries = await readdir(VOD_CACHE).catch(() => [] as string[]);
    const stats = await Promise.all(
      entries.map(async (name) => {
        const p = join(VOD_CACHE, name);
        const s = await stat(p);
        return { p, size: s.size, atime: s.atimeMs };
      })
    );
    let total = stats.reduce((n, s) => n + s.size, 0);
    stats.sort((a, b) => a.atime - b.atime); // oldest access first
    for (const s of stats) {
      if (total <= CACHE_LIMIT_BYTES) break;
      await rm(s.p, { force: true });
      total -= s.size;
    }
  }

  private safeEmit(room: string, event: string, payload: unknown): void {
    try {
      getIo().to(room).emit(event, payload);
    } catch {
      /* socket not initialised in standalone playout process */
    }
  }

  get running(): boolean {
    return this.isRunning;
  }

  get playingItemId(): string | null {
    return this.currentItemId;
  }
}
