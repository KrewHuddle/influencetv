"use client";
import { useEffect, useState } from "react";
import useSWR from "swr";
import { api, swrFetcher } from "@/lib/api";
import { useToast } from "@/components/ui/Toast";
import { Button } from "@/components/ui/Button";

interface MyVideo {
  id: string; title: string; thumbnail_url: string | null; duration_seconds: number | null;
  show_id: string | null; show_title: string | null; show_off: boolean; video_off: boolean | null;
  channel_name: string | null; moments: number;
}
interface Tag { productId: string; title: string; thumbnail_url: string | null; timestampSeconds: number }
interface ShopItem { id: string; title: string; thumbnail_url: string | null }

const errMsg = (e: unknown) => (e as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error?.message;
const field = "h-10 w-full border border-itv-border bg-itv-surface2 px-3 text-sm outline-none focus:border-itv-muted";
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const parseClock = (v: string) => {
  const parts = v.trim().split(":").map(Number);
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return null;
  return parts.reduce((t, n) => t * 60 + n, 0);
};

/**
 * Product moments: pick products to pop up at set times in a video, and turn
 * automatic cards off for a video or a whole show.
 */
export default function ProductMomentsPage() {
  const { toast } = useToast();
  const [q, setQ] = useState("");
  const { data, mutate } = useSWR<{ videos: MyVideo[] }>(`/api/product-cards/my-videos?q=${encodeURIComponent(q)}`, swrFetcher);
  const [open, setOpen] = useState<MyVideo | null>(null);

  const toggle = async (path: string, off: boolean) => {
    try {
      await api.put(path, { off });
      void mutate();
    } catch (e) {
      toast({ title: "Couldn't change it", description: errMsg(e) ?? "Try again.", variant: "error" });
    }
  };

  return (
    <div className="max-w-4xl px-6 py-6">
      <h1 className="font-display text-2xl">Product moments</h1>
      <p className="mt-1 text-sm text-itv-muted">
        Products pop up as a small card while a show plays, and viewers buy without stopping it. Every video gets cards
        automatically from paid promotions and network products. Set your own here, or turn automatic cards off for a video or a show.
        Cards you set yourself always show.
      </p>

      <input className={`${field} mt-5`} placeholder="Search your videos" value={q} onChange={(e) => setQ(e.target.value)} />

      <div className="mt-4 space-y-2">
        {(data?.videos ?? []).map((v) => {
          const autoOff = v.show_off || !!v.video_off;
          return (
            <div key={v.id} className="flex flex-wrap items-center gap-3 border border-itv-border bg-itv-surface p-3 text-[13px]">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={v.thumbnail_url || "/placeholder.svg"} alt="" className="h-12 w-20 bg-itv-bg object-cover" />
              <div className="min-w-0 flex-1">
                <p className="truncate font-bold">{v.title}</p>
                <p className="text-[12px] text-itv-muted">
                  {[v.channel_name, v.show_title].filter(Boolean).join(" · ")}
                  {" · "}
                  {v.moments ? `${v.moments} set by you` : "none set by you"}
                  {" · automatic cards "}
                  {autoOff ? (v.show_off ? "off for the show" : "off") : "on"}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="subtle" onClick={() => setOpen(v)}>Set products</Button>
                {!v.show_off && (
                  <Button size="sm" variant="ghost" onClick={() => toggle(`/api/videos/${v.id}/product-cards`, !v.video_off)}>
                    {v.video_off ? "Automatic on" : "Automatic off"}
                  </Button>
                )}
                {v.show_id && (
                  <Button size="sm" variant="ghost" onClick={() => toggle(`/api/shows/${v.show_id}/product-cards`, !v.show_off)}>
                    {v.show_off ? "Show: automatic on" : "Show: automatic off"}
                  </Button>
                )}
              </div>
            </div>
          );
        })}
        {data && !data.videos.length && <p className="text-[13px] text-itv-muted">No videos found.</p>}
      </div>

      {open && <MomentsEditor video={open} onClose={() => { setOpen(null); void mutate(); }} />}
    </div>
  );
}

function MomentsEditor({ video, onClose }: { video: MyVideo; onClose: () => void }) {
  const { toast } = useToast();
  const [tags, setTags] = useState<Tag[] | null>(null);
  const [search, setSearch] = useState("");
  const [at, setAt] = useState("2:00");
  const [busy, setBusy] = useState(false);
  const { data: found } = useSWR<{ items: ShopItem[] }>(
    search.trim().length >= 2 ? `/api/shop/products?q=${encodeURIComponent(search.trim())}&limit=8` : null,
    swrFetcher
  );

  useEffect(() => {
    api
      .get(`/api/videos/${video.id}/products`)
      .then((r) =>
        setTags(
          (r.data.data.products as Array<{ product_id: string; title: string; thumbnail_url: string | null; timestamp_seconds: number }>).map((p) => ({
            productId: p.product_id, title: p.title, thumbnail_url: p.thumbnail_url, timestampSeconds: p.timestamp_seconds,
          }))
        )
      )
      .catch(() => setTags([]));
  }, [video.id]);

  const add = (p: ShopItem) => {
    const t = parseClock(at);
    if (t === null) return toast({ title: "Time looks wrong", description: "Use minutes:seconds, like 2:30.", variant: "error" });
    if (video.duration_seconds && t > video.duration_seconds) return toast({ title: "That's past the end of the video", variant: "error" });
    setTags((cur) => [...(cur ?? []), { productId: p.id, title: p.title, thumbnail_url: p.thumbnail_url, timestampSeconds: t }].sort((a, b) => a.timestampSeconds - b.timestampSeconds));
    setSearch("");
  };
  const save = async () => {
    setBusy(true);
    try {
      await api.patch(`/api/videos/${video.id}/products`, { products: (tags ?? []).map((t) => ({ productId: t.productId, timestampSeconds: t.timestampSeconds })) });
      toast({ title: "Saved" });
      onClose();
    } catch (e) {
      toast({ title: "Couldn't save", description: errMsg(e) ?? "Try again.", variant: "error" });
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" role="dialog" aria-modal="true">
      <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto border border-itv-border bg-itv-surface p-5">
        <h2 className="text-[15px] font-extrabold">{video.title}</h2>
        <p className="mt-1 text-[12px] text-itv-muted">Each product shows for 20 seconds from the time you set.</p>

        <div className="mt-4 space-y-2">
          {tags === null ? (
            <p className="text-[13px] text-itv-muted">Loading…</p>
          ) : tags.length ? (
            tags.map((t, i) => (
              <div key={`${t.productId}-${i}`} className="flex items-center gap-3 border border-itv-border p-2 text-[13px]">
                <span className="w-12 font-mono text-itv-muted">{clock(t.timestampSeconds)}</span>
                <span className="min-w-0 flex-1 truncate">{t.title}</span>
                <button className="text-[12px] text-itv-muted hover:text-white" onClick={() => setTags(tags.filter((_, j) => j !== i))}>
                  Remove
                </button>
              </div>
            ))
          ) : (
            <p className="text-[13px] text-itv-muted">None yet.</p>
          )}
        </div>

        <div className="mt-5 grid grid-cols-[90px_1fr] gap-2">
          <input className={field} value={at} onChange={(e) => setAt(e.target.value)} aria-label="Time (minutes:seconds)" />
          <input className={field} placeholder="Find a product to add" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        {found?.items?.length ? (
          <div className="mt-2 border border-itv-border">
            {found.items.map((p) => (
              <button key={p.id} onClick={() => add(p)} className="flex w-full items-center gap-2 px-2 py-2 text-left text-[13px] hover:bg-itv-surface3">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={p.thumbnail_url || "/placeholder.svg"} alt="" className="h-8 w-8 bg-itv-bg object-contain" />
                <span className="truncate">{p.title}</span>
                <span className="ml-auto text-[11px] text-itv-muted">Add at {at}</span>
              </button>
            ))}
          </div>
        ) : null}

        <div className="mt-6 flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button onClick={save} disabled={busy || tags === null}>{busy ? "Saving…" : "Save"}</Button>
        </div>
      </div>
    </div>
  );
}
