"use client";
import { useState } from "react";
import Link from "next/link";
import useSWR from "swr";
import { api, apiPost, swrFetcher } from "@/lib/api";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/components/ui/Toast";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";

interface Connection {
  id: string;
  shopId: string;
  shopTitle: string | null;
  shippingCents: number;
  status: string;
  lastError: string | null;
  lastSyncedAt: string | null;
  forSale: number;
  inReview: number;
}
interface PodOrder {
  id: string;
  orderNumber: string;
  status: string;
  printifyOrderId: string | null;
  printifyStatus: string | null;
  problem: string | null;
  tracking: string | null;
  createdAt: string;
}
interface Shop {
  id: string;
  title: string;
  salesChannel: string;
  isApi: boolean;
}

const errMsg = (err: unknown, fallback: string): string =>
  (err as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error?.message ?? fallback;

export default function PrintOnDemandPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const { data, mutate } = useSWR<{ connection: Connection | null; orders: PodOrder[] }>(user ? "/api/pod/printify" : null, swrFetcher, {
    shouldRetryOnError: false,
  });
  const [token, setToken] = useState("");
  const [shops, setShops] = useState<Shop[] | null>(null);
  const [shopId, setShopId] = useState("");
  const [shipping, setShipping] = useState("4.99");
  const [busy, setBusy] = useState<string | null>(null);

  const run = async (what: string, fn: () => Promise<void>) => {
    setBusy(what);
    try {
      await fn();
    } catch (err) {
      toast({ title: "That didn't work", description: errMsg(err, "Try again."), variant: "error" });
    } finally {
      setBusy(null);
    }
  };

  const findShops = () =>
    run("shops", async () => {
      const r = await apiPost<{ shops: Shop[] }>("/api/pod/printify/shops", { token });
      setShops(r.shops);
      const api_ = r.shops.find((s) => s.isApi) ?? r.shops[0];
      setShopId(api_?.id ?? "");
    });

  const connect = () =>
    run("connect", async () => {
      const r = await apiPost<{ imported: number; skipped: number }>("/api/pod/printify/connect", {
        token,
        shopId,
        shippingCents: Math.round(Number(shipping || 0) * 100),
      });
      setToken("");
      setShops(null);
      toast({ title: "Printify connected", description: `${r.imported} product${r.imported === 1 ? "" : "s"} imported.` });
      await mutate();
    });

  const c = data?.connection;
  if (!user) return <p className="text-sm text-itv-muted">Sign in to connect print on demand.</p>;

  return (
    <div className="max-w-3xl">
      <h1 className="font-display text-2xl">Print on demand</h1>
      <p className="mt-1 text-sm text-itv-muted">
        Connect Printify and your shirts, hoodies, mugs and more sell on Haggle TV with no Shopify store. Buyers pay here; each order
        goes to Printify automatically to be printed and shipped, and tracking comes back to the buyer. Printify charges your Printify
        account for printing and shipping, and your Haggle TV payout is the sale price plus the shipping you charge, less the 12% fee.
      </p>

      {!data && <p className="mt-6 text-sm text-itv-muted">Loading…</p>}

      {data && !c && (
        <div className="mt-6 space-y-5 rounded-xl border border-itv-border bg-itv-surface p-5">
          <ol className="list-decimal space-y-2 pl-5 text-sm text-itv-muted">
            <li>
              In Printify, add a store for Haggle TV: <strong className="text-itv-text">My Stores → Add new store → API</strong>. Put
              the products you want to sell in it.
            </li>
            <li>
              Make an access token: <strong className="text-itv-text">My Profile → Connections → Generate</strong>, with all
              permissions. Printify shows it only once.
            </li>
            <li>Paste it below. We keep it encrypted and never show it again.</li>
          </ol>
          <label className="block">
            <span className="mb-1.5 block text-xs font-medium uppercase tracking-wide text-itv-muted">Printify access token</span>
            <textarea
              rows={3}
              value={token}
              onChange={(e) => {
                setToken(e.target.value.trim());
                setShops(null);
              }}
              autoComplete="off"
              spellCheck={false}
              className="w-full rounded-lg border border-itv-border bg-itv-bg px-3 py-2 font-mono text-xs"
              placeholder="eyJ0eXAiOiJKV1Qi…"
            />
          </label>
          {!shops ? (
            <Button disabled={!token || busy === "shops"} onClick={findShops}>{busy === "shops" ? "Checking…" : "Find my stores"}</Button>
          ) : shops.length === 0 ? (
            <p className="text-sm text-itv-live">That account has no stores. Add an API store in Printify, then try again.</p>
          ) : (
            <div className="space-y-3">
              <label className="block">
                <span className="mb-1.5 block text-xs font-medium uppercase tracking-wide text-itv-muted">Store to sell from</span>
                <select value={shopId} onChange={(e) => setShopId(e.target.value)} className="w-full rounded-lg border border-itv-border bg-itv-bg px-2 py-2 text-sm">
                  {shops.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.title} ({s.isApi ? "API store" : s.salesChannel})
                    </option>
                  ))}
                </select>
              </label>
              {!shops.find((s) => s.id === shopId)?.isApi && (
                <p className="text-xs text-itv-live">
                  Pick an API store. Products in a Shopify or Etsy store are tied to that store and can&apos;t be ordered from here.
                </p>
              )}
              <Input
                label="Shipping you charge per item ($)"
                inputMode="decimal"
                value={shipping}
                onChange={(e) => setShipping(e.target.value)}
              />
              <p className="text-xs text-itv-faint">Printify&apos;s US tee shipping is about $4. Charge at least that, or build it into your prices.</p>
              <Button disabled={!shopId || busy === "connect"} onClick={connect}>
                {busy === "connect" ? "Connecting and importing…" : "Connect and import products"}
              </Button>
            </div>
          )}
        </div>
      )}

      {c && (
        <>
          <div className="mt-6 rounded-xl border border-itv-border bg-itv-surface p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-itv-success">Printify connected</p>
                <p className="font-display text-lg">{c.shopTitle ?? `Store ${c.shopId}`}</p>
                <p className="text-xs text-itv-muted">
                  {c.forSale} for sale{c.inReview ? ` · ${c.inReview} in review` : ""}
                  {c.lastSyncedAt ? ` · synced ${new Date(c.lastSyncedAt).toLocaleString()}` : ""}
                </p>
                {c.lastError && <p className="mt-1 text-xs text-itv-live">{c.lastError}</p>}
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  disabled={busy === "sync"}
                  onClick={() =>
                    run("sync", async () => {
                      const r = await apiPost<{ imported: number }>("/api/pod/printify/sync");
                      toast({ title: "Products updated", description: `${r.imported} product${r.imported === 1 ? "" : "s"} from Printify.` });
                      await mutate();
                    })
                  }
                >
                  {busy === "sync" ? "Syncing…" : "Sync products"}
                </Button>
                <Link href="/studio/shop">
                  <Button size="sm" variant="subtle">See products</Button>
                </Link>
              </div>
            </div>
            <div className="mt-4 flex flex-wrap items-end gap-3">
              <div className="w-40">
                <Input
                  label="Shipping per item ($)"
                  inputMode="decimal"
                  defaultValue={(c.shippingCents / 100).toFixed(2)}
                  onBlur={(e) =>
                    void run("ship", async () => {
                      await api.patch("/api/pod/printify", { shippingCents: Math.round(Number(e.target.value || 0) * 100) });
                      await mutate();
                    })
                  }
                />
              </div>
              <button
                className="pb-2 text-xs text-itv-muted hover:text-itv-live"
                onClick={() => {
                  if (!window.confirm("Disconnect Printify? Your Printify products come off sale on Haggle TV.")) return;
                  void run("disc", async () => {
                    await api.delete("/api/pod/printify");
                    await mutate();
                  });
                }}
              >
                Disconnect
              </button>
            </div>
            <p className="mt-3 text-xs text-itv-faint">
              New products: add them to your API store in Printify and press Publish there. They show up here automatically (or press Sync).
            </p>
          </div>

          <h2 className="mb-2 mt-8 font-display text-lg">Orders sent to Printify</h2>
          {data.orders.length === 0 ? (
            <p className="text-sm text-itv-muted">No print-on-demand orders yet.</p>
          ) : (
            <div className="space-y-2">
              {data.orders.map((o) => (
                <div key={o.id} className="flex flex-wrap items-center gap-3 rounded-lg border border-itv-border bg-itv-surface p-3 text-sm">
                  <span className="font-mono text-xs">{o.orderNumber}</span>
                  <span className="text-xs text-itv-muted">{new Date(o.createdAt).toLocaleDateString()}</span>
                  <span className="text-xs">{o.tracking ? `Shipped · ${o.tracking}` : o.printifyStatus ? `Printify: ${o.printifyStatus}` : o.status}</span>
                  {o.problem && <span className="w-full text-xs text-itv-live">{o.problem}</span>}
                  {!o.printifyOrderId && (o.status === "paid" || o.status === "processing") && (
                    <Button
                      size="sm"
                      variant="subtle"
                      className="ml-auto"
                      disabled={busy === o.id}
                      onClick={() =>
                        run(o.id, async () => {
                          const r = await apiPost<{ result: string }>(`/api/pod/printify/orders/${o.id}/retry`);
                          toast({ title: r.result === "sent" ? "Sent to Printify" : "Still not sent", description: r.result === "sent" ? undefined : "See the problem shown on the order." });
                          await mutate();
                        })
                      }
                    >
                      Send again
                    </Button>
                  )}
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
