"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import useSWR from "swr";
import { api, swrFetcher } from "@/lib/api";
import { Badge, Button } from "@/components/ui";
import { ErrorLine, Section } from "@/components/factory/FactoryUI";
import {
  DESTINATIONS,
  DESTINATION_LABELS,
  FACTORY_API,
  RATINGS,
  destinationLabel,
  errMsg,
  fieldCls,
  formatDuration,
  humanize,
  labelCls,
  videoStatusTone,
  type Collection,
  type Destination,
  type FactoryPermissions,
  type Publication,
} from "@/lib/factory";

interface PublishError { code?: string; reasons?: string[] }

function errDetail(e: unknown): PublishError {
  const data = (e as { response?: { data?: { error?: PublishError } } })?.response?.data?.error;
  return data ?? {};
}

/**
 * Publishing a series: file it into a programming collection, then turn its
 * approved episodes into videos. Each video goes through the normal transcode
 * (HLS, moderation) and appears under a show in the Transit TV app. Rights are
 * checked again on the server before anything is created.
 *
 * Where the series airs is chosen here, before it goes live: the Transit TV
 * app, Influence TV On Demand and/or linear channels, within what the
 * collection allows. The choice is saved on the series and can be changed
 * later; a published show follows it at once.
 */
export function PublishPanel({ seriesId, perms }: { seriesId: string; perms: FactoryPermissions }) {
  const pubKey = `${FACTORY_API}/series/${seriesId}/publication`;
  const { data, error, mutate } = useSWR<Publication>(pubKey, swrFetcher, {
    refreshInterval: (d) => (d?.episodes.some((e) => e.video_status === "uploading" || e.video_status === "processing") ? 4000 : 0),
  });
  const { data: collections } = useSWR<Collection[]>(`${FACTORY_API}/collections`, swrFetcher);
  const [rating, setRating] = useState<string>("");
  const [dest, setDest] = useState<Destination[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState("");
  const [reasons, setReasons] = useState<string[]>([]);
  const [results, setResults] = useState<string[]>([]);

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    setErr("");
    setReasons([]);
    setResults([]);
    try {
      await fn();
      await mutate();
    } catch (e) {
      setErr(errMsg(e));
      setReasons(errDetail(e).reasons ?? []);
    } finally {
      setBusy(null);
    }
  };

  // Start from what the series airs on now (its own choice, else the collection's).
  const current = data?.series.destinations ?? [];
  const currentKey = current.join(",");
  useEffect(() => { setDest(current); }, [currentKey]); // eslint-disable-line react-hooks/exhaustive-deps

  if (error) return <ErrorLine>{errMsg(error)}</ErrorLine>;
  if (!data) return null;

  const s = data.series;
  const allowed = s.collection_destinations ?? [];
  const changed = [...dest].sort().join(",") !== [...current].sort().join(",");
  const toggle = (d: Destination, on: boolean) => setDest((x) => (on ? [...new Set([...x, d])] : x.filter((y) => y !== d)));
  const approved = data.episodes.filter((e) => e.status === "approved");
  const unpublished = approved.filter((e) => !e.video_status || e.video_status === "failed" || e.video_status === "rejected");
  const active = (collections ?? []).filter((c) => c.status === "active");
  const ratingBody = { ...(rating ? { rating } : {}), ...(dest.length ? { destinations: dest } : {}) };

  return (
    <Section title="Publish to Transit TV" className="mb-5">
      <div className="flex flex-wrap items-end gap-4">
        <div className="min-w-[260px]">
          <label className={labelCls} htmlFor="pub-collection">Programming collection</label>
          {perms.canPublish ? (
            <select
              id="pub-collection"
              className={fieldCls}
              value={s.collection_id ?? ""}
              disabled={!!busy}
              onChange={(e) =>
                void run("collection", async () => {
                  await api.put(`${FACTORY_API}/series/${seriesId}/collection`, { collectionId: e.target.value || null });
                })
              }
            >
              <option value="">Not in a collection</option>
              {active.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} (up to {c.max_rating})
                </option>
              ))}
            </select>
          ) : (
            <p className="text-sm">{s.collection_name ?? "Not in a collection"}</p>
          )}
        </div>
        {perms.canPublish ? (
          <div>
            <label className={labelCls} htmlFor="pub-rating">Rating</label>
            <select id="pub-rating" className={fieldCls} value={rating} onChange={(e) => setRating(e.target.value)}>
              <option value="">G (default)</option>
              {RATINGS.map((r) => (
                <option key={r} value={r}>{r}</option>
              ))}
            </select>
          </div>
        ) : null}
        {s.collection_id ? (
          <fieldset className="min-w-[260px]">
            <legend className={labelCls}>Airs on</legend>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
              {DESTINATIONS.map((d) => {
                const may = allowed.includes(d);
                return (
                  <label key={d} className={`flex items-center gap-1.5 ${may ? "" : "text-itv-muted"}`} title={may ? undefined : "Not allowed by the collection; change that under Programming"}>
                    <input type="checkbox" checked={dest.includes(d)} disabled={!perms.canPublish || !may || !!busy} onChange={(e) => toggle(d, e.target.checked)} />
                    {DESTINATION_LABELS[d]}
                  </label>
                );
              })}
              {perms.canPublish && changed && s.show_id ? (
                <Button size="sm" variant="subtle" disabled={!dest.length || !!busy} isLoading={busy === "destinations"}
                  onClick={() => void run("destinations", async () => { await api.put(`${FACTORY_API}/series/${seriesId}/destinations`, { destinations: dest }); })}>
                  Save
                </Button>
              ) : null}
            </div>
            <p className="mt-1 text-[11px] text-itv-muted">
              {s.show_id ? <>Show {s.show_status === "published" ? "is live" : `is ${s.show_status}`}; now on {current.map(destinationLabel).join(", ") || "nothing"}. </> : null}
              {!dest.length ? "Pick at least one place to air." : null}
              {dest.includes("linear") ? "Linear airing still needs a daypart and a generated schedule." : null}
            </p>
          </fieldset>
        ) : null}
        {perms.canPublish ? (
          <div className="ml-auto">
            <Button
              size="sm"
              variant="primary"
              disabled={!s.collection_id || !unpublished.length || !dest.length || !!busy}
              isLoading={busy === "series"}
              onClick={() =>
                void run("series", async () => {
                  const r = await api.post(`${FACTORY_API}/series/${seriesId}/publish`, ratingBody);
                  const out = r.data?.data as { published: number; requested: number; results: Array<{ episodeNumber: number; error?: { message: string } }> };
                  setResults([
                    `${out.published} of ${out.requested} episode${out.requested === 1 ? "" : "s"} sent to transcoding.`,
                    ...out.results.filter((x) => x.error).map((x) => `Episode ${x.episodeNumber}: ${x.error!.message}`),
                  ]);
                })
              }
            >
              Publish {unpublished.length || ""} approved episode{unpublished.length === 1 ? "" : "s"}
            </Button>
          </div>
        ) : null}
      </div>

      {err ? (
        <div className="mt-3 space-y-1">
          <ErrorLine>{err}</ErrorLine>
          {reasons.length ? (
            <ul className="list-disc pl-5 text-xs text-itv-live">
              {reasons.map((r) => <li key={r}>{r}</li>)}
            </ul>
          ) : null}
        </div>
      ) : null}
      {results.length ? (
        <ul className="mt-3 space-y-0.5 text-xs text-itv-muted">
          {results.map((r) => <li key={r}>{r}</li>)}
        </ul>
      ) : null}

      <table className="mt-4 w-full text-sm">
        <thead className="text-left text-[11px] uppercase tracking-wide text-itv-muted">
          <tr>
            <th className="py-1.5 pr-3 font-medium">Episode</th>
            <th className="py-1.5 pr-3 font-medium">Review</th>
            <th className="py-1.5 pr-3 font-medium">Published video</th>
            <th className="py-1.5 pr-3 font-medium">Length</th>
            <th className="py-1.5 text-right font-medium" />
          </tr>
        </thead>
        <tbody className="divide-y divide-itv-border">
          {data.episodes.map((e) => {
            const canRetry = perms.canPublish && e.status === "approved" && (!e.video_status || e.video_status === "failed" || e.video_status === "rejected");
            return (
              <tr key={e.id}>
                <td className="py-2 pr-3">{e.episode_number}. {e.title}</td>
                <td className="py-2 pr-3"><Badge tone={e.status === "approved" ? "success" : "neutral"}>{humanize(e.status)}</Badge></td>
                <td className="py-2 pr-3">
                  {e.video_status ? (
                    <>
                      <Badge tone={videoStatusTone(e.video_status)} dot={e.video_status === "uploading" || e.video_status === "processing"}>
                        {e.video_status === "uploading" ? "Copying" : humanize(e.video_status)}
                      </Badge>
                      {e.rating ? <span className="ml-2 text-xs text-itv-muted">{e.rating}</span> : null}
                      {e.rejection_reason ? <p className="mt-0.5 text-xs text-itv-live">{e.rejection_reason}</p> : null}
                    </>
                  ) : (
                    <span className="text-xs text-itv-muted">Not published</span>
                  )}
                </td>
                <td className="py-2 pr-3 tabular-nums">{e.duration_seconds ? formatDuration(e.duration_seconds) : "—"}</td>
                <td className="py-2 text-right">
                  {canRetry && s.collection_id ? (
                    <Button
                      size="sm"
                      variant="subtle"
                      disabled={!!busy || !dest.length}
                      isLoading={busy === e.id}
                      onClick={() => void run(e.id, async () => { await api.post(`${FACTORY_API}/episodes/${e.id}/publish`, ratingBody); })}
                    >
                      {e.video_status ? "Publish again" : "Publish"}
                    </Button>
                  ) : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="mt-3 text-[11px] text-itv-muted">
        Nothing reaches Influence TV On Demand or a linear channel unless it is ticked above. Linear airing is then set up under{" "}
        <Link href="/admin/factory/programming" className="underline">Programming</Link> and{" "}
        <Link href="/admin/factory/schedule" className="underline">Schedule</Link>.
      </p>
    </Section>
  );
}
