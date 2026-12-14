"use client";
import { useState } from "react";
import Link from "next/link";
import useSWR from "swr";
import { api, swrFetcher } from "@/lib/api";
import { Badge, Button } from "@/components/ui";
import { ErrorLine, Section } from "@/components/factory/FactoryUI";
import {
  FACTORY_API,
  RATINGS,
  errMsg,
  fieldCls,
  formatDuration,
  humanize,
  labelCls,
  videoStatusTone,
  type Collection,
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
 */
export function PublishPanel({ seriesId, perms }: { seriesId: string; perms: FactoryPermissions }) {
  const pubKey = `${FACTORY_API}/series/${seriesId}/publication`;
  const { data, error, mutate } = useSWR<Publication>(pubKey, swrFetcher, {
    refreshInterval: (d) => (d?.episodes.some((e) => e.video_status === "uploading" || e.video_status === "processing") ? 4000 : 0),
  });
  const { data: collections } = useSWR<Collection[]>(`${FACTORY_API}/collections`, swrFetcher);
  const [rating, setRating] = useState<string>("");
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

  if (error) return <ErrorLine>{errMsg(error)}</ErrorLine>;
  if (!data) return null;

  const s = data.series;
  const approved = data.episodes.filter((e) => e.status === "approved");
  const unpublished = approved.filter((e) => !e.video_status || e.video_status === "failed" || e.video_status === "rejected");
  const active = (collections ?? []).filter((c) => c.status === "active");
  const ratingBody = rating ? { rating } : {};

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
        <div className="pb-2 text-xs text-itv-muted">
          {s.destinations?.length ? <>Goes to: {s.destinations.map((d) => (d === "transit_app" ? "Transit TV app" : "linear channel")).join(", ")}. </> : null}
          {s.show_id ? <>Show {s.show_status === "published" ? "is live" : `is ${s.show_status}`}. </> : null}
        </div>
        {perms.canPublish ? (
          <div className="ml-auto">
            <Button
              size="sm"
              variant="primary"
              disabled={!s.collection_id || !unpublished.length || !!busy}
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
                      disabled={!!busy}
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
        Published episodes air on linear channels through <Link href="/admin/factory/programming" className="underline">Programming</Link> and{" "}
        <Link href="/admin/factory/schedule" className="underline">Schedule</Link>.
      </p>
    </Section>
  );
}
