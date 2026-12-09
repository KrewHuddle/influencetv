"use client";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import useSWR from "swr";
import { ArrowDown, ArrowUp, ChevronLeft, Plus, Trash2, X } from "lucide-react";
import { api, swrFetcher } from "@/lib/api";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { Spinner } from "@/components/ui/Spinner";
import { useToast } from "@/components/ui/Toast";
import { apiError, formatLength, type LibraryVideo } from "./shared";

interface ShowRow {
  id: string; title: string; slug: string; status: "draft" | "published"; genre: string | null;
  poster_url: string | null; banner_url: string | null; episode_count: number; season_count: number;
}
interface Ep {
  id: string; title: string | null; thumbnail_url: string | null; duration_seconds: number | null;
  status: LibraryVideo["status"]; episode_number: number | null;
}
interface Season { id: string; number: number; title: string | null; episodes: Ep[] }
interface ShowDetail extends ShowRow {
  description: string | null;
  seasons: Season[];
  episodes: Ep[];
}
interface Group { seasonId: string | null; label: string; episodes: Ep[] }

const field = "w-full rounded-md border border-itv-border bg-itv-bg px-3 py-2 text-[14px]";
const lbl = "mb-1.5 block text-xs font-medium uppercase tracking-wide text-itv-muted";

export function ShowsTab({ channelId }: { channelId: string }) {
  const [open, setOpen] = useState<string | null>(null);
  return open ? (
    <ShowEditor channelId={channelId} showId={open} onBack={() => setOpen(null)} />
  ) : (
    <ShowList channelId={channelId} onOpen={setOpen} />
  );
}

function ShowList({ channelId, onOpen }: { channelId: string; onOpen: (id: string) => void }) {
  const { toast } = useToast();
  const { data, mutate } = useSWR<ShowRow[]>(`/api/shows/studio/channel/${channelId}`, swrFetcher, { shouldRetryOnError: false });
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);

  const create = async () => {
    if (!title.trim()) return;
    setBusy(true);
    try {
      const r = await api.post(`/api/shows/studio/channel/${channelId}`, { title: title.trim() });
      setTitle("");
      void mutate();
      onOpen((r.data?.data as { id: string }).id);
    } catch (e) {
      toast({ title: apiError(e, "Couldn’t create the show"), variant: "error" });
    }
    setBusy(false);
  };

  if (!data) return <Spinner />;
  return (
    <div className="max-w-4xl">
      <p className="mb-4 text-[13px] text-itv-muted">
        Group your videos into shows, with seasons if you like. Published shows get their own page, appear on your channel
        page and on On Demand, and viewers get “Next episode”.
      </p>
      <form
        className="mb-6 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void create();
        }}
      >
        <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="New show title" maxLength={200} className={`${field} max-w-sm`} />
        <Button type="submit" size="sm" isLoading={busy} disabled={!title.trim()}>
          <Plus size={14} /> Create show
        </Button>
      </form>
      {data.length === 0 ? (
        <p className="text-[13px] text-itv-faint">No shows yet.</p>
      ) : (
        <div className="divide-y divide-itv-border border border-itv-border">
          {data.map((s) => (
            <button key={s.id} onClick={() => onOpen(s.id)} className="flex w-full items-center gap-4 bg-itv-surface p-3 text-left hover:bg-itv-surface2">
              <div className="aspect-[2/3] w-12 shrink-0 overflow-hidden bg-itv-surface2">
                {s.poster_url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={s.poster_url} alt="" className="h-full w-full object-cover" />
                ) : null}
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-[14px] font-bold">{s.title}</p>
                <p className="text-[12px] text-itv-muted">
                  {s.season_count ? `${s.season_count} season${s.season_count === 1 ? "" : "s"} · ` : ""}
                  {s.episode_count} episode{s.episode_count === 1 ? "" : "s"}
                  {s.genre ? ` · ${s.genre}` : ""}
                </p>
              </div>
              <Badge tone={s.status === "published" ? "success" : "neutral"}>{s.status === "published" ? "Published" : "Draft"}</Badge>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function toGroups(d: ShowDetail): Group[] {
  return [
    ...d.seasons.map((s) => ({ seasonId: s.id, label: s.title ? `Season ${s.number}: ${s.title}` : `Season ${s.number}`, episodes: s.episodes })),
    // Always present: episodes without a season (a show without seasons uses only this).
    { seasonId: null, label: d.seasons.length ? "No season" : "Episodes", episodes: d.episodes },
  ];
}

function ShowEditor({ channelId, showId, onBack }: { channelId: string; showId: string; onBack: () => void }) {
  const { toast } = useToast();
  const key = `/api/shows/studio/${showId}`;
  const { data, mutate } = useSWR<ShowDetail>(key, swrFetcher, { shouldRetryOnError: false });
  const [groups, setGroups] = useState<Group[]>([]);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [details, setDetails] = useState({ title: "", genre: "", description: "" });
  const [picker, setPicker] = useState(false);

  useEffect(() => {
    if (!data) return;
    setDetails({ title: data.title, genre: data.genre ?? "", description: data.description ?? "" });
    if (!dirty) setGroups(toGroups(data));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  const run = async (k: string, fn: () => Promise<unknown>, done?: string) => {
    setBusy(k);
    try {
      await fn();
      if (done) toast({ title: done });
      await mutate();
    } catch (e) {
      toast({ title: apiError(e, "That didn’t work"), variant: "error" });
    }
    setBusy(null);
  };

  const edit = (fn: (g: Group[]) => Group[]) => {
    setGroups((g) => fn(g.map((x) => ({ ...x, episodes: [...x.episodes] }))));
    setDirty(true);
  };
  const move = (gi: number, i: number, dir: -1 | 1) =>
    edit((g) => {
      const list = g[gi].episodes;
      const j = i + dir;
      if (j < 0 || j >= list.length) return g;
      [list[i], list[j]] = [list[j], list[i]];
      return g;
    });
  const toSeason = (gi: number, i: number, target: number) =>
    edit((g) => {
      const [ep] = g[gi].episodes.splice(i, 1);
      g[target].episodes.push(ep);
      return g;
    });
  const remove = (gi: number, i: number) =>
    edit((g) => {
      g[gi].episodes.splice(i, 1);
      return g;
    });

  const saveOrder = () =>
    run(
      "order",
      async () => {
        await api.put(`${key}/episodes`, {
          groups: groups.map((g) => ({ seasonId: g.seasonId, videoIds: g.episodes.map((e) => e.id) })),
        });
        setDirty(false);
      },
      "Episodes saved"
    );

  const upload = (kind: "poster" | "banner", file: File) => {
    const fd = new FormData();
    fd.append("image", file);
    void run(kind, () => api.post(`${key}/art/${kind}`, fd), kind === "poster" ? "Poster updated" : "Banner updated");
  };

  if (!data) return <Spinner />;
  const inShow = new Set(groups.flatMap((g) => g.episodes.map((e) => e.id)));

  return (
    <div className="max-w-4xl space-y-8">
      <div className="flex flex-wrap items-center gap-3">
        <button onClick={onBack} className="inline-flex items-center gap-1 text-[12px] text-itv-muted hover:text-itv-text">
          <ChevronLeft size={14} /> All shows
        </button>
        <h2 className="text-[18px] font-black">{data.title}</h2>
        <Badge tone={data.status === "published" ? "success" : "neutral"}>{data.status === "published" ? "Published" : "Draft"}</Badge>
        {data.status === "published" ? (
          <Link href={`/shows/${data.slug}`} className="text-[12px] text-itv-accent hover:underline">View show page</Link>
        ) : null}
        <div className="ml-auto flex gap-2">
          <Button
            size="sm"
            variant={data.status === "published" ? "subtle" : "primary"}
            isLoading={busy === "status"}
            onClick={() =>
              void run(
                "status",
                () => api.patch(key, { status: data.status === "published" ? "draft" : "published" }),
                data.status === "published" ? "Show unpublished" : "Show published"
              )
            }
          >
            {data.status === "published" ? "Unpublish" : "Publish"}
          </Button>
        </div>
      </div>

      <section className="grid gap-6 md:grid-cols-[1fr_220px]">
        <div className="space-y-3">
          <label className="block"><span className={lbl}>Title</span><input className={field} value={details.title} maxLength={200} onChange={(e) => setDetails({ ...details, title: e.target.value })} /></label>
          <label className="block"><span className={lbl}>Genre</span><input className={field} value={details.genre} maxLength={100} onChange={(e) => setDetails({ ...details, genre: e.target.value })} placeholder="Food, Faith, Business…" /></label>
          <label className="block"><span className={lbl}>Description</span><textarea className={`${field} min-h-[100px]`} value={details.description} maxLength={4000} onChange={(e) => setDetails({ ...details, description: e.target.value })} /></label>
          <Button
            size="sm"
            variant="subtle"
            isLoading={busy === "details"}
            disabled={!details.title.trim()}
            onClick={() =>
              void run(
                "details",
                () => api.patch(key, { title: details.title.trim(), genre: details.genre.trim() || null, description: details.description.trim() || null }),
                "Saved"
              )
            }
          >
            Save details
          </Button>
        </div>
        <div className="space-y-3">
          <ArtPicker label="Poster (tall, 2:3)" url={data.poster_url} tall busy={busy === "poster"} onFile={(f) => upload("poster", f)} />
          <ArtPicker label="Banner (wide, 16:9)" url={data.banner_url} busy={busy === "banner"} onFile={(f) => upload("banner", f)} />
        </div>
      </section>

      <section>
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <h3 className="text-[15px] font-black">Episodes</h3>
          <Button size="sm" variant="subtle" onClick={() => setPicker(true)}><Plus size={14} /> Add episodes</Button>
          <Button
            size="sm"
            variant="ghost"
            isLoading={busy === "season"}
            disabled={dirty}
            title={dirty ? "Save your episode changes first" : undefined}
            onClick={() => void run("season", () => api.post(`${key}/seasons`, {}), "Season added")}
          >
            <Plus size={14} /> Add season
          </Button>
          {dirty ? (
            <div className="ml-auto flex gap-2">
              <Button size="sm" variant="ghost" onClick={() => { setGroups(toGroups(data)); setDirty(false); }}>Undo changes</Button>
              <Button size="sm" isLoading={busy === "order"} onClick={() => void saveOrder()}>Save episodes</Button>
            </div>
          ) : null}
        </div>
        <div className="space-y-5">
          {groups.map((g, gi) =>
            g.seasonId === null && groups.length > 1 && g.episodes.length === 0 ? null : (
              <div key={g.seasonId ?? "none"}>
                <div className="mb-1.5 flex items-center gap-2">
                  <p className="text-[13px] font-bold">{g.label}</p>
                  {g.seasonId ? (
                    <SeasonActions
                      busy={busy === g.seasonId}
                      disabled={dirty}
                      onRename={(t) => void run(g.seasonId!, () => api.patch(`${key}/seasons/${g.seasonId}`, { title: t || null }), "Season renamed")}
                      onDelete={() => void run(g.seasonId!, () => api.delete(`${key}/seasons/${g.seasonId}`), "Season removed; its episodes kept")}
                    />
                  ) : null}
                </div>
                {g.episodes.length === 0 ? (
                  <p className="border border-dashed border-itv-border px-3 py-3 text-[12px] text-itv-faint">No episodes yet.</p>
                ) : (
                  <ol className="divide-y divide-itv-border border border-itv-border">
                    {g.episodes.map((e, i) => (
                      <li key={e.id} className="flex items-center gap-3 bg-itv-surface px-3 py-2">
                        <span className="w-6 text-right font-mono text-[13px] font-black text-itv-faint">{i + 1}</span>
                        <div className="aspect-video w-20 shrink-0 overflow-hidden bg-itv-surface2">
                          {e.thumbnail_url ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={e.thumbnail_url} alt="" className="h-full w-full object-cover" />
                          ) : null}
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[13px] font-medium">{e.title ?? "Untitled"}</p>
                          <p className="text-[11px] text-itv-muted">
                            {formatLength(e.duration_seconds)}
                            {e.status !== "ready" ? " · not ready yet (hidden from viewers)" : ""}
                          </p>
                        </div>
                        {groups.length > 1 ? (
                          <select
                            aria-label="Move to season"
                            value={gi}
                            onChange={(ev) => toSeason(gi, i, Number(ev.target.value))}
                            className="rounded-md border border-itv-border bg-itv-bg px-2 py-1 text-[12px]"
                          >
                            {groups.map((t, ti) => <option key={t.seasonId ?? "none"} value={ti}>{t.label}</option>)}
                          </select>
                        ) : null}
                        <button aria-label="Move up" disabled={i === 0} onClick={() => move(gi, i, -1)} className="p-1 text-itv-muted hover:text-itv-text disabled:opacity-30"><ArrowUp size={14} /></button>
                        <button aria-label="Move down" disabled={i === g.episodes.length - 1} onClick={() => move(gi, i, 1)} className="p-1 text-itv-muted hover:text-itv-text disabled:opacity-30"><ArrowDown size={14} /></button>
                        <button aria-label="Take out of the show" onClick={() => remove(gi, i)} className="p-1 text-itv-muted hover:text-itv-live"><X size={14} /></button>
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            )
          )}
        </div>
      </section>

      <section className="border-t border-itv-border pt-6">
        <Button
          size="sm"
          variant="ghost"
          isLoading={busy === "delete"}
          onClick={() => {
            if (!window.confirm(`Delete “${data.title}”? Its videos stay in your library.`)) return;
            void run("delete", () => api.delete(key), "Show deleted").then(onBack);
          }}
        >
          <Trash2 size={14} /> Delete show
        </Button>
      </section>

      <EpisodePicker
        open={picker}
        channelId={channelId}
        exclude={inShow}
        groups={groups}
        onClose={() => setPicker(false)}
        onAdd={(videos, target) => {
          edit((g) => {
            g[target].episodes.push(...videos.map((v) => ({ id: v.id, title: v.title, thumbnail_url: v.thumbnail_url, duration_seconds: v.duration_seconds, status: v.status, episode_number: null })));
            return g;
          });
          setPicker(false);
        }}
      />
    </div>
  );
}

function ArtPicker({ label, url, tall, busy, onFile }: { label: string; url: string | null; tall?: boolean; busy: boolean; onFile: (f: File) => void }) {
  return (
    <label className="block cursor-pointer">
      <span className={lbl}>{label}</span>
      <div className={`relative grid place-items-center overflow-hidden border border-dashed border-itv-border bg-itv-surface2 text-[12px] text-itv-muted ${tall ? "aspect-[2/3] w-28" : "aspect-video w-full"}`}>
        {url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={url} alt="" className="absolute inset-0 h-full w-full object-cover" />
        ) : null}
        <span className="relative bg-black/60 px-2 py-1">{busy ? "Uploading…" : url ? "Change" : "Upload"}</span>
      </div>
      <input
        type="file"
        accept="image/jpeg,image/png,image/webp"
        className="sr-only"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onFile(f);
          e.target.value = "";
        }}
      />
    </label>
  );
}

function SeasonActions({ busy, disabled, onRename, onDelete }: { busy: boolean; disabled: boolean; onRename: (t: string) => void; onDelete: () => void }) {
  return (
    <span className="flex gap-2 text-[11px]">
      <button
        disabled={busy || disabled}
        title={disabled ? "Save your episode changes first" : undefined}
        className="text-itv-muted hover:text-itv-text disabled:opacity-40"
        onClick={() => {
          const t = window.prompt("Season name (optional)");
          if (t !== null) onRename(t.trim());
        }}
      >
        Rename
      </button>
      <button
        disabled={busy || disabled}
        title={disabled ? "Save your episode changes first" : undefined}
        className="text-itv-muted hover:text-itv-live disabled:opacity-40"
        onClick={() => {
          if (window.confirm("Remove this season? Its episodes stay in the show.")) onDelete();
        }}
      >
        Remove
      </button>
    </span>
  );
}

function EpisodePicker({
  open, channelId, exclude, groups, onClose, onAdd,
}: {
  open: boolean; channelId: string; exclude: Set<string>; groups: Group[];
  onClose: () => void; onAdd: (videos: LibraryVideo[], groupIndex: number) => void;
}) {
  const { data } = useSWR<{ items: LibraryVideo[] }>(open ? `/api/portal/channels/${channelId}/library?limit=100` : null, swrFetcher, { shouldRetryOnError: false });
  const [picked, setPicked] = useState<string[]>([]);
  const [target, setTarget] = useState(0);
  const [q, setQ] = useState("");
  useEffect(() => {
    if (open) {
      setPicked([]);
      setTarget(0);
      setQ("");
    }
  }, [open]);
  const list = useMemo(
    () =>
      (data?.items ?? []).filter(
        (v) => !exclude.has(v.id) && v.status !== "failed" && v.status !== "rejected" && (!q || (v.title ?? "").toLowerCase().includes(q.toLowerCase()))
      ),
    [data, exclude, q]
  );
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  return (
    <Modal open={open} onOpenChange={(o) => (o ? null : onClose())} title="Add episodes" className="max-w-2xl">
      <div className="space-y-3 text-[13px]">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search your library" className={field} />
        {!data ? (
          <Spinner />
        ) : list.length === 0 ? (
          <p className="text-itv-faint">Nothing else in your library to add.</p>
        ) : (
          <div className="max-h-[45vh] divide-y divide-itv-border overflow-y-auto border border-itv-border">
            {list.map((v) => (
              <label key={v.id} className="flex cursor-pointer items-center gap-3 bg-itv-surface px-3 py-2 hover:bg-itv-surface2">
                <input type="checkbox" checked={picked.includes(v.id)} onChange={() => toggle(v.id)} />
                <div className="aspect-video w-16 shrink-0 overflow-hidden bg-itv-surface2">
                  {v.thumbnail_url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={v.thumbnail_url} alt="" className="h-full w-full object-cover" />
                  ) : null}
                </div>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{v.title ?? "Untitled"}</span>
                  <span className="text-[11px] text-itv-muted">
                    {formatLength(v.duration_seconds)}
                    {v.show_title ? ` · now in ${v.show_title} (will move here)` : ""}
                    {v.status !== "ready" ? " · still processing" : ""}
                  </span>
                </span>
              </label>
            ))}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2">
          {groups.length > 1 ? (
            <label className="flex items-center gap-2">
              Add to
              <select value={target} onChange={(e) => setTarget(Number(e.target.value))} className="rounded-md border border-itv-border bg-itv-bg px-2 py-1">
                {groups.map((g, i) => <option key={g.seasonId ?? "none"} value={i}>{g.label}</option>)}
              </select>
            </label>
          ) : null}
          <Button
            size="sm"
            className="ml-auto"
            disabled={!picked.length}
            onClick={() => onAdd((data?.items ?? []).filter((v) => picked.includes(v.id)).sort((a, b) => picked.indexOf(a.id) - picked.indexOf(b.id)), target)}
          >
            Add {picked.length || ""} episode{picked.length === 1 ? "" : "s"}
          </Button>
        </div>
        <p className="text-[11px] text-itv-faint">They go in the order you tick them. Remember to save the episode list afterwards.</p>
      </div>
    </Modal>
  );
}
