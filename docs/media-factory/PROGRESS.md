# Influence Media Factory — Progress Tracker

Architecture, roadmap and migration plan: [ARCHITECTURE.md](./ARCHITECTURE.md).

| Phase | Scope | Status |
|---|---|---|
| 1 | Dashboard, discovery, Internet Archive / NASA / Wikimedia adapters, media library, download manager, copyright registry, original storage, job queue | **Built and tested locally — not yet deployed** |
| 2 | Analysis (scene detection, transcripts, AI suggestions), editing projects, micro-episode cuts | Not started |
| 3 | Rendering, programming / scheduling, Transit TV hand-off | Not started |
| 4 | Source expansion (LoC, NARA, NASA SVS, Blender), manual purchased-media import | Not started |
| 5 | Automation (scheduled discovery, budgets enforcement, batch pipelines) | Not started |

---

## Phase 1 report

### Completed functionality

- **Role model** layered on the existing `user_role`: `factory_role_grants` table; `super_admin` and `network_admin` grants imply every factory role; platform staff get read access. Grant/revoke by email in Settings.
- **Source registry**: 12 sources seeded. Internet Archive, NASA Image and Video Library and Wikimedia Commons are live adapters; LoC, NARA and NASA SVS are `planned`; Blender Studio, ReRun Century, Public Domain Review, FES Films, RetroTV Vault and RetroFilm Vault are `manual` (no scraping). Connection test with error history per source.
- **Discovery**: live search across adapters with license classification shown as a *claim*, never as clearance. 67 saved searches (IA collections, Westerns, actors, classic TV, faith/family, documentaries, NASA, Commons) runnable from the UI; users can add/delete their own.
- **Import**: creates asset + copyright record + `source_claim` evidence (which does **not** count as evidence) + a system approval record, in one transaction. Idempotent per source item. Licenses that forbid our use (NC for ad-supported, ND for edited episodes) are auto-**rejected**; nothing is ever auto-approved.
- **Download manager** (BullMQ worker): re-resolves the file from the live source manifest (no invented filenames), SSRF-guarded HTTPS fetch, `.part` file with HTTP Range resume, MD5 check against the source manifest, SHA-256, de-duplication, ffprobe must find a video stream, content-addressed storage that never overwrites, thumbnail, pause / resume / cancel / retry, daily GB cap, storage cap, concurrency from settings, recovery sweep on start.
- **Copyright registry**: 9 statuses with an explicit transition table; approval blockers (release date, country, ≥1 real evidence item, all four permissions answered, PD basis or license type); reviewer-only approve/reject/expire with mandatory note; editing an approved record sends it back to `pending_review`; every change written to `approval_records` and `audit_log`. `assertPublishable(assetId, {territory, platform})` is the gate later phases must call before publishing.
- **Admin UI** (`/admin/factory/*`): Dashboard, Content Discovery, Acquisition Queue, Media Library (grid/list, filters in URL), Asset page (metadata, stored files with video preview, source files with download/schedule, jobs, full copyright form, evidence, restrictions, status actions with blockers, history, research links), Copyright & Rights queue, Content Sources, Settings.

### Files

Created:
- `docs/media-factory/ARCHITECTURE.md`, `docs/media-factory/PROGRESS.md`
- `packages/api/src/db/migrations/046_media_factory.sql`
- `packages/api/src/services/factory/` — `licenses.ts`, `safeFetch.ts`, `storage.ts`, `roles.ts`, `copyright.ts`, `assets.ts`, `media.ts`, `sources/{types,internetArchive,nasaImages,wikimediaCommons,index}.ts`
- `packages/api/src/workers/factoryAcquisitionWorker.ts`
- `packages/api/src/routes/factory.ts`
- `packages/api/src/__tests__/factory.test.ts`
- `packages/web/src/lib/factory.ts`, `packages/web/src/components/factory/FactoryUI.tsx`
- `packages/web/src/app/(admin)/admin/factory/` — `page.tsx`, `discovery/`, `queue/`, `library/`, `library/[id]/`, `rights/`, `sources/`, `settings/`

Modified (additive only):
- `packages/api/src/config/queue.ts` — factory acquisition queue + `enqueueAcquisition`
- `packages/api/src/index.ts` — mounts `/api/factory`
- `packages/api/src/workers/index.ts` — starts the factory worker when `FACTORY_WORKER=true`
- `packages/api/package.json` — `worker:factory` script
- `packages/web/src/app/(admin)/layout.tsx` — "Media Factory" sidebar section

### Migration

`046_media_factory.sql` — tables `factory_role_grants`, `media_sources`, `discovery_searches`, `media_assets`, `media_files`, `copyright_records`, `rights_evidence`, `license_restrictions`, `approval_records`, `acquisition_jobs`, `factory_settings`, `processing_costs`; seeds sources, saved searches and one settings row. No existing table is altered. Applied cleanly on a fresh database after 001–045.

### API endpoints (all under `/api/factory`, JWT + factory access unless noted)

| Method | Path | Role |
|---|---|---|
| GET | `/files/local?key&exp&sig` | none — HMAC-signed, 15-minute link (local driver only) |
| GET | `/me` | any factory access |
| GET / POST / DELETE | `/roles`, `/roles/:userId/:role` | network_admin |
| GET | `/dashboard` | read |
| GET / POST / PATCH | `/sources`, `/sources/:slug` | read / network_admin |
| POST | `/sources/:slug/test` | acquisition_manager |
| GET | `/discovery/search`, `/discovery/item` | read |
| GET / POST / DELETE | `/discovery/searches`, `/discovery/searches/:id` | read / acquisition_manager |
| POST | `/discovery/searches/:id/run` | read |
| POST | `/assets/import` | acquisition_manager |
| GET / PATCH | `/assets`, `/assets/:id` | read / acquisition_manager |
| POST | `/assets/:id/acquire`, `/acquisitions/batch` | acquisition_manager |
| GET | `/acquisitions` | read |
| POST | `/acquisitions/:id/(pause\|resume\|cancel\|retry)` | acquisition_manager |
| PATCH | `/assets/:id/copyright` | copyright_reviewer, acquisition_manager (approved records: reviewer only) |
| POST / DELETE | `/assets/:id/copyright/evidence`, `/evidence/:id` | reviewer+acq / reviewer |
| POST / DELETE | `/assets/:id/copyright/restrictions`, `/restrictions/:id` | copyright_reviewer |
| POST | `/assets/:id/copyright/status` | submit: acq or reviewer; approve/reject/expire: reviewer |
| GET | `/rights/queue` | read |
| GET / PUT | `/settings` | read / network_admin |

### Environment variables

| Variable | Default | Purpose |
|---|---|---|
| `FACTORY_STORAGE_DRIVER` | `local` | `local` or `spaces` |
| `FACTORY_LOCAL_ROOT` | `/tmp/apex-factory/storage` | originals + thumbnails (local driver) |
| `FACTORY_SPACES_BUCKET` | — | bucket for the `spaces` driver (uses existing DO Spaces credentials) |
| `FACTORY_WORK_DIR` | `/tmp/apex-factory/work` | `.part` downloads and temp thumbnails |
| `FACTORY_DOWNLOAD_CONCURRENCY` | `2` | initial worker concurrency (settings value then takes over) |
| `FACTORY_WORKER` | unset | `true` starts the worker inside `workers/index.ts`; or run `pnpm --filter api worker:factory` |
| `API_PUBLIC_URL` | `http://localhost:$PORT` | base for signed local preview links |
| `NARA_API_KEY` | — | Phase 4 (NARA adapter); not used yet |

Existing variables reused: `DATABASE_URL`, `REDIS_URL`, `JWT_ACCESS_SECRET` (signs preview links), DO Spaces credentials. **These were not added to `.env.example`** — add them there by hand.

System dependency: `ffmpeg` / `ffprobe` on the worker host (already required by the transcode worker).

### External services

Internet Archive (advancedsearch, metadata, download), NASA Image and Video Library (images-api.nasa.gov, images-assets.nasa.gov), Wikimedia Commons (MediaWiki API, upload.wikimedia.org). All public, no keys, reached only through the host allowlist in `media_sources.allowed_hosts`.

### Testing results (local stack: Postgres 16 + Valkey on scratch ports, API + worker, Next dev)

- `tsc --noEmit`: API clean, web clean. `next lint` on factory files: clean (UI subagent).
- Jest `factory.test.ts`: **20/20 pass** — license classification (incl. legacy CC public-domain URL), SSRF guard (private IPs, non-https, host allowlist), IA file normalization, runtime/yield estimates, approval blockers.
- Live sources: IA connection OK (feature_films 30,712 items), NASA OK, Commons OK; LoC correctly reports "no adapter"; unknown item IDs return 404 on all three adapters.
- Acceptance flow on IA item `DuckandC1951` (*Duck and Cover*, 1951): import → idempotent re-import → bogus filename rejected (`UNKNOWN_FILE`) → acquire → duplicate queue rejected (`ALREADY_QUEUED`) → reviewer cannot acquire (403) → 53,299,301 bytes downloaded, **MD5 matches IA**, SHA-256 stored, ffprobe h264 368×480 555 s, thumbnail stored → signed preview 206, tampered signature 403.
- Rights flow: submit → reviewer approve blocked with 8 blockers (422) → research + evidence → approve without note rejected → approve OK → acquisition manager cannot edit approved record (403) → reviewer edit returns it to `pending_review` → re-approve; `audit_log` rows present.
- Pause/resume on a 256 MB MPEG: paused at 119.5 MB with `.part` kept, resumed via Range, completed, MD5 matches IA. Cancel removes `.part`; resume on cancelled rejected; retry on cancelled re-runs and completes (attempt 2). Re-downloading the same file → `duplicate`, no extra original stored.
- NC-licensed item: auto-rejected at import, acquire → `RIGHTS_REJECTED`, batch acquire returns per-item errors. `assertPublishable`: *Duck and Cover* publishable; NC asset blocked with reasons.
- Access: non-staff user → 403; no token → 401; `read_only_analyst` can read dashboard but cannot acquire (403).
- UI smoke (browser, logged in as scratch admin): dashboard shows live counts; asset page shows thumbnail and plays the stored original.
- `semgrep --config=auto` on all factory files: 6 findings, all reviewed — path-join/sendFile (keys are server-generated, `localPath` rejects anything resolving outside the root; verified `../../etc/passwd` is blocked), `spawn` (fixed command `ffmpeg`/`ffprobe`, argument array, no shell). Added a UUID check on worker job IDs as defense in depth. No new dependencies, so no osv-scanner run was required.

Fixes made during testing: Wikimedia non-string metadata crash; legacy CC public-domain URL misread as CC BY; unknown source item returned 500 (now 404); signed preview files blocked cross-origin by Helmet's CORP header (now `cross-origin` on that one signed route only).

### Known limitations

- Not deployed; migration 046 not run against staging or production.
- Only three automated sources. LoC, NARA, NASA SVS adapters and manual import of purchased/licensed files are Phase 4.
- Saved searches can carry a schedule, but nothing runs them on a timer yet (Phase 5).
- Budget values are stored and shown; only download caps (daily GB, storage limit) are enforced. AI budget enforcement arrives with AI features (Phase 2).
- Bandwidth cost rows are recorded at $0 (public sources); real costs appear once storage/AI providers are billed.
- Admin pages sit inside the existing staff-only admin layout, so a factory role alone (without a staff platform role) cannot open them — by design for now.
- Library/rights list rows use the source's thumbnail URL; the asset page uses the stored thumbnail.
- Acceptance criteria 11–13 (editing project, render, Transit TV delivery) belong to Phases 2–3.

### Remaining work before Phase 2

1. Add the env vars above to `.env.example` and the deploy config; decide `local` vs `spaces` driver for production.
2. Run migration 046 on staging; grant factory roles to real staff.
3. Pilot: acquire and clear a small batch (10–20 titles) end to end before scaling discovery.
