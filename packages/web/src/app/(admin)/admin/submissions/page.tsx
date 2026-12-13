"use client";
import { useState } from "react";
import useSWR from "swr";
import { api, swrFetcher } from "@/lib/api";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";

interface SubVideo {
  id: string;
  title: string;
  status: string;
  duration: number | null;
  thumbnail: string | null;
  playable: boolean;
}
interface Submission {
  id: string;
  kind: string;
  title: string;
  description: string | null;
  credit: string | null;
  status: string;
  review_note: string | null;
  created_at: string;
  youtube_ids: string[];
  revenue_share_percent: number;
  signer_name: string | null;
  agreement_version: string;
  email: string;
  display_name: string | null;
  videos: SubVideo[];
}

const TABS = ["pending", "approved", "declined"] as const;

const fileState = (v: SubVideo) =>
  v.status === "uploading" ? "Waiting to process"
  : v.status === "processing" ? "Processing"
  : v.status === "failed" ? "Processing failed"
  : v.playable ? "Processed" : "Not processed";

export default function AdminSubmissionsPage() {
  const [tab, setTab] = useState<(typeof TABS)[number]>("pending");
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const { data, mutate } = useSWR<{ submissions: Submission[] }>(
    `/api/submissions/admin?status=${tab}`,
    swrFetcher,
    { shouldRetryOnError: false }
  );

  const decide = async (s: Submission, decision: "approve" | "decline") => {
    setBusy(s.id);
    setMsg(null);
    try {
      const r = await api.post(`/api/submissions/admin/${s.id}/decide`, {
        decision,
        ...(notes[s.id]?.trim() ? { note: notes[s.id].trim() } : {}),
      });
      const added = (r.data?.data as { added: number }).added;
      setMsg(
        decision === "approve"
          ? `Approved “${s.title}”: ${added} video${added === 1 ? "" : "s"} added to the library. Schedule them from Playout.`
          : `Declined “${s.title}”. The sender was emailed.`
      );
      void mutate();
    } catch (err) {
      const e = err as { response?: { data?: { error?: { message?: string } } } };
      setMsg(e?.response?.data?.error?.message ?? "That didn’t work.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="px-6 py-6">
      <h1 className="mb-1 font-display text-2xl">Content Submissions</h1>
      <p className="mb-4 text-sm text-itv-muted">
        Films, shows and series people sent in through Get on Influence TV. Nothing is public until you approve it. Senders signed the non-exclusive Carriage Agreement and Content Standards and keep 40% of the ad money. Check each one against the standards before approving.
      </p>
      <div className="mb-4 flex gap-2">
        {TABS.map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={`rounded-full px-3 py-1 text-xs capitalize ${
              tab === t ? "bg-itv-accent text-itv-on-accent" : "border border-itv-border text-itv-muted"
            }`}
          >
            {t}
          </button>
        ))}
      </div>
      {msg ? <p className="mb-3 text-sm text-itv-cyan">{msg}</p> : null}

      <div className="space-y-3">
        {(data?.submissions ?? []).map((s) => (
          <div key={s.id} className="rounded-lg border border-itv-border bg-itv-surface p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-[15px] font-bold">{s.title}</p>
                <p className="text-xs text-itv-muted">
                  <span className="capitalize">{s.kind}</span> · from {s.display_name ?? s.email} ({s.email})
                  {s.credit ? ` · credit: ${s.credit}` : ""} · {new Date(s.created_at).toLocaleDateString()}
                </p>
              </div>
              <Badge>{s.status}</Badge>
            </div>
            {s.description ? <p className="mt-2 text-sm text-itv-muted">{s.description}</p> : null}
            <p className="mt-1 text-xs text-itv-faint">
              {s.signer_name ? `Signed by ${s.signer_name}` : "Accepted"} · Carriage Agreement &amp; Content Standards v{s.agreement_version} · {s.revenue_share_percent}% ad share
            </p>

            <ul className="mt-3 space-y-1.5">
              {s.videos.map((v) => (
                <li key={v.id} className="flex items-center gap-3 text-sm">
                  <span className="h-9 w-16 shrink-0 overflow-hidden bg-itv-bg">
                    {v.thumbnail ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={v.thumbnail} alt="" className="h-full w-full object-cover" />
                    ) : null}
                  </span>
                  <span className="min-w-0 flex-1 truncate">{v.title}</span>
                  <span className="shrink-0 text-xs text-itv-faint">
                    {v.duration ? `${Math.round(v.duration / 60)} min · ` : ""}
                    {fileState(v)}
                  </span>
                </li>
              ))}
              {s.youtube_ids.map((id) => (
                <li key={id} className="flex items-center gap-3 text-sm">
                  <span className="h-9 w-16 shrink-0 overflow-hidden bg-itv-bg">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={`https://i.ytimg.com/vi/${id}/mqdefault.jpg`} alt="" className="h-full w-full object-cover" />
                  </span>
                  <a
                    href={`https://www.youtube.com/watch?v=${id}`}
                    target="_blank"
                    rel="noreferrer"
                    className="min-w-0 flex-1 truncate text-itv-accent"
                  >
                    YouTube: {id}
                  </a>
                </li>
              ))}
            </ul>

            {s.status === "pending" ? (
              <div className="mt-4 flex flex-wrap items-center gap-2">
                <input
                  className="min-w-[240px] flex-1 rounded-md border border-itv-border bg-itv-bg px-3 py-2 text-sm"
                  placeholder="Note to the sender (optional)"
                  value={notes[s.id] ?? ""}
                  onChange={(e) => setNotes({ ...notes, [s.id]: e.target.value })}
                />
                <Button isLoading={busy === s.id} onClick={() => decide(s, "approve")}>Approve</Button>
                <Button variant="ghost" disabled={busy === s.id} onClick={() => decide(s, "decline")}>Decline</Button>
              </div>
            ) : s.review_note ? (
              <p className="mt-3 text-xs text-itv-faint">Note: {s.review_note}</p>
            ) : null}
          </div>
        ))}
        {!data?.submissions?.length && <p className="text-sm text-itv-muted">Nothing here.</p>}
      </div>
    </div>
  );
}
