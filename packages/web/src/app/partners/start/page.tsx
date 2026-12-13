"use client";
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { api } from "@/lib/api";
import { useAuth } from "@/hooks/useAuth";
import { Button, buttonClasses } from "@/components/ui/Button";
import { Spinner } from "@/components/ui/Spinner";

const field = "w-full rounded-md border border-itv-border bg-itv-bg px-3 py-2.5 text-[15px]";
const lbl = "mb-1.5 block text-xs font-medium uppercase tracking-wide text-itv-muted";
const NEXT = encodeURIComponent("/partners/start");

const STEPS = [
  "Your channel's profile and art",
  "Your first video (upload or import from YouTube)",
  "A plan: Partner is free",
  "Payouts, so we can pay your share of ad money (optional to start)",
  "The carriage agreement and content standards",
  "Send it in: our team reviews it, then it goes live",
];

export default function StartChannelPage() {
  const { user, isLoading } = useAuth();
  const router = useRouter();
  const [name, setName] = useState("");
  const [genre, setGenre] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; code?: string } | null>(null);

  const start = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api.post("/api/portal/channels/start", {
        name: name.trim(),
        ...(genre.trim() ? { genre: genre.trim() } : {}),
        ...(description.trim() ? { description: description.trim() } : {}),
      });
      router.push(`/studio/channels/${(r.data?.data as { id: string }).id}/setup`);
    } catch (err) {
      const e = (err as { response?: { data?: { error?: { message?: string; code?: string } } } })?.response?.data?.error;
      setError({ message: e?.message ?? "That didn’t work. Please try again.", code: e?.code });
      setBusy(false);
    }
  };

  return (
    <div className="bg-itv-bg px-5 py-12">
      <div className="mx-auto grid max-w-5xl gap-10 md:grid-cols-[1fr_380px]">
        <div>
          <p className="font-display text-[10px] font-extrabold uppercase tracking-[2px] text-itv-accent">Start your channel</p>
          <h1 className="mt-2 font-display text-[32px] font-black leading-tight tracking-[-0.5px]">Your channel on Influence TV</h1>
          <p className="mt-3 max-w-xl text-[15px] text-itv-muted">
            On the website, Fire TV, Roku and phones. Start free on the Partner plan and keep 40% of the ad money your channel
            earns; upgrade any time for live TV and a 50% share.
          </p>

          {isLoading ? (
            <Spinner />
          ) : !user ? (
            <div className="mt-8 border border-itv-border bg-itv-surface p-6">
              <p className="text-[15px] font-bold">First, an Influence TV account</p>
              <p className="mt-1 text-[13px] text-itv-muted">You&rsquo;ll be the channel&rsquo;s owner. You can add your team later.</p>
              <div className="mt-4 flex flex-wrap gap-2">
                <Link href={`/register?next=${NEXT}`} className={buttonClasses("primary", "md")}>Create an account</Link>
                <Link href={`/login?next=${NEXT}`} className={buttonClasses("ghost", "md")}>Sign in</Link>
              </div>
            </div>
          ) : (
            <form onSubmit={start} className="mt-8 space-y-4 border border-itv-border bg-itv-surface p-6">
              <label className="block">
                <span className={lbl}>Channel name</span>
                <input className={field} value={name} onChange={(e) => setName(e.target.value)} minLength={2} maxLength={80} required autoFocus placeholder="e.g. Faith & Family TV" />
              </label>
              <label className="block">
                <span className={lbl}>What it&rsquo;s about (optional)</span>
                <input className={field} value={genre} onChange={(e) => setGenre(e.target.value)} maxLength={100} placeholder="Faith, Food, Business, Music…" />
              </label>
              <label className="block">
                <span className={lbl}>Short description (optional)</span>
                <textarea className={`${field} min-h-[90px]`} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={2000} />
              </label>
              {error ? (
                <p className="text-[13px] text-itv-live">
                  {error.message}
                  {error.code === "TOO_MANY_CHANNELS" ? (
                    <>
                      {" "}
                      <Link href="/studio/channels" className="font-bold underline">Go to My Channels</Link>
                    </>
                  ) : null}
                </p>
              ) : null}
              <Button type="submit" isLoading={busy} disabled={name.trim().length < 2}>
                Start my channel
              </Button>
              <p className="text-[12px] text-itv-faint">Signed in as {user.email}. Nobody sees your channel until our team approves it.</p>
            </form>
          )}
        </div>

        <aside className="border border-itv-border p-6">
          <p className="text-[13px] font-black">What setup looks like</p>
          <ol className="mt-4 space-y-3">
            {STEPS.map((s, i) => (
              <li key={s} className="flex gap-3 text-[13px] text-itv-muted">
                <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full border border-itv-border font-mono text-[11px] font-black text-itv-text">{i + 1}</span>
                {s}
              </li>
            ))}
          </ol>
          <p className="mt-5 text-[12px] text-itv-faint">
            Want your own branded apps instead? <Link href="/partners#whitelabel" className="text-itv-accent">See white-label</Link>
          </p>
        </aside>
      </div>
    </div>
  );
}
