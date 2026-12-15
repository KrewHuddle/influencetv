# Influence Media Factory — Progress Tracker

Architecture, roadmap and migration plan: [ARCHITECTURE.md](./ARCHITECTURE.md).

| Phase | Scope | Status |
|---|---|---|
| 1 | Dashboard, discovery, Internet Archive / NASA / Wikimedia adapters, media library, download manager, copyright registry, original storage, job queue | **Deployed to production 2026-12-14** (PR #100) |
| 2 | Analysis (scene detection, transcripts, AI episode plans), micro-series, versioned EDLs, FFmpeg render with branding and captions, production approval | **Deployed to production 2026-12-14** (PR #101) |
| 3 | Publish approved episodes as `videos`, programming / scheduling, Transit TV hand-off | **Deployed to production 2026-12-14** (PR #103; screen management deferred). **Pilot exercised on production 2026-12-14** (see [Production pilot](#production-pilot-2026-12-14)) |
| 4 | Source expansion (LoC, NARA, NASA SVS, Blender), manual purchased-media import | Not started |
| 5 | Automation (scheduled discovery, budgets enforcement, batch pipelines) | Not started |

---

## Production deployment

Workers run on two DigitalOcean droplets (`itvn-api` and `itvn-streaming`), both managed by pm2 and updated by the GitHub Actions deploys (`deploy.yml` and `deploy-streaming.yml`).

| Host | pm2 process | Command | Role |
|---|---|---|---|
| `itvn-streaming` | `apex-factory-acq` | `pnpm --filter @apex/api worker:factory` | acquisition: downloads, thumbnails, originals to Spaces |
| `itvn-streaming` | `apex-factory-prod` | `pnpm --filter @apex/api worker:factory-production` | analysis, render, publish (CPU bound; its ffmpeg children run at `nice 10`, the worker itself does not, so it keeps its BullMQ locks) |
| `itvn-api` | `apex-api` / `apex-worker` | existing | API, job enqueueing, signed links; no factory workers |

Both factory processes were started by hand on 2026-12-14 (`pm2 save`); since then `deploy-streaming.yml` restarts them on every streaming deploy, or starts them if missing. `apex-factory-prod` is left running when a factory job is in flight (ffmpeg working under the work dir, or a non-`.part` file there changed in the last 30 minutes) and picks the update up on the next idle deploy, the same rule as `apex-transcode`.

Environment on `itvn-streaming` (`/root/apex/.env`):

| Variable | Value |
|---|---|
| `FACTORY_WORKER` | `true` |
| `FACTORY_PRODUCTION_WORKER` | `true` |
| `FACTORY_STORAGE_DRIVER` | `spaces` |
| `FACTORY_SPACES_BUCKET` | `itvn-factory` (new private bucket) |
| `FACTORY_WORK_DIR` | `/var/lib/apex-factory/work` |
| `FACTORY_FONT_FILE` | `/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf` |
| `FACTORY_RENDER_CONCURRENCY` | `1` |
| `FACTORY_DOWNLOAD_CONCURRENCY` | `2` |
| `WHISPER_CPP_BIN` | `/opt/whisper.cpp/build/bin/whisper-cli` (whisper.cpp v1.9.5, built from source 2026-12-14) |
| `WHISPER_MODEL` | `/opt/whisper.cpp/models/ggml-base.en.bin` (148 MB; SHA-256 `a03779c8…6d002`, matches Hugging Face) |
| `WHISPER_LANGUAGE` / `WHISPER_THREADS` | `en` / `2` (4-core droplet; leaves cores for ffmpeg) |

Environment on `itvn-api`: `FACTORY_STORAGE_DRIVER=spaces`, `FACTORY_SPACES_BUCKET=itvn-factory` (so the API resolves originals and renders from the same bucket); `WHISPER_MODEL` points at a copy of the same model file (no whisper binary there: the API only checks the file exists for `/production/capabilities`, transcription itself runs on `itvn-streaming`).

Whisper was installed on both hosts on 2026-12-14 (verified in-process: `whisperUnavailableReason()` is `null` on each). `ANTHROPIC_API_KEY` was added to `itvn-api` the same day (verified in-process: `aiConfig().enabled` is `true`, model `claude-opus-5-5`, budget 2000 cents/month, 0 spent). The same variable also switches on the admin assistant and AI text moderation; `apex-worker` has not been restarted, so moderation there picks the key up on the next deploy.

Note: the live droplets are the ones in the newer DigitalOcean account (`itvn-streaming` 104.236.210.232, `itvn-api` 165.227.99.43). The same-named droplets in the old account (167.71.82.184 / 45.55.94.10, still listed in `docs/OPS-ROADMAP.md`) are the pre-migration copies kept for rollback and are not deployed to.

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

- Deployed to production on 2026-12-14 (PR #100 + test fix #104); migration 046 applied by the deploy workflow. There is no staging environment: every push to `main` deploys to the single production droplet and runs pending migrations.
- Only three automated sources. LoC, NARA, NASA SVS adapters and manual import of purchased/licensed files are Phase 4.
- Saved searches can carry a schedule, but nothing runs them on a timer yet (Phase 5).
- Budget values are stored and shown; only download caps (daily GB, storage limit) are enforced. AI budget enforcement arrives with AI features (Phase 2).
- Bandwidth cost rows are recorded at $0 (public sources); real costs appear once storage/AI providers are billed.
- Admin pages sit inside the existing staff-only admin layout, so a factory role alone (without a staff platform role) cannot open them — by design for now.
- Library/rights list rows use the source's thumbnail URL; the asset page uses the stored thumbnail.
- Acceptance criteria 11–13 (editing project, render, Transit TV delivery) belong to Phases 2–3.

### Remaining work before Phase 2

1. Add the env vars above to `.env.example` and the deploy config; decide `local` vs `spaces` driver for production.
2. ~~Run migration 046~~ (applied on production 2026-12-14). Grant factory roles to real staff.
3. Pilot: acquire and clear a small batch (10–20 titles) end to end before scaling discovery.

---

## Phase 2 report

Branch `feature/media-factory-phase2` (stacked on Phase 1, PR #100).

### Completed functionality

- **Analysis job** (`factory-analysis` queue): FFmpeg `scdet` scene detection (downscaled to 320 px, cuts under 0.5 s dropped), `silencedetect` pauses, and local whisper.cpp transcription with timed segments. Each stage reports `done` or `skipped: <reason>`; a missing whisper model skips transcription and says so instead of failing. Works from local storage or downloads a work copy from Spaces.
- **Episode plans**: cut points merge scene changes with nearby pauses (a cut inside a pause scores best). Two planners:
  - *Heuristic* (free, no transcript needed): greedy split near the target length; the last two episodes are evened out so no short stub is left.
  - *Claude* (`claude-opus-5-5` by default): sends the transcript plus cut points, gets structured JSON (series title, logline, per-episode title/synopsis/hook/start/end, content notes). Token count is checked first; a worst-case cost that would pass the monthly AI budget (`factory_settings.ai_budget_cents`) is refused before any call. Actual cost is written to `processing_costs`. Boundaries are sanitized: snapped to cut points within 8 s, ordered, overlap removed, absurd lengths dropped. Results are cached by input hash, so re-asking costs nothing.
  - `provider: "auto"` uses Claude when it is configured and a transcript exists, otherwise the heuristic; the reason is stored in `fallback_reason` and shown. `"anthropic"` fails loudly instead of falling back.
- **Micro-series and episodes**: create from a plan (one episode per planned segment, each with a v1 EDL) or empty. Editing metadata on an approved episode sends it back for review.
- **Versioned EDLs**: clip lists (max 60 clips, min 0.5 s, max 1 h per episode), validated and clamped to the source. Every save is a new version; a new version resets the episode to draft and clears its approval.
- **Render job** (`factory-render` queue): one FFmpeg pass — per-clip seek inputs, scale+pad to the template size at 30 fps, intro/outro colour cards with text (`drawtext`, via temp text file, never inline), silent sources get generated silence, `concat`, optional caption burn-in (`subtitles`) and `loudnorm`, libx264 CRF 21 + AAC, faststart. SRT and VTT are built from the transcript mapped onto the edited timeline (shifted by the intro). Output and captions are stored as `media_files` (roles `render`, `subtitle`); the branding is snapshotted on the job so later template edits don't change old renders. Progress, cancel (kills FFmpeg within ~3 s) and retry are supported. Missing FFmpeg filters produce warnings on the job, not silent omissions.
- **Branding templates**: intro/outro text and length, colours, output size (16:9 pairs only), burn captions, normalize audio, one default. Seeded "Influence TV Standard".
- **Production approval**: only a production manager (or network admin) approves. Approval requires a completed render of the current EDL **and** full publishability (`assertPublishable`: streaming, derivatives, ad-supported, territory). Rejecting requires a note. A series can be marked approved only when every episode is.

### Compliance gates (enforced in the API and the worker, not just the UI)

- Analysis is refused for assets whose rights are `rejected` or `expired`.
- Rendering requires `productionBlockers(asset)` to be empty: a copyright record exists, status is an approved status, permission not expired, and `derivative_works = true`. The worker re-checks at render time (rights revoked after queueing → job fails, no retry).
- Episode approval additionally runs `assertPublishable`.
- AI output is never trusted as rights evidence and never touches copyright records; it only proposes cut points.

### Files

API (`packages/api/src`):
- `db/migrations/047_factory_production.sql` (new)
- `services/factory/analysis.ts` (new): process runner, FFmpeg capability probe, scene/silence detection, whisper.cpp transcription
- `services/factory/storyPlan.ts` (new): cut points, heuristic planner, plan sanitizer, Claude planner with budget and cost accounting
- `services/factory/edl.ts` (new): clip validation, timeline caption mapping, SRT/VTT writers
- `services/factory/render.ts` (new): FFmpeg render plan builder and runner
- `services/factory/storage.ts` (changed): `renderKey`, `captionKey`, `localCopyOf`
- `services/factory/copyright.ts` (changed): `productionBlockers`
- `workers/factoryProductionWorker.ts` (new); `workers/index.ts` (changed: `FACTORY_PRODUCTION_WORKER=true`)
- `routes/factoryProduction.ts` (new); `index.ts` (changed: mounted at `/api/factory`)
- `config/queue.ts` (changed): `factory-analysis`, `factory-render` queues
- `package.json` (changed): `worker:factory-production`
- `__tests__/factoryProduction.test.ts` (new, 11 tests)

Admin UI (`packages/web/src`): 
- `app/(admin)/admin/factory/production/page.tsx` (new): production hub — status counts, tool/AI capability strip with reasons, series list, start-from-asset flow (analyze → plan → create series)
- `app/(admin)/admin/factory/production/[id]/page.tsx` (new): series detail — rights blockers, branding, source player, episode metadata, EDL clip editor (set in/out from player, preview, reorder), version history with restore, render status/cancel/retry, output player with captions, downloads, review
- `app/(admin)/admin/factory/renders/page.tsx` (new): render queue with status filter and live polling
- `app/(admin)/admin/factory/settings/page.tsx` (changed): branding templates section (production manager edits)
- `app/(admin)/layout.tsx` (changed): Production and Render Queue in the sidebar
- `lib/factory.ts` (changed): types, status tones, `canEdit`/`canApprove`, timecode helpers, stable signed-URL hook

### Migration

`047_factory_production.sql` — purely additive; no existing table altered. One live analysis per file and one live render per episode are enforced with partial unique indexes.

### API endpoints (under `/api/factory`, JWT + factory access)

| Method | Path | Role | Notes |
|---|---|---|---|
| GET | `/production/capabilities` | any | FFmpeg filters, whisper availability and reason, AI model/budget/spend |
| GET | `/production/summary` | any | counts by status |
| POST | `/assets/:id/analyses` | video_editor, production_manager, acquisition_manager | `{sceneThreshold, transcribe}`; 409 if one is running |
| GET | `/assets/:id/analyses`, `/analyses/:id` | any | scenes, silences, transcript segments, plans |
| POST | `/analyses/:id/plan` | video_editor, production_manager | `{targetEpisodeSeconds, provider: auto\|anthropic\|heuristic}` |
| GET | `/plans/:id` | any | |
| GET/POST/PATCH | `/branding`, `/branding/:id` | read any; write production_manager | |
| POST | `/series` | editors | from `planId` or `{assetId, title}` |
| GET | `/series`, `/series/:id` | any | detail includes rights blockers, signed source/render/caption URLs |
| PATCH | `/series/:id` | editors; `status: approved` production_manager | |
| POST | `/series/:id/episodes` | editors | |
| PATCH | `/episodes/:id` | editors | |
| POST | `/episodes/:id/edl` | editors | new EDL version |
| GET | `/episodes/:id/edls` | any | version history |
| POST | `/episodes/:id/render` | editors | 422 `RIGHTS_BLOCKED` with blockers |
| GET | `/renders` | any | |
| POST | `/renders/:id/cancel`, `/renders/:id/retry` | editors | |
| POST | `/episodes/:id/review` | production_manager | approve / reject (note required) |

Every write is audit-logged (`audit_log.action = factory.*`).

### Environment variables (new)

| Var | Default | Purpose |
|---|---|---|
| `FACTORY_PRODUCTION_WORKER` | unset | `true` runs analysis + render workers inside `workers/index.ts` |
| `FACTORY_ANALYSIS_CONCURRENCY` / `FACTORY_RENDER_CONCURRENCY` | 1 / 1 | worker concurrency (CPU bound) |
| `WHISPER_CPP_BIN` | `whisper-cli` | whisper.cpp binary |
| `WHISPER_MODEL` | unset | path to a ggml model; unset = transcription skipped with a reason |
| `WHISPER_LANGUAGE` / `WHISPER_THREADS` | `auto` / 4 | |
| `FACTORY_AI_MODEL` | `claude-opus-5-5` | only priced models run (opus-5-5, sonnet-5-5, haiku-5-5) so spend can be capped |
| `FACTORY_AI_EFFORT` | `medium` | Claude effort level |
| `ANTHROPIC_API_KEY` | existing | reused; absent = AI planning off, heuristic used |
| `FACTORY_FONT_FILE` | unset | font for intro/outro text (FFmpeg's default font otherwise) |
| `FACTORY_RENDER_PRESET` | `veryfast` | libx264 preset |

### External services / tools

- FFmpeg (already installed on the droplet via apt; Ubuntu's build has `drawtext` and `libass`).
- whisper.cpp + a ggml model (installed on the droplet 2026-12-14; see the production deployment section).
- Claude API (optional; existing key).

### Testing results (local scratch stack, Duck and Cover, 9 min 15 s, public domain, approved)

- `tsc --noEmit` clean. Jest: 31/31 (20 Phase 1 + 11 Phase 2: EDL validation, caption timeline mapping, SRT/VTT output, cut-point merging, heuristic coverage and pause preference, AI-plan sanitizing, render graph, job-id guard).
- Analysis: 88 scenes, 82 silences in a few seconds; transcript stage reported `skipped: WHISPER_MODEL is not set`. Second request while running → 409.
- Plan (target 120 s, auto): heuristic used, reason recorded ("No transcript…"), 5 contiguous episodes covering 0–555.2 s. `provider: anthropic` without a transcript → 422 `NO_TRANSCRIPT`.
- Series from plan: 5 episodes, each with a v1 EDL, default branding attached, no rights blockers.
- EDL: invalid clip → 422 validation error; two-clip v2 saved (48.3 s).
- Render: completed in ~5 s; ffprobe shows 1280×720 H.264 30 fps + AAC, 55.3 s (= 3 s intro + 48.3 s + 4 s outro); frames checked visually (intro card, pillarboxed 4:3 clips, outro card); loudness −16.7 LUFS. Warnings correctly listed missing `drawtext` (local Homebrew FFmpeg) and no transcript. Second render request while running → 409.
- Cancel mid-render → job `cancelled`, episode back to `draft`, work directory empty afterward. Retry → new job completes.
- Gates: viewer can read but not render (403); acquisition manager cannot render (403); reject without note → 400; approving a draft → 422 `NOT_RENDERED`; approve rendered episode → OK; series approval with unapproved episodes → 422; analysis of NC-rejected asset → 422 `RIGHTS_BLOCKED`; `derivative_works=false` → render 422 with blocker "Derivative works not permitted".
- semgrep `--config=auto` on all Phase 2 files: 1 ERROR (`spawn` — no shell, fixed binary, array args) and 14 path-join warnings — each reviewed; every joined id is a UUID validated before use (now also inside `transcribe` and `buildRenderPlan`), and storage keys go through the root-escape check. No change needed beyond the added guards.
- Transcription (whisper.cpp 1.9.5, `ggml-base.en.bin`, SHA-256 matches Hugging Face's published hash): full analysis of the 9:15 film incl. transcript in 21 s on the dev Mac; 161 timed segments, accurate text.
- Captions: a two-clip render (130–150 s, 200–215 s) produced SRT + VTT stored as `subtitle` media files; 14 cues, first cue at 00:00:03.000 (after the 3 s intro), lines from the second clip continue across the cut; the "no transcript" warning no longer appears.
- AI fallback with a transcript present: `auto` → heuristic with reason "AI planning unavailable: ANTHROPIC_API_KEY is not set"; `anthropic` → 422 `AI_UNAVAILABLE`. The Claude prompt for this film is ~11k characters (~3.1k tokens): roughly $0.05–0.15 per plan on claude-opus-5-5, worst case reserved by the budget check ≈ $0.33.
- Live Claude plan (claude-opus-5-5, effort medium, target 120 s): 26 s, 5,296 input + 2,443 output tokens, **7.0 cents**, recorded once in `processing_costs` and reflected in the AI spend shown in the admin. Returned a series logline, 5 episodes (82–129 s) with titles and hooks, boundaries on real cut points, and useful content notes (frightening imagery, dated safety advice, possible separate music rights, transcription errors to fix before broadcast). Repeating the same request returned the cached plan at no cost.
- Heuristic tail fix confirmed live: last two episodes 87.6 s and 93.9 s (was 121 s + 60 s).
- UI: web `tsc --noEmit` and `next lint` clean; semgrep on the new pages clean. In the browser (signed in as the test admin): hub shows live counts and capability warnings; series page plays the source and the rendered episode; on episode 4 the clip end was edited to 6:40 (length updated live), saved as v2, rendered from the UI (status polled from running to completed with the player appearing), then approved from the review panel (series counter 1 → 2 of 5). Render queue and branding templates pages load with no console errors. Cosmetic: the render queue's timing column is cramped at narrow widths.

### Known limitations

- The installed Anthropic SDK (0.72) lacks the server-side `fallbacks` parameter; a Claude refusal falls back to the heuristic planner instead. Upgrading the SDK is a separate change.
- Local Homebrew FFmpeg lacks `drawtext`/`subtitles`, so intro text and caption burn-in were not visually verified here; the droplet's apt FFmpeg has both.
- Compute cost rows are recorded at $0 (self-hosted).
- Renders are not yet published as `videos`; that link and playout are Phase 3.

### Remaining work before Phase 3

1. Install whisper.cpp + a model on the worker host (`ggml-base.en.bin` worked well here; ~148 MB). Set `ANTHROPIC_API_KEY` on the API host (Console keys may now start with `sk-ant-usr-`; both formats work).
2. Add the new env vars to `.env.example` and the deploy config. ~~Run migration 047~~ (applied on production 2026-12-14 via PR #101).
3. Pilot: produce one full micro-series from an approved title and review it with the production manager.

---

## Phase 3 report

Acceptance: *an administrator can generate a complete Transit TV programming schedule from approved micro-episodes and distribute it to the appropriate playback system.* Met on the local stack: approved episodes were published through the real transcode pipeline, a schedule was generated from them for a linear channel, and the playout engine picked the generated item and fetched its mezzanine file. Deployed to production 2026-12-14 and exercised there the same day; see [Production pilot](#production-pilot-2026-12-14).

### How distribution works

There are two playback systems, and both are existing ones; Phase 3 feeds them rather than adding a new player.

1. **Transit TV app / On Demand.** Publishing an approved episode creates a normal `videos` row (type `episode`) under a show, copies the approved render into the uploads bucket and queues the existing transcode. The transcode worker makes the HLS ladder, runs moderation, writes the mezzanine and thumbnail and sets the video `ready`. Collections with the `transit_app` destination publish the show with a `transit_category`, so it appears in the Transit TV app.
2. **Linear Transit TV channels.** The scheduler writes rows into the existing `schedule` table of a `mode = 'live'` channel. `PlayoutEngine` airs them as it airs any schedule: episodes and network IDs play from the mezzanine, `is_ad_break` rows go to `AdDecisionEngine.selectAdsForBreak`, and gaps get filler or slate. The channel's viewers get a `schedule-updated` socket event.

### Completed functionality

- **Publishing** (`services/factory/publish.ts`): per episode or per series. Checks in order: episode approved, render present, series in an active collection, rights (`assertPublishable` for platform `transit_tv` and the territory, default `US`), rating within the collection's maximum. Idempotent (same render → same video), refuses a second publish while one is in flight, reuses the row after a failed or rejected transcode. A BullMQ `factory-publish` job copies the render and queues the transcode; failures mark the video `failed` with the reason, and a recovery sweep re-queues publishes stuck for 10 minutes.
- **Programming collections**: editable table, the 11 collections from the spec seeded (5-Minute Western, Classic Comedy Express, Mystery in Minutes, History in 180 Seconds, Cartoon Express, Faith in Minutes, American Stories, Black History in Minutes, Science Express, Movie Express, Influence QuickPlay). Each has a runtime, maximum rating, ad rules (allowed, seconds per break), destinations (Transit app, linear), optional channel, branding template and status.
- **Transit production preset**: branding template "Influence Transit TV" (1920×1080, burned captions at font 26 with an opaque box, 2 s intro, 3 s outro). Renders now use the series' template, else its collection's template, else the default. Caption size and box are applied with libass `force_style`.
- **Programming clocks**: editable segment lists (network ID, program, ad break, transition; 1–20 segments, up to 4 h), optional ident and transition videos (must be ready), one default, optional transportation provider for per-provider clocks. Seeded default matches the spec: 0:00–0:05 ID, 0:05–4:25 program (story hook + entertainment), 4:25–4:55 ad break, 4:55–5:00 transition.
- **Dayparts** (`programming_blocks`): per linear channel; collections in rotation order, days of week, start/end time (equal = all day, overnight allowed), clock, priority for overlaps, minimum hours before an episode repeats. Channels have a time zone (validated against the IANA list).
- **Scheduler** (`services/factory/programming.ts`, pure and unit-tested): walks the window in the channel's time zone, honours dayparts and DST, packs clock passes back to back, rotates collections one pass at a time, airs episodes in series order, prevents repeats (history from the last 30 days plus the run itself), caps ad breaks by collection rules (no ads without a program), skips ident/transition when no clip is set, leaves existing manual rows alone and reports anything it could not fill. Rights are re-checked at generation time, so a revoked permission keeps an already-published episode off the air.
- **Preview, commit, undo**: dry run returns the items, totals and warnings. Commit replaces earlier generated rows in the window that have not started (manual rows stay), records a `schedule_runs` row and links each `schedule` row to it. Undo removes a run's future rows; what already aired stays as history. One generation per channel at a time (row lock); the table's no-overlap constraint is the final guard. Windows up to 14 days; nothing is written into the past.
- **Admin UI**: Programming page (collections, clocks with a visual timeline, dayparts and channel time zone), Transit Schedule page (preview with totals, fill %, warnings, item list in the channel's time zone; send to playout; run history with undo), and a Publish panel on each series page (collection picker, rating, publish all or one, live transcode status).
- **Audit**: every write records an `audit_log` row (`factory.collection.*`, `factory.clock.*`, `factory.block.*`, `factory.series.collection`, `factory.episode.publish`, `factory.schedule.generate`, `factory.schedule.undo`).

### Roles

- `programming_director`: collections, clocks, dayparts, channel time zone, generate/undo schedules.
- `production_manager` or `programming_director`: publish episodes, file series into collections.
- Anyone with factory access: read.

### Files

- `packages/api/src/db/migrations/048_factory_programming.sql`
- `packages/api/src/services/factory/programming.ts`, `publish.ts`
- `packages/api/src/routes/factoryProgramming.ts` (mounted at `/api/factory`)
- `packages/api/src/config/queue.ts` (publish queue), `workers/factoryProductionWorker.ts` (publish worker, recovery)
- `packages/api/src/services/factory/render.ts`, `routes/factoryProduction.ts` (caption style, collection branding)
- `packages/api/src/config/env.ts`, `config/storage.ts` (`DO_SPACES_FORCE_PATH_STYLE`)
- `packages/api/src/__tests__/factoryProgramming.test.ts`
- `packages/web/src/app/(admin)/admin/factory/programming/page.tsx`, `schedule/page.tsx`
- `packages/web/src/components/factory/PublishPanel.tsx`; `lib/factory.ts`, admin layout, series page

### Migration

`048_factory_programming.sql`: `videos.factory_episode_id` (unique), `branding_templates.caption_font_size` / `caption_box` + Transit template, `programming_collections` (+ 11 seeds), `micro_series.collection_id` / `show_id`, `programming_clocks` (+ default), `channels.timezone`, `programming_blocks`, `schedule_runs`, `schedule.factory_run_id`. Additive only.

### API endpoints (under `/api/factory`, JWT + factory access)

| Method | Path | Role |
|---|---|---|
| GET / POST / PATCH | `/collections`, `/collections/:id` | read / programming_director |
| PUT | `/series/:id/collection` | production_manager, programming_director |
| GET / POST / PATCH / DELETE | `/clocks`, `/clocks/:id` | read / programming_director |
| GET / PATCH | `/programming/channels`, `/programming/channels/:id` (time zone) | read / programming_director |
| GET / POST / PATCH / DELETE | `/blocks`, `/blocks/:id` | read / programming_director |
| POST | `/episodes/:id/publish`, `/series/:id/publish` | production_manager, programming_director |
| GET | `/series/:id/publication` | read |
| POST | `/schedule/generate` `{channelId, from, to, dryRun, territory}` | programming_director |
| GET | `/schedule/runs`, `/schedule/channel/:id` | read |
| POST | `/schedule/runs/:id/undo` | programming_director |

### Environment variables (new)

- `FACTORY_DEFAULT_TERRITORY` (default `US`): territory for rights checks when a request gives none.
- `DO_SPACES_FORCE_PATH_STYLE` (`true`/`false`, default false): only for S3-compatible test servers (MinIO, `rclone serve s3`). Spaces uses virtual-host style.
- Publishing needs `DO_SPACES_UPLOADS_BUCKET` set; without it publish returns 503 `PUBLISH_UNAVAILABLE`.

### Testing results (local scratch stack)

- Unit: scheduler suite 15/15 (segment validation, New York/Tokyo clocks, overnight and priority dayparts, DST edge, back-to-back packing, looping, window bounds, repeat prevention, ad rules, no ident/no ads, manual rows, rotation, block hours, short gaps without false warnings, bad input). API and web `tsc --noEmit` clean.
- Storage: S3 tested against a local `rclone serve s3` (path style) standing in for Spaces; the real transcode worker ran against it.
- Publish gates, live: viewer → 403; no collection → `NO_COLLECTION`; unapproved → `EPISODE_NOT_APPROVED`; rating above collection → `RATING_ABOVE_COLLECTION`; rights revoked (ad-supported off) → 422 `RIGHTS_BLOCKED` with the reason; second publish in flight → `PUBLISH_IN_PROGRESS`; repeat after ready → idempotent `created:false`.
- Publish pipeline, live: with S3 down the job retried and marked the video `failed` with the error; after restart, publish again reused the row, copied the render, and the transcode produced 720p/480p/360p HLS (h264/aac, valid master playlist), mezzanine, thumbnail, moderation pass, `ready`, duration 55 s. Show created (`published`, tag = collection slug). Series publish published the remaining approved episode (33 s).
- Scheduling, live on the `Influence TV` linear channel: no dayparts → `NO_BLOCKS`; daypart on an on-demand channel → `NOT_LINEAR`; viewer → 403. A 2 h commit wrote 152 rows (129 episodes, 23 ad breaks, 55 s gap), no overlaps, a manual row in the window untouched. Regenerating replaced all 152; undo removed them and a second undo returned `ALREADY_UNDONE`. With rights revoked the dry run left the series out with the reason. A clock with a real ident video produced ID → episodes → ad break passes. Clock delete while in use → `IN_USE`; default clock not deletable; duplicate slug → `DUPLICATE`; missing ident video → `VIDEO_NOT_FOUND`. Audit rows written for each action.
- Playout hand-off: the existing public guide endpoint returned the generated rows; `PlayoutEngine.currentScheduleItem()` returned the generated episode and resolved its mezzanine (`assets` bucket), which downloaded (8.2 MB). The ffmpeg output to a live HLS channel was not run here.
- UI: Programming, Transit Schedule and the Publish panel loaded with live data in the browser; preview showed totals and items in the channel's time zone. A misleading "nothing eligible" warning for short gaps (before a manual show or at the window end) was found this way and fixed.
- Security: semgrep on all changed files: no high-severity findings; path-join warnings only (ids are server-made UUIDs; the publish worker now rejects non-UUID ids). gitleaks: no secrets in the changes (one pre-existing false positive in `AdDecisionEngine.ts`, a SQL column list).

### Production pilot (2026-12-14)

Run end to end on production with the workers above, under the limits noted (no whisper, no Anthropic key).

- One asset was acquired from a source adapter into `itvn-factory`, analysed on `apex-factory-prod` (scene detection; transcription skipped with the "no model" reason), and planned by the heuristic planner into a 2-episode micro-series.
- Both episodes rendered with the Transit branding template (intro/outro text via `FACTORY_FONT_FILE`, no captions to burn), were approved, and published through the real transcode worker to `ready` videos.
- A schedule was generated and committed for a linear channel via run `d7205dcc` for 2026-12-21; the rows are in `schedule` and will air through playout on that date. Playout of the generated rows has not yet been watched on air.

Gaps found during the pilot:

1. **Scheduler silently skips an over-long episode.** `nextFit` in `services/factory/programming.ts` drops any candidate whose `durationSeconds` exceeds the clock's program segment budget (`c.durationSeconds > budgetSeconds`) without reporting it. An episode longer than the program segment (4 min 20 s on the default clock) never airs and the dry run gives no warning; the slot is filled from the next candidate or left as a gap. **Fixed in PR #113 (merged 2026-12-14):** each such episode now produces one warning in the run (`… runs 330s, longer than the 260s program segment; it never airs.`) and is counted in `stats.skippedTooLong`.
2. **Heuristic planner overshoots the target runtime.** With no Anthropic key the heuristic planner produced a 330 s episode against a 260 s target, which is exactly the case gap 1 then hides. **Fixed in PR #113 (merged 2026-12-14):** `targetEpisodeSeconds` is a hard ceiling of target + 5 % (`episodeCeiling` in `storyPlan.ts`); the remainder is spread evenly over the fewest episodes that fit, and the Claude prompt states the ceiling. The pilot's 555 s film now plans as 200 / 130 / 225 s instead of 330 / 225 s.
3. **Heuristic plan cache ignored the planner version.** `POST /analyses/:id/plan` keys a heuristic plan on the cut points and target only, so after #113 deployed, re-planning the pilot with the same target returned the pre-fix 322 / 232 s plan; a different target was needed to get a capped one. **Fixed:** `HEURISTIC_PLANNER_VERSION` in `storyPlan.ts` is part of the hash (`heuristic-v2|points|target`); bump it whenever `heuristicPlan()` changes. The Claude provider is unaffected: its key is the prompt text, which #113 changed. Older cached heuristic rows stay in `factory_story_analyses` and are simply never matched again.

3. **Archived series kept feeding the schedule.** Setting a series to `archived` (`PATCH /series/:id {status:'archived'}`) did nothing to the scheduler: its episodes still rotated (and its over-long episode still raised the `skippedTooLong` warning) until the series was taken out of its collection with `PUT /series/:id/collection {collectionId:null}`. **Fixed (PR "fix(factory): archived series leave the schedule rotation", 2026-12-14):** the candidate query in `routes/factoryProgramming.ts` joins `micro_series` with `s.status <> 'archived'`, and the Programming page's `published_episodes` count per collection leaves archived series out too. Only `archived` is excluded, not `draft` / `in_production`: an episode can only be published once it is approved, so a series' own status adds nothing there, and the publish flow does not require an approved series. Archiving is not unpublishing: the series' videos stay `ready` and its show stays published, so the Transit TV app and Influence TV On Demand keep listing it until its destinations are changed (`PUT /series/:id/destinations`) or the show is unpublished. Covered by `__tests__/factoryProgrammingRoute.test.ts` (fake pg client; checks the SQL the route sends).

### Known limitations

- **Screen management (spec §20) is deferred** to Phase 4 (`screen_devices`, `screen_groups`, playback events). Distribution today is to the Transit TV app and linear channels.
- Every published factory episode of 60–300 s also joins the Transit TV channel's automatic playlist (existing behaviour of `autoPlaylists.ts`).
- Caption files are not attached to the published video; burned-in captions are the delivery for Transit. Burn-in was not visually verified here (local FFmpeg lacks libass).
- Ad breaks rely on the existing ad engine; with no matching campaigns the break plays filler.
- The live HLS output of a channel airing a generated schedule was not run on this machine.
- No route-level Jest tests for the new endpoints; they were exercised live against the scratch stack instead.

### Where episodes air (added after the pilot)

Factory shorts are made for the Transit TV app. Where a series airs is chosen **before it goes live**, on its Publish panel, from the destinations its collection allows (Programming → collection → *May air on*):

| Destination | What it reaches | How it is enforced |
|---|---|---|
| `transit_app` | Transit TV app | the show gets its Transit category (`/api/transit` lists by category) |
| `influence_tv` | Influence TV On Demand: Roku, Fire TV, web and mobile browse, search, show pages, the Transit TV channel feed, direct video pages | `factoryVideoAllowed` / `factoryShowAllowed` (`services/factory/distribution.ts`) in `browse.ts`, `channels.ts` feed, `shows.ts`, `videos.ts` |
| `linear` | scheduled (live) channels | scheduler candidates require it (`factoryProgramming.ts`) |

Migration `049_factory_destinations.sql`: collections default to `{transit_app}` and every existing collection is reset to it; `micro_series.destinations` (NULL = the collection's). `POST .../publish` takes `destinations`; `PUT /api/factory/series/:id/destinations` changes it later and updates the show at once. A linear-only series keeps a draft show. The Transit TV app reads only `/api/transit`, so it is unaffected by the Influence TV gates.

Consequence for the pilot: run `d7205dcc` was generated while collections defaulted to `{transit_app,linear}`; after migration 049 no collection goes to linear, so regenerate (or undo) that run unless the collection is deliberately opened to linear.

### Transit-only, and a category before publish (2026-12-14, migration 051)

Micro-series are for the Transit TV app only. Migration `051_factory_transit_only.sql` resets every collection to `{transit_app}`, tightens both CHECKs (`programming_collections.destinations` and `micro_series.destinations` ⊆ `{transit_app}`, non-empty) and keeps the default. The zod schemas (`collections`, `/episodes/:id/publish`, `/series/:id/publish`, `/series/:id/destinations`) accept `["transit_app"]` only, and `resolveDestinations` refuses `linear` / `influence_tv` even when a stale row lists them. The linear scheduler still asks for collections including `linear` (`loadInputs`), so it simply never finds a factory collection; the Influence TV gates stay in place for the same reason.

The Transit TV app lists shows by `shows.transit_category`, so a show without one is published yet invisible. The pilot collection "Influence QuickPlay" had no category and its show was created hidden with no warning. Now:

- `POST /collections` and `PATCH /collections/:id` answer **422 `TRANSIT_CATEGORY_REQUIRED`** when the collection would go to the app without a category (`assertTransitCategory`; a PATCH keeps the stored category, but cannot clear it or leave a category-less collection without one).
- `publishEpisode` and `PUT /series/:id/destinations` refuse with the same code before writing anything, instead of creating a hidden show; `/series/:id/publish` stops at the first such error.
- Admin → Factory → Programming: a collection without a category shows **"Not visible in Transit app: no category"** and the form has a required Transit category picker; the Influence TV / linear checkboxes are gone (series publish panel shows the app only).

Tests: `__tests__/factoryTransitOnly.test.ts` (schemas, `resolveDestinations`, `assertTransitCategory`, publish refusal against a fake transaction client) and `factoryDistribution.test.ts` updated.

### Bulk approve/render and the batch pipeline (2026-12-15, migration 052)

Running one film by hand takes a dozen clicks per episode. Two additions:

**Bulk routes on a series** (same rules as the single-episode routes; a skipped episode says why):

- `POST /api/factory/series/:id/render-all` (video_editor / production_manager): queues a render for every episode that has an edit and no render queued, running or completed against it. Stops at a rights block or missing branding, since those fail every episode the same way.
- `POST /api/factory/series/:id/episodes/approve-all` `{ note?, approveSeries = true }` (production_manager): checks `assertPublishable` once, approves every `rendered` episode whose latest render matches its edit, then marks the series approved when nothing is left open. Answers `{ done, skipped, seriesApproved }`.
- Admin → Production → series: **Render all (n)** and **Approve all rendered (n)** next to "Mark series approved".

The route logic that these share with the single routes moved out of `routes/factoryProduction.ts` into `services/factory/production.ts` (`loadAnalysis`, `createPlan`, `createSeriesFromPlan`, `queueRender`, `approveEpisode`, `renderAll`, `approveAll`, `approveSeriesIfComplete`); the routes are thin wrappers that add the audit rows.

**Batch pipeline** (`services/factory/pipeline.ts`, `routes/factoryPipeline.ts`, table `factory_pipeline_runs`, queue `factory-pipeline` worked by `apex-factory-prod`):

```
POST /api/factory/pipeline/runs  { assetIds: [...≤50], options: { targetEpisodeSeconds=240, planner=auto|heuristic|anthropic,
                                   transcribe=false, sceneThreshold=10, collectionId, brandingTemplateId, territory=US, rating, reviewBeforeApproval=false } }
GET  /api/factory/pipeline/runs[?status=]      GET /api/factory/pipeline/runs/:id (with step log)
POST /api/factory/pipeline/runs/:id/cancel     POST /api/factory/pipeline/runs/:id/resume
```

A run walks `acquire → analyze → plan → series → render → approve → publish → done`, one tick per step on the `factory-pipeline` queue; a step waiting on another worker (download, analysis, renders) reschedules itself (60 s / 30 s / 60 s). One live run per asset (partial unique index). `collectionId` is required unless `reviewBeforeApproval` is set, which stops the run after rendering so a human reviews the episodes.

Rights: **the pipeline never approves rights.** Analysis, planning and series creation need no approval; before rendering (and again before approving and publishing) it checks the record and, when it is not approved, parks in `waiting_rights` with no tick scheduled. `POST /assets/:id/copyright/status` to an approved status calls `resumeRunsForAsset`, which wakes the parked runs. Rejected or expired rights fail the run at any step. Every approval the run makes is recorded with `reviewed_by = created_by` (the production manager who started it) and note "Approved by the batch pipeline"; the audit log gets `factory.pipeline.*` rows.

Admin → **Batch Pipeline**: pick acquired assets with approved rights (an asset still downloading is fine), choose the collection and options, start; each run shows a step bar, counts (rendered / approved / live / transcoding), the rights status, its log, and Cancel / "Check again now". A collection without a Transit category is flagged before you start (publish would refuse it).

Tests: `__tests__/factoryPipeline.test.ts` drives `advance()` through every step against fake deps (waiting on a download, reusing a completed analysis, parking on rights without calling render/approve, failing on rejected rights at any step, render polling and failures, `reviewBeforeApproval`, publish errors) and checks the request schemas.

Not yet verified on production: the worker needs this deploy (`apex-factory-prod` restarts on the streaming droplet) before `POST /pipeline/runs` does anything beyond inserting the row; the first real run should be watched end to end.

### Remaining work before Phase 4

1. ~~Run migration 048~~ (applied on production 2026-12-14 via PR #103). Set `DO_SPACES_UPLOADS_BUCKET` (and optionally `FACTORY_DEFAULT_TERRITORY`) on the API and worker hosts; without it, publish jobs fail and the video is marked `failed`.
2. Upload a network ID and transition clip, set them on the default clock, and grant `programming_director` to the scheduling staff.
3. ~~Pilot: publish one series into a collection, generate a schedule on a linear channel~~ (done 2026-12-14, run `d7205dcc` for 2026-12-21). Still to do: watch it air through playout on 2026-12-21, including an ad break with a live campaign.
4. ~~Fix the two pilot gaps above (scheduler warning for over-long episodes; heuristic planner runtime).~~ Done in PR #113 (merged 2026-12-14).
5. ~~Install whisper.cpp + a ggml model and set `WHISPER_MODEL` on `itvn-streaming`, and set the Anthropic key on `itvn-api`~~ (done 2026-12-14). Still to do: re-run analysis on one asset and confirm the transcript stage reports `done`, then plan it with `auto` and confirm the plan row says `provider: anthropic`.

