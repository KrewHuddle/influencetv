"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { dollars, type TransitConfig } from "@/lib/types";
import { reloadWallet } from "@/components/Session";
import { Button, Coin } from "@/components/ui";
import { useAuth } from "@/store/auth";

interface Ledger { id: string; delta: number; reason: string; created_at: string; episode_title: string | null }
const REASON: Record<string, string> = { purchase: "Bought coins", unlock: "Unlocked", daily_bonus: "Daily bonus", grant: "Gift from Transit TV", refund: "Refund" };

/** Coins & Pass: balance, daily bonus, buy coins or the Pass (Stripe), history. */
export default function WalletPage() {
  const { user, wallet, ready } = useAuth();
  const [config, setConfig] = useState<TransitConfig | null>(null);
  const [history, setHistory] = useState<Ledger[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    api.get<TransitConfig>("/api/transit/config").then(setConfig).catch(() => undefined);
  }, []);
  useEffect(() => {
    if (!user) return;
    void reloadWallet();
    api.get<Ledger[]>("/api/transit/me/history").then(setHistory).catch(() => undefined);
    if (new URLSearchParams(window.location.search).get("bought")) setNote("Thank you. Your purchase may take a few seconds to show.");
  }, [user]);

  if (!ready) return null;
  if (!user) {
    return (
      <div className="mx-auto mt-16 max-w-md px-4 text-center">
        <h1 className="font-display text-3xl font-extrabold">Coins & Pass</h1>
        <p className="mt-3 text-tt-muted">Log in to see your coins and Transit Pass.</p>
        <Button href="/login?next=/wallet" className="mt-6">Log in</Button>
      </div>
    );
  }

  const checkout = async (item: string) => {
    setBusy(item);
    try {
      const { url } = await api.post<{ url: string }>("/api/transit/me/checkout", { item });
      window.location.href = url;
    } catch (e) {
      setNote(e instanceof Error ? e.message : "Checkout isn't available right now");
      setBusy(null);
    }
  };
  const claim = async () => {
    setBusy("bonus");
    try {
      const r = await api.post<{ given: number }>("/api/transit/me/daily-bonus");
      await reloadWallet();
      setNote(r.given ? `+${r.given} coins. Come back tomorrow for more.` : "Already claimed today.");
      api.get<Ledger[]>("/api/transit/me/history").then(setHistory).catch(() => undefined);
    } finally {
      setBusy(null);
    }
  };
  const pass = wallet?.pass && new Date(wallet.pass.current_period_end) > new Date() ? wallet.pass : null;

  return (
    <div className="mx-auto max-w-3xl px-4 py-10 sm:px-8">
      <h1 className="font-display text-3xl font-extrabold">Coins & Pass</h1>
      <p className="mt-1 text-sm text-tt-muted">{user.email}</p>
      {note ? <p className="mt-4 rounded-md border border-tt-line bg-tt-raised px-4 py-3 text-sm">{note}</p> : null}

      <section className="mt-6 flex flex-wrap items-center gap-4 rounded-lg border border-tt-line bg-tt-raised p-6">
        <Coin size={36} />
        <div className="flex-1">
          <p className="font-display text-4xl font-extrabold">{(wallet?.coins ?? 0).toLocaleString()}</p>
          <p className="text-sm text-tt-muted">coins · never expire</p>
        </div>
        {wallet?.bonusAvailable ? (
          <Button kind="quiet" onClick={claim} disabled={busy === "bonus"}>Claim today&apos;s {config?.dailyBonusCoins ?? 10} free coins</Button>
        ) : (
          <span className="text-sm text-tt-muted">Today&apos;s bonus claimed</span>
        )}
      </section>

      <section className="mt-6 rounded-lg border border-tt-line bg-tt-raised p-6">
        <h2 className="font-display text-xl font-bold">Transit Pass</h2>
        {pass ? (
          <p className="mt-2 text-tt-teal">
            You have the {pass.plan} pass. It {pass.cancel_at_period_end ? "ends" : "renews"} on {new Date(pass.current_period_end).toLocaleDateString()}.
          </p>
        ) : (
          <>
            <p className="mt-1 text-sm text-tt-muted">Every episode of every show, no ads. Renews automatically; cancel anytime.</p>
            <div className="mt-4 grid gap-3 sm:grid-cols-3">
              {config
                ? (["weekly", "monthly", "yearly"] as const).map((p) => (
                    <button key={p} onClick={() => void checkout(`pass_${p}`)} disabled={!!busy} className="rounded-md border border-tt-line bg-tt-bg p-4 text-left hover:border-tt-amber disabled:opacity-50">
                      <span className="block text-sm text-tt-muted">{p === "weekly" ? "Weekly" : p === "monthly" ? "Monthly" : "Yearly"}</span>
                      <span className="mt-1 block font-display text-2xl font-bold text-tt-amber">{dollars(config.pass[p].cents)}</span>
                      {p === "yearly" ? <span className="block text-xs text-tt-teal">about {dollars(Math.round(config.pass.yearly.cents / 52))} a week</span> : null}
                    </button>
                  ))
                : null}
            </div>
          </>
        )}
      </section>

      <section className="mt-6 rounded-lg border border-tt-line bg-tt-raised p-6">
        <h2 className="font-display text-xl font-bold">Buy coins</h2>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          {(config?.coinPacks ?? []).map((p) => (
            <button key={p.id} onClick={() => void checkout(p.id)} disabled={!!busy} className="flex items-center gap-3 rounded-md border border-tt-line bg-tt-bg p-4 text-left hover:border-tt-amber disabled:opacity-50">
              <Coin size={22} />
              <span className="flex-1">
                <span className="block font-semibold">{(p.coins + p.bonus).toLocaleString()} coins</span>
                {p.bonus ? <span className="block text-xs text-tt-teal">includes {p.bonus} bonus</span> : null}
              </span>
              <span className="font-display font-bold text-tt-amber">{busy === p.id ? "…" : dollars(p.cents)}</span>
            </button>
          ))}
        </div>
        <p className="mt-3 text-xs text-tt-muted">Payments by Stripe. In the app, the same coins can be bought with Apple or Google, and short ads unlock episodes free.</p>
      </section>

      {history.length ? (
        <section className="mt-6">
          <h2 className="font-display text-xl font-bold">Coin activity</h2>
          <ul className="mt-3 divide-y divide-tt-line">
            {history.map((h) => (
              <li key={h.id} className="flex items-center justify-between py-3 text-sm">
                <span>
                  {REASON[h.reason] ?? h.reason}
                  {h.episode_title ? `: ${h.episode_title}` : ""}
                  <span className="block text-xs text-tt-muted">{new Date(h.created_at).toLocaleDateString()}</span>
                </span>
                <span className={`font-bold ${h.delta > 0 ? "text-tt-teal" : "text-tt-muted"}`}>{h.delta > 0 ? "+" : ""}{h.delta}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <p className="mt-8 text-sm">
        <button
          onClick={async () => {
            await fetch("/api/auth/logout", { method: "POST", credentials: "same-origin" }).catch(() => undefined);
            useAuth.getState().clear();
            window.location.href = "/";
          }}
          className="font-semibold text-tt-muted hover:text-tt-ink"
        >
          Log out
        </button>
        {" · "}
        <Link href="https://influencetvnetwork.com/account" className="font-semibold text-tt-muted hover:text-tt-ink">Account settings</Link>
      </p>
    </div>
  );
}
