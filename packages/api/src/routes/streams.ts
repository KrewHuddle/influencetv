import express, { Router, type Router as ExpressRouter } from "express";
import { query } from "../config/database";
import { liveHlsUrl } from "../config/storage";
import { asyncHandler } from "../utils/asyncHandler";
import { getIo, rooms } from "../sockets";

// Internal endpoints invoked by nginx-rtmp callbacks (form-encoded).
// Restrict to localhost/VPC at the reverse-proxy / security-group layer.
const router: ExpressRouter = Router();
router.use(express.urlencoded({ extended: false }));

// on_publish → verify stream key. Non-200 makes nginx reject the stream.
router.post(
  "/verify",
  asyncHandler(async (req, res) => {
    const name = (req.body?.name as string) ?? "";
    const { rows } = await query<{ id: string }>(
      // Suspended channels can't go live.
      "SELECT id FROM channels WHERE stream_key = $1 AND suspended_at IS NULL",
      [name]
    );
    if (!rows[0]) {
      res.status(401).send("unknown stream key");
      return;
    }
    // Go Live & Sell: the restream manager sends this feed on while it's set.
    await query("UPDATE channels SET live_ingest_at = NOW() WHERE id = $1", [rows[0].id]).catch(() => undefined);
    // Channel status belongs to the playout engine, which is always on air;
    // a live feed only supplies the picture during a scheduled live slot.
    try {
      getIo().to(rooms.admin()).emit("stream-started", { channelId: rows[0].id });
    } catch {
      /* socket may not be up during isolated tests */
    }
    res.status(200).send("ok");
  })
);

// on_publish_done → acknowledged. Playout notices the feed is gone and
// holds the slate; the channel itself stays on air.
router.post(
  "/ended",
  asyncHandler(async (req, res) => {
    const name = (req.body?.name as string) ?? "";
    if (name) {
      await query("UPDATE channels SET live_ingest_at = NULL WHERE stream_key = $1", [name]).catch(() => undefined);
    }
    res.status(200).send("ok");
  })
);

// apex-create-master.sh → publish HLS output URL once the master playlist exists.
router.post(
  "/ready/:streamKey",
  asyncHandler(async (req, res) => {
    const { rows } = await query<{ id: string; slug: string }>(
      "SELECT id, slug FROM channels WHERE stream_key = $1",
      [req.params.streamKey]
    );
    if (rows[0]) {
      const hls = liveHlsUrl(rows[0].slug);
      await query("UPDATE channels SET hls_output_url = $1 WHERE id = $2", [
        hls,
        rows[0].id,
      ]);
    }
    res.status(200).send("ok");
  })
);

export default router;
