"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import useSWR from "swr";
import { api, swrFetcher } from "@/lib/api";
import { useAuth } from "@/hooks/useAuth";
import { Button, buttonClasses } from "@/components/ui/Button";
import { Spinner } from "@/components/ui/Spinner";
import { MAX_VIDEO_BYTES, uploadVideo } from "@/lib/videoUpload";
import { SUBMISSION_TERMS_VERSION } from "@/lib/submissionTerms";

const field = "w-full rounded-md border border-itv-border bg-itv-bg px-3 py-2.5 text-[15px]";
const lbl = "mb-1.5 block text-xs font-medium uppercase tracking-wide text-itv-muted";
const NEXT = encodeURIComponent("/submit");

const KINDS = [
  { value: "film", label: "Film or documentary" },
  { value: "series", label: "Series (several episodes)" },
  { value: "show", label: "Talk show or podcast" },
  { value: "short", label: "Short (under 15 minutes)" },
  { value: "other", label: "Something else" },
] as const;

interface Submission {
  id: string;
  kind: string;
  title: string;
  status: "pending" | "approved" | "declined";
  review_note: string | null;
  created_at: string;
  items: number;
}

const STATUS_TEXT: Record<Submission["status"], string> = {
  pending: "In review",
  approved: "Approved, on Influence TV",
  declined: "Not accepted",
};

function apiMessage(err: unknown, fallback: string): string {
  const e = err as { response?: { data?: { error?: { message?: string } } }; message?: string };
  return e?.response?.data?.error?.message ?? e?.message ?? fallback;
}

export default function SubmitContentPage() {
  const { user, isLoading } = useAuth();
  const [prepared, setPrepared] = useState<"no" | "yes" | string>("no");
  const [kind, setKind] = useState<string>("film");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [credit, setCredit] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [links, setLinks] = useState("");
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const { data: mine, mutate } = useSWR<{ submissions: Submission[] }>(
    user ? "/api/submissions/mine" : null,
    swrFetcher,
    { shouldRetryOnError: false }
  );

  // Lets the account upload files (a viewer becomes a creator).
  useEffect(() => {
    if (!user || prepared !== "no") return;
    api
      .post("/api/submissions/prepare")
      .then(() => setPrepared("yes"))
      .catch((err) => setPrepared(apiMessage(err, "This account can't submit content right now.")));
  }, [user, prepared]);

  const addFiles = (list: FileList | null) => {
    if (!list) return;
    const picked = Array.from(list);
    const tooBig = picked.find((f) => f.size > MAX_VIDEO_BYTES);
    if (tooBig) {
      setError(`“${tooBig.name}” is over 10 GB. Export a smaller file and try again.`);
      return;
    }
    setError(null);
    setFiles((prev) => [...prev, ...picked].slice(0, 25));
  };

  const linkList = links
    .split(/\s+/)
    .map((l) => l.trim())
    .filter(Boolean);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!files.length && !linkList.length) {
      setError("Add at least one video file or YouTube link.");
      return;
    }
    setBusy(true);
    try {
      const videoIds: string[] = [];
      for (let i = 0; i < files.length; i++) {
        const f = files[i];
        const name = f.name.replace(/\.[^.]+$/, "");
        const r = await uploadVideo(
          f,
          {
            title: files.length === 1 ? title.trim() : name,
            description: description.trim() || undefined,
            type: kind === "film" ? "movie" : kind === "short" ? "clip" : "episode",
            hold: "true", // stays private until the network approves the submission
          },
          (pct) => setProgress(`Uploading ${files.length > 1 ? `${i + 1} of ${files.length}` : f.name}: ${pct}%`)
        );
        videoIds.push(r.videoId);
      }
      setProgress("Sending it in…");
      await api.post("/api/submissions", {
        kind,
        title: title.trim(),
        ...(description.trim() ? { description: description.trim() } : {}),
        ...(credit.trim() ? { credit: credit.trim() } : {}),
        videoIds,
        youtubeLinks: linkList,
        agreementVersion: SUBMISSION_TERMS_VERSION,
        agree: true,
      });
      setDone(true);
      setFiles([]);
      setLinks("");
      setTitle("");
      setDescription("");
      setAgree(false);
      void mutate();
    } catch (err) {
      setError(apiMessage(err, "That didn’t work. Please try again."));
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  return (
    <div className="bg-itv-bg px-5 py-12">
      <div className="mx-auto grid max-w-5xl gap-10 md:grid-cols-[1fr_340px]">
        <div>
          <p className="font-display text-[10px] font-extrabold uppercase tracking-[2px] text-itv-accent">Submit your content</p>
          <h1 className="mt-2 font-display text-[32px] font-black leading-tight tracking-[-0.5px]">Get your content on Influence TV</h1>
          <p className="mt-3 max-w-xl text-[15px] text-itv-muted">
            Send in your finished film, show or series. Our team reviews it, and approved content airs on Influence TV and
            plays on demand on the website, Fire TV, Roku and phones. You keep the rights and 40% of the ad money it earns.
          </p>

          {isLoading ? (
            <Spinner />
          ) : !user ? (
            <div className="mt-8 border border-itv-border bg-itv-surface p-6">
              <p className="text-[15px] font-bold">First, a free Influence TV account</p>
              <p className="mt-1 text-[13px] text-itv-muted">So we can tell you when your content is approved and pay your share.</p>
              <div className="mt-4 flex flex-wrap gap-2">
                <Link href={`/register?next=${NEXT}`} className={buttonClasses("primary", "md")}>Create an account</Link>
                <Link href={`/login?next=${NEXT}`} className={buttonClasses("ghost", "md")}>Sign in</Link>
              </div>
            </div>
          ) : prepared !== "no" && prepared !== "yes" ? (
            <div className="mt-8 border border-itv-border bg-itv-surface p-6">
              <p className="text-[15px] font-bold">{prepared}</p>
              <p className="mt-1 text-[13px] text-itv-muted">
                Check your inbox for the confirmation email, then come back to this page.
              </p>
            </div>
          ) : done ? (
            <div className="mt-8 border border-itv-border bg-itv-surface p-6">
              <p className="text-[17px] font-black">Thanks, it&rsquo;s in.</p>
              <p className="mt-1 text-[14px] text-itv-muted">
                We review every submission, usually within a few days, and we&rsquo;ll email you when it&rsquo;s approved.
                You can follow it below.
              </p>
              <Button className="mt-4" variant="ghost" onClick={() => setDone(false)}>Send in something else</Button>
            </div>
          ) : (
            <form onSubmit={submit} className="mt-8 space-y-4 border border-itv-border bg-itv-surface p-6">
              <label className="block">
                <span className={lbl}>What is it?</span>
                <select className={field} value={kind} onChange={(e) => setKind(e.target.value)}>
                  {KINDS.map((k) => (
                    <option key={k.value} value={k.value}>{k.label}</option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className={lbl}>Title</span>
                <input className={field} value={title} onChange={(e) => setTitle(e.target.value)} minLength={2} maxLength={200} required placeholder="e.g. Sunday Nights" />
              </label>
              <label className="block">
                <span className={lbl}>What it&rsquo;s about</span>
                <textarea className={`${field} min-h-[90px]`} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={5000} placeholder="A sentence or two for viewers" />
              </label>
              <label className="block">
                <span className={lbl}>Credit it to (optional)</span>
                <input className={field} value={credit} onChange={(e) => setCredit(e.target.value)} maxLength={200} placeholder="Your name, production company or church" />
              </label>

              <div>
                <span className={lbl}>Video files</span>
                <div
                  className="cursor-pointer border border-dashed border-itv-border px-4 py-5 text-center text-[14px] text-itv-muted hover:border-itv-muted"
                  onClick={() => fileInput.current?.click()}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    addFiles(e.dataTransfer.files);
                  }}
                >
                  Drop finished videos here or <span className="font-bold text-itv-accent">choose files</span>
                  <span className="mt-1 block text-[12px] text-itv-faint">MP4 or MOV, up to 10 GB each. Send the final edit, not raw footage.</span>
                </div>
                <input
                  ref={fileInput}
                  type="file"
                  accept="video/mp4,video/quicktime,video/x-m4v,video/*"
                  multiple
                  className="sr-only"
                  onChange={(e) => {
                    addFiles(e.target.files);
                    e.target.value = "";
                  }}
                />
                {files.length ? (
                  <ul className="mt-2 space-y-1 text-[13px]">
                    {files.map((f, i) => (
                      <li key={`${f.name}-${i}`} className="flex items-center justify-between gap-2 border border-itv-border px-3 py-1.5">
                        <span className="truncate">{f.name}</span>
                        <span className="flex shrink-0 items-center gap-3 text-itv-faint">
                          {(f.size / 1024 ** 3).toFixed(f.size > 1024 ** 3 ? 1 : 2)} GB
                          <button type="button" className="text-itv-accent" onClick={() => setFiles(files.filter((_, j) => j !== i))} disabled={busy}>
                            Remove
                          </button>
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>

              <label className="block">
                <span className={lbl}>Or YouTube links (one per line)</span>
                <textarea
                  className={`${field} min-h-[70px] font-mono text-[13px]`}
                  value={links}
                  onChange={(e) => setLinks(e.target.value)}
                  placeholder="https://www.youtube.com/watch?v=…"
                />
              </label>

              <label className="flex items-start gap-3 text-[14px]">
                <input type="checkbox" className="mt-1" checked={agree} onChange={(e) => setAgree(e.target.checked)} required />
                <span>
                  I own this content or have permission for everything in it, and I agree to the{" "}
                  <Link href="/submit/terms" target="_blank" className="text-itv-accent">Content Submission Terms</Link>{" "}
                  (Influence TV can stream it with ads; I keep the rights and 40% of the ad money).
                </span>
              </label>

              {error ? <p className="text-[13px] text-itv-live">{error}</p> : null}
              {progress ? <p className="text-[13px] text-itv-muted">{progress} Keep this page open.</p> : null}
              <Button type="submit" isLoading={busy} disabled={!agree || title.trim().length < 2 || prepared !== "yes"}>
                Send it in for review
              </Button>
              <p className="text-[12px] text-itv-faint">Signed in as {user.email}. Nothing is public until our team approves it.</p>
            </form>
          )}

          {mine?.submissions?.length ? (
            <div className="mt-10">
              <p className="text-[15px] font-black">Your submissions</p>
              <ul className="mt-3 space-y-2">
                {mine.submissions.map((s) => (
                  <li key={s.id} className="border border-itv-border p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[14px] font-bold">{s.title}</span>
                      <span className={`text-[12px] font-bold ${s.status === "approved" ? "text-itv-cyan" : s.status === "declined" ? "text-itv-live" : "text-itv-muted"}`}>
                        {STATUS_TEXT[s.status]}
                      </span>
                    </div>
                    <p className="mt-0.5 text-[12px] text-itv-faint">
                      {s.items} video{s.items === 1 ? "" : "s"} · sent {new Date(s.created_at).toLocaleDateString()}
                    </p>
                    {s.review_note ? <p className="mt-1 text-[13px] text-itv-muted">{s.review_note}</p> : null}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>

        <aside className="h-fit border border-itv-border p-6">
          <p className="text-[13px] font-black">How it works</p>
          <ol className="mt-4 space-y-3">
            {[
              "Send in your finished videos (files or YouTube links)",
              "Our team reviews them, usually within a few days",
              "Approved content airs on Influence TV and plays on demand",
              "You earn 40% of the ad money it brings in",
            ].map((s, i) => (
              <li key={s} className="flex gap-3 text-[13px] text-itv-muted">
                <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full border border-itv-border font-mono text-[11px] font-black text-itv-text">{i + 1}</span>
                {s}
              </li>
            ))}
          </ol>
          <p className="mt-5 text-[12px] text-itv-faint">
            Want your own channel instead? <Link href="/partners/start" className="text-itv-accent">Start a channel</Link>
          </p>
        </aside>
      </div>
    </div>
  );
}
