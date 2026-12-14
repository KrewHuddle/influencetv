# Influence Media Factory — Progress Tracker

Architecture, roadmap and migration plan: [ARCHITECTURE.md](./ARCHITECTURE.md).

| Phase | Scope | Status |
|---|---|---|
| 1 | Dashboard, discovery, Internet Archive / NASA / Wikimedia adapters, media library, download manager, copyright registry, original storage, job queue | **Built and tested locally — not yet deployed** |
| 2 | Analysis (scene detection, transcripts, AI episode plans), micro-series, versioned EDLs, FFmpeg render with branding and captions, production approval | **Built and tested locally — not yet deployed** |
| 3 | Publish approved episodes as `videos`, programming / scheduling, Transit TV hand-off | Not started |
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
- whisper.cpp + a ggml model (not installed on the droplet yet).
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
2. Add the new env vars to `.env.example` and the deploy config; run migration 047 on staging.
3. Pilot: produce one full micro-series from an approved title and review it with the production manager.
