"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { ApiError, api } from "@/lib/api";
import { dollars, type TransitConfig } from "@/lib/types";
import { useAuth } from "@/store/auth";
import { reloadWallet } from "./Session";
import { Button, Coin } from "./ui";

/**
 * A locked episode on the web: its price in coins, buying coins or the
 * Transit Pass (Stripe), or the app for free coins from ads.
 */
export function Unlock({ videoId, episode, price, onUnlocked }: { videoId: string; episode: number; price: number; onUnlocked: () => void }) {
  const path = usePathname();
  const { user, wallet, ready } = useAuth();
  const [config, setConfig] = useState<TransitConfig | null>(null);
  const [step, setStep] = useState<"choose" | "coins">("choose");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.get<TransitConfig>("/api/transit/config").then(setConfig).catch(() => undefined);
  }, []);

  const coins = wallet?.coins ?? 0;
  const spend = async () => {
    setBusy("spend");
    setError(null);
    try {
      await api.post("/api/transit/me/unlock", { videoId, method: "coins" });
      await reloadWallet();
      onUnlocked();
    } catch (e) {
      if (e instanceof ApiError && e.code === "NOT_ENOUGH_COINS") setStep("coins");
      else setError(e instanceof Error ? e.message : "Couldn't unlock");
    } finally {
      setBusy(null);
    }
  };
  const checkout = async (item: string) => {
    setBusy(item);
    setError(null);
    try {
      const { url } = await api.post<{ url: string }>("/api/transit/me/checkout", { item });
      window.location.href = url;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Checkout isn't available right now");
      setBusy(null);
    }
  };

  return (
    <div className="w-full max-w-md rounded-lg border border-tt-line bg-tt-raised p-6 text-left shadow-2xl">
      <p className="text-xs font-bold uppercase tracking-wider text-tt-muted">Episode {episode}</p>
      <h2 className="mt-1 font-display text-2xl font-extrabold">{step === "coins" ? "Get coins" : "Keep watching"}</h2>

      {!ready ? null : !user ? (
        <>
          <p className="mt-3 text-sm text-tt-muted">Sign in to unlock with coins or the Transit Pass. Free accounts get coins every day.</p>
          <Button href={`/login?next=${encodeURIComponent(path)}`} className="mt-5 w-full">Sign in or create a free account</Button>
          <Button href="/app" kind="quiet" className="mt-3 w-full">Earn free coins with ads in the app</Button>
        </>
      ) : step === "choose" ? (
        <>
          <p className="mt-3 flex items-center gap-2 text-sm text-tt-muted">
            <Coin size={14} /> {price} coins to unlock · you have {coins}
          </p>
          <Button onClick={coins >= price ? spend : () => setStep("coins")} disabled={busy === "spend"} className="mt-5 w-full">
            {coins >= price ? `Unlock for ${price} coins` : `Get coins to unlock (${price})`}
          </Button>
          {config ? (
            <div className="mt-5 rounded-md border border-tt-line p-4">
              <p className="font-display font-bold">Transit Pass <span className="font-sans text-sm font-normal text-tt-muted">· every episode, no ads</span></p>
              <div className="mt-3 grid grid-cols-3 gap-2">
                {(["weekly", "monthly", "yearly"] as const).map((p) => (
                  <button
                    key={p}
                    onClick={() => void checkout(`pass_${p}`)}
                    disabled={!!busy}
                    className="rounded-md border border-tt-line bg-tt-bg p-2 text-left hover:border-tt-amber disabled:opacity-50"
                  >
                    <span className="block text-xs text-tt-muted">{p === "weekly" ? "Week" : p === "monthly" ? "Month" : "Year"}</span>
                    <span className="block font-display font-bold text-tt-amber">{dollars(config.pass[p].cents)}</span>
                  </button>
                ))}
              </div>
              <p className="mt-2 text-xs text-tt-muted">Renews automatically. Cancel anytime from your account.</p>
            </div>
          ) : null}
          <Link href="/app" className="mt-4 block text-center text-sm font-semibold text-tt-amber hover:underline">
            Or earn free coins with short ads in the app
          </Link>
        </>
      ) : (
        <>
          <p className="mt-3 text-sm text-tt-muted">This episode is {price} coins. You have {coins}. Coins never expire.</p>
          <ul className="mt-4 space-y-2">
            {(config?.coinPacks ?? []).map((p) => (
              <li key={p.id}>
                <button
                  onClick={() => void checkout(p.id)}
                  disabled={!!busy}
                  className="flex w-full items-center gap-3 rounded-md border border-tt-line bg-tt-bg p-3 text-left hover:border-tt-amber disabled:opacity-50"
                >
                  <Coin size={20} />
                  <span className="flex-1">
                    <span className="block font-semibold">{(p.coins + p.bonus).toLocaleString()} coins</span>
                    {p.bonus ? <span className="block text-xs text-tt-teal">includes {p.bonus} bonus</span> : null}
                  </span>
                  <span className="font-display font-bold text-tt-amber">{busy === p.id ? "…" : dollars(p.cents)}</span>
                </button>
              </li>
            ))}
          </ul>
          <Button kind="quiet" onClick={() => setStep("choose")} className="mt-4 w-full">Back</Button>
        </>
      )}
      {error ? <p className="mt-3 text-sm text-tt-danger">{error}</p> : null}
    </div>
  );
}
