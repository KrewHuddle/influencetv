# Influence Media Factory — Architecture, Roadmap and Migration Plan

Status: Phase 1 in progress (branch `feature/media-factory`). Progress tracker is in
[PROGRESS.md](./PROGRESS.md).

## 1. What already exists (inspected 2026-12-12)

The Influence TV Network monorepo (`apex`) already runs the network. Media Factory plugs
into it; it does not stand up a second platform.

| Concern | Existing piece | Factory decision |
|---|---|---|
| API | `packages/api` — Express 4, TypeScript, zod, pino | New router `/api/factory` in the same API process |
| Database | PostgreSQL 16, plain SQL migrations `src/db/migrations/NNN_*.sql`, runner `db/migrate.ts` | New migrations from `046_media_factory.sql` on; no ORM |
| Auth | JWT access + refresh cookie, `authenticate`, `requireRole`, `user_role` enum (8 roles) | Reuse. Factory roles layered on top (see §5), no second login |
| Jobs | BullMQ on Valkey/Redis, `config/queue.ts`, `workers/index.ts` | New queue `factory-acquisition`; worker runs in `workers/index.ts` when `FACTORY_WORKER=true` or standalone via `pnpm --filter @apex/api worker:factory` |
| Media tools | FFmpeg/FFprobe already used by `transcodeWorker.ts` | Reuse the same binaries |
| Storage | DO Spaces (S3 API): `itvn-videos`, `itvn-uploads`, `itvn-assets`; CDN | Factory storage driver: `local` (external SSD / Mac Studio) or `spaces` (own bucket, private). Originals never public |
| Publishing | `videos`, `video_assets`, `shows`/`show_seasons`, transcode → HLS | Phase 2/3 publishes rendered episodes as normal `videos` rows (type `episode`), so playout, Transit TV, Fire TV, Vega, mobile all pick them up unchanged |
| Channels / schedule | `channels` (incl. Transit TV auto channel), `schedule`, `playlists`, `PlayoutEngine` | Reuse for Phase 3 scheduling; Factory adds programming clocks on top |
| Ads | `advertisers`, `ad_campaigns`, `ad_pods`, `sponsorships`, `ad_impressions`, `AdDecisionEngine` | Reuse; dynamic insertion through the existing ad decision engine |
| Audit | `audit_log` table, `logAudit()` in admin routes | Reuse the same table for every Factory action |
| AI | `@anthropic-ai/sdk`, `ANTHROPIC_API_KEY`, admin Assistant + MCP | Factory AI provider layer (Phase 2) reuses the key; local Whisper preferred for cost |
| Admin UI | Next.js 14 `(admin)` route group, Tailwind `itv-*` tokens, SWR + axios `api` | New pages under `/admin/factory/*`, same layout, same components |

## 2. Shape of the system

```
 Admin (Next.js /admin/factory/*)
        │  JWT
        ▼
 /api/factory  (Express router, zod validation, factory RBAC, audit_log)
        │                         │
        │ source adapters         │ enqueue
        ▼                         ▼
 Internet Archive / NASA /   BullMQ "factory-acquisition"  (Valkey)
 Wikimedia (live HTTP APIs)        │
                                   ▼
                       Acquisition worker (API droplet, or Mac Studio)
                         safeFetch (SSRF-guarded, host allowlist)
                         → temp file → MD5 vs source manifest → SHA-256
                         → dedupe by SHA-256 → ffprobe → thumbnail
                         → Factory storage (local SSD | Spaces, private)
                                   │
                                   ▼
                         PostgreSQL: media_assets, media_files,
                         copyright_records, rights_evidence, approval_records
```

Phase 2 adds `factory-analysis` and `factory-render` queues; the same worker host model
lets a Mac Studio run them (Phase 4 local worker) so no cloud GPU is rented.

## 3. Compliance rules built into the code (not just the UI)

1. Every `media_assets` row gets a `copyright_records` row in the same transaction.
2. Discovery never sets a cleared status. New assets start `discovered`.
3. License text is classified by `services/factory/licenses.ts`:
   - non-commercial (`-nc`) → flagged `reject_for_ad_supported`
   - no-derivatives (`-nd`) → flagged `reject_for_derivatives` (micro-episodes are edits)
   - share-alike (`-sa`) → `needs_reviewer`
   - CC0 / Public Domain Mark → `claims_public_domain` (still needs human approval)
   - nothing / unknown → `research_required`
4. An upload description or the words "public domain" in a search are stored as
   *claims*, never as evidence that clears a work.
5. Only a signed-in human with the `copyright_reviewer` (or super admin) factory role can
   move a record to an `approved_*` status, and only when required fields are filled
   (release date, country, evidence count ≥ 1, commercial + derivative + streaming +
   ad-supported permissions answered). AI and automation have no code path to approve.
6. `assertPublishable(assetId)` blocks any publish/render-for-distribution until the record
   is approved, not expired, and territory restrictions are recorded.
7. Every status change writes `approval_records` and `audit_log`.

## 4. Security

- Download URLs are never taken from the browser. The worker downloads only files listed
  in the source's own manifest, re-resolved server-side from the asset's source identifier.
- `safeFetch`: HTTPS only; host must match the enabled source's allowlist
  (e.g. `archive.org`, `*.archive.org`); DNS is resolved and private/loopback/link-local
  addresses are refused; redirects are followed manually and re-checked; size cap.
- File type check by ffprobe after download, not by extension.
- Remote metadata is stored as data (JSONB), rendered as text, never as HTML.
- API keys (NARA, AI providers) live in env / secret manager; the registry stores only the
  env var *name* (`api_key_ref`).
- Routes are rate limited by the global limiter; factory routes require staff auth.

## 5. Roles

The platform `user_role` enum stays as it is. Factory roles are grants in
`factory_role_grants(user_id, role)`:

`network_admin, acquisition_manager, copyright_reviewer, video_editor, production_manager,
programming_director, advertising_manager, transportation_partner, screen_operator,
read_only_analyst`. Platform `super_admin` = Factory Super Administrator and implicitly
holds every factory role. Any platform staff role (moderator, channel_manager) can read the
dashboard; writes need the matching grant.

## 6. Database migration plan

All migrations are additive (`CREATE … IF NOT EXISTS`, `ADD COLUMN IF NOT EXISTS`), run
through the existing runner, each in a transaction. No existing table is altered in a
breaking way.

| Migration | Phase | Contents |
|---|---|---|
| `046_media_factory.sql` | 1 | `factory_role_grants`, `media_sources` (registry, seeded), `discovery_searches` (seeded saved searches), `media_assets`, `media_files`, `copyright_records`, `rights_evidence`, `license_restrictions`, `approval_records`, `acquisition_jobs`, `factory_settings`, `processing_costs` |
| `047_factory_production.sql` (built) | 2 | `factory_analyses`, `factory_scenes`, `factory_transcripts`, `factory_transcript_segments`, `factory_story_analyses`, `branding_templates` (seeded default), `micro_series`, `micro_episodes`, `editing_decision_lists`, `render_jobs`. Renders and caption files are `media_files` rows (roles `render`, `subtitle`), so no separate `subtitle_tracks` table. A `micro_series` is the editing project, so `production_projects` was dropped. The `videos.factory_episode_id` link moves to 048 (Phase 3), where publishing happens. |
| `048_factory_programming.sql` (built) | 3 | `videos.factory_episode_id`, `branding_templates.caption_font_size`/`caption_box` (+ Transit template), `programming_collections` (11 seeded), `micro_series.collection_id`/`show_id`, `programming_clocks` (default 5-minute clock), `channels.timezone`, `programming_blocks` (dayparts), `schedule_runs`, `schedule.factory_run_id`. Ad breaks use the existing `schedule.is_ad_break` → `AdDecisionEngine`, so no ad table changes. Playlists were not needed: the scheduler writes `schedule` rows directly |
| `049_factory_expansion.sql` | 4 | `restoration_jobs`, `production_workers`, `distribution_destinations`, `publishing_jobs`, `transit_providers`, `screen_devices`, `screen_groups`, `playback_events` (reuse `ad_impressions` for ad plays) |
| `050_factory_automation.sql` | 5 | `automation_workflows`, `workflow_runs`, `director_commands` |

Rollback: each migration is self-contained; dropping the factory tables (all prefixed or
uniquely named) leaves the platform untouched. Spec model names map to tables as
`MediaAsset → media_assets`, `CopyrightRecord → copyright_records`, etc.
`TelevisionSeries/Season/Episode` reuse the existing `shows`/`show_seasons` at publish time;
on the acquisition side they are columns on `media_assets` (`series_title`,
`season_number`, `episode_number`) because a discovered episode is not yet a show.

## 7. Roadmap

| Phase | Scope | Acceptance |
|---|---|---|
| **1 Acquisition foundation** | Dashboard, source registry, Internet Archive + NASA + Wikimedia adapters, discovery + saved searches, media library, download manager (queue, progress, pause/resume/cancel/retry, MD5 + SHA-256, dedupe, ffprobe, thumbnail), copyright registry + review workflow, factory RBAC, budget settings | Admin discovers an IA item, inspects files and real download URL, downloads it, stores the original, records evidence, submits and approves/rejects |
| 2 AI micro-episode production | faster-whisper transcription (local), PySceneDetect, AI story analysis (pluggable provider, cached), EDL JSON, micro-series, FFmpeg render, captions (SRT/VTT/burn-in), branding templates, production approval | Approved movie → micro-series → edit EDL → rendered branded episodes |
| 3 Transit TV programming | Transit preset, programming clocks, collections, playlist generation, scheduler on existing `schedule`, ad slots via existing ad engine, publish to `videos` + Transit channel | Full Transit schedule generated from approved episodes and playing |
| 4 Expansion | Browser timeline editor, restoration (FFmpeg filters, optional Real-ESRGAN), Mac Studio worker, LoC / NARA / SVS / Blender adapters, social publishing / export packages, screens, analytics | per module |
| 5 Automation | Factory Director agent (tool-calling over the same API, approvals enforced), scheduled discovery, batch production, cost caps, distributed workers | per module |

Pilot before scale: 5 Western movies, 10 Western TV episodes, 10 classic TV episodes,
5 documentaries, 5 animated shorts — each individually reviewed.
