/** A buyer's saved shipping address, used for Haggle TV auction wins. */
import { Router, type Router as ExpressRouter } from "express";
import { z } from "zod";
import { query } from "../config/database";
import { authenticate } from "../middleware/auth";
import { asyncHandler } from "../utils/asyncHandler";
import { ok } from "../utils/response";
import { validateBody } from "../utils/validate";
import type { AuthedRequest } from "../types";

const router: ExpressRouter = Router();
router.use(authenticate);

export const addressSchema = z.object({
  name: z.string().trim().min(2).max(120),
  line1: z.string().trim().min(3).max(200),
  line2: z.string().trim().max(200).optional().or(z.literal("")),
  city: z.string().trim().min(2).max(100),
  state: z.string().trim().min(2).max(50),
  postalCode: z.string().trim().min(3).max(20),
  country: z.string().trim().length(2).default("US"),
  phone: z.string().trim().max(30).optional().or(z.literal("")),
}).strict();

// GET /api/account/shipping-address
router.get(
  "/",
  asyncHandler(async (req: AuthedRequest, res) => {
    const { rows } = await query<{ shipping_address: unknown }>(
      "SELECT shipping_address FROM users WHERE id = $1",
      [req.user!.id]
    );
    ok(res, { address: rows[0]?.shipping_address ?? null });
  })
);

// PUT /api/account/shipping-address
router.put(
  "/",
  validateBody(addressSchema),
  asyncHandler(async (req: AuthedRequest, res) => {
    await query("UPDATE users SET shipping_address = $2 WHERE id = $1", [req.user!.id, JSON.stringify(req.body)]);
    ok(res, { address: req.body });
  })
);

export default router;
