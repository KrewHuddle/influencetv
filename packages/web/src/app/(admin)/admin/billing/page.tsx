"use client";
import { useState } from "react";
import useSWR from "swr";
import { ExternalLink } from "lucide-react";
import { api, swrFetcher } from "@/lib/api";
import { money } from "@/lib/rateCard";
import { useAuth } from "@/hooks/useAuth";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { Tabs } from "@/components/ui/Tabs";
import { useToast } from "@/components/ui/Toast";

type AccountType = "channel" | "advertiser" | "viewer";
interface Account {
  type: AccountType; id: string; name: string; email: string | null; stripeCustomerId: string | null;
  plan: string | null; planStatus: string | null; compPlan: string | null; compUntil: string | null; compNote: string | null;
  paymentFailedAt: string | null; suspendedAt: string | null; monthlyCents: number; openInvoiceCents: number;
}
interface Invoice {
  id: string; number: string | null; status: string | null; description: string | null; totalCents: number;
  amountDueCents: number; amountPaidCents: number; attemptCount: number; nextAttempt: string | null;
  dueDate: string | null; created: string | null; hostedUrl: string | null; canRetry: boolean;
}
interface Payment {
  id: string; description: string | null; amountCents: number; refundedCents: number; status: string; paid: boolean;
  refunded: boolean; disputed: boolean; failureMessage: string | null; card: string | null; created: string | null; receiptUrl: string | null;
}
interface Sub {
  id: string; status: string; item: string; amountCents: number; interval: string | null;
  currentPeriodEnd: string | null; cancelAtPeriodEnd: boolean; canceledAt: string | null;
}
interface Detail {
  account: Account;
  stripe: null | {
    customerId: string; missing: boolean; creditCents: number; owedBalanceCents: number; dashboardUrl: string;
    invoices: Invoice[]; payments: Payment[]; subscriptions: Sub[];
  };
  adInvoices?: { id: string; description: string; amount_cents: number; amount_refunded_cents: number; status: string; sent_at: string; channel_name: string | null; shares_paid_out_at: string | null }[];
  sponsorships?: { id: string; title: string; amount_cents: number; billing: string; is_active: boolean; end_date: string | null }[];
  orders?: { id: string; order_number: string; status: string; subtotal_cents: number | null; created_at: string }[];
}
interface Failed {
  invoices: {
    invoiceId: string; number: string | null; amountDueCents: number; attemptCount: number; nextAttempt: string | null;
    dueDate: string | null; reason: string | null; hostedUrl: string | null; customerName: string | null;
    account: { type: AccountType; id: string; name: string } | null;
  }[];
  channels: { channelId: string; name: string; plan: string; failedAt: string; actionOn: string }[];
  graceDays: number;
}
interface Activity {
  id: string; action: string; target_type: AccountType; target_id: string; created_at: string;
  admin_name: string | null; account_name: string | null; new_values: Record<string, unknown> | null;
}

const TYPE_LABEL: Record<AccountType, string> = { channel: "Channel", advertiser: "Advertiser", viewer: "Viewer" };
const PLAN_LABEL: Record<string, string> = { partner: "Partner", pro: "Channel Pro", plus: "Channel Plus", free: "Free", premium: "Premium", ultra: "Ultra" };
const ACTION_LABEL: Record<string, string> = {
  "billing.refund": "Refunded", "billing.credit": "Added credit", "billing.comp": "Comped",
  "billing.end_comp": "Ended comp", "billing.cancel_subscription": "Cancelled subscription", "billing.retry_invoice": "Retried payment",
};
const day = (d: string | null) => (d ? new Date(d).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "—");
const errMsg = (e: unknown) =>
  (e as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error?.message ?? "That didn’t work.";
const dollarsToCents = (v: string) => Math.round(parseFloat(v.replace(/[$,\s]/g, "")) * 100);
const field = "w-full rounded-md border border-itv-border bg-itv-bg px-3 py-2 text-[14px]";
const lbl = "mb-1.5 block text-xs font-medium uppercase tracking-wide text-itv-muted";

export default function AdminBillingPage() {
  const [tab, setTab] = useState("accounts");
  const [open, setOpen] = useState<{ type: AccountType; id: string } | null>(null);
  const { data: failed } = useSWR<Failed>("/api/billing/admin/hub/failed", swrFetcher, { shouldRetryOnError: false });
  const failedCount = (failed?.invoices.length ?? 0) + (failed?.channels.length ?? 0);

  return (
    <div className="px-6 py-6">
      <h1 className="text-[22px] font-black">Billing</h1>
      <p className="mb-5 mt-1 max-w-3xl text-[13px] text-itv-muted">
        Every account that pays Influence TV: channels, advertisers and viewers. Open one to see its invoices and payments, refund,
        add credit, cancel a subscription, retry a failed payment, or give a channel a paid plan for free.
      </p>
      <Tabs
        className="mb-5"
        value={tab}
        onChange={setTab}
        items={[
          { value: "accounts", label: "Accounts" },
          { value: "failed", label: failedCount ? `Failed payments (${failedCount})` : "Failed payments" },
          { value: "activity", label: "Activity" },
        ]}
      />
      {tab === "accounts" ? <AccountsTab onOpen={setOpen} /> : null}
      {tab === "failed" ? <FailedTab data={failed} onOpen={setOpen} /> : null}
      {tab === "activity" ? <ActivityTab onOpen={setOpen} /> : null}
      <AccountModal target={open} onClose={() => setOpen(null)} />
    </div>
  );
}

function AccountsTab({ onOpen }: { onOpen: (a: { type: AccountType; id: string }) => void }) {
  const [type, setType] = useState<"" | AccountType>("");
  const [q, setQ] = useState("");
  const [search, setSearch] = useState("");
  const key = `/api/billing/admin/hub/accounts?type=${type}&q=${encodeURIComponent(search)}`;
  const { data } = useSWR<Account[]>(key, swrFetcher, { shouldRetryOnError: false });

  return (
    <div>
      <form
        className="mb-4 flex flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setSearch(q);
        }}
      >
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, email or Stripe customer" className={`${field} max-w-sm`} />
        <Button size="sm" type="submit">Search</Button>
        <div className="ml-2 flex gap-1">
          {(["", "channel", "advertiser", "viewer"] as const).map((t) => (
            <button
              key={t || "all"}
              type="button"
              onClick={() => setType(t)}
              className={`rounded-full border px-3 py-1 text-[12px] ${type === t ? "border-itv-accent text-itv-text" : "border-itv-border text-itv-muted"}`}
            >
              {t ? `${TYPE_LABEL[t]}s` : "All"}
            </button>
          ))}
        </div>
      </form>
      {!data ? (
        <p className="text-[13px] text-itv-faint">Loading…</p>
      ) : data.length === 0 ? (
        <p className="text-[13px] text-itv-faint">No accounts match.</p>
      ) : (
        <div className="divide-y divide-itv-border border border-itv-border">
          {data.map((a) => (
            <button
              key={`${a.type}-${a.id}`}
              onClick={() => onOpen({ type: a.type, id: a.id })}
              className="flex w-full flex-wrap items-center gap-3 bg-itv-surface p-4 text-left hover:bg-itv-surface2"
            >
              <div className="min-w-[220px] flex-1">
                <p className="text-[14px] font-bold">{a.name}</p>
                <p className="text-[12px] text-itv-muted">
                  {TYPE_LABEL[a.type]}
                  {a.email ? ` · ${a.email}` : ""}
                </p>
              </div>
              <AccountBadges a={a} />
              <span className="min-w-[90px] text-right font-mono text-[14px] font-black">
                {a.monthlyCents ? `${money(a.monthlyCents)}/mo` : ""}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function AccountBadges({ a }: { a: Account }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {a.type === "channel" && a.plan ? (
        <Badge tone={a.plan === "partner" ? "neutral" : "accent"}>{PLAN_LABEL[a.plan] ?? a.plan}</Badge>
      ) : null}
      {a.compPlan ? <Badge tone="gold">Comped{a.compUntil ? ` to ${day(a.compUntil)}` : ""}</Badge> : null}
      {a.paymentFailedAt ? <Badge tone="live">Payment failed</Badge> : null}
      {a.openInvoiceCents ? <Badge tone="warn">{money(a.openInvoiceCents)} unpaid</Badge> : null}
      {a.suspendedAt ? <Badge tone="live">Suspended</Badge> : null}
      {!a.stripeCustomerId && a.type !== "channel" ? <Badge tone="neutral">No payments yet</Badge> : null}
    </div>
  );
}

function FailedTab({ data, onOpen }: { data: Failed | undefined; onOpen: (a: { type: AccountType; id: string }) => void }) {
  if (!data) return <p className="text-[13px] text-itv-faint">Loading…</p>;
  if (!data.invoices.length && !data.channels.length) return <p className="text-[13px] text-itv-faint">Every payment has gone through.</p>;
  return (
    <div className="space-y-8">
      {data.channels.length ? (
        <div>
          <h2 className="mb-1 text-[16px] font-black">Channels in their grace period</h2>
          <p className="mb-3 text-[12px] text-itv-muted">
            Their plan payment failed. After {data.graceDays} days the non-payment rule (set on the Channels page) is applied.
          </p>
          <div className="divide-y divide-itv-border border border-itv-border">
            {data.channels.map((c) => (
              <button key={c.channelId} onClick={() => onOpen({ type: "channel", id: c.channelId })} className="flex w-full flex-wrap items-center gap-4 bg-itv-surface p-4 text-left text-[13px] hover:bg-itv-surface2">
                <span className="min-w-[200px] flex-1 font-bold">{c.name}</span>
                <span className="text-itv-muted">{PLAN_LABEL[c.plan] ?? c.plan} · failed {day(c.failedAt)}</span>
                <Badge tone="live">Action on {day(c.actionOn)}</Badge>
              </button>
            ))}
          </div>
        </div>
      ) : null}
      {data.invoices.length ? (
        <div>
          <h2 className="mb-3 text-[16px] font-black">Unpaid invoices</h2>
          <div className="divide-y divide-itv-border border border-itv-border">
            {data.invoices.map((i) => (
              <div key={i.invoiceId} className="flex flex-wrap items-center gap-4 bg-itv-surface p-4 text-[13px]">
                <div className="min-w-[220px] flex-1">
                  <p className="font-bold">{i.account?.name ?? i.customerName ?? "Unknown customer"}</p>
                  <p className="text-[12px] text-itv-muted">
                    {i.number ?? i.invoiceId} · tried {i.attemptCount}×{i.nextAttempt ? ` · next try ${day(i.nextAttempt)}` : ""}
                    {i.reason ? ` · ${i.reason}` : ""}
                  </p>
                </div>
                <span className="font-mono font-black">{money(i.amountDueCents)}</span>
                {i.account ? (
                  <Button size="sm" variant="subtle" onClick={() => onOpen({ type: i.account!.type, id: i.account!.id })}>Open</Button>
                ) : i.hostedUrl ? (
                  <a href={i.hostedUrl} target="_blank" rel="noreferrer" className="text-[12px] text-itv-accent">Invoice</a>
                ) : null}
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function ActivityTab({ onOpen }: { onOpen: (a: { type: AccountType; id: string }) => void }) {
  const { data } = useSWR<Activity[]>("/api/billing/admin/hub/activity", swrFetcher, { shouldRetryOnError: false });
  if (!data) return <p className="text-[13px] text-itv-faint">Loading…</p>;
  if (!data.length) return <p className="text-[13px] text-itv-faint">Nothing has been done here yet.</p>;
  return (
    <div className="divide-y divide-itv-border border border-itv-border">
      {data.map((a) => {
        const v = a.new_values ?? {};
        const amount = typeof v.amountCents === "number" ? ` ${money(v.amountCents)}` : "";
        const extra = a.action === "billing.comp" ? ` ${PLAN_LABEL[String(v.plan)] ?? ""}${v.until ? ` until ${day(String(v.until))}` : ""}` : "";
        return (
          <button key={a.id} onClick={() => onOpen({ type: a.target_type, id: a.target_id })} className="flex w-full flex-wrap items-center gap-4 bg-itv-surface p-4 text-left text-[13px] hover:bg-itv-surface2">
            <span className="min-w-[200px] flex-1">
              <strong>{ACTION_LABEL[a.action] ?? a.action}{amount}{extra}</strong> · {a.account_name ?? "account"}
              {typeof v.note === "string" && v.note ? <span className="block text-[12px] text-itv-muted">“{v.note}”</span> : null}
            </span>
            <span className="text-itv-muted">{a.admin_name ?? "Admin"} · {day(a.created_at)}</span>
          </button>
        );
      })}
    </div>
  );
}

type Action =
  | { kind: "refund"; payment: Payment }
  | { kind: "credit" }
  | { kind: "comp" }
  | { kind: "cancel"; sub: Sub };

function AccountModal({ target, onClose }: { target: { type: AccountType; id: string } | null; onClose: () => void }) {
  const { user } = useAuth();
  const isSuper = user?.role === "super_admin";
  const { toast } = useToast();
  const key = target ? `/api/billing/admin/hub/accounts/${target.type}/${target.id}` : null;
  const { data, mutate, error } = useSWR<Detail>(key, swrFetcher, { shouldRetryOnError: false });
  const [action, setAction] = useState<Action | null>(null);
  const [busy, setBusy] = useState(false);
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [reason, setReason] = useState("requested_by_customer");
  const [plan, setPlan] = useState<"pro" | "plus">("pro");
  const [until, setUntil] = useState("");
  const [atEnd, setAtEnd] = useState(true);

  const close = () => {
    setAction(null);
    onClose();
  };
  const start = (a: Action) => {
    setAmount(a.kind === "refund" ? ((a.payment.amountCents - a.payment.refundedCents) / 100).toFixed(2) : "");
    setNote("");
    setReason("requested_by_customer");
    setUntil("");
    setAtEnd(true);
    setAction(a);
  };
  const base = target ? `/api/billing/admin/hub/accounts/${target.type}/${target.id}` : "";
  const run = async (fn: () => Promise<{ data?: { data?: unknown } }>, done: (d: unknown) => string) => {
    setBusy(true);
    try {
      const r = await fn();
      toast({ title: done(r.data?.data) });
      setAction(null);
      void mutate();
    } catch (e) {
      toast({ title: errMsg(e), variant: "error" });
    }
    setBusy(false);
  };

  const a = data?.account;
  const s = data?.stripe;

  return (
    <Modal open={!!target} onOpenChange={(o) => (o ? null : close())} title={a?.name ?? "Account"} className="max-w-3xl">
      {error ? <p className="text-[13px] text-itv-live">{errMsg(error)}</p> : !data || !a ? <p className="text-[13px] text-itv-faint">Loading…</p> : (
        <div className="space-y-6 text-[13px]">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-itv-muted">{TYPE_LABEL[a.type]}{a.email ? ` · ${a.email}` : ""}</span>
            <AccountBadges a={a} />
          </div>
          {a.compPlan ? (
            <p className="border border-itv-gold-border px-3 py-2">
              On {PLAN_LABEL[a.compPlan]} for free{a.compUntil ? ` until ${day(a.compUntil)}` : " until ended"}
              {a.compNote ? ` · “${a.compNote}”` : ""}
            </p>
          ) : null}

          {isSuper ? (
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="subtle" onClick={() => start({ kind: "credit" })}>Add credit</Button>
              {a.type === "channel" ? (
                a.compPlan ? (
                  <Button size="sm" variant="subtle" isLoading={busy} onClick={() => void run(() => api.delete(`${base}/comp`), () => "Comp ended")}>End comp</Button>
                ) : (
                  <Button size="sm" variant="subtle" onClick={() => start({ kind: "comp" })}>Comp a plan</Button>
                )
              ) : null}
              {s ? (
                <a href={s.dashboardUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 px-2 text-[12px] text-itv-accent">
                  Open in Stripe <ExternalLink size={12} />
                </a>
              ) : null}
            </div>
          ) : (
            <p className="text-[12px] text-itv-faint">Only super admins can refund, credit or comp.</p>
          )}

          {action ? (
            <div className="space-y-3 border border-itv-accent-border p-4">
              {action.kind === "refund" ? (
                <>
                  <p className="font-bold">Refund {action.payment.description ?? "payment"} ({money(action.payment.amountCents)})</p>
                  <label className="block"><span className={lbl}>Amount ($)</span><input className={field} value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" /></label>
                  <label className="block">
                    <span className={lbl}>Reason</span>
                    <select className={field} value={reason} onChange={(e) => setReason(e.target.value)}>
                      <option value="requested_by_customer">They asked for it</option>
                      <option value="duplicate">Charged twice</option>
                      <option value="fraudulent">Fraud</option>
                    </select>
                  </label>
                  {a.type === "advertiser" ? (
                    <p className="text-[12px] text-itv-muted">
                      If this paid an ad invoice, the channels&rsquo; share shrinks to match. A share already paid out is taken back from the channel.
                    </p>
                  ) : null}
                </>
              ) : action.kind === "credit" ? (
                <>
                  <p className="font-bold">Add account credit</p>
                  <p className="text-[12px] text-itv-muted">Stripe takes it off their next invoices (plans, sponsorships and ad invoices) before charging the card.</p>
                  <label className="block"><span className={lbl}>Amount ($)</span><input className={field} value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" placeholder="50.00" /></label>
                </>
              ) : action.kind === "comp" ? (
                <>
                  <p className="font-bold">Give {a.name} a paid plan for free</p>
                  <p className="text-[12px] text-itv-muted">No card and no bill. They get the plan and its 50% ad share. It goes back to Partner when the comp ends.</p>
                  <label className="block">
                    <span className={lbl}>Plan</span>
                    <select className={field} value={plan} onChange={(e) => setPlan(e.target.value as "pro" | "plus")}>
                      <option value="pro">Channel Pro</option>
                      <option value="plus">Channel Plus</option>
                    </select>
                  </label>
                  <label className="block"><span className={lbl}>Until (leave blank for no end)</span><input type="date" className={field} value={until} onChange={(e) => setUntil(e.target.value)} /></label>
                </>
              ) : (
                <>
                  <p className="font-bold">Cancel {action.sub.item}</p>
                  <label className="flex items-center gap-2"><input type="radio" checked={atEnd} onChange={() => setAtEnd(true)} /> At the end of the paid period ({day(action.sub.currentPeriodEnd)})</label>
                  <label className="flex items-center gap-2"><input type="radio" checked={!atEnd} onChange={() => setAtEnd(false)} /> Right now (no refund is made; refund a payment separately)</label>
                </>
              )}
              <label className="block"><span className={lbl}>Note (for the activity log)</span><input className={field} value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} /></label>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  isLoading={busy}
                  variant={action.kind === "refund" || action.kind === "cancel" ? "live" : "primary"}
                  onClick={() => {
                    const n = note.trim() || undefined;
                    if (action.kind === "refund") {
                      const c = dollarsToCents(amount);
                      if (!c || c < 1) return toast({ title: "Enter an amount", variant: "error" });
                      void run(
                        () => api.post(`${base}/refund`, { chargeId: action.payment.id, amountCents: c, reason, note: n }),
                        (d) => {
                          const r = d as { amountCents: number; reversals?: { ok: boolean }[] };
                          const bad = (r.reversals ?? []).filter((x) => !x.ok).length;
                          return `Refunded ${money(r.amountCents)}${bad ? ` · ${bad} channel share couldn’t be taken back, see Stripe` : ""}`;
                        }
                      );
                    } else if (action.kind === "credit") {
                      const c = dollarsToCents(amount);
                      if (!c || c < 100) return toast({ title: "Credit at least $1", variant: "error" });
                      void run(() => api.post(`${base}/credit`, { amountCents: c, note: n }), () => `Added ${money(c)} credit`);
                    } else if (action.kind === "comp") {
                      void run(() => api.post(`${base}/comp`, { plan, until: until || null, note: n }), () => `Comped ${PLAN_LABEL[plan]}`);
                    } else {
                      void run(
                        () => api.post(`${base}/subscriptions/${action.sub.id}/cancel`, { atPeriodEnd: atEnd, note: n }),
                        () => (atEnd ? "Will cancel at the end of the period" : "Cancelled")
                      );
                    }
                  }}
                >
                  {action.kind === "refund" ? "Refund" : action.kind === "credit" ? "Add credit" : action.kind === "comp" ? "Comp plan" : "Cancel subscription"}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setAction(null)}>Back</Button>
              </div>
            </div>
          ) : null}

          {!s ? (
            <p className="text-itv-faint">No Stripe billing yet{a.type === "channel" ? " (they’re on the free plan)." : "."}</p>
          ) : (
            <>
              {s.missing ? <p className="text-itv-live">This Stripe customer no longer exists.</p> : null}
              {s.creditCents ? <p>Account credit: <strong>{money(s.creditCents)}</strong></p> : null}
              {s.owedBalanceCents ? <p>Balance owed: <strong>{money(s.owedBalanceCents)}</strong></p> : null}

              <Section title="Subscriptions" empty="No subscriptions." items={s.subscriptions}>
                {(x: Sub) => (
                  <Row key={x.id}>
                    <span className="flex-1 font-bold">{x.item}</span>
                    <span className="text-itv-muted">
                      {money(x.amountCents)}{x.interval ? `/${x.interval === "month" ? "mo" : x.interval}` : ""} ·{" "}
                      {x.status === "canceled" ? `cancelled ${day(x.canceledAt)}` : x.cancelAtPeriodEnd ? `ends ${day(x.currentPeriodEnd)}` : `${x.status.replace("_", " ")} · renews ${day(x.currentPeriodEnd)}`}
                    </span>
                    {isSuper && x.status !== "canceled" ? <Button size="sm" variant="ghost" onClick={() => start({ kind: "cancel", sub: x })}>Cancel</Button> : null}
                  </Row>
                )}
              </Section>

              <Section title="Payments" empty="No payments." items={s.payments}>
                {(p: Payment) => (
                  <Row key={p.id}>
                    <span className="flex-1">
                      <strong>{p.description ?? "Payment"}</strong>
                      <span className="block text-[12px] text-itv-muted">
                        {day(p.created)}{p.card ? ` · ${p.card}` : ""}{p.failureMessage ? ` · ${p.failureMessage}` : ""}
                      </span>
                    </span>
                    <span className="font-mono font-black">{money(p.amountCents)}</span>
                    {p.disputed ? <Badge tone="live">Disputed</Badge> : null}
                    {!p.paid ? <Badge tone="live">Failed</Badge> : p.refunded ? <Badge tone="neutral">Refunded</Badge> : p.refundedCents ? <Badge tone="warn">{money(p.refundedCents)} refunded</Badge> : null}
                    {p.receiptUrl ? <a href={p.receiptUrl} target="_blank" rel="noreferrer" className="text-[12px] text-itv-accent">Receipt</a> : null}
                    {isSuper && p.paid && !p.refunded ? <Button size="sm" variant="ghost" onClick={() => start({ kind: "refund", payment: p })}>Refund</Button> : null}
                  </Row>
                )}
              </Section>

              <Section title="Invoices" empty="No invoices." items={s.invoices}>
                {(i: Invoice) => (
                  <Row key={i.id}>
                    <span className="flex-1">
                      <strong>{i.description ?? i.number ?? "Invoice"}</strong>
                      <span className="block text-[12px] text-itv-muted">
                        {i.number ? `${i.number} · ` : ""}{day(i.created)}
                        {i.status === "open" && i.attemptCount ? ` · tried ${i.attemptCount}×` : ""}
                      </span>
                    </span>
                    <span className="font-mono font-black">{money(i.totalCents)}</span>
                    <Badge tone={i.status === "paid" ? "success" : i.status === "open" ? "warn" : "neutral"}>{i.status ?? "draft"}</Badge>
                    {i.hostedUrl ? <a href={i.hostedUrl} target="_blank" rel="noreferrer" className="text-[12px] text-itv-accent">View</a> : null}
                    {isSuper && i.canRetry ? (
                      <Button size="sm" variant="ghost" isLoading={busy} onClick={() => void run(() => api.post(`${base}/invoices/${i.id}/retry`), (d) => ((d as { paid: boolean }).paid ? "Paid" : "Tried again"))}>
                        Retry
                      </Button>
                    ) : null}
                  </Row>
                )}
              </Section>
            </>
          )}

          {data.adInvoices?.length ? (
            <Section title="Ad invoices" empty="" items={data.adInvoices}>
              {(i) => (
                <Row key={i.id}>
                  <span className="flex-1">
                    <strong>{i.description}</strong>
                    <span className="block text-[12px] text-itv-muted">
                      {day(i.sent_at)}{i.channel_name ? ` · ${i.channel_name}` : ""}{i.shares_paid_out_at ? " · channels paid" : ""}
                    </span>
                  </span>
                  <span className="font-mono font-black">{money(i.amount_cents)}</span>
                  <Badge tone={i.status === "paid" ? "success" : i.status === "sent" ? "warn" : "neutral"}>
                    {i.status === "sent" ? "unpaid" : i.status}{i.amount_refunded_cents && i.status !== "refunded" ? ` · ${money(i.amount_refunded_cents)} refunded` : ""}
                  </Badge>
                </Row>
              )}
            </Section>
          ) : null}
          {data.sponsorships?.length ? (
            <Section title="Sponsorships" empty="" items={data.sponsorships}>
              {(x) => (
                <Row key={x.id}>
                  <span className="flex-1 font-bold">{x.title}</span>
                  <span className="text-itv-muted">{money(x.amount_cents)}{x.billing === "monthly" ? "/mo" : " once"}</span>
                  <Badge tone={x.is_active ? "success" : "neutral"}>{x.is_active ? "active" : "ended"}</Badge>
                </Row>
              )}
            </Section>
          ) : null}
          {data.orders?.length ? (
            <Section title="Shop orders" empty="" items={data.orders}>
              {(o) => (
                <Row key={o.id}>
                  <span className="flex-1 font-bold">{o.order_number}</span>
                  <span className="text-itv-muted">{day(o.created_at)}</span>
                  <span className="font-mono">{o.subtotal_cents != null ? money(o.subtotal_cents) : ""}</span>
                  <Badge tone="neutral">{o.status}</Badge>
                </Row>
              )}
            </Section>
          ) : null}
        </div>
      )}
    </Modal>
  );
}

function Section<T>({ title, empty, items, children }: { title: string; empty: string; items: T[]; children: (x: T) => React.ReactNode }) {
  return (
    <div>
      <h3 className="mb-2 text-[14px] font-black">{title}</h3>
      {items.length ? <div className="divide-y divide-itv-border border border-itv-border">{items.map(children)}</div> : <p className="text-itv-faint">{empty}</p>}
    </div>
  );
}

function Row({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-wrap items-center gap-3 bg-itv-surface px-3 py-2.5">{children}</div>;
}
