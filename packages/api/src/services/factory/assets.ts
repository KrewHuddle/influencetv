/**
 * Turning a discovery result into a library asset. Each asset is one specific
 * work from one source edition, with its own copyright record — never a whole series.
 */
import { transaction } from "../../config/database";
import { classifyLicense, initialCopyrightStatus } from "./licenses";
import { loadSource, recordSourceSuccess } from "./sources";
import { estimateMicroEpisodes, type ItemDetail } from "./sources/types";

export type AssetKind = "movie" | "tv_episode" | "documentary" | "short" | "animation" | "commercial" | "other";

export interface ImportOverrides {
  kind?: AssetKind;
  category?: string | null;
  seriesTitle?: string | null;
  seasonNumber?: number | null;
  episodeNumber?: number | null;
}

function guessKind(item: ItemDetail, category?: string | null): AssetKind {
  const c = `${category ?? ""} ${item.collections.join(" ")} ${item.subjects.join(" ")}`.toLowerCase();
  if (/classic_tv|western_tv|television|episode/.test(c)) return "tv_episode";
  if (/documentar|prelinger|educational|nasa/.test(c) || item.usGovernment) return "documentary";
  if (/animation|cartoon/.test(c)) return "animation";
  if (/commercial|advert/.test(c)) return "commercial";
  if ((item.runtimeSeconds ?? 0) > 0 && (item.runtimeSeconds ?? 0) < 1800) return "short";
  return "movie";
}

export async function importAsset(
  sourceSlug: string,
  identifier: string,
  userId: string,
  overrides: ImportOverrides = {}
): Promise<{ assetId: string; created: boolean; item: ItemDetail }> {
  const { cfg, adapter } = await loadSource(sourceSlug);
  const item = await adapter.getItem(cfg, identifier);
  await recordSourceSuccess(sourceSlug);
  const license = classifyLicense({ licenseUrl: item.licenseUrl, rights: item.rights, usGovernment: item.usGovernment });
  const best = item.files.find((f) => f.isVideo);
  const kind = overrides.kind ?? guessKind(item, overrides.category);

  return transaction(async (c) => {
    const existing = await c.query<{ id: string }>(
      `SELECT id FROM media_assets WHERE source_id = $1 AND source_identifier = $2`,
      [cfg.id, item.sourceIdentifier]
    );
    if (existing.rows[0]) return { assetId: existing.rows[0].id, created: false, item };

    const { rows } = await c.query<{ id: string }>(
      `INSERT INTO media_assets (source_id, source_identifier, source_url, title, description, kind, category,
         series_title, season_number, episode_number, release_year, release_date, creators, language,
         runtime_seconds, collections, subjects, thumbnail_url, claimed_license_url, claimed_rights_statement,
         license_class, quality_score, est_micro_episodes, raw_metadata, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25)
       RETURNING id`,
      [
        cfg.id, item.sourceIdentifier, item.sourceUrl, item.title.slice(0, 500), item.description, kind,
        overrides.category ?? null, overrides.seriesTitle ?? null, overrides.seasonNumber ?? null, overrides.episodeNumber ?? null,
        item.year, item.date && /^\d{4}-\d{2}-\d{2}/.test(item.date) ? item.date.slice(0, 10) : null,
        item.creators, item.language, item.runtimeSeconds, item.collections, item.subjects, item.thumbnailUrl,
        item.licenseUrl, item.rights, license.licenseClass, best?.qualityScore ?? null,
        estimateMicroEpisodes(item.runtimeSeconds), JSON.stringify({ ...item.raw, files: item.files.slice(0, 200) }), userId,
      ]
    );
    const assetId = rows[0].id;
    const status = initialCopyrightStatus(license.licenseClass);
    const rec = await c.query<{ id: string }>(
      `INSERT INTO copyright_records (asset_id, status, license_type, license_url, source_edition, commercial_use,
         derivative_works, attribution_required, concerns, original_release_date)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
      [
        assetId, status, license.label, item.licenseUrl,
        `${cfg.name}: ${item.sourceIdentifier}`,
        // Only carry over a "no" — a "yes" from a source label is a claim, not a finding.
        license.commercialUse === false ? false : null,
        license.derivativeWorks === false ? false : null,
        license.attributionRequired || null,
        license.concerns,
        null,
      ]
    );
    // The source's own statement is recorded as a claim; it never counts toward approval.
    await c.query(
      `INSERT INTO rights_evidence (copyright_record_id, kind, title, url, body, counts_as_evidence, added_by)
       VALUES ($1,'source_claim',$2,$3,$4,false,$5)`,
      [rec.rows[0].id, `${cfg.name} rights statement`, item.sourceUrl,
       [item.licenseUrl && `License URL: ${item.licenseUrl}`, item.rights && `Rights: ${item.rights}`].filter(Boolean).join("\n") || "No rights statement provided by the source.",
       userId]
    );
    await c.query(
      `INSERT INTO approval_records (subject_type, subject_id, from_status, to_status, decided_by, actor_kind, note)
       VALUES ('copyright',$1,NULL,$2,NULL,'system',$3)`,
      [rec.rows[0].id, status, `License check: ${license.licenseClass}${license.label ? ` (${license.label})` : ""}`]
    );
    if (status === "rejected") {
      await c.query(`UPDATE media_assets SET status = 'rejected' WHERE id = $1`, [assetId]);
    }
    return { assetId, created: true, item };
  });
}
