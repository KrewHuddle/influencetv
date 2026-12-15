import { Router, type Router as ExpressRouter } from "express";
import { z } from "zod";
import { query } from "../config/database";
import { badRequest } from "../middleware/errorHandler";
import { asyncHandler } from "../utils/asyncHandler";
import { ok } from "../utils/response";
import { validateBody } from "../utils/validate";
import { isExpoToken } from "../services/push";

// Phone apps register their push token here (no sign-in needed).
const router: ExpressRouter = Router();

const body = z.object({
  token: z.string().max(255),
  platform: z.enum(["ios", "android"]),
  notifyLive: z.boolean().optional(),
  notifyEpisodes: z.boolean().optional(),
});

// POST /api/push/tokens { token, platform, notifyLive?, notifyEpisodes? }
router.post(
  "/tokens",
  validateBody(body),
  asyncHandler(async (req, res) => {
    const { token, platform, notifyLive, notifyEpisodes } = req.body as z.infer<typeof body>;
    if (!isExpoToken(token)) throw badRequest("Not a push token", "BAD_TOKEN");
    // The Transit TV app says so in its X-App header; everything else is the Influence TV app.
    const app = req.get("x-app") === "transit" ? "transit" : "influence";
    await query(
      `INSERT INTO push_tokens (token, platform, notify_live, notify_episodes, app)
       VALUES ($1, $2, COALESCE($3, TRUE), COALESCE($4, TRUE), $5)
       ON CONFLICT (token) DO UPDATE SET platform = EXCLUDED.platform, app = EXCLUDED.app,
         notify_live = COALESCE($3, push_tokens.notify_live),
         notify_episodes = COALESCE($4, push_tokens.notify_episodes),
         updated_at = NOW()`,
      [token, platform, notifyLive ?? null, notifyEpisodes ?? null, app]
    );
    ok(res, { saved: true });
  })
);

// DELETE /api/push/tokens { token } — turn notifications off on this device.
router.delete(
  "/tokens",
  validateBody(z.object({ token: z.string().max(255) })),
  asyncHandler(async (req, res) => {
    await query("DELETE FROM push_tokens WHERE token = $1", [req.body.token]);
    ok(res, { deleted: true });
  })
);

export default router;
