"use client";
import { useState } from "react";
import useSWR from "swr";
import { api, swrFetcher } from "@/lib/api";
import { useToast } from "@/components/ui/Toast";

type Platform = "facebook" | "youtube" | "tiktok" | "custom";
interface Destination {
  id: string;
  platform: Platform;
  label: string;
  rtmp_url: string;
  key_last4: string | null;
  show_qr: boolean;
  enabled: boolean;
  status: { state: "off" | "connecting" | "live" | "error"; error?: string | null };
}
interface State {
  live: boolean;
  liveSince: string | null;
  destinations: Destination[];
  pinned: { productId: string; title: string; price: number; buyUrl: string } | null;
}
interface Product { id: string; title: string; base_price_cents: number; thumbnail_url: string | null }

const errMsg = (e: unknown) =>
  (e as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error?.message ?? "That didn't work";
const money = (c: number) => `$${(c / 100).toFixed(2)}`;
const btn = "px-3 py-1.5 text-[11px] font-bold uppercase tracking-[1px]";
const field = "mt-1 w-full border border-itv-border bg-itv-bg px-3 py-2 text-[13px]";

const HELP: Record<Platform, string> = {
  facebook: "In Facebook, open Live Producer, choose Streaming software, and copy the stream key. Use a persistent key so you don't have to change it each time.",
  youtube: "In YouTube Studio, open Go live → Stream, and copy the stream key.",
  tiktok: "TikTok gives a server URL and stream key only to some accounts (LIVE access, usually 1,000+ followers). Sell on TikTok through TikTok Shop; TikTok never gets the QR code.",
  custom: "Any service that takes an RTMP or RTMPS server address and stream key.",
};

const STATE: Record<Destination["status"]["state"], { text: string; cls: string }> = {
  off: { text: "Waiting for you to go live", cls: "bg-itv-surface2 text-itv-muted" },
  connecting: { text: "Connecting…", cls: "bg-itv-surface2 text-itv-text" },
  live: { text: "Live", cls: "bg-itv-live text-white" },
  error: { text: "Problem", cls: "bg-itv-live-dim text-itv-text" },
};

export function LiveSellTab({ channelId }: { channelId: string }) {
  const { toast } = useToast();
  const base = `/api/restream/channels/${channelId}`;
  const { data, mutate } = useSWR<State>(base, swrFetcher, { refreshInterval: 5000 });
  const { data: prod } = useSWR<{ products: Product[] }>(`${base}/products`, swrFetcher);
  const [adding, setAdding] = useState(false);
  const [platform, setPlatform] = useState<Platform>("facebook");
  const [streamKey, setStreamKey] = useState("");
  const [rtmpUrl, setRtmpUrl] = useState("");
  const [showQr, setShowQr] = useState(true);
  const [busy, setBusy] = useState(false);

  const run = async (fn: () => Promise<unknown>, done?: string) => {
    setBusy(true);
    try {
      await fn();
      if (done) toast({ title: done });
      void mutate();
    } catch (e) {
      toast({ title: errMsg(e), variant: "error" });
    } finally {
      setBusy(false);
    }
  };

  const add = () =>
    run(async () => {
      await api.post(`${base}/destinations`, {
        platform,
        streamKey,
        ...(rtmpUrl.trim() ? { rtmpUrl: rtmpUrl.trim() } : {}),
        ...(platform === "tiktok" ? {} : { showQr }),
      });
      setStreamKey("");
      setRtmpUrl("");
      setAdding(false);
    }, "Saved");

  const needsUrl = platform === "tiktok" || platform === "custom";

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast({ title: "Buy link copied", description: "Paste it as a comment on Facebook and pin it." });
    } catch {
      window.prompt("Copy the buy link", text);
    }
  };

  return (
    <div className="space-y-8">
      <section className="border border-itv-border bg-itv-surface px-5 py-4">
        <p className="text-[11px] font-bold uppercase tracking-[2px] text-itv-faint">Go Live &amp; Sell</p>
        <p className="mt-1 text-[15px]">
          {data?.live ? (
            <span className="font-bold text-itv-live">● You&apos;re live. Copies are going out to the places below.</span>
          ) : (
            <>Go live from the <strong>Schedule</strong> tab (Go live) or from streaming software with your channel&apos;s stream key. Everything turned on below starts on its own when you do.</>
          )}
        </p>
        <p className="mt-2 text-[12px] text-itv-muted">
          Running an auction? Start it from <a href="/studio/shop/live" className="font-bold text-itv-accent">Studio → Shop → Live</a>. While it runs, the QR code on Facebook and YouTube switches to &quot;scan to bid&quot; with the current price.
        </p>
        <p className="mt-2 text-[12px] text-itv-muted">
          Viewers on Influence TV buy from the product card. On Facebook and YouTube they scan the QR code on screen, or tap the buy link you post in the comments.
        </p>
      </section>

      <section>
        <h3 className="mb-3 text-[16px] font-black">Product on screen</h3>
        {data?.pinned ? (
          <div className="flex flex-wrap items-center gap-3 border border-itv-accent bg-itv-surface px-4 py-3 text-[13px]">
            <div className="flex-1">
              <p className="font-bold">{data.pinned.title} · {money(data.pinned.price)}</p>
              <p className="break-all text-[12px] text-itv-muted">{data.pinned.buyUrl}</p>
            </div>
            <button className={`${btn} bg-itv-accent text-itv-on-accent`} onClick={() => copy(data.pinned!.buyUrl)}>Copy buy link</button>
            <button className={`${btn} bg-itv-surface2`} disabled={busy} onClick={() => run(() => api.post(`${base}/unpin`), "Taken off screen")}>Take off screen</button>
          </div>
        ) : (
          <p className="text-[13px] text-itv-muted">Nothing on screen. Tap a product to show it.</p>
        )}
        <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {(prod?.products ?? []).map((p) => (
            <button
              key={p.id}
              disabled={busy}
              onClick={() => run(() => api.post(`${base}/pin`, { productId: p.id }), `Showing ${p.title}`)}
              className={`flex items-center gap-3 border px-3 py-2 text-left text-[13px] ${data?.pinned?.productId === p.id ? "border-itv-accent bg-itv-surface" : "border-itv-border bg-itv-bg hover:bg-itv-surface"}`}
            >
              {p.thumbnail_url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={p.thumbnail_url} alt="" className="h-10 w-10 object-cover" />
              ) : (
                <span className="h-10 w-10 bg-itv-surface2" />
              )}
              <span className="flex-1">{p.title}<br /><span className="text-itv-muted">{money(p.base_price_cents)}</span></span>
            </button>
          ))}
          {prod && prod.products.length === 0 && <p className="text-[13px] text-itv-muted">No approved products yet. Add them in Haggle TV.</p>}
        </div>
      </section>

      <section>
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-[16px] font-black">Also stream to</h3>
          {!adding && (data?.destinations.length ?? 0) < 5 && (
            <button className={`${btn} bg-itv-accent text-itv-on-accent`} onClick={() => setAdding(true)}>Add a place</button>
          )}
        </div>

        {data?.destinations.length === 0 && !adding && (
          <p className="text-[13px] text-itv-muted">Add your Facebook Page (or YouTube) and your live show goes there too.</p>
        )}

        <div className="space-y-2">
          {data?.destinations.map((d) => {
            const st = d.enabled ? STATE[d.status.state] : { text: "Off", cls: "bg-itv-surface2 text-itv-muted" };
            return (
              <div key={d.id} className="flex flex-wrap items-center gap-3 border border-itv-border bg-itv-surface px-4 py-3 text-[13px]">
                <div className="min-w-[200px] flex-1">
                  <p className="font-bold">{d.label}</p>
                  <p className="text-[12px] text-itv-muted">
                    Key ending {d.key_last4 ?? "····"} · {d.show_qr ? "QR code on screen" : "No QR code"}
                  </p>
                  {d.enabled && d.status.state === "error" && d.status.error && (
                    <p className="text-[12px] text-itv-live">{d.status.error}</p>
                  )}
                </div>
                <span className={`px-2 py-1 text-[11px] font-bold ${st.cls}`}>{st.text}</span>
                {d.platform !== "tiktok" && (
                  <button className={`${btn} bg-itv-surface2`} disabled={busy}
                    onClick={() => run(() => api.patch(`${base}/destinations/${d.id}`, { showQr: !d.show_qr }))}>
                    {d.show_qr ? "Hide QR" : "Show QR"}
                  </button>
                )}
                <button className={`${btn} bg-itv-surface2`} disabled={busy}
                  onClick={() => run(() => api.patch(`${base}/destinations/${d.id}`, { enabled: !d.enabled }))}>
                  {d.enabled ? "Turn off" : "Turn on"}
                </button>
                <button className={`${btn} bg-itv-surface2`} disabled={busy}
                  onClick={() => { if (window.confirm(`Remove ${d.label}?`)) void run(() => api.delete(`${base}/destinations/${d.id}`), "Removed"); }}>
                  Remove
                </button>
              </div>
            );
          })}
        </div>

        {adding && (
          <div className="mt-3 space-y-3 border border-itv-border bg-itv-surface px-4 py-4 text-[13px]">
            <label className="block">
              Where
              <select className={field} value={platform} onChange={(e) => setPlatform(e.target.value as Platform)}>
                <option value="facebook">Facebook Page</option>
                <option value="youtube">YouTube</option>
                <option value="tiktok">TikTok</option>
                <option value="custom">Other (RTMP)</option>
              </select>
            </label>
            <p className="text-[12px] text-itv-muted">{HELP[platform]}</p>
            {needsUrl && (
              <label className="block">
                Server URL
                <input className={field} value={rtmpUrl} onChange={(e) => setRtmpUrl(e.target.value)} placeholder="rtmp://…" />
              </label>
            )}
            <label className="block">
              Stream key
              <input className={field} type="password" autoComplete="off" value={streamKey} onChange={(e) => setStreamKey(e.target.value)} />
            </label>
            {platform !== "tiktok" && (
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={showQr} onChange={(e) => setShowQr(e.target.checked)} />
                Put the &quot;scan to buy&quot; QR code on screen
              </label>
            )}
            <div className="flex gap-2">
              <button className={`${btn} bg-itv-accent text-itv-on-accent`} disabled={busy || streamKey.trim().length < 4 || (needsUrl && !rtmpUrl.trim())} onClick={add}>Save</button>
              <button className={`${btn} bg-itv-surface2`} onClick={() => setAdding(false)}>Cancel</button>
            </div>
            <p className="text-[11px] text-itv-faint">The stream key is stored encrypted and never shown again.</p>
          </div>
        )}
      </section>
    </div>
  );
}
