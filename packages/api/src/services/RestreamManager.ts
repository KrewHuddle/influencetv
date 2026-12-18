/**
 * Go Live & Sell restreaming. Runs inside the playout process on the
 * streaming server. While a channel's stream key is live, sends one copy of
 * the raw feed to each enabled destination (Facebook, YouTube, any RTMP
 * server). A copy with show_qr re-encodes at 720p and burns in a "scan to buy"
 * QR code for whatever product the host has pinned; the rest pass the
 * picture straight through.
 */
import { spawn, type ChildProcess } from "child_process";
import fs from "fs";
import path from "path";
import zlib from "zlib";
import QRCode from "qrcode";
import { query } from "../config/database";
import { redisClient } from "../config/redis";
import { env } from "../config/env";
import { open } from "../utils/secretBox";

const TICK_MS = 5000;
const OVERLAY_TICK_MS = 2000;
const QR_PX = 220;
const DIR = "/tmp/itv-restream";

interface Dest {
  id: string;
  channel_id: string;
  rtmp_url: string;
  stream_key_enc: string;
  show_qr: boolean;
  stream_key: string; // the channel's own ingest key (never leaves this server)
}
interface Running {
  proc: ChildProcess | null;
  sig: string;
  startedAt: number;
  failures: number;
  retryAt: number;
  lastError: string | null;
  noText: boolean;
}

/** A fully transparent PNG, so the overlay keeps its size when nothing is pinned. */
function blankPng(w: number, h: number): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (b: Buffer) => {
    let c = 0xffffffff;
    for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc((w * 4 + 1) * h); // all zero: filter 0, transparent pixels
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function writeAtomic(file: string, data: Buffer | string): void {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file);
}

const money = (c: number) => `$${(c / 100).toFixed(2)}`;
// drawtext reads the file raw: keep it to plain characters.
const plain = (s: string) => s.replace(/[^\x20-\x7e]/g, "").replace(/%/g, " pct").slice(0, 32);

export class RestreamManager {
  private running = new Map<string, Running>();
  private overlaySig = new Map<string, string>();
  private timers: NodeJS.Timeout[] = [];
  private stopped = false;

  start(): void {
    fs.mkdirSync(DIR, { recursive: true });
    const loop = (fn: () => Promise<void>, ms: number) => {
      const run = () => {
        if (this.stopped) return;
        fn()
          .catch((e) => console.error("[restream]", (e as Error).message))
          .finally(() => {
            if (!this.stopped) this.timers.push(setTimeout(run, ms));
          });
      };
      run();
    };
    loop(() => this.tick(), TICK_MS);
    loop(() => this.overlayTick(), OVERLAY_TICK_MS);
    console.log("📡 Restream manager started");
  }

  async shutdown(): Promise<void> {
    this.stopped = true;
    this.timers.forEach(clearTimeout);
    for (const r of this.running.values()) r.proc?.kill("SIGTERM");
    this.running.clear();
  }

  private paths(channelId: string) {
    const d = path.join(DIR, channelId);
    return { dir: d, qr: path.join(d, "qr.png"), text: path.join(d, "label.txt") };
  }

  /** Keep each live channel's QR image and caption in step with its pinned product. */
  private async overlayTick(): Promise<void> {
    const channels = new Set([...this.running.keys()].map((id) => this.running.get(id)!.sig.split("|")[0]));
    for (const ch of channels) {
      const p = this.paths(ch);
      fs.mkdirSync(p.dir, { recursive: true });
      // A live auction takes the corner over a pinned product: scan to bid.
      const auction = await this.liveAuction(ch);
      const raw = auction ? null : await redisClient.get(`pinnedproduct:${ch}`);
      const pin = raw ? (JSON.parse(raw) as { productId: string; title: string; price: number }) : null;
      const sig = auction
        ? `a:${auction.id}:${auction.bid}`
        : pin ? `${pin.productId}:${pin.price}:${pin.title}` : "none";
      if (this.overlaySig.get(ch) === sig && fs.existsSync(p.qr)) continue;
      if (auction) {
        if (!this.overlaySig.get(ch)?.startsWith(`a:${auction.id}:`) || !fs.existsSync(p.qr)) {
          writeAtomic(p.qr, await QRCode.toBuffer(auction.url, { width: QR_PX, margin: 2, errorCorrectionLevel: "M" }));
        }
        writeAtomic(p.text, `SCAN TO BID  ${auction.bid ? `NOW ${money(auction.bid)}` : `FROM ${money(auction.start)}`}\n${plain(auction.title)}`);
      } else if (pin) {
        const url = `${env.FRONTEND_URL}/shop/product/${pin.productId}?c=${ch}&src=live`;
        writeAtomic(p.qr, await QRCode.toBuffer(url, { width: QR_PX, margin: 2, errorCorrectionLevel: "M" }));
        writeAtomic(p.text, `SCAN TO BUY  ${money(pin.price)}\n${plain(pin.title)}`);
      } else {
        writeAtomic(p.qr, blankPng(QR_PX, QR_PX));
        writeAtomic(p.text, ""); // empty caption draws nothing, not even its box
      }
      this.overlaySig.set(ch, sig);
    }
  }

  private slugs = new Map<string, string>();
  private titles = new Map<string, string>();

  /** The channel's live Haggle TV auction, if one is running. */
  private async liveAuction(ch: string): Promise<{ id: string; bid: number; start: number; title: string; url: string } | null> {
    const id = await redisClient.get(`haggle:active:${ch}`);
    if (!id) return null;
    const h = await redisClient.hmget(`haggle:auction:${id}`, "status", "currentBid", "startingBid");
    if (h[0] !== "live") return null;
    if (!this.slugs.has(ch)) {
      const r = await query<{ slug: string }>("SELECT slug FROM channels WHERE id = $1", [ch]);
      this.slugs.set(ch, r.rows[0]?.slug ?? ch);
    }
    if (!this.titles.has(id)) {
      const r = await query<{ title: string }>("SELECT title FROM haggle_auctions WHERE id = $1", [id]);
      this.titles.set(id, r.rows[0]?.title ?? "Live auction");
    }
    return {
      id,
      bid: Number(h[1]) || 0,
      start: Number(h[2]) || 0,
      title: this.titles.get(id)!,
      url: `${env.FRONTEND_URL}/live/${this.slugs.get(ch)}?src=live`,
    };
  }

  private async tick(): Promise<void> {
    const { rows } = await query<Dest>(
      `SELECT d.id, d.channel_id, d.rtmp_url, d.stream_key_enc, d.show_qr, c.stream_key
         FROM restream_destinations d JOIN channels c ON c.id = d.channel_id
        WHERE d.enabled AND c.live_ingest_at IS NOT NULL AND c.suspended_at IS NULL
          AND c.stream_key IS NOT NULL`
    );
    const want = new Map(rows.map((d) => [d.id, d]));

    for (const [id, r] of this.running) {
      const d = want.get(id);
      if (!d || this.sigOf(d) !== r.sig) {
        r.proc?.kill("SIGTERM");
        this.running.delete(id);
        await redisClient.del(`restream:status:${id}`);
      }
    }

    const now = Date.now();
    for (const d of rows) {
      let r = this.running.get(d.id);
      if (!r) {
        r = { proc: null, sig: this.sigOf(d), startedAt: 0, failures: 0, retryAt: 0, lastError: null, noText: false };
        this.running.set(d.id, r);
        if (d.show_qr) await this.overlayTick();
      }
      if (!r.proc && now >= r.retryAt) this.launch(d, r);

      const state = r.proc
        ? now - r.startedAt > 8000 ? "live" : "connecting"
        : r.lastError ? "error" : "connecting";
      await redisClient.set(
        `restream:status:${d.id}`,
        JSON.stringify({ state, since: r.startedAt || null, error: r.proc ? null : r.lastError }),
        "EX",
        20
      );
    }
  }

  private sigOf(d: Dest): string {
    return `${d.channel_id}|${d.rtmp_url}|${d.stream_key_enc}|${d.show_qr}`;
  }

  private launch(d: Dest, r: Running): void {
    let key: string;
    try {
      key = open(d.stream_key_enc);
    } catch {
      r.lastError = "The saved stream key can't be read. Enter it again.";
      r.retryAt = Date.now() + 60_000;
      return;
    }
    const out = d.rtmp_url.endsWith("/") ? `${d.rtmp_url}${key}` : `${d.rtmp_url}/${key}`;
    const input = ["-rw_timeout", "15000000", "-i", `rtmp://127.0.0.1/live/${d.stream_key}`];
    let args: string[];
    if (d.show_qr) {
      const p = this.paths(d.channel_id);
      const text = r.noText
        ? ""
        : `;[q]drawtext=textfile=${p.text}:reload=1:fontsize=26:fontcolor=white:box=1:boxcolor=black@0.65:boxborderw=10:line_spacing=6:x=W-tw-40:y=H-th-24[v]`;
      args = [
        "-hide_banner", "-loglevel", "error",
        ...input,
        "-re", "-f", "image2", "-loop", "1", "-framerate", "2", "-i", p.qr,
        "-filter_complex",
        `[0:v]scale=-2:720,fps=30[b];[b][1:v]overlay=W-w-40:H-h-110:format=auto${r.noText ? "[v]" : "[q]"}${text}`,
        "-map", "[v]", "-map", "0:a?",
        "-c:v", "libx264", "-preset", "veryfast", "-tune", "zerolatency", "-pix_fmt", "yuv420p",
        "-b:v", "3000k", "-maxrate", "3000k", "-bufsize", "6000k", "-g", "60", "-keyint_min", "60",
        "-c:a", "aac", "-b:a", "128k", "-ar", "44100",
        "-f", "flv", out,
      ];
    } else {
      args = ["-hide_banner", "-loglevel", "error", ...input, "-c", "copy", "-f", "flv", out];
    }

    const proc = spawn("ffmpeg", args, { stdio: ["ignore", "ignore", "pipe"] });
    r.proc = proc;
    r.startedAt = Date.now();
    let tail = "";
    proc.stderr?.on("data", (b: Buffer) => {
      tail = (tail + b.toString()).slice(-600);
    });
    proc.on("exit", () => {
      if (this.running.get(d.id) !== r || r.proc !== proc) return;
      const lived = Date.now() - r.startedAt;
      r.proc = null;
      // Never echo the stream key back, even inside an error line.
      r.lastError = (tail.split("\n").filter(Boolean).pop() ?? "Stopped").split(key).join("****").slice(0, 200);
      // A copy that dies at once with text on is most likely the caption (fonts): drop the caption.
      if (d.show_qr && !r.noText && lived < 5000 && /drawtext|font/i.test(tail)) r.noText = true;
      r.failures = lived > 60_000 ? 1 : r.failures + 1;
      r.retryAt = Date.now() + Math.min(60_000, 2000 * 2 ** Math.min(r.failures, 5));
    });
  }
}

export const restreamManager = new RestreamManager();
