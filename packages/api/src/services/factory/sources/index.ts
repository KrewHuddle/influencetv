import { query } from "../../../config/database";
import { internetArchive } from "./internetArchive";
import { nasaImages } from "./nasaImages";
import { wikimediaCommons } from "./wikimediaCommons";
import type { SourceAdapter, SourceConfig } from "./types";

export const ADAPTERS: Record<string, SourceAdapter> = {
  internet_archive: internetArchive,
  nasa_images: nasaImages,
  wikimedia_commons: wikimediaCommons,
};

interface SourceRow {
  id: string; slug: string; name: string; adapter: string; allowed_hosts: string[];
  reliability_score: number; api_key_ref: string | null; status: string;
}

export class SourceUnavailableError extends Error {}

/** Load an enabled source with a working adapter, by slug. */
export async function loadSource(slug: string): Promise<{ cfg: SourceConfig; adapter: SourceAdapter }> {
  const { rows } = await query<SourceRow>(
    `SELECT id, slug, name, adapter, allowed_hosts, reliability_score, api_key_ref, status FROM media_sources WHERE slug = $1`,
    [slug]
  );
  const s = rows[0];
  if (!s) throw new SourceUnavailableError("Unknown source");
  if (s.status === "disabled") throw new SourceUnavailableError(`${s.name} is disabled`);
  const adapter = ADAPTERS[s.adapter];
  if (!adapter) throw new SourceUnavailableError(`${s.name} has no automated adapter yet (manual import only)`);
  return {
    cfg: { id: s.id, slug: s.slug, name: s.name, adapter: s.adapter, allowedHosts: s.allowed_hosts, reliabilityScore: s.reliability_score, apiKeyRef: s.api_key_ref },
    adapter,
  };
}

export async function recordSourceSuccess(slug: string, discovery = false): Promise<void> {
  await query(
    `UPDATE media_sources SET last_successful_connection = NOW(), ${discovery ? "last_discovery_run = NOW()," : ""}
       status = CASE WHEN status = 'error' THEN 'active' ELSE status END, updated_at = NOW() WHERE slug = $1`,
    [slug]
  );
}

export async function recordSourceError(slug: string, message: string): Promise<void> {
  await query(
    `UPDATE media_sources
        SET error_history = (jsonb_build_array(jsonb_build_object('at', NOW(), 'message', left($2, 500))) || error_history) - 20,
            updated_at = NOW()
      WHERE slug = $1`,
    [slug, message]
  );
}
