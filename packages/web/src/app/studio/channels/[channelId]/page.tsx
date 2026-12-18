"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import useSWR from "swr";
import { swrFetcher } from "@/lib/api";
import { useAuth } from "@/hooks/useAuth";
import { Badge } from "@/components/ui/Badge";
import { Spinner } from "@/components/ui/Spinner";
import { Tabs } from "@/components/ui/Tabs";
import { ScheduleTab } from "@/components/channel-portal/ScheduleTab";
import { LibraryTab } from "@/components/channel-portal/LibraryTab";
import { ShowsTab } from "@/components/channel-portal/ShowsTab";
import { WhiteLabelTab } from "@/components/channel-portal/WhiteLabelTab";
import { PlaylistTab } from "@/components/channel-portal/PlaylistTab";
import { TeamTab } from "@/components/channel-portal/TeamTab";
import { AdSales } from "@/components/ads/AdSales";
import { SettingsTab } from "@/components/channel-portal/SettingsTab";
import { PlanTab } from "@/components/channel-portal/PlanTab";
import { SetupTab } from "@/components/channel-portal/SetupTab";
import { GivingTab } from "@/components/channel-portal/GivingTab";
import { LiveSellTab } from "@/components/channel-portal/LiveSellTab";
import {
  formatDateTime,
  type ChannelAccess,
  type PortalChannel,
} from "@/components/channel-portal/shared";

interface Overview {
  channel: PortalChannel;
  access: ChannelAccess;
  scheduledUntil: string | null;
  upcomingCount: number;
}

const TABS = [
  { value: "schedule", label: "Schedule" },
  { value: "library", label: "Library" },
  { value: "shows", label: "Shows" },
  { value: "ads", label: "Ads" },
  { value: "live-sell", label: "Go Live & Sell" },
  { value: "giving", label: "Giving" },
  { value: "team", label: "Team" },
  { value: "plan", label: "Plan & payouts" },
  { value: "whitelabel", label: "White-label" },
  { value: "settings", label: "Settings" },
];

/** Which help guide each tab opens. */
const TAB_HELP: Record<string, string> = {
  setup: "setup-channel", schedule: "on-air", playlist: "on-air", library: "upload", shows: "shows",
  ads: "ads", "live-sell": "live-sell", giving: "giving", team: "team", plan: "payouts",
  whitelabel: "setup-channel", settings: "setup-channel",
};

const DAY_MS = 24 * 3600_000;

export default function ChannelPortalPage() {
  const { channelId } = useParams<{ channelId: string }>();
  const { user } = useAuth();
  const [tab, setTab] = useState<string | null>(null);
  // Billing pages send the owner back to ?tab=plan.
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get("tab");
    if (t) setTab(t);
  }, []);
  const { data, error, isLoading, mutate } = useSWR<Overview>(
    channelId ? `/api/portal/channels/${channelId}` : null,
    swrFetcher,
    { shouldRetryOnError: false }
  );

  if (isLoading) {
    return (
      <div className="grid min-h-[50vh] place-items-center">
        <Spinner />
      </div>
    );
  }
  if (error || !data) {
    return (
      <div className="px-6 py-6">
        <p className="text-sm font-medium">You don\u2019t have access to this channel.</p>
        <Link href="/studio/channels" className="mt-2 inline-block text-sm text-itv-accent">
          Back to My Channels
        </Link>
      </div>
    );
  }

  const { channel, access, scheduledUntil, upcomingCount } = data;
  // A playlist channel loops a playlist instead of following a schedule.
  const isPlaylist = channel.mode === "playlist";
  const isLive = channel.mode === "live";
  // Channel Plus and network channels fill gaps with videos; Pro shows a card.
  const fillsGaps = Boolean(channel.is_network || channel.is_main || channel.plan === "plus");
  const noSchedule = TABS.filter((t) => t.value !== "schedule");
  const baseTabs = isPlaylist ? [{ value: "playlist", label: "Playlist" }, ...noSchedule] : isLive ? TABS : noSchedule;
  // A channel still being set up opens on its checklist; afterwards it sits at the end.
  const inSetup = channel.review_status && channel.review_status !== "approved";
  const tabs = inSetup
    ? [{ value: "setup", label: "Setup" }, ...baseTabs]
    : [...baseTabs, { value: "setup", label: "Setup" }];
  const active = tab && tabs.some((t) => t.value === tab) ? tab : tabs[0].value;
  const canManageTeam = access === "owner" || user?.role === "super_admin";
  const runsOutMs = scheduledUntil ? new Date(scheduledUntil).getTime() - Date.now() : 0;
  const runningLow = runsOutMs < DAY_MS;

  return (
    <div className="px-6 py-6">
      <Link href="/studio/channels" className="text-[12px] text-itv-muted hover:text-itv-text">
        ← My Channels
      </Link>
      <div className="mb-5 mt-2 flex flex-wrap items-center gap-3">
        <h1 className="text-[22px] font-black">{channel.name}</h1>
        {isPlaylist ? (
          <Badge tone="neutral">Playlist channel</Badge>
        ) : !isLive ? (
          <Badge tone="neutral">On-demand</Badge>
        ) : (
          <Badge tone={channel.status === "active" ? "live" : "neutral"} dot={channel.status === "active"}>
            {channel.status === "active" ? "On air" : channel.status}
          </Badge>
        )}
        {channel.requires_premium ? <Badge tone="gold">Premium</Badge> : null}
        <Link href={`/live/${channel.slug}`} className="text-[12px] text-itv-accent hover:underline">
          View channel
        </Link>
      </div>

      {!isLive ? null : (
      <>
      <div className="mb-5 grid grid-cols-2 gap-px bg-itv-border md:grid-cols-3">
        <div className="border border-itv-border bg-itv-surface p-4">
          <p className="text-[9px] font-extrabold uppercase tracking-[2px] text-itv-faint">
            Scheduled through
          </p>
          <p className={`mt-2 text-[15px] font-bold ${runningLow ? "text-itv-live" : ""}`}>
            {scheduledUntil ? formatDateTime(scheduledUntil) : "Nothing scheduled"}
          </p>
        </div>
        <div className="border border-itv-border bg-itv-surface p-4">
          <p className="text-[9px] font-extrabold uppercase tracking-[2px] text-itv-faint">
            Upcoming programs
          </p>
          <p className="mt-2 font-mono text-[22px] font-black tabular-nums">{upcomingCount}</p>
        </div>
        <div className="col-span-2 border border-itv-border bg-itv-surface p-4 md:col-span-1">
          <p className="text-[9px] font-extrabold uppercase tracking-[2px] text-itv-faint">
            Watching now
          </p>
          <p className="mt-2 font-mono text-[22px] font-black tabular-nums">
            {channel.viewer_count}
          </p>
        </div>
      </div>

      {runningLow ? (
        <p className="mb-5 border border-itv-live bg-itv-live-dim px-4 py-3 text-[13px]">
          {scheduledUntil
            ? `Your schedule runs out within 24 hours. After that the channel ${fillsGaps ? "plays filler" : "shows a “be right back” card"} until you add more.`
            : `Nothing is scheduled. The channel ${fillsGaps ? "plays filler" : "shows a “be right back” card"} until you add programs.`}
        </p>
      ) : null}
      </>
      )}

      <StatusBanner channel={channel} onPlan={() => setTab("plan")} />

      <Tabs items={tabs} value={active} onChange={setTab} className="mb-2" />
      <p className="mb-6 text-right text-[12px]">
        <Link href={`/studio/help#${TAB_HELP[active] ?? "setup-channel"}`} className="text-itv-muted hover:text-itv-accent">
          Need help with this? →
        </Link>
      </p>

      {active === "playlist" && <PlaylistTab channelId={channel.id} onChanged={() => void mutate()} />}
      {active === "schedule" && <ScheduleTab channelId={channel.id} onChanged={() => void mutate()} />}
      {active === "library" && <LibraryTab channelId={channel.id} />}
      {active === "shows" && <ShowsTab channelId={channel.id} />}
      {active === "ads" && (
        <>
          {!channel.is_network && channel.plan === "partner" ? (
            <p className="mb-4 border border-itv-border px-4 py-3 text-[13px] text-itv-muted">
              Selling your own sponsors comes with Channel Pro.{" "}
              <button className="font-bold text-itv-accent" onClick={() => setTab("plan")}>See plans</button>
            </p>
          ) : null}
          <AdSales channelId={channel.id} />
        </>
      )}
      {active === "live-sell" && <LiveSellTab channelId={channel.id} />}
      {active === "giving" && <GivingTab channelId={channel.id} canManage={canManageTeam} goTo={setTab} />}
      {active === "team" && <TeamTab channelId={channel.id} canManage={canManageTeam} />}
      {active === "setup" && (
        <SetupTab channelId={channel.id} canManage={canManageTeam} goTo={setTab} onChanged={() => void mutate()} />
      )}
      {active === "whitelabel" && <WhiteLabelTab channelId={channel.id} canManage={canManageTeam} />}
      {active === "plan" && <PlanTab channelId={channel.id} canManage={canManageTeam} onChanged={() => void mutate()} />}
      {active === "settings" && <SettingsTab channel={channel} onSaved={() => void mutate()} />}
    </div>
  );
}

const REASON: Record<string, string> = {
  non_payment: "the channel's plan hasn't been paid",
  content: "content on the channel breaks the network's content rules",
  terms: "the carriage agreement or content standards were broken",
  other: "an issue the network team needs to sort out with you",
};

function StatusBanner({
  channel,
  onPlan,
}: {
  channel: PortalChannel;
  onPlan: () => void;
}) {
  if (channel.suspended_at) {
    const unpaid = channel.suspension_reason === "non_payment";
    return (
      <div className="mb-5 border border-itv-live bg-itv-live-dim px-4 py-3 text-[13px]">
        <p className="font-bold">This channel is suspended</p>
        <p className="mt-1">
          It&rsquo;s off the air because {REASON[channel.suspension_reason ?? "other"]}. Viewers can&rsquo;t see it, its
          ads are paused, payouts are held, and the studio is read-only.
        </p>
        {channel.suspension_note ? <p className="mt-1 text-itv-muted">Note from the network: {channel.suspension_note}</p> : null}
        {unpaid ? (
          <button onClick={onPlan} className="mt-2 font-bold text-itv-accent">
            Pay your plan to come back on the air →
          </button>
        ) : (
          <p className="mt-1 text-itv-muted">To appeal, reply to the email the network sent you.</p>
        )}
      </div>
    );
  }
  if (channel.payment_failed_at) {
    return (
      <div className="mb-5 border border-itv-warn px-4 py-3 text-[13px]">
        Your last plan payment didn&rsquo;t go through. Please update your card within 7 days.{" "}
        <button onClick={onPlan} className="font-bold text-itv-accent">
          Update card →
        </button>
      </div>
    );
  }
  if (channel.review_status === "draft") {
    return (
      <div className="mb-5 border border-itv-border bg-itv-surface px-4 py-3 text-[13px]">
        Viewers can&rsquo;t see this channel yet. Finish setup and submit it for review.{" "}
        <Link href={`/studio/channels/${channel.id}/setup`} className="font-bold text-itv-accent">
          Continue setup →
        </Link>
      </div>
    );
  }
  if (channel.review_status === "submitted") {
    return (
      <div className="mb-5 border border-itv-border bg-itv-surface px-4 py-3 text-[13px]">
        Submitted for review. The network team will email you when it&rsquo;s approved.
      </div>
    );
  }
  return null;
}
