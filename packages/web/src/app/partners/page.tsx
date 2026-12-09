"use client";
import { useState } from "react";
import Link from "next/link";
import useSWR from "swr";
import { Check } from "lucide-react";
import { apiPost, swrFetcher } from "@/lib/api";
import { money, type RateCard } from "@/lib/rateCard";
import { useAuth } from "@/hooks/useAuth";
import { Badge } from "@/components/ui/Badge";
import { Button, buttonClasses } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Modal } from "@/components/ui/Modal";
import { Spinner } from "@/components/ui/Spinner";

type Tier = "channel" | "embed" | "apps";
const TIER_TITLE: Record<Tier, string> = {
  channel: "Apply for a channel",
  embed: "Join the Embed waitlist",
  apps: "Join the Branded apps waitlist",
};

function Features({ items }: { items: string[] }) {
  return (
    <ul className="mt-4 flex flex-1 flex-col gap-2 text-[13px] text-itv-muted">
      {items.map((f) => (
        <li key={f} className="flex gap-2">
          <Check size={15} className="mt-0.5 shrink-0 text-itv-success" />
          {f}
        </li>
      ))}
    </ul>
  );
}

export default function PartnersPage() {
  const { data: card } = useSWR<RateCard>("/api/billing/rate-card", swrFetcher);
  const { user } = useAuth();
  const [tier, setTier] = useState<Tier | null>(null);

  if (!card) {
    return (
      <div className="grid min-h-[50vh] place-items-center">
        <Spinner />
      </div>
    );
  }

  return (
    <div className="bg-itv-bg px-5 py-12">
      <div className="mx-auto max-w-5xl">
        <p className="font-display text-[10px] font-extrabold uppercase tracking-[2px] text-itv-accent">Partners</p>
        <h1 className="mt-2 font-display text-[30px] font-black leading-tight tracking-[-0.5px]">
          Bring your channel to Influence TV
        </h1>
        <p className="mt-3 max-w-2xl text-[15px] text-itv-muted">
          Get on Fire TV, Roku, phones and the web as part of the network, or run your own branded streaming apps on our
          back end.
        </p>

        <h2 id="channels" className="mb-4 mt-10 scroll-mt-24 text-[18px] font-black">
          A channel on the network
        </h2>
        <div className="grid gap-px bg-itv-border md:grid-cols-3">
          {card.channelPlans.map((p, i) => (
            <div
              key={p.id}
              className={
                i === 1
                  ? "flex flex-col border border-itv-border border-t-2 border-t-itv-accent bg-itv-surface px-6 py-7"
                  : "flex flex-col border border-itv-border bg-itv-bg px-6 py-7"
              }
            >
              <p className="font-display text-[10px] font-extrabold uppercase tracking-[2px] text-itv-faint">{p.name}</p>
              <p className="mt-3 flex items-baseline gap-1">
                <span className="font-mono text-[34px] font-black tabular-nums">
                  {p.monthlyCents ? money(p.monthlyCents) : "Free"}
                </span>
                {p.monthlyCents ? <span className="text-[11px] text-itv-faint">/mo</span> : null}
              </p>
              <Features items={p.features} />
            </div>
          ))}
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Link href="/partners/start" className={buttonClasses("primary", "md")}>Start your channel</Link>
          <span className="text-[12px] text-itv-muted">Free to start. Set it up in about 15 minutes; we review it before it goes public.</span>
          {user ? (
            <Link href="/studio/channels" className="text-[13px] font-bold text-itv-accent">
              Already have a channel? Choose your plan in its studio →
            </Link>
          ) : null}
        </div>

        <h2 id="whitelabel" className="mb-1 mt-14 scroll-mt-24 text-[18px] font-black">
          Your own streaming apps, on our back end
        </h2>
        <p className="mb-4 max-w-2xl text-[13px] text-itv-muted">
          Both start with your channel on Influence TV. Turn them on from the White-label tab in your channel&rsquo;s studio.
        </p>
        <div className="grid gap-px bg-itv-border md:grid-cols-2">
          {(["embed", "apps"] as const).map((k) => {
            const w = card.whitelabel[k];
            return (
              <div key={k} className="flex flex-col border border-itv-border bg-itv-bg px-6 py-7">
                <p className="font-display text-[10px] font-extrabold uppercase tracking-[2px] text-itv-faint">{w.name}</p>
                <p className="mt-3 flex items-baseline gap-1">
                  <span className="font-mono text-[34px] font-black tabular-nums">{money(w.monthlyCents)}</span>
                  <span className="text-[11px] text-itv-faint">/mo</span>
                </p>
                {w.setupCents ? (
                  <p className="text-[12px] text-itv-faint">plus {money(w.setupCents)} one-time setup</p>
                ) : null}
                <Features items={w.features} />
                <Link href={user ? "/studio/channels" : "/partners/start"} className={`${buttonClasses("primary", "md")} mt-6 w-full justify-center`}>
                  {user ? `Get ${w.name} in your studio` : "Start your channel"}
                </Link>
                <button type="button" onClick={() => setTier(k)} className="mt-2 text-[12px] text-itv-muted hover:text-itv-text">
                  Questions first? Talk to us
                </button>
              </div>
            );
          })}
        </div>
        <p className="mt-3 text-[12px] text-itv-faint">
          You keep 100% of ads you sell. If the network sells ads into your apps, we keep{" "}
          {card.whitelabel.networkAdCutPercent}%.
        </p>
      </div>

      <RequestModal tier={tier} onClose={() => setTier(null)} />
    </div>
  );
}

function RequestModal({ tier, onClose }: { tier: Tier | null; onClose: () => void }) {
  const [f, setF] = useState({ name: "", email: "", organization: "", website: "", message: "" });
  const [state, setState] = useState<"idle" | "busy" | "sent" | "error">("idle");
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setState("busy");
    try {
      const body: Record<string, string> = { tier: tier!, name: f.name, email: f.email };
      for (const k of ["organization", "website", "message"] as const) if (f[k]) body[k] = f[k];
      await apiPost("/api/billing/whitelabel-requests", body);
      setState("sent");
    } catch {
      setState("error");
    }
  }

  const close = () => {
    onClose();
    setState("idle");
  };

  return (
    <Modal open={tier !== null} onOpenChange={(o) => (o ? null : close())} title={tier ? TIER_TITLE[tier] : ""}>
      {state === "sent" ? (
        <div>
          <p className="text-[14px]">Thanks. We&rsquo;ll be in touch soon.</p>
          <Button className="mt-4" onClick={close}>
            Done
          </Button>
        </div>
      ) : (
        <form onSubmit={submit} className="flex flex-col gap-3">
          <Input label="Your name" required value={f.name} onChange={set("name")} />
          <Input label="Email" type="email" required value={f.email} onChange={set("email")} />
          <Input
            label={tier === "channel" ? "Channel or show name" : "Organization"}
            value={f.organization}
            onChange={set("organization")}
          />
          <Input label="Website or YouTube link" value={f.website} onChange={set("website")} />
          <label className="block">
            <span className="mb-1.5 block text-xs font-medium uppercase tracking-wide text-itv-muted">Tell us about it</span>
            <textarea
              value={f.message}
              onChange={set("message")}
              rows={4}
              maxLength={2000}
              className="w-full rounded-md border border-itv-border bg-itv-bg px-3 py-2 text-[14px]"
            />
          </label>
          {state === "error" ? <p className="text-[13px] text-itv-live">That didn&rsquo;t go through. Please try again.</p> : null}
          <Button type="submit" isLoading={state === "busy"}>
            Send
          </Button>
        </form>
      )}
    </Modal>
  );
}
