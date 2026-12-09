"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import useSWR from "swr";
import { CheckCircle2, Circle } from "lucide-react";
import { apiPost, swrFetcher } from "@/lib/api";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Spinner } from "@/components/ui/Spinner";

type StepKey = "profile" | "plan" | "payouts" | "agreement" | "content" | "review";
interface Setup {
  reviewStatus: "draft" | "submitted" | "approved";
  submittedAt: string | null;
  agreementVersion: string;
  hasPayoutAccount: boolean;
  steps: { key: StepKey; done: boolean; required: boolean }[];
  readyToSubmit: boolean;
}
interface Payouts {
  connected: boolean;
  payoutsEnabled: boolean;
  detailsSubmitted: boolean;
}

const TITLE: Record<StepKey, string> = {
  profile: "Channel profile",
  plan: "Choose a plan",
  payouts: "Connect payouts",
  agreement: "Channel partner agreement",
  content: "Add your first video",
  review: "Network review",
};

const errText = (e: unknown) =>
  (e as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error?.message ??
  "That didn’t work. Please try again.";

export function SetupTab({
  channelId,
  canManage,
  goTo,
  onChanged,
}: {
  channelId: string;
  canManage: boolean;
  goTo: (tab: string) => void;
  onChanged: () => void;
}) {
  const { data: setup, mutate } = useSWR<Setup>(`/api/portal/channels/${channelId}/setup`, swrFetcher);
  const { data: payouts } = useSWR<Payouts>(`/api/billing/channels/${channelId}/payouts`, swrFetcher, {
    shouldRetryOnError: false,
  });
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [agreed, setAgreed] = useState(false);
  const [returned, setReturned] = useState<string | null>(null);

  useEffect(() => {
    const p = new URLSearchParams(window.location.search).get("payouts");
    if (p) setReturned(p);
  }, []);

  if (!setup) return <Spinner />;

  async function act(key: string, path: string, body?: unknown, redirect = false) {
    setBusy(key);
    setError(null);
    try {
      const res = await apiPost<Setup & { url?: string }>(path, body);
      if (redirect && res.url) {
        window.location.href = res.url;
        return;
      }
      await mutate(res, { revalidate: true });
      onChanged();
    } catch (e) {
      setError(errText(e));
    }
    setBusy(null);
  }

  const doneCount = setup.steps.filter((s) => s.done).length;

  const body = (key: StepKey, done: boolean) => {
    switch (key) {
      case "profile":
        return (
          <>
            <p>Add a description and channel art so viewers know what you&rsquo;re about.</p>
            {!done ? (
              <Button size="sm" variant="subtle" className="mt-3" onClick={() => goTo("settings")}>
                Open Settings
              </Button>
            ) : null}
          </>
        );
      case "plan":
        return (
          <>
            <p>Partner is free. Channel Pro and Plus add live scheduling and a bigger share of ad money.</p>
            {!done && canManage ? (
              <div className="mt-3 flex flex-wrap gap-2">
                <Button size="sm" variant="subtle" onClick={() => goTo("plan")}>
                  Compare plans
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  isLoading={busy === "free"}
                  onClick={() => act("free", `/api/portal/channels/${channelId}/setup/keep-free`)}
                >
                  Stay on Partner (free)
                </Button>
              </div>
            ) : null}
          </>
        );
      case "payouts":
        return (
          <>
            <p>
              Connect a bank account through Stripe so we can pay you your share of ad money each month. Stripe
              asks for your bank and tax details; we never see them.
            </p>
            {returned === "done" && !payouts?.payoutsEnabled ? (
              <p className="mt-2 text-itv-warn">Stripe is still checking your details. This can take a few minutes.</p>
            ) : null}
            {canManage ? (
              <Button
                size="sm"
                variant={done ? "ghost" : "subtle"}
                className="mt-3"
                isLoading={busy === "payouts"}
                onClick={() => act("payouts", `/api/billing/channels/${channelId}/payouts/connect`, undefined, true)}
              >
                {payouts?.detailsSubmitted ? "Open payout dashboard" : setup.hasPayoutAccount ? "Finish payout setup" : "Connect payouts"}
              </Button>
            ) : null}
          </>
        );
      case "agreement":
        return (
          <>
            <p>
              The terms for content, billing, ad money, payouts and suspension.{" "}
              <Link href="/partners/agreement" target="_blank" className="text-itv-accent">
                Read the agreement
              </Link>
            </p>
            {!done && canManage ? (
              <div className="mt-3">
                <label className="flex items-start gap-2 text-[13px]">
                  <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} className="mt-1" />
                  I&rsquo;ve read the Channel Partner Agreement (version {setup.agreementVersion}) and accept it for this channel.
                </label>
                <Button
                  size="sm"
                  className="mt-3"
                  disabled={!agreed}
                  isLoading={busy === "agree"}
                  onClick={() =>
                    act("agree", `/api/portal/channels/${channelId}/setup/agreement`, { version: setup.agreementVersion })
                  }
                >
                  Accept agreement
                </Button>
              </div>
            ) : null}
          </>
        );
      case "content":
        return (
          <>
            <p>Upload a video or import from YouTube. It needs to finish processing before it counts.</p>
            {!done ? (
              <Button size="sm" variant="subtle" className="mt-3" onClick={() => goTo("library")}>
                Open Library
              </Button>
            ) : null}
          </>
        );
      case "review":
        return setup.reviewStatus === "approved" ? (
          <p>Your channel is approved and viewers can find it.</p>
        ) : setup.reviewStatus === "submitted" ? (
          <p>Submitted. The network team is reviewing your channel and will email you.</p>
        ) : (
          <>
            <p>When the steps above are done, send your channel to the network team for review.</p>
            {canManage ? (
              <Button
                size="sm"
                className="mt-3"
                disabled={!setup.readyToSubmit}
                isLoading={busy === "submit"}
                onClick={() => act("submit", `/api/portal/channels/${channelId}/setup/submit`)}
              >
                Submit for review
              </Button>
            ) : null}
          </>
        );
    }
  };

  return (
    <div className="max-w-3xl">
      {setup.reviewStatus === "draft" ? (
        <Link href={`/studio/channels/${channelId}/setup`} className="mb-4 inline-block bg-itv-accent px-4 py-2 text-[13px] font-extrabold text-itv-on-accent">
          Open the step-by-step setup →
        </Link>
      ) : null}
      <p className="mb-5 text-[13px] text-itv-muted">
        {doneCount} of {setup.steps.length} done
        {setup.reviewStatus !== "approved" ? " · your channel stays hidden from viewers until it’s approved" : ""}
      </p>
      <ol className="divide-y divide-itv-border border border-itv-border">
        {setup.steps.map((s, i) => (
          <li key={s.key} className="flex gap-4 bg-itv-surface p-5">
            {s.done ? (
              <CheckCircle2 size={22} className="mt-0.5 shrink-0 text-itv-success" />
            ) : (
              <Circle size={22} className="mt-0.5 shrink-0 text-itv-faint" />
            )}
            <div className="flex-1 text-[13px] text-itv-muted">
              <p className="mb-1 flex items-center gap-2 text-[15px] font-bold text-itv-text">
                {i + 1}. {TITLE[s.key]}
                {!s.required ? <Badge tone="neutral">Recommended</Badge> : null}
              </p>
              {body(s.key, s.done)}
            </div>
          </li>
        ))}
      </ol>
      {error ? <p className="mt-4 text-[13px] text-itv-live">{error}</p> : null}
      {!canManage ? (
        <p className="mt-4 text-[12px] text-itv-faint">Only the channel owner can accept the agreement, choose the plan or submit.</p>
      ) : null}
    </div>
  );
}
