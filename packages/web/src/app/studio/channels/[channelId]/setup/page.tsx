"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import useSWR from "swr";
import { Check, ChevronLeft, ChevronRight } from "lucide-react";
import { api, apiPost, swrFetcher } from "@/lib/api";
import { money, type RateCard } from "@/lib/rateCard";
import { Button, buttonClasses } from "@/components/ui/Button";
import { Spinner } from "@/components/ui/Spinner";
import { useToast } from "@/components/ui/Toast";
import { ChannelArtField } from "@/components/channel-portal/ChannelArtField";
import { YouTubeImport } from "@/components/channel-portal/YouTubeImport";
import type { PortalChannel } from "@/components/channel-portal/shared";

type StepKey = "profile" | "content" | "plan" | "payouts" | "agreement" | "review";
interface Setup {
  reviewStatus: "draft" | "submitted" | "approved";
  agreementVersion: string;
  hasPayoutAccount: boolean;
  steps: { key: StepKey; done: boolean; required: boolean }[];
  readyToSubmit: boolean;
}
interface Overview { channel: PortalChannel; access: "owner" | "manager" | "staff" }

// The order the wizard walks through (the checklist's own order differs).
const ORDER: StepKey[] = ["profile", "content", "plan", "payouts", "agreement", "review"];
const TITLE: Record<StepKey, string> = {
  profile: "Your channel",
  content: "Your first video",
  plan: "Choose a plan",
  payouts: "Get paid",
  agreement: "Partner agreement",
  review: "Send it in",
};

const field = "w-full rounded-md border border-itv-border bg-itv-bg px-3 py-2.5 text-[15px]";
const lbl = "mb-1.5 block text-xs font-medium uppercase tracking-wide text-itv-muted";
const errText = (e: unknown) =>
  (e as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error?.message ?? "That didn’t work. Please try again.";

export default function SetupWizardPage() {
  const { channelId } = useParams<{ channelId: string }>();
  const { toast } = useToast();
  const ov = useSWR<Overview>(channelId ? `/api/portal/channels/${channelId}` : null, swrFetcher, { shouldRetryOnError: false });
  // Videos finish processing on their own; keep the checklist current.
  const st = useSWR<Setup>(channelId ? `/api/portal/channels/${channelId}/setup` : null, swrFetcher, { refreshInterval: 15_000 });
  const [step, setStep] = useState<StepKey | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  // Open on ?step= (coming back from Stripe), else on the first unfinished step.
  useEffect(() => {
    if (step || !st.data) return;
    const q = new URLSearchParams(window.location.search).get("step") as StepKey | null;
    if (q && ORDER.includes(q)) return setStep(q);
    const first = ORDER.find((k) => !st.data!.steps.find((s) => s.key === k)?.done);
    setStep(first ?? "review");
  }, [st.data, step]);

  if (ov.error) {
    return (
      <div className="px-6 py-10 text-[14px]">
        You don&rsquo;t have access to this channel. <Link href="/studio/channels" className="text-itv-accent">My Channels</Link>
      </div>
    );
  }
  if (!ov.data || !st.data || !step) return <div className="px-6 py-10"><Spinner /></div>;

  const { channel, access } = ov.data;
  const setup = st.data;
  const canManage = access !== "manager";
  const doneOf = (k: StepKey) => setup.steps.find((s) => s.key === k)?.done ?? false;
  const i = ORDER.indexOf(step);
  const refresh = async () => {
    await Promise.all([ov.mutate(), st.mutate()]);
  };

  const act = async (key: string, fn: () => Promise<unknown>, after?: () => void) => {
    setBusy(key);
    try {
      await fn();
      await refresh();
      after?.();
    } catch (e) {
      toast({ title: errText(e), variant: "error" });
    }
    setBusy(null);
  };
  const go = (k: StepKey) => {
    setStep(k);
    window.history.replaceState(null, "", `/studio/channels/${channelId}/setup?step=${k}`);
    window.scrollTo({ top: 0 });
  };
  const next = () => (i < ORDER.length - 1 ? go(ORDER[i + 1]) : null);
  const required = setup.steps.filter((s) => s.required && s.key !== "review");
  const doneCount = required.filter((s) => s.done).length;

  return (
    <div className="mx-auto max-w-5xl px-5 py-8">
      <Link href={`/studio/channels/${channelId}`} className="text-[12px] text-itv-muted hover:text-itv-text">← {channel.name} studio</Link>
      <div className="mt-2 flex flex-wrap items-end justify-between gap-3">
        <h1 className="font-display text-[28px] font-black leading-tight">Set up {channel.name}</h1>
        <p className="text-[13px] text-itv-muted">{doneCount} of {required.length} steps done</p>
      </div>
      <div className="mt-3 h-1 w-full bg-itv-surface2">
        <div className="h-1 bg-itv-accent transition-all" style={{ width: `${(doneCount / required.length) * 100}%` }} />
      </div>

      <div className="mt-8 grid gap-8 md:grid-cols-[220px_1fr]">
        <ol className="space-y-1">
          {ORDER.map((k, n) => {
            const d = k === "review" ? setup.reviewStatus !== "draft" : doneOf(k);
            return (
              <li key={k}>
                <button
                  onClick={() => go(k)}
                  aria-current={k === step ? "step" : undefined}
                  className={`flex w-full items-center gap-3 px-3 py-2 text-left text-[13px] ${k === step ? "bg-itv-surface2 font-bold text-itv-text" : "text-itv-muted hover:text-itv-text"}`}
                >
                  <span className={`grid h-6 w-6 shrink-0 place-items-center rounded-full border text-[11px] font-black ${d ? "border-itv-success bg-itv-success text-black" : "border-itv-border"}`}>
                    {d ? <Check size={13} /> : n + 1}
                  </span>
                  {TITLE[k]}
                  {k === "payouts" ? <span className="ml-auto text-[10px] uppercase tracking-wide text-itv-faint">optional</span> : null}
                </button>
              </li>
            );
          })}
        </ol>

        <section className="min-h-[360px] border border-itv-border bg-itv-surface p-6">
          <h2 className="text-[20px] font-black">{TITLE[step]}</h2>
          <div className="mt-4 text-[14px]">
            {step === "profile" ? (
              <ProfileStep channel={channel} onSaved={refresh} />
            ) : step === "content" ? (
              <ContentStep channelId={channelId} done={doneOf("content")} onChanged={refresh} />
            ) : step === "plan" ? (
              <PlanStep channelId={channelId} channel={channel} done={doneOf("plan")} canManage={canManage} busy={busy} act={act} onNext={next} />
            ) : step === "payouts" ? (
              <PayoutsStep channelId={channelId} done={doneOf("payouts")} hasAccount={setup.hasPayoutAccount} canManage={canManage} busy={busy} act={act} />
            ) : step === "agreement" ? (
              <AgreementStep channelId={channelId} version={setup.agreementVersion} done={doneOf("agreement")} canManage={canManage} busy={busy} act={act} onNext={next} />
            ) : (
              <ReviewStep channelId={channelId} channel={channel} setup={setup} canManage={canManage} busy={busy} act={act} go={go} />
            )}
          </div>
          {!canManage && step !== "review" && step !== "profile" && step !== "content" ? (
            <p className="mt-4 text-[12px] text-itv-faint">Only the channel&rsquo;s owner can do this step.</p>
          ) : null}
          <div className="mt-8 flex justify-between border-t border-itv-border pt-4">
            {i > 0 ? (
              <Button variant="ghost" size="sm" onClick={() => go(ORDER[i - 1])}><ChevronLeft size={14} /> Back</Button>
            ) : <span />}
            {step !== "review" ? (
              <Button size="sm" variant={doneOf(step) ? "primary" : "subtle"} onClick={next}>
                {doneOf(step) || step === "payouts" ? "Continue" : "Skip for now"} <ChevronRight size={14} />
              </Button>
            ) : null}
          </div>
        </section>
      </div>
    </div>
  );
}

type Act = (key: string, fn: () => Promise<unknown>, after?: () => void) => Promise<void>;

function ProfileStep({ channel, onSaved }: { channel: PortalChannel; onSaved: () => Promise<void> }) {
  const { toast } = useToast();
  const [name, setName] = useState(channel.name);
  const [genre, setGenre] = useState(channel.genre ?? "");
  const [description, setDescription] = useState(channel.description ?? "");
  const [busy, setBusy] = useState(false);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api.patch(`/api/portal/channels/${channel.id}`, { name: name.trim(), genre: genre.trim(), description: description.trim() });
      await onSaved();
      toast({ title: "Saved" });
    } catch (err) {
      toast({ title: errText(err), variant: "error" });
    }
    setBusy(false);
  };
  return (
    <div className="space-y-6">
      <p className="text-itv-muted">Viewers see this on your channel page, in the guide and in the TV apps. You need a description and a poster to finish this step.</p>
      <form onSubmit={save} className="space-y-3">
        <label className="block"><span className={lbl}>Channel name</span><input className={field} value={name} onChange={(e) => setName(e.target.value)} minLength={2} maxLength={80} required /></label>
        <label className="block"><span className={lbl}>Genre</span><input className={field} value={genre} onChange={(e) => setGenre(e.target.value)} maxLength={100} placeholder="Faith, Food, Business…" /></label>
        <label className="block"><span className={lbl}>Description</span><textarea className={`${field} min-h-[110px]`} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={2000} placeholder="What viewers will find on your channel" /></label>
        <Button type="submit" size="sm" variant="subtle" isLoading={busy}>Save</Button>
      </form>
      <div className="space-y-4">
        <ChannelArtField channelId={channel.id} kind="poster" label="Poster" spec="Tall, 2:3. Best at 1000 × 1500 px." where="Shown in the channel list and the TV apps." url={channel.artwork_url ?? null} onChanged={() => void onSaved()} />
        <ChannelArtField channelId={channel.id} kind="banner" label="Banner (optional)" spec="Wide, 16:9. Best at 1920 × 1080 px." where="Shown across the top of your channel page." url={channel.banner_url ?? null} onChanged={() => void onSaved()} />
      </div>
    </div>
  );
}

function ContentStep({ channelId, done, onChanged }: { channelId: string; done: boolean; onChanged: () => Promise<void> }) {
  const [yt, setYt] = useState(false);
  return (
    <div className="space-y-4">
      <p className="text-itv-muted">Upload a video or bring one in from YouTube. It counts once it has finished processing, usually a few minutes.</p>
      {done ? <p className="text-itv-success">You have a video ready to air.</p> : null}
      <div className="flex flex-wrap gap-2">
        <Link href={`/studio/upload?channel=${channelId}`} target="_blank" className={buttonClasses("primary", "sm")}>Upload a video</Link>
        <Button size="sm" variant="subtle" onClick={() => setYt(true)}>Import from YouTube</Button>
        <Link href={`/studio/channels/${channelId}?tab=library`} className={buttonClasses("ghost", "sm")}>See your library</Link>
      </div>
      <p className="text-[12px] text-itv-faint">The upload opens in a new tab; this page updates on its own when the video is ready.</p>
      <YouTubeImport channelId={channelId} open={yt} onOpenChange={setYt} onImported={() => void onChanged()} />
    </div>
  );
}

function PlanStep({ channelId, channel, done, canManage, busy, act, onNext }: {
  channelId: string; channel: PortalChannel; done: boolean; canManage: boolean; busy: string | null; act: Act; onNext: () => void;
}) {
  const { data: card } = useSWR<RateCard>("/api/billing/rate-card", swrFetcher);
  if (!card) return <Spinner />;
  return (
    <div className="space-y-4">
      <p className="text-itv-muted">Start free and upgrade any time from your studio.</p>
      <div className="grid gap-px bg-itv-border lg:grid-cols-3">
        {card.channelPlans.map((p) => {
          const current = channel.plan === p.id && (p.id !== "partner" || done);
          return (
            <div key={p.id} className={`flex flex-col border border-itv-border p-4 ${current ? "border-t-2 border-t-itv-accent bg-itv-surface2" : "bg-itv-bg"}`}>
              <p className="text-[12px] font-extrabold uppercase tracking-wide text-itv-faint">{p.name}</p>
              <p className="mt-1 font-mono text-[22px] font-black">{p.monthlyCents ? `${money(p.monthlyCents)}/mo` : "Free"}</p>
              <ul className="mt-2 flex-1 space-y-1 text-[12px] text-itv-muted">
                {p.features.map((f) => <li key={f}>· {f}</li>)}
              </ul>
              {current ? (
                <p className="mt-3 text-[12px] font-bold text-itv-success">Your plan</p>
              ) : canManage ? (
                p.id === "partner" ? (
                  <Button size="sm" variant="subtle" className="mt-3" isLoading={busy === "free"} onClick={() => void act("free", () => apiPost(`/api/portal/channels/${channelId}/setup/keep-free`), onNext)}>
                    Start on Partner
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    className="mt-3"
                    isLoading={busy === p.id}
                    onClick={() =>
                      void act(p.id, async () => {
                        const r = await apiPost<{ url: string }>(`/api/billing/channels/${channelId}/plan`, { plan: p.id, from: "setup" });
                        window.location.href = r.url;
                      })
                    }
                  >
                    Choose {p.name}
                  </Button>
                )
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function PayoutsStep({ channelId, done, hasAccount, canManage, busy, act }: {
  channelId: string; done: boolean; hasAccount: boolean; canManage: boolean; busy: string | null; act: Act;
}) {
  const [returned, setReturned] = useState<string | null>(null);
  useEffect(() => setReturned(new URLSearchParams(window.location.search).get("payouts")), []);
  return (
    <div className="space-y-4">
      <p className="text-itv-muted">
        We pay your share of ad money to your bank on the 1st of each month. Stripe collects your bank and tax details
        securely; we never see them. You can do this later, but you won&rsquo;t be paid until you do.
      </p>
      {done ? <p className="text-itv-success">Payouts are connected.</p> : returned === "done" ? <p className="text-itv-warn">Stripe is still checking your details. This can take a few minutes.</p> : null}
      {canManage ? (
        <Button
          size="sm"
          variant={done ? "ghost" : "primary"}
          isLoading={busy === "payouts"}
          onClick={() =>
            void act("payouts", async () => {
              const r = await apiPost<{ url: string }>(`/api/billing/channels/${channelId}/payouts/connect`, { from: "setup" });
              window.location.href = r.url;
            })
          }
        >
          {done ? "Open payout dashboard" : hasAccount ? "Finish payout setup" : "Connect payouts with Stripe"}
        </Button>
      ) : null}
    </div>
  );
}

function AgreementStep({ channelId, version, done, canManage, busy, act, onNext }: {
  channelId: string; version: string; done: boolean; canManage: boolean; busy: string | null; act: Act; onNext: () => void;
}) {
  const [agreed, setAgreed] = useState(false);
  return (
    <div className="space-y-4">
      <p className="text-itv-muted">
        The terms for your content, billing, ad money, payouts and suspension.{" "}
        <Link href="/partners/agreement" target="_blank" className="text-itv-accent">Read the Channel Partner Agreement</Link>
      </p>
      {done ? (
        <p className="text-itv-success">Accepted (version {version}).</p>
      ) : canManage ? (
        <>
          <label className="flex items-start gap-2 text-[13px]">
            <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} className="mt-1" />
            I&rsquo;ve read the Channel Partner Agreement (version {version}) and accept it for this channel.
          </label>
          <Button size="sm" disabled={!agreed} isLoading={busy === "agree"} onClick={() => void act("agree", () => apiPost(`/api/portal/channels/${channelId}/setup/agreement`, { version }), onNext)}>
            Accept agreement
          </Button>
        </>
      ) : null}
    </div>
  );
}

function ReviewStep({ channelId, channel, setup, canManage, busy, act, go }: {
  channelId: string; channel: PortalChannel; setup: Setup; canManage: boolean; busy: string | null; act: Act; go: (k: StepKey) => void;
}) {
  if (setup.reviewStatus === "approved") {
    return (
      <div className="space-y-3">
        <p className="text-itv-success">{channel.name} is approved and live.</p>
        <div className="flex gap-2">
          <Link href={`/live/${channel.slug}`} className={buttonClasses("primary", "sm")}>See your channel</Link>
          <Link href={`/studio/channels/${channelId}`} className={buttonClasses("ghost", "sm")}>Go to your studio</Link>
        </div>
      </div>
    );
  }
  if (setup.reviewStatus === "submitted") {
    return (
      <div className="space-y-3">
        <p>Thanks! Our team is reviewing {channel.name} and will email you, usually within two business days.</p>
        <p className="text-itv-muted">Meanwhile you can keep adding videos, build shows and set up your playlist.</p>
        <Link href={`/studio/channels/${channelId}`} className={buttonClasses("primary", "sm")}>Go to your studio</Link>
      </div>
    );
  }
  const missing = setup.steps.filter((s) => s.required && s.key !== "review" && !s.done);
  return (
    <div className="space-y-4">
      <p className="text-itv-muted">When everything is done, send {channel.name} to our team. Nobody sees it until it&rsquo;s approved.</p>
      {missing.length ? (
        <div>
          <p className="text-[13px] font-bold">Still to do</p>
          <ul className="mt-2 space-y-1">
            {missing.map((s) => (
              <li key={s.key}>
                <button onClick={() => go(s.key)} className="text-[13px] text-itv-accent hover:underline">{TITLE[s.key]} →</button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {canManage ? (
        <Button disabled={!setup.readyToSubmit} isLoading={busy === "submit"} onClick={() => void act("submit", () => apiPost(`/api/portal/channels/${channelId}/setup/submit`))}>
          Send for review
        </Button>
      ) : (
        <p className="text-[12px] text-itv-faint">The channel&rsquo;s owner sends it in.</p>
      )}
    </div>
  );
}
