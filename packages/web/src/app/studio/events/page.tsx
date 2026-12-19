"use client";
import { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import useSWR from "swr";
import { api, apiGet, swrFetcher } from "@/lib/api";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/components/ui/Toast";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { eventWhen, KIND_LABEL, type EventCard, type EventDetail, type EventProduct, type RunOfShowItem } from "@/lib/events";

interface Manage {
  isAdmin: boolean;
  canRequest: boolean;
  events: EventCard[];
}
interface SellerOption {
  id: string;
  name: string;
}
interface StoreProduct {
  id: string;
  title: string;
  thumbnail_url: string | null;
  base_price_cents: number;
}
interface LineupSeller {
  sellerId: string;
  name: string;
  role: "host" | "guest";
  blurb: string;
}

const errMsg = (err: unknown, fallback: string): string =>
  (err as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error?.message ?? fallback;

const LAUNCH_TEMPLATE: RunOfShowItem[] = [
  { minute: 0, title: "Welcome and interview", note: "The story behind the launch" },
  { minute: 40, title: "Launch-night deal", note: "Timed price, on screen with a countdown" },
  { minute: 50, title: "Signed / limited auction", note: "A few special items go up for bids" },
  { minute: 65, title: "Live Q&A", note: "Buyers' questions first" },
];
const SHOWCASE_TEMPLATE: RunOfShowItem[] = [
  { minute: 0, title: "Welcome", note: "Meet tonight's sellers" },
  { minute: 5, title: "Seller spotlights", note: "Each seller shows their best items" },
  { minute: 50, title: "Flash deals", note: "One deal per seller" },
  { minute: 70, title: "Closing auction" },
];

/** A local date-time value for <input type="datetime-local">. */
const toLocalInput = (iso: string) => {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

const emptyForm = () => ({
  id: null as string | null,
  title: "",
  tagline: "",
  kind: "launch" as EventCard["kind"],
  startsAt: "",
  duration: "90",
  coverUrl: "",
  description: "",
  featured: false,
  runOfShow: LAUNCH_TEMPLATE,
  sellers: [] as LineupSeller[],
  products: {} as Record<string, string>, // productId → note
});

function StudioEvents() {
  const { user } = useAuth();
  const { toast } = useToast();
  const params = useSearchParams();
  const { data, mutate } = useSWR<Manage>(user ? "/api/events/manage" : null, swrFetcher, { shouldRetryOnError: false });
  const { data: sellerData } = useSWR<{ items: Array<{ id: string; display_name: string | null; business_name: string | null; username: string | null }> }>(
    data?.isAdmin ? "/api/sellers/applications?status=approved" : null,
    swrFetcher,
    { shouldRetryOnError: false }
  );
  const sellerOptions: SellerOption[] = useMemo(
    () => (sellerData?.items ?? []).map((s) => ({ id: s.id, name: s.business_name ?? s.display_name ?? s.username ?? "Seller" })),
    [sellerData]
  );
  const [form, setForm] = useState(emptyForm());
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [store, setStore] = useState<StoreProduct[]>([]);

  // Products from everyone featured, for the sneak-peek picker.
  const sellerKey = form.sellers.map((s) => s.sellerId).join(",");
  useEffect(() => {
    let off = false;
    const ids = sellerKey ? sellerKey.split(",") : [];
    if (!ids.length) {
      setStore([]);
      return;
    }
    Promise.all(ids.map((id) => apiGet<{ products: StoreProduct[] }>(`/api/shop/sellers/${id}/storefront`).then((r) => r.products).catch(() => [])))
      .then((lists) => !off && setStore(lists.flat()))
      .catch(() => undefined);
    return () => {
      off = true;
    };
  }, [sellerKey]);

  const startNew = () => {
    const f = emptyForm();
    if (user && !data?.isAdmin) f.sellers = [{ sellerId: user.id, name: user.displayName ?? "You", role: "host", blurb: "" }];
    setForm(f);
    setOpen(true);
  };

  const edit = async (key: string) => {
    try {
      const r = await apiGet<{ event: EventDetail; products: Array<EventProduct & { note: string | null }> }>(`/api/events/${key}`);
      const e = r.event;
      setForm({
        id: e.id,
        title: e.title,
        tagline: e.tagline ?? "",
        kind: e.kind,
        startsAt: toLocalInput(e.startsAt),
        duration: String(Math.round((+new Date(e.endsAt) - +new Date(e.startsAt)) / 60000)),
        coverUrl: e.coverUrl ?? "",
        description: e.description ?? "",
        featured: e.featured,
        runOfShow: e.runOfShow,
        sellers: e.sellers.map((s) => ({ sellerId: s.id, name: s.name, role: s.role, blurb: s.blurb ?? "" })),
        products: Object.fromEntries(r.products.map((p) => [p.id, p.note ?? ""])),
      });
      setOpen(true);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (err) {
      toast({ title: "Couldn't open that event", description: errMsg(err, "Try again."), variant: "error" });
    }
  };

  // Opened from an event page's "Edit in Studio" link or an approval email.
  const deepLink = params.get("edit") ?? params.get("review");
  useEffect(() => {
    if (deepLink && data) void edit(deepLink);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deepLink, !!data]);

  const save = async () => {
    if (!form.title.trim() || !form.startsAt) {
      toast({ title: "Add a title and a start time", variant: "error" });
      return;
    }
    setBusy(true);
    const body = {
      title: form.title,
      tagline: form.tagline,
      kind: form.kind,
      startsAt: new Date(form.startsAt).toISOString(),
      durationMinutes: Number(form.duration) || 90,
      coverUrl: form.coverUrl,
      description: form.description,
      runOfShow: form.runOfShow,
      sellers: form.sellers.map((s) => ({ sellerId: s.sellerId, role: s.role, blurb: s.blurb })),
      products: Object.entries(form.products).map(([productId, note]) => ({ productId, note })),
      ...(data?.isAdmin ? { featured: form.featured } : {}),
    };
    try {
      if (form.id) {
        const r = await api.patch(`/api/events/${form.id}`, body);
        const status = (r.data.data as { status?: string }).status;
        toast({ title: "Event saved", description: status === "requested" ? "Sent back to the network for approval." : undefined });
      } else {
        const r = await api.post("/api/events", body);
        const st = (r.data.data as { event: { status: string } }).event.status;
        toast({
          title: st === "approved" ? "Event is live on the events page" : "Event request sent",
          description: st === "approved" ? "The host's Haggle TV show is booked for that time." : "We'll email you when the network approves it.",
        });
      }
      setOpen(false);
      setForm(emptyForm());
      await mutate();
    } catch (err) {
      toast({ title: "Couldn't save the event", description: errMsg(err, "Try again."), variant: "error" });
    } finally {
      setBusy(false);
    }
  };

  const act = async (id: string, action: "approve" | "decline" | "cancel") => {
    let body: Record<string, string> | undefined;
    if (action === "decline") {
      const reason = window.prompt("Why isn't it approved? (the seller sees this)") ?? "";
      body = { reason };
    }
    if (action === "cancel" && !window.confirm("Cancel this event? People who RSVP'd won't get reminders.")) return;
    try {
      const r = await api.post(`/api/events/${id}/${action}`, body);
      const warning = (r.data.data as { warning?: string }).warning;
      toast({ title: action === "approve" ? "Approved" : action === "decline" ? "Declined" : "Cancelled", description: warning });
      await mutate();
    } catch (err) {
      toast({ title: "That didn't work", description: errMsg(err, "Try again."), variant: "error" });
    }
  };

  if (!user) return <p className="text-sm text-itv-muted">Sign in to manage events.</p>;
  if (data && !data.canRequest && data.events.length === 0)
    return (
      <div className="max-w-xl">
        <h1 className="font-display text-2xl">Events</h1>
        <p className="mt-2 text-sm text-itv-muted">
          Launch nights and showcases are for approved Haggle TV sellers. <Link href="/sell" className="text-itv-accent hover:underline">Apply to sell</Link>.
        </p>
      </div>
    );

  const requests = data?.events.filter((e) => e.status === "requested") ?? [];
  const others = data?.events.filter((e) => e.status !== "requested") ?? [];

  return (
    <div className="max-w-4xl">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl">Events</h1>
          <p className="mt-1 text-sm text-itv-muted">
            {data?.isAdmin
              ? "Create launch nights and showcases, feature any sellers, and approve sellers' requests."
              : "Ask for a launch night or showcase on Haggle TV. The network reviews it, then it goes on the events page."}
          </p>
        </div>
        {!open && <Button onClick={startNew}>{data?.isAdmin ? "Create an event" : "Request an event"}</Button>}
      </div>

      {open && (
        <EventForm
          form={form}
          setForm={setForm}
          isAdmin={!!data?.isAdmin}
          sellerOptions={sellerOptions}
          store={store}
          busy={busy}
          onSave={save}
          onClose={() => {
            setOpen(false);
            setForm(emptyForm());
          }}
        />
      )}

      {data?.isAdmin && requests.length > 0 && (
        <section className="mb-8">
          <h2 className="mb-2 font-display text-lg">Waiting for approval</h2>
          <div className="space-y-2">
            {requests.map((e) => (
              <EventRow key={e.id} e={e} isAdmin onEdit={() => edit(e.id)} onAct={(a) => act(e.id, a)} />
            ))}
          </div>
        </section>
      )}

      <section>
        {data?.isAdmin && requests.length > 0 && <h2 className="mb-2 font-display text-lg">All events</h2>}
        {!data && <p className="text-sm text-itv-muted">Loading…</p>}
        {data && data.events.length === 0 && !open && <p className="text-sm text-itv-muted">No events yet.</p>}
        <div className="space-y-2">
          {(data?.isAdmin ? others : data?.events ?? []).map((e) => (
            <EventRow key={e.id} e={e} isAdmin={!!data?.isAdmin} onEdit={() => edit(e.id)} onAct={(a) => act(e.id, a)} />
          ))}
        </div>
      </section>
    </div>
  );
}

function EventRow({ e, isAdmin, onEdit, onAct }: { e: EventCard; isAdmin: boolean; onEdit: () => void; onAct: (a: "approve" | "decline" | "cancel") => void }) {
  const tone =
    e.status === "approved" ? "bg-itv-success/20 text-itv-success" : e.status === "requested" ? "bg-itv-accent/20 text-itv-accent" : "bg-itv-surface2 text-itv-muted";
  const label = e.status === "approved" ? (e.phase === "ended" ? "Ended" : e.phase === "live" ? "Live" : "Approved") : e.status ?? "";
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-xl border border-itv-border bg-itv-surface p-3">
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold">{e.title}</p>
        <p className="text-xs text-itv-muted">
          {eventWhen(e.startsAt)} · {KIND_LABEL[e.kind]}
          {e.sellers.length ? ` · ${e.sellers.map((s) => s.name).join(", ")}` : ""}
          {e.status === "approved" && e.phase !== "ended" ? ` · ${e.rsvpCount} going` : ""}
        </p>
        {e.status === "declined" && e.declineReason && <p className="text-xs text-itv-live">Not approved: {e.declineReason}</p>}
      </div>
      <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold uppercase ${tone}`}>{label}</span>
      <Link href={`/events/${e.slug}`} className="text-xs text-itv-accent hover:underline">View</Link>
      {e.status !== "cancelled" && e.phase !== "ended" && (
        <>
          <Button size="sm" variant="subtle" onClick={onEdit}>Edit</Button>
          {isAdmin && e.status === "requested" && (
            <>
              <Button size="sm" onClick={() => onAct("approve")}>Approve</Button>
              <Button size="sm" variant="ghost" onClick={() => onAct("decline")}>Decline</Button>
            </>
          )}
          <button className="text-xs text-itv-muted hover:text-itv-live" onClick={() => onAct("cancel")}>Cancel event</button>
        </>
      )}
    </div>
  );
}

type Form = ReturnType<typeof emptyForm>;

function EventForm({
  form,
  setForm,
  isAdmin,
  sellerOptions,
  store,
  busy,
  onSave,
  onClose,
}: {
  form: Form;
  setForm: (f: Form) => void;
  isAdmin: boolean;
  sellerOptions: SellerOption[];
  store: StoreProduct[];
  busy: boolean;
  onSave: () => void;
  onClose: () => void;
}) {
  const [pick, setPick] = useState("");
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm({ ...form, [k]: v });
  const addSeller = (id: string) => {
    const opt = sellerOptions.find((s) => s.id === id);
    if (!opt || form.sellers.some((s) => s.sellerId === id)) return;
    set("sellers", [...form.sellers, { sellerId: id, name: opt.name, role: form.sellers.length ? "guest" : "host", blurb: "" }]);
    setPick("");
  };
  const ros = form.runOfShow;
  const setRos = (i: number, patch: Partial<RunOfShowItem>) => set("runOfShow", ros.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  return (
    <div className="mb-8 space-y-5 rounded-xl border border-itv-border bg-itv-surface p-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <Input label="Event title" placeholder="Build Big, Build You: Launch Night" value={form.title} onChange={(e) => set("title", e.target.value)} />
        <Input label="Tagline" placeholder="Signed copies, a launch-night price and live Q&A" value={form.tagline} onChange={(e) => set("tagline", e.target.value)} />
        <label className="block">
          <span className="mb-1.5 block text-xs font-medium uppercase tracking-wide text-itv-muted">Type</span>
          <select
            value={form.kind}
            onChange={(e) => {
              const kind = e.target.value as Form["kind"];
              // Swap in the matching run of show if it hasn't been changed.
              const untouched = JSON.stringify(ros) === JSON.stringify(LAUNCH_TEMPLATE) || JSON.stringify(ros) === JSON.stringify(SHOWCASE_TEMPLATE);
              setForm({ ...form, kind, runOfShow: untouched ? (kind === "showcase" ? SHOWCASE_TEMPLATE : LAUNCH_TEMPLATE) : ros });
            }}
            className="w-full rounded-lg border border-itv-border bg-itv-bg px-2 py-2 text-sm"
          >
            {(Object.keys(KIND_LABEL) as Array<Form["kind"]>).map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
          </select>
        </label>
        <Input label="Cover image link (https, wide)" value={form.coverUrl} onChange={(e) => set("coverUrl", e.target.value)} />
        <Input label="Starts" type="datetime-local" value={form.startsAt} onChange={(e) => set("startsAt", e.target.value)} />
        <label className="block">
          <span className="mb-1.5 block text-xs font-medium uppercase tracking-wide text-itv-muted">Length</span>
          <select value={form.duration} onChange={(e) => set("duration", e.target.value)} className="w-full rounded-lg border border-itv-border bg-itv-bg px-2 py-2 text-sm">
            {["30", "45", "60", "90", "120", "180"].map((m) => <option key={m} value={m}>{Number(m) < 60 ? `${m} minutes` : `${Number(m) / 60} hour${m === "60" ? "" : "s"}`}</option>)}
          </select>
        </label>
        <label className="block sm:col-span-2">
          <span className="mb-1.5 block text-xs font-medium uppercase tracking-wide text-itv-muted">About this event</span>
          <textarea rows={4} value={form.description} onChange={(e) => set("description", e.target.value)} className="w-full rounded-lg border border-itv-border bg-itv-bg px-3 py-2 text-sm" />
        </label>
        {isAdmin && (
          <label className="flex items-center gap-2 text-sm text-itv-muted">
            <input type="checkbox" checked={form.featured} onChange={(e) => set("featured", e.target.checked)} />
            Feature at the top of the events page and home pages
          </label>
        )}
      </div>

      <div>
        <h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-itv-muted">Featured sellers</h3>
        <div className="space-y-2">
          {form.sellers.map((s, i) => (
            <div key={s.sellerId} className="grid items-center gap-2 rounded-lg bg-itv-bg p-2 sm:grid-cols-[160px_1fr_auto]">
              <span className="text-sm font-medium">
                {s.name}
                {s.role === "host" && <span className="ml-2 text-[10px] uppercase text-itv-accent">Host</span>}
              </span>
              <input
                value={s.blurb}
                placeholder="One line about them (author of…, maker of…)"
                onChange={(e) => set("sellers", form.sellers.map((x, j) => (j === i ? { ...x, blurb: e.target.value } : x)))}
                className="rounded border border-itv-border bg-itv-surface px-2 py-1 text-sm"
              />
              {isAdmin && (
                <span className="flex gap-2 text-xs">
                  {s.role !== "host" && (
                    <button className="text-itv-accent hover:underline" onClick={() => set("sellers", form.sellers.map((x) => ({ ...x, role: x.sellerId === s.sellerId ? "host" : "guest" })))}>
                      Make host
                    </button>
                  )}
                  <button className="text-itv-muted hover:text-itv-live" onClick={() => set("sellers", form.sellers.filter((x) => x.sellerId !== s.sellerId))}>Remove</button>
                </span>
              )}
            </div>
          ))}
          {form.sellers.length === 0 && <p className="text-xs text-itv-muted">{isAdmin ? "Add the sellers you're featuring. The host's Haggle TV show is booked for the event time." : ""}</p>}
        </div>
        {isAdmin && (
          <select
            value={pick}
            onChange={(e) => addSeller(e.target.value)}
            className="mt-2 w-full max-w-sm rounded-lg border border-itv-border bg-itv-bg px-2 py-2 text-sm"
            aria-label="Add a seller"
          >
            <option value="">+ Add a seller…</option>
            {sellerOptions.filter((o) => !form.sellers.some((s) => s.sellerId === o.id)).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select>
        )}
      </div>

      <div>
        <h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-itv-muted">Sneak peek products</h3>
        {store.length === 0 ? (
          <p className="text-xs text-itv-muted">The featured sellers&apos; approved products show here to pick from.</p>
        ) : (
          <div className="grid gap-2 sm:grid-cols-2">
            {store.map((p) => {
              const on = p.id in form.products;
              return (
                <div key={p.id} className={`rounded-lg border p-2 ${on ? "border-itv-accent" : "border-itv-border"}`}>
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={on}
                      onChange={(e) => {
                        const next = { ...form.products };
                        if (e.target.checked) next[p.id] = "";
                        else delete next[p.id];
                        set("products", next);
                      }}
                    />
                    <span className="line-clamp-1">{p.title}</span>
                  </label>
                  {on && (
                    <input
                      value={form.products[p.id]}
                      placeholder="Label, e.g. Launch-night price or Signed-copy auction"
                      onChange={(e) => set("products", { ...form.products, [p.id]: e.target.value })}
                      className="mt-1.5 w-full rounded border border-itv-border bg-itv-bg px-2 py-1 text-xs"
                    />
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div>
        <h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-itv-muted">Run of show (minutes after the start)</h3>
        <div className="space-y-2">
          {ros.map((r, i) => (
            <div key={i} className="grid items-center gap-2 sm:grid-cols-[80px_1fr_1fr_auto]">
              <input type="number" min={0} max={720} value={r.minute} onChange={(e) => setRos(i, { minute: Number(e.target.value) })} className="rounded border border-itv-border bg-itv-bg px-2 py-1 text-sm" aria-label="Minute" />
              <input value={r.title} onChange={(e) => setRos(i, { title: e.target.value })} placeholder="Segment" className="rounded border border-itv-border bg-itv-bg px-2 py-1 text-sm" />
              <input value={r.note ?? ""} onChange={(e) => setRos(i, { note: e.target.value })} placeholder="Note (optional)" className="rounded border border-itv-border bg-itv-bg px-2 py-1 text-sm" />
              <button className="text-xs text-itv-muted hover:text-itv-live" onClick={() => set("runOfShow", ros.filter((_, j) => j !== i))}>Remove</button>
            </div>
          ))}
        </div>
        <button
          className="mt-2 text-sm font-medium text-itv-accent hover:underline"
          onClick={() => set("runOfShow", [...ros, { minute: (ros[ros.length - 1]?.minute ?? -10) + 10, title: "" }])}
        >
          + Add a segment
        </button>
      </div>

      <div className="flex gap-2">
        <Button disabled={busy} onClick={onSave}>
          {busy ? "Saving…" : form.id ? "Save changes" : isAdmin ? "Publish event" : "Send for approval"}
        </Button>
        <Button variant="subtle" onClick={onClose}>Close</Button>
      </div>
    </div>
  );
}

export default function StudioEventsPage() {
  return (
    <Suspense fallback={<p className="text-sm text-itv-muted">Loading…</p>}>
      <StudioEvents />
    </Suspense>
  );
}
