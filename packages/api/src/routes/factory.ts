/**
 * Influence Media Factory API — Phase 1 (acquisition foundation).
 * Mounted at /api/factory. See docs/media-factory/ARCHITECTURE.md.
 */
import { Router, type Response, type Router as ExpressRouter } from "express";
import { z } from "zod";
import { query, transaction } from "../config/database";
import { env } from "../config/env";
import { enqueueAcquisition, factoryAcquisitionQueue } from "../config/queue";
import { authenticate } from "../middleware/auth";
import { badRequest, forbidden, notFound } from "../middleware/errorHandler";
import { asyncHandler } from "../utils/asyncHandler";
import { ok } from "../utils/response";
import { validateBody } from "../utils/validate";
import {
  FACTORY_ROLES, factoryAudit, requireFactoryAccess, requireFactoryRole, type FactoryRequest,
} from "../services/factory/roles";
import { ADAPTERS, loadSource, recordSourceError, recordSourceSuccess, SourceUnavailableError } from "../services/factory/sources";
import { importAsset } from "../services/factory/assets";
import { classifyLicense } from "../services/factory/licenses";
import {
  APPROVED, COPYRIGHT_STATUSES, approvalBlockers, canTransition, evidenceCount,
  type CopyrightRecordRow, type CopyrightStatus,
} from "../services/factory/copyright";
import { factoryStorage, localDiskUsage, localFilePath, signedUrl, verifyLocalSignature, type StorageDriver } from "../services/factory/storage";
import { SafeFetchError } from "../services/factory/safeFetch";
import { SourceItemNotFoundError } from "../services/factory/sources/types";
import { resumeRunsForAsset } from "../services/factory/pipeline";

const router: ExpressRouter = Router();

// ─── Signed local file preview (no bearer: the signature is the credential) ───
router.get("/files/local", asyncHandler(async (req, res) => {
  const key = String(req.query.key ?? "");
  if (!verifyLocalSignature(key, Number(req.query.exp), String(req.query.sig ?? ""))) throw forbidden("Link expired");
  res.setHeader("Cache-Control", "private, max-age=600");
  // The admin app runs on another origin; the HMAC signature (15 min) is the
  // access control here, so allow cross-origin embedding of this one response.
  res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
  res.sendFile(localFilePath(key));
}));

router.use(authenticate, requireFactoryAccess);

const apiBase = () => (process.env.API_PUBLIC_URL ?? `http://localhost:${env.PORT}`).replace(/\/+$/, "");
const uuid = z.string().uuid();

function sourceError(err: unknown): never {
  if (err instanceof SourceUnavailableError) throw badRequest(err.message, "SOURCE_UNAVAILABLE");
  if (err instanceof SourceItemNotFoundError) throw notFound(err.message);
  if (err instanceof SafeFetchError) throw badRequest(`Source request failed: ${err.message}`, err.code);
  throw err;
}

// ───────────────────────── me / roles ─────────────────────────
router.get("/me", (req: FactoryRequest, res: Response) => {
  ok(res, { userId: req.user!.id, platformRole: req.user!.role, factoryRoles: req.factoryRoles ?? [] });
});

router.get("/roles", requireFactoryRole("network_admin"), asyncHandler(async (_req, res) => {
  const { rows } = await query(
    `SELECT g.user_id, u.email, u.username, g.role, g.granted_at
       FROM factory_role_grants g JOIN users u ON u.id = g.user_id ORDER BY u.email, g.role`
  );
  ok(res, { roles: FACTORY_ROLES, grants: rows });
}));

router.post("/roles", requireFactoryRole("network_admin"),
  validateBody(z.object({ email: z.string().email(), role: z.enum(FACTORY_ROLES) })),
  asyncHandler(async (req: FactoryRequest, res) => {
    const u = await query<{ id: string }>(`SELECT id FROM users WHERE lower(email) = lower($1)`, [req.body.email]);
    if (!u.rows[0]) throw notFound("No user with that email");
    await query(
      `INSERT INTO factory_role_grants (user_id, role, granted_by) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`,
      [u.rows[0].id, req.body.role, req.user!.id]
    );
    await factoryAudit(req, "role.grant", "user", u.rows[0].id, { role: req.body.role });
    ok(res, { granted: true }, 201);
  }));

router.delete("/roles/:userId/:role", requireFactoryRole("network_admin"), asyncHandler(async (req: FactoryRequest, res) => {
  const userId = uuid.parse(req.params.userId);
  await query(`DELETE FROM factory_role_grants WHERE user_id = $1 AND role = $2`, [userId, req.params.role]);
  await factoryAudit(req, "role.revoke", "user", userId, { role: req.params.role });
  ok(res, { revoked: true });
}));

// ───────────────────────── dashboard ─────────────────────────
router.get("/dashboard", asyncHandler(async (_req, res) => {
  const [kinds, rights, jobs, storage, cost, settings, sources, pipeline] = await Promise.all([
    query<{ kind: string; total: string; acquired: string; seconds: string }>(
      `SELECT kind, COUNT(*)::text total, COUNT(*) FILTER (WHERE status = 'acquired')::text acquired,
              COALESCE(SUM(runtime_seconds) FILTER (WHERE status = 'acquired'),0)::text seconds
         FROM media_assets GROUP BY kind`),
    query<{ status: string; n: string }>(`SELECT status, COUNT(*)::text n FROM copyright_records GROUP BY status`),
    query<{ status: string; n: string }>(`SELECT status, COUNT(*)::text n FROM acquisition_jobs GROUP BY status`),
    query<{ role: string; driver: string; bytes: string; n: string }>(
      `SELECT role, storage_driver driver, COALESCE(SUM(size_bytes),0)::text bytes, COUNT(*)::text n FROM media_files GROUP BY role, storage_driver`),
    query<{ category: string; cents: string; est: boolean }>(
      `SELECT category, COALESCE(SUM(cost_cents),0)::text cents, bool_or(is_estimate) est FROM processing_costs
        WHERE created_at >= date_trunc('month', NOW()) GROUP BY category`),
    query(`SELECT * FROM factory_settings LIMIT 1`),
    query<{ status: string; n: string }>(`SELECT status, COUNT(*)::text n FROM media_sources GROUP BY status`),
    query<{ stage: string; n: string }>(
      `SELECT CASE
          WHEN a.status = 'acquired' AND c.status IN ('approved_public_domain','approved_commercial_license','approved_with_restrictions') THEN 'ready_for_production'
          WHEN a.status = 'acquired' THEN 'acquired'
          WHEN a.status IN ('queued','downloading') THEN 'downloading'
          WHEN c.status IN ('approved_public_domain','approved_commercial_license','approved_with_restrictions') THEN 'approved'
          WHEN c.status = 'pending_review' THEN 'pending_review'
          WHEN c.status IN ('research_required','unverified') THEN 'research'
          WHEN c.status IN ('rejected','expired_permission') THEN 'rejected'
          ELSE 'discovered' END AS stage, COUNT(*)::text n
         FROM media_assets a JOIN copyright_records c ON c.asset_id = a.id GROUP BY 1`),
  ]);
  const toMap = (rows: Array<{ n: string } & Record<string, string>>, k: string) =>
    Object.fromEntries(rows.map((r) => [r[k], Number(r.n)]));
  const active = (await factoryAcquisitionQueue.getJobCounts("active", "waiting", "delayed", "failed").catch(() => null));
  ok(res, {
    assetsByKind: kinds.rows.map((r) => ({ kind: r.kind, total: Number(r.total), acquired: Number(r.acquired), hours: Number(r.seconds) / 3600 })),
    rights: toMap(rights.rows as never, "status"),
    jobs: toMap(jobs.rows as never, "status"),
    queue: active,
    pipeline: toMap(pipeline.rows as never, "stage"),
    storage: { byRole: storage.rows.map((r) => ({ role: r.role, driver: r.driver, bytes: Number(r.bytes), files: Number(r.n) })), disk: await localDiskUsage(), driver: factoryStorage.driver },
    costThisMonth: cost.rows.map((r) => ({ category: r.category, cents: Number(r.cents), estimate: r.est })),
    settings: settings.rows[0],
    sources: toMap(sources.rows as never, "status"),
    notBuiltYet: ["editing jobs", "render jobs", "published content", "scheduled content", "advertising inventory"],
  });
}));

// ───────────────────────── sources (registry) ─────────────────────────
router.get("/sources", asyncHandler(async (_req, res) => {
  const { rows } = await query(`SELECT * FROM media_sources ORDER BY (adapter = 'manual'), name`);
  ok(res, rows.map((r) => ({ ...r, has_adapter: !!ADAPTERS[r.adapter as string] })));
}));

const sourceSchema = z.object({
  slug: z.string().regex(/^[a-z0-9-]{2,60}$/),
  name: z.string().min(2).max(200),
  base_url: z.string().url().startsWith("https://"),
  search_endpoint: z.string().url().nullish(),
  metadata_endpoint: z.string().max(500).nullish(),
  download_endpoint: z.string().max(500).nullish(),
  documentation_url: z.string().url().nullish(),
  allowed_hosts: z.array(z.string().regex(/^(\*\.)?[a-z0-9.-]+\.[a-z]{2,}$/i)).max(20).default([]),
  auth_required: z.boolean().default(false),
  api_key_ref: z.string().regex(/^[A-Z][A-Z0-9_]{2,99}$/).nullish(),
  rate_limit_per_minute: z.number().int().min(0).max(600).default(30),
  default_categories: z.array(z.string().max(80)).max(30).default([]),
  rights_info_available: z.boolean().default(false),
  manual_import: z.boolean().default(true),
  reliability_score: z.number().int().min(0).max(100).default(50),
  notes: z.string().max(2000).nullish(),
});

router.post("/sources", requireFactoryRole("network_admin"), validateBody(sourceSchema), asyncHandler(async (req: FactoryRequest, res) => {
  const b = req.body as z.infer<typeof sourceSchema>;
  const { rows } = await query(
    `INSERT INTO media_sources (slug, name, adapter, base_url, search_endpoint, metadata_endpoint, download_endpoint,
       documentation_url, allowed_hosts, auth_required, api_key_ref, rate_limit_per_minute, default_categories,
       rights_info_available, manual_import, reliability_score, notes)
     VALUES ($1,$2,'manual',$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING *`,
    [b.slug, b.name, b.base_url, b.search_endpoint ?? null, b.metadata_endpoint ?? null, b.download_endpoint ?? null,
     b.documentation_url ?? null, b.allowed_hosts, b.auth_required, b.api_key_ref ?? null, b.rate_limit_per_minute,
     b.default_categories, b.rights_info_available, b.manual_import, b.reliability_score, b.notes ?? null]
  );
  await factoryAudit(req, "source.create", "media_source", rows[0].id, { slug: b.slug });
  ok(res, rows[0], 201);
}));

router.patch("/sources/:slug", requireFactoryRole("network_admin"),
  validateBody(sourceSchema.omit({ slug: true }).partial().extend({ status: z.enum(["active", "disabled"]).optional() })),
  asyncHandler(async (req: FactoryRequest, res) => {
    const fields = Object.entries(req.body as Record<string, unknown>).filter(([, v]) => v !== undefined);
    if (!fields.length) throw badRequest("Nothing to update");
    const sets = fields.map(([k], i) => `${k} = $${i + 2}`).join(", ");
    const { rows } = await query(
      `UPDATE media_sources SET ${sets}, updated_at = NOW() WHERE slug = $1 RETURNING *`,
      [req.params.slug, ...fields.map(([, v]) => v)]
    );
    if (!rows[0]) throw notFound("Unknown source");
    await factoryAudit(req, "source.update", "media_source", rows[0].id, req.body);
    ok(res, rows[0]);
  }));

router.post("/sources/:slug/test", requireFactoryRole("acquisition_manager"), asyncHandler(async (req: FactoryRequest, res) => {
  const slug = req.params.slug;
  try {
    const { cfg, adapter } = await loadSource(slug);
    const t0 = Date.now();
    const r = await adapter.testConnection(cfg);
    await recordSourceSuccess(slug);
    ok(res, { ok: true, detail: r.detail, ms: Date.now() - t0 });
  } catch (err) {
    if (!(err instanceof SourceUnavailableError)) await recordSourceError(slug, (err as Error).message);
    ok(res, { ok: false, detail: (err as Error).message });
  }
}));

// ───────────────────────── discovery ─────────────────────────
const searchQuery = z.object({
  source: z.string().default("internet-archive"),
  q: z.string().max(500).default("*"),
  collection: z.string().max(120).optional(),
  yearFrom: z.coerce.number().int().min(1870).max(2100).optional(),
  yearTo: z.coerce.number().int().min(1870).max(2100).optional(),
  language: z.string().max(40).optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
  rows: z.coerce.number().int().min(1).max(100).default(25),
  sort: z.enum(["relevance", "downloads", "year_asc", "year_desc"]).default("relevance"),
});

async function runSearch(p: z.infer<typeof searchQuery>) {
  try {
    const { cfg, adapter } = await loadSource(p.source);
    const page = await adapter.search(cfg, { query: p.q, collection: p.collection, yearFrom: p.yearFrom, yearTo: p.yearTo, language: p.language, page: p.page, rows: p.rows, sort: p.sort });
    await recordSourceSuccess(p.source, true);
    const ids = page.results.map((r) => r.sourceIdentifier);
    const lib = ids.length
      ? await query<{ id: string; source_identifier: string; status: string; rights: string }>(
          `SELECT a.id, a.source_identifier, a.status, c.status rights FROM media_assets a
             JOIN copyright_records c ON c.asset_id = a.id WHERE a.source_id = $1 AND a.source_identifier = ANY($2)`,
          [cfg.id, ids])
      : { rows: [] };
    const byId = new Map(lib.rows.map((r) => [r.source_identifier, r]));
    return {
      ...page,
      source: { slug: cfg.slug, name: cfg.name, reliability: cfg.reliabilityScore },
      results: page.results.map((r) => {
        const lic = classifyLicense({ licenseUrl: r.licenseUrl, rights: r.rights, usGovernment: r.usGovernment });
        // Ranking signal: source reliability, rights info present, popularity, has runtime.
        const rank = cfg.reliabilityScore * 0.4 + (r.licenseUrl || r.rights ? 25 : 0) + Math.min(20, Math.log10((r.popularity ?? 0) + 1) * 5) + (r.runtimeSeconds ? 10 : 0)
          - (lic.licenseClass.startsWith("reject") ? 50 : 0);
        const inLib = byId.get(r.sourceIdentifier);
        const { raw: _raw, ...rest } = r;
        return { ...rest, license: lic, rank: Math.round(rank), library: inLib ? { assetId: inLib.id, status: inLib.status, rights: inLib.rights } : null };
      }),
    };
  } catch (err) {
    if (!(err instanceof SourceUnavailableError)) await recordSourceError(p.source, (err as Error).message);
    sourceError(err);
  }
}

router.get("/discovery/search", asyncHandler(async (req, res) => {
  ok(res, await runSearch(searchQuery.parse(req.query)));
}));

router.get("/discovery/item", asyncHandler(async (req, res) => {
  const p = z.object({ source: z.string(), id: z.string().min(1).max(500) }).parse(req.query);
  try {
    const { cfg, adapter } = await loadSource(p.source);
    const item = await adapter.getItem(cfg, p.id);
    const lib = await query<{ id: string }>(`SELECT id FROM media_assets WHERE source_id = $1 AND source_identifier = $2`, [cfg.id, item.sourceIdentifier]);
    const { raw: _raw, ...rest } = item;
    ok(res, { ...rest, license: classifyLicense({ licenseUrl: item.licenseUrl, rights: item.rights, usGovernment: item.usGovernment }), assetId: lib.rows[0]?.id ?? null });
  } catch (err) {
    sourceError(err);
  }
}));

router.get("/discovery/searches", asyncHandler(async (_req, res) => {
  const { rows } = await query(
    `SELECT d.*, s.name source_name FROM discovery_searches d JOIN media_sources s ON s.slug = d.source_slug
      ORDER BY d.is_preset DESC, d.category NULLS LAST, d.name`
  );
  ok(res, rows);
}));

const savedSearchSchema = z.object({
  name: z.string().min(2).max(200), source_slug: z.string(), query: z.string().min(1).max(500),
  collection: z.string().max(120).nullish(), category: z.string().max(80).nullish(),
  filters: z.record(z.unknown()).default({}), target_count: z.number().int().positive().max(10000).nullish(),
  recurring_cron: z.string().regex(/^[\d*/,\- ]{9,60}$/).nullish(),
});

router.post("/discovery/searches", requireFactoryRole("acquisition_manager"), validateBody(savedSearchSchema), asyncHandler(async (req: FactoryRequest, res) => {
  const b = req.body as z.infer<typeof savedSearchSchema>;
  const { rows } = await query(
    `INSERT INTO discovery_searches (name, source_slug, query, collection, category, filters, target_count, recurring_cron, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
    [b.name, b.source_slug, b.query, b.collection ?? null, b.category ?? null, JSON.stringify(b.filters), b.target_count ?? null, b.recurring_cron ?? null, req.user!.id]
  );
  await factoryAudit(req, "search.save", "discovery_search", rows[0].id, b);
  ok(res, rows[0], 201);
}));

router.delete("/discovery/searches/:id", requireFactoryRole("acquisition_manager"), asyncHandler(async (req: FactoryRequest, res) => {
  const id = uuid.parse(req.params.id);
  await query(`DELETE FROM discovery_searches WHERE id = $1 AND NOT is_preset`, [id]);
  ok(res, { deleted: true });
}));

router.post("/discovery/searches/:id/run", asyncHandler(async (req, res) => {
  const id = uuid.parse(req.params.id);
  const { rows } = await query<{ source_slug: string; query: string; collection: string | null; filters: Record<string, unknown> }>(
    `SELECT source_slug, query, collection, filters FROM discovery_searches WHERE id = $1`, [id]);
  if (!rows[0]) throw notFound();
  const s = rows[0];
  const page = z.coerce.number().int().min(1).default(1).parse(req.query.page ?? 1);
  const result = await runSearch(searchQuery.parse({ source: s.source_slug, q: s.query, collection: s.collection ?? undefined, ...s.filters, page }));
  await query(`UPDATE discovery_searches SET last_run_at = NOW(), last_result_count = $2 WHERE id = $1`, [id, result?.total ?? 0]);
  ok(res, result);
}));

// ───────────────────────── library ─────────────────────────
const kindEnum = z.enum(["movie", "tv_episode", "documentary", "short", "animation", "commercial", "other"]);

router.post("/assets/import", requireFactoryRole("acquisition_manager"),
  validateBody(z.object({
    source: z.string(), identifier: z.string().min(1).max(500), kind: kindEnum.optional(),
    category: z.string().max(80).nullish(), seriesTitle: z.string().max(300).nullish(),
    seasonNumber: z.number().int().min(0).max(100).nullish(), episodeNumber: z.number().int().min(0).max(1000).nullish(),
  })),
  asyncHandler(async (req: FactoryRequest, res) => {
    try {
      const r = await importAsset(req.body.source, req.body.identifier, req.user!.id, req.body);
      if (r.created) await factoryAudit(req, "asset.import", "media_asset", r.assetId, { source: req.body.source, identifier: req.body.identifier });
      ok(res, { assetId: r.assetId, created: r.created }, r.created ? 201 : 200);
    } catch (err) {
      sourceError(err);
    }
  }));

router.get("/assets", asyncHandler(async (req, res) => {
  const p = z.object({
    status: z.string().optional(), rights: z.string().optional(), kind: z.string().optional(),
    category: z.string().optional(), q: z.string().max(200).optional(),
    page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(100).default(30),
  }).parse(req.query);
  const where: string[] = [];
  const args: unknown[] = [];
  const add = (sql: string, v: unknown) => { args.push(v); where.push(sql.replace("?", `$${args.length}`)); };
  if (p.status) add("a.status = ?", p.status);
  if (p.rights === "approved") where.push(`c.status IN ('approved_public_domain','approved_commercial_license','approved_with_restrictions')`);
  else if (p.rights) add("c.status = ?", p.rights);
  if (p.kind) add("a.kind = ?", p.kind);
  if (p.category) add("a.category = ?", p.category);
  if (p.q) { args.push(`%${p.q}%`); const n = args.length; where.push(`(a.title ILIKE $${n} OR a.series_title ILIKE $${n} OR a.source_identifier ILIKE $${n})`); }
  const w = where.length ? `WHERE ${where.join(" AND ")}` : "";
  args.push(p.limit, (p.page - 1) * p.limit);
  const { rows } = await query(
    `SELECT a.id, a.title, a.kind, a.category, a.series_title, a.season_number, a.episode_number, a.release_year,
            a.runtime_seconds, a.thumbnail_url, a.status, a.license_class, a.quality_score, a.est_micro_episodes,
            a.created_at, s.name source_name, s.slug source_slug, c.status rights_status,
            (SELECT storage_key FROM media_files f WHERE f.asset_id = a.id AND f.role = 'thumbnail' LIMIT 1) local_thumb,
            COUNT(*) OVER() AS total_count
       FROM media_assets a JOIN media_sources s ON s.id = a.source_id JOIN copyright_records c ON c.asset_id = a.id
       ${w} ORDER BY a.created_at DESC LIMIT $${args.length - 1} OFFSET $${args.length}`,
    args
  );
  const total = rows[0] ? Number(rows[0].total_count) : 0;
  ok(res, { items: rows.map(({ total_count: _t, ...r }) => r), total, page: p.page, limit: p.limit });
}));

router.get("/assets/:id", asyncHandler(async (req, res) => {
  const id = uuid.parse(req.params.id);
  const a = await query(
    `SELECT a.*, s.name source_name, s.slug source_slug, s.documentation_url source_docs
       FROM media_assets a JOIN media_sources s ON s.id = a.source_id WHERE a.id = $1`, [id]);
  if (!a.rows[0]) throw notFound("Asset not found");
  const rec = (await query<CopyrightRecordRow & Record<string, unknown>>(`SELECT * FROM copyright_records WHERE asset_id = $1`, [id])).rows[0];
  const [files, evidence, restrictions, approvals, jobs] = await Promise.all([
    query<{ storage_driver: StorageDriver; storage_key: string } & Record<string, unknown>>(
      `SELECT id, role, source_filename, source_download_url, source_format, source_md5, storage_driver, storage_key,
              sha256, size_bytes, mime_type, container, video_codec, audio_codec, width, height, frame_rate,
              duration_seconds, downloaded_at FROM media_files WHERE asset_id = $1 ORDER BY role, created_at`, [id]),
    query(`SELECT e.*, u.email added_by_email FROM rights_evidence e LEFT JOIN users u ON u.id = e.added_by
            WHERE copyright_record_id = $1 ORDER BY e.created_at`, [rec.id]),
    query(`SELECT * FROM license_restrictions WHERE copyright_record_id = $1 ORDER BY territory`, [rec.id]),
    query(`SELECT r.*, u.email decided_by_email FROM approval_records r LEFT JOIN users u ON u.id = r.decided_by
            WHERE subject_type = 'copyright' AND subject_id = $1 ORDER BY r.created_at DESC`, [rec.id]),
    query(`SELECT * FROM acquisition_jobs WHERE asset_id = $1 ORDER BY created_at DESC`, [id]),
  ]);
  const withUrls = await Promise.all(files.rows.map(async (f) => ({
    ...f, preview_url: await signedUrl(f.storage_driver, f.storage_key, apiBase()).catch(() => null),
  })));
  const count = await evidenceCount(rec.id);
  const { raw_metadata, ...asset } = a.rows[0] as Record<string, unknown> & { raw_metadata: { files?: unknown[] } };
  ok(res, {
    asset, sourceFiles: raw_metadata?.files ?? [], files: withUrls, copyright: rec,
    evidence: evidence.rows, restrictions: restrictions.rows, approvals: approvals.rows, jobs: jobs.rows,
    approvalBlockers: Object.fromEntries(APPROVED.map((s) => [s, approvalBlockers(rec, count, s)])),
  });
}));

router.patch("/assets/:id", requireFactoryRole("acquisition_manager"),
  validateBody(z.object({
    title: z.string().min(1).max(500).optional(), kind: kindEnum.optional(), category: z.string().max(80).nullish(),
    genres: z.array(z.string().max(60)).max(20).optional(), series_title: z.string().max(300).nullish(),
    season_number: z.number().int().min(0).max(100).nullish(), episode_number: z.number().int().min(0).max(1000).nullish(),
    release_year: z.number().int().min(1870).max(2100).nullish(), language: z.string().max(40).nullish(),
    cast_members: z.array(z.string().max(120)).max(50).optional(),
  })),
  asyncHandler(async (req: FactoryRequest, res) => {
    const id = uuid.parse(req.params.id);
    const fields = Object.entries(req.body as Record<string, unknown>).filter(([, v]) => v !== undefined);
    if (!fields.length) throw badRequest("Nothing to update");
    const { rows } = await query(
      `UPDATE media_assets SET ${fields.map(([k], i) => `${k} = $${i + 2}`).join(", ")}, updated_at = NOW() WHERE id = $1 RETURNING id`,
      [id, ...fields.map(([, v]) => v)]
    );
    if (!rows[0]) throw notFound();
    await factoryAudit(req, "asset.update", "media_asset", id, req.body);
    ok(res, { updated: true });
  }));

// ───────────────────────── acquisition ─────────────────────────
async function createAcquisition(req: FactoryRequest, assetId: string, filename: string, opts: { scheduledFor?: string | null; priority?: number }) {
  const a = await query<{ source_id: string; source_slug: string; raw_metadata: { files?: Array<{ name: string; sizeBytes: number | null; md5: string | null; isVideo: boolean }> }; rights: CopyrightStatus }>(
    `SELECT a.source_id, s.slug source_slug, a.raw_metadata, c.status rights
       FROM media_assets a JOIN media_sources s ON s.id = a.source_id JOIN copyright_records c ON c.asset_id = a.id WHERE a.id = $1`,
    [assetId]
  );
  const row = a.rows[0];
  if (!row) throw notFound("Asset not found");
  if (row.rights === "rejected") throw badRequest("Rights were rejected for this asset; it can't be downloaded", "RIGHTS_REJECTED");
  const f = row.raw_metadata?.files?.find((x) => x.name === filename);
  if (!f) throw badRequest("That file isn't in the source's file list for this item", "UNKNOWN_FILE");
  if (!f.isVideo) throw badRequest("Only video files can be acquired", "NOT_VIDEO");
  const scheduled = opts.scheduledFor ? new Date(opts.scheduledFor) : null;
  if (scheduled && Number.isNaN(scheduled.getTime())) throw badRequest("Invalid schedule time");
  try {
    const { rows } = await query<{ id: string }>(
      `INSERT INTO acquisition_jobs (asset_id, source_filename, expected_size_bytes, expected_md5, storage_driver, status, priority, scheduled_for, requested_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
      [assetId, filename, f.sizeBytes, f.md5, factoryStorage.driver, scheduled && scheduled > new Date() ? "scheduled" : "queued", opts.priority ?? 5, scheduled, req.user!.id]
    );
    await query(`UPDATE media_assets SET status = 'queued', updated_at = NOW() WHERE id = $1 AND status IN ('discovered','failed')`, [assetId]);
    await enqueueAcquisition(rows[0].id, { delayMs: scheduled ? scheduled.getTime() - Date.now() : 0, priority: opts.priority });
    await factoryAudit(req, "acquisition.create", "media_asset", assetId, { filename, scheduledFor: opts.scheduledFor ?? null });
    return rows[0].id;
  } catch (err) {
    if ((err as { code?: string }).code === "23505") throw badRequest("That file is already queued for this asset", "ALREADY_QUEUED");
    throw err;
  }
}

const acquireBody = z.object({ filename: z.string().min(1).max(1000), scheduledFor: z.string().datetime().nullish(), priority: z.number().int().min(1).max(10).optional() });

router.post("/assets/:id/acquire", requireFactoryRole("acquisition_manager"), validateBody(acquireBody), asyncHandler(async (req: FactoryRequest, res) => {
  const jobId = await createAcquisition(req, uuid.parse(req.params.id), req.body.filename, req.body);
  ok(res, { jobId }, 201);
}));

router.post("/acquisitions/batch", requireFactoryRole("acquisition_manager"),
  validateBody(z.object({ items: z.array(acquireBody.extend({ assetId: z.string().uuid() })).min(1).max(50) })),
  asyncHandler(async (req: FactoryRequest, res) => {
    const results = [];
    for (const it of req.body.items as Array<z.infer<typeof acquireBody> & { assetId: string }>) {
      try { results.push({ assetId: it.assetId, jobId: await createAcquisition(req, it.assetId, it.filename, it) }); }
      catch (err) { results.push({ assetId: it.assetId, error: (err as Error).message }); }
    }
    ok(res, { results }, 201);
  }));

router.get("/acquisitions", asyncHandler(async (req, res) => {
  const status = typeof req.query.status === "string" ? req.query.status : null;
  const { rows } = await query(
    `SELECT j.*, a.title, a.thumbnail_url, s.name source_name
       FROM acquisition_jobs j JOIN media_assets a ON a.id = j.asset_id JOIN media_sources s ON s.id = a.source_id
      ${status ? "WHERE j.status = $1" : ""}
      ORDER BY CASE j.status WHEN 'downloading' THEN 0 WHEN 'verifying' THEN 0 WHEN 'processing' THEN 0
                             WHEN 'queued' THEN 1 WHEN 'scheduled' THEN 2 WHEN 'paused' THEN 3 WHEN 'failed' THEN 4 ELSE 5 END,
               j.updated_at DESC LIMIT 200`,
    status ? [status] : []
  );
  ok(res, rows);
}));

router.post("/acquisitions/:id/:action", requireFactoryRole("acquisition_manager"), asyncHandler(async (req: FactoryRequest, res) => {
  const id = uuid.parse(req.params.id);
  const action = z.enum(["pause", "resume", "cancel", "retry"]).parse(req.params.action);
  const { rows } = await query<{ status: string; attempts: number; asset_id: string }>(`SELECT status, attempts, asset_id FROM acquisition_jobs WHERE id = $1`, [id]);
  const j = rows[0];
  if (!j) throw notFound();
  const live = ["queued", "scheduled", "downloading", "verifying", "processing"];
  if (action === "pause") {
    if (!live.includes(j.status)) throw badRequest(`Can't pause a ${j.status} job`);
    await query(`UPDATE acquisition_jobs SET status = 'paused', updated_at = NOW() WHERE id = $1`, [id]);
  } else if (action === "cancel") {
    if (!live.includes(j.status) && j.status !== "paused") throw badRequest(`Can't cancel a ${j.status} job`);
    await query(`UPDATE acquisition_jobs SET status = 'cancelled', finished_at = NOW(), updated_at = NOW() WHERE id = $1`, [id]);
    await query(`UPDATE media_assets SET status = 'discovered', updated_at = NOW() WHERE id = $1 AND status IN ('queued','downloading')`, [j.asset_id]);
  } else {
    const allowed = action === "resume" ? ["paused"] : ["failed", "cancelled"];
    if (!allowed.includes(j.status)) throw badRequest(`Can't ${action} a ${j.status} job`);
    await query(`UPDATE acquisition_jobs SET status = 'queued', error = NULL, finished_at = NULL, updated_at = NOW() WHERE id = $1`, [id]);
    await enqueueAcquisition(id, { attempt: j.attempts + 1 });
  }
  await factoryAudit(req, `acquisition.${action}`, "acquisition_job", id);
  ok(res, { ok: true });
}));

// ───────────────────────── copyright & rights ─────────────────────────
async function recordFor(assetId: string) {
  const { rows } = await query<CopyrightRecordRow>(`SELECT * FROM copyright_records WHERE asset_id = $1`, [assetId]);
  if (!rows[0]) throw notFound("No copyright record");
  return rows[0];
}

const RESEARCH_FIELDS = z.object({
  original_release_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(),
  country_of_origin: z.string().max(80).nullish(),
  copyright_holder: z.string().max(1000).nullish(),
  registration_info: z.string().max(4000).nullish(),
  renewal_info: z.string().max(4000).nullish(),
  public_domain_basis: z.string().max(4000).nullish(),
  license_type: z.string().max(80).nullish(),
  license_url: z.string().url().max(500).nullish(),
  source_edition: z.string().max(2000).nullish(),
  commercial_use: z.boolean().nullish(),
  derivative_works: z.boolean().nullish(),
  public_exhibition: z.boolean().nullish(),
  streaming: z.boolean().nullish(),
  ad_supported: z.boolean().nullish(),
  geographic_restrictions: z.string().max(2000).nullish(),
  attribution_required: z.boolean().nullish(),
  attribution_text: z.string().max(2000).nullish(),
  music_rights: z.string().max(4000).nullish(),
  underlying_work_rights: z.string().max(4000).nullish(),
  restoration_rights: z.string().max(4000).nullish(),
  artwork_rights: z.string().max(4000).nullish(),
  concerns: z.array(z.string().max(500)).max(30).optional(),
  permission_expires_at: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(),
});

router.patch("/assets/:id/copyright", requireFactoryRole("copyright_reviewer", "acquisition_manager"), validateBody(RESEARCH_FIELDS),
  asyncHandler(async (req: FactoryRequest, res) => {
    const id = uuid.parse(req.params.id);
    const rec = await recordFor(id);
    // Editing an approved record sends it back for review: the approval covered the old facts.
    if (APPROVED.includes(rec.status) && !(req.factoryRoles ?? []).some((r) => r === "copyright_reviewer" || r === "network_admin")) {
      throw forbidden("Only a copyright reviewer can edit an approved record");
    }
    const fields = Object.entries(req.body as Record<string, unknown>).filter(([, v]) => v !== undefined);
    if (!fields.length) throw badRequest("Nothing to update");
    await transaction(async (c) => {
      await c.query(
        `UPDATE copyright_records SET ${fields.map(([k], i) => `${k} = $${i + 2}`).join(", ")}, updated_at = NOW() WHERE id = $1`,
        [rec.id, ...fields.map(([, v]) => v)]
      );
      if (APPROVED.includes(rec.status)) {
        await c.query(`UPDATE copyright_records SET status = 'pending_review' WHERE id = $1`, [rec.id]);
        await c.query(
          `INSERT INTO approval_records (subject_type, subject_id, from_status, to_status, decided_by, note)
           VALUES ('copyright',$1,$2,'pending_review',$3,'Record edited after approval; re-review required')`,
          [rec.id, rec.status, req.user!.id]
        );
      }
    });
    await factoryAudit(req, "copyright.update", "copyright_record", rec.id, req.body);
    ok(res, { updated: true });
  }));

router.post("/assets/:id/copyright/evidence", requireFactoryRole("copyright_reviewer", "acquisition_manager"),
  validateBody(z.object({
    kind: z.enum(["copyright_office_search", "renewal_search", "license_document", "supplier_contract", "publication_proof", "reference_guide", "note"]),
    title: z.string().min(2).max(300), url: z.string().url().max(1000).nullish(), body: z.string().max(20000).nullish(),
  })),
  asyncHandler(async (req: FactoryRequest, res) => {
    const rec = await recordFor(uuid.parse(req.params.id));
    const { rows } = await query(
      `INSERT INTO rights_evidence (copyright_record_id, kind, title, url, body, counts_as_evidence, added_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [rec.id, req.body.kind, req.body.title, req.body.url ?? null, req.body.body ?? null, req.body.kind !== "note", req.user!.id]
    );
    await factoryAudit(req, "copyright.evidence.add", "copyright_record", rec.id, { kind: req.body.kind, title: req.body.title });
    ok(res, rows[0], 201);
  }));

router.delete("/evidence/:id", requireFactoryRole("copyright_reviewer"), asyncHandler(async (req: FactoryRequest, res) => {
  const id = uuid.parse(req.params.id);
  const { rows } = await query<{ copyright_record_id: string }>(
    `DELETE FROM rights_evidence WHERE id = $1 AND kind <> 'source_claim' RETURNING copyright_record_id`, [id]);
  if (!rows[0]) throw notFound();
  await factoryAudit(req, "copyright.evidence.delete", "copyright_record", rows[0].copyright_record_id, { evidenceId: id });
  ok(res, { deleted: true });
}));

router.post("/assets/:id/copyright/restrictions", requireFactoryRole("copyright_reviewer"),
  validateBody(z.object({ territory: z.string().regex(/^([A-Z]{2}|WW)$/), allowed: z.boolean(), platforms: z.array(z.string().max(40)).max(20).default([]), note: z.string().max(1000).nullish() })),
  asyncHandler(async (req: FactoryRequest, res) => {
    const rec = await recordFor(uuid.parse(req.params.id));
    const { rows } = await query(
      `INSERT INTO license_restrictions (copyright_record_id, territory, allowed, platforms, note) VALUES ($1,$2,$3,$4,$5) RETURNING *`,
      [rec.id, req.body.territory, req.body.allowed, req.body.platforms, req.body.note ?? null]
    );
    await factoryAudit(req, "copyright.restriction.add", "copyright_record", rec.id, req.body);
    ok(res, rows[0], 201);
  }));

router.delete("/restrictions/:id", requireFactoryRole("copyright_reviewer"), asyncHandler(async (req: FactoryRequest, res) => {
  const id = uuid.parse(req.params.id);
  await query(`DELETE FROM license_restrictions WHERE id = $1`, [id]);
  ok(res, { deleted: true });
}));

router.post("/assets/:id/copyright/status", requireFactoryRole("copyright_reviewer", "acquisition_manager"),
  validateBody(z.object({ to: z.enum(COPYRIGHT_STATUSES), note: z.string().max(4000).nullish() })),
  asyncHandler(async (req: FactoryRequest, res) => {
    const assetId = uuid.parse(req.params.id);
    const to = req.body.to as CopyrightStatus;
    const roles = req.factoryRoles ?? [];
    const isReviewer = roles.includes("copyright_reviewer") || roles.includes("network_admin");
    const rec = await recordFor(assetId);
    if (!canTransition(rec.status, to)) throw badRequest(`Can't move from ${rec.status} to ${to}`, "BAD_TRANSITION");
    if ((APPROVED.includes(to) || to === "rejected" || to === "expired_permission") && !isReviewer) {
      throw forbidden("Only a copyright reviewer can approve, reject or expire rights");
    }
    if (APPROVED.includes(to)) {
      const blockers = approvalBlockers(rec, await evidenceCount(rec.id), to);
      if (blockers.length) {
        res.status(422).json({ data: null, error: { code: "APPROVAL_BLOCKED", message: "Required rights information is missing", blockers } });
        return;
      }
      if (!req.body.note) throw badRequest("Approval needs a reviewer note summarising the basis", "NOTE_REQUIRED");
    }
    await transaction(async (c) => {
      await c.query(
        `UPDATE copyright_records SET status = $2, updated_at = NOW()${APPROVED.includes(to) || to === "rejected" ? ", reviewer_id = $3, reviewed_at = NOW()" : ""} WHERE id = $1`,
        APPROVED.includes(to) || to === "rejected" ? [rec.id, to, req.user!.id] : [rec.id, to]
      );
      await c.query(
        `INSERT INTO approval_records (subject_type, subject_id, from_status, to_status, decided_by, actor_kind, note)
         VALUES ('copyright',$1,$2,$3,$4,'human',$5)`,
        [rec.id, rec.status, to, req.user!.id, req.body.note ?? null]
      );
      if (to === "rejected") await c.query(`UPDATE media_assets SET status = CASE WHEN status = 'acquired' THEN status ELSE 'rejected' END WHERE id = $1`, [assetId]);
      if (rec.status === "rejected" && to !== "rejected") await c.query(`UPDATE media_assets SET status = 'discovered' WHERE id = $1 AND status = 'rejected'`, [assetId]);
    });
    await factoryAudit(req, "copyright.status", "copyright_record", rec.id, { from: rec.status, to, note: req.body.note ?? null });
    // A batch pipeline run parked on these rights can go on now.
    const resumed = APPROVED.includes(to) ? await resumeRunsForAsset(assetId).catch(() => 0) : 0;
    ok(res, { from: rec.status, to, resumedRuns: resumed });
  }));

router.get("/rights/queue", asyncHandler(async (req, res) => {
  const status = z.enum(COPYRIGHT_STATUSES).default("pending_review").parse(req.query.status ?? undefined);
  const { rows } = await query(
    `SELECT a.id, a.title, a.kind, a.release_year, a.thumbnail_url, a.status asset_status, a.license_class,
            s.name source_name, c.status rights_status, c.updated_at,
            (SELECT COUNT(*) FROM rights_evidence e WHERE e.copyright_record_id = c.id AND e.counts_as_evidence)::int evidence_count
       FROM copyright_records c JOIN media_assets a ON a.id = c.asset_id JOIN media_sources s ON s.id = a.source_id
      WHERE c.status = $1 ORDER BY c.updated_at ASC LIMIT 200`,
    [status]
  );
  ok(res, rows);
}));

// ───────────────────────── settings ─────────────────────────
router.get("/settings", asyncHandler(async (_req, res) => {
  const { rows } = await query(`SELECT * FROM factory_settings LIMIT 1`);
  ok(res, { ...rows[0], storage_driver: factoryStorage.driver, local_root: factoryStorage.driver === "local" ? factoryStorage.localRoot : null });
}));

router.put("/settings", requireFactoryRole("network_admin"),
  validateBody(z.object({
    monthly_budget_cents: z.number().int().min(0).max(100_000_000),
    ai_budget_cents: z.number().int().min(0).max(100_000_000),
    storage_limit_gb: z.number().int().min(1).max(1_000_000),
    max_download_concurrency: z.number().int().min(1).max(8),
    max_download_gb_per_day: z.number().int().min(1).max(100_000),
    pause_optional_when_over_budget: z.boolean(),
  })),
  asyncHandler(async (req: FactoryRequest, res) => {
    const b = req.body;
    await query(
      `UPDATE factory_settings SET monthly_budget_cents=$1, ai_budget_cents=$2, storage_limit_gb=$3, max_download_concurrency=$4,
         max_download_gb_per_day=$5, pause_optional_when_over_budget=$6, updated_by=$7, updated_at=NOW()`,
      [b.monthly_budget_cents, b.ai_budget_cents, b.storage_limit_gb, b.max_download_concurrency, b.max_download_gb_per_day, b.pause_optional_when_over_budget, req.user!.id]
    );
    await factoryAudit(req, "settings.update", "factory_settings", null, b);
    ok(res, { updated: true });
  }));

export default router;
