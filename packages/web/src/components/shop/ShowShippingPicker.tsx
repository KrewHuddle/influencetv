"use client";

import { useEffect, useState } from "react";
import { api, apiGet } from "@/lib/api";

type Mode = "bundle" | "capped" | "free";

/**
 * How buyers pay shipping during a live show. Everything one buyer gets from
 * you in a show ships in one box, so they pay shipping once — or at most a
 * cap you set, or free.
 */
export function ShowShippingPicker() {
  const [mode, setMode] = useState<Mode>("bundle");
  const [cap, setCap] = useState("10.00");
  const [saved, setSaved] = useState<"" | "saving" | "saved" | "error">("");

  useEffect(() => {
    apiGet<{ mode: Mode; capCents: number | null }>("/api/shop/show-shipping")
      .then((r) => {
        setMode(r.mode);
        if (r.capCents != null) setCap((r.capCents / 100).toFixed(2));
      })
      .catch(() => undefined);
  }, []);

  const save = async (m: Mode, c = cap) => {
    setMode(m);
    setSaved("saving");
    try {
      await api.put("/api/shop/show-shipping", { mode: m, capCents: m === "capped" ? Math.round(Number(c) * 100) : null });
      setSaved("saved");
    } catch {
      setSaved("error");
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <label htmlFor="show-ship" className="text-itv-muted">
        Shipping this show
      </label>
      <select
        id="show-ship"
        value={mode}
        onChange={(e) => void save(e.target.value as Mode)}
        className="rounded border border-itv-border bg-itv-surface px-2 py-1"
      >
        <option value="bundle">Combined: buyer pays once per box</option>
        <option value="capped">Buyer pays up to a cap</option>
        <option value="free">Free shipping (you pay)</option>
      </select>
      {mode === "capped" && (
        <span className="flex items-center gap-1">
          <span className="text-itv-muted">max $</span>
          <input
            aria-label="Most a buyer pays for shipping in this show"
            inputMode="decimal"
            value={cap}
            onChange={(e) => setCap(e.target.value)}
            onBlur={() => void save("capped", cap)}
            className="w-20 rounded border border-itv-border bg-itv-surface px-2 py-1"
          />
        </span>
      )}
      <span className="text-xs text-itv-muted" aria-live="polite">
        {saved === "saving" ? "Saving…" : saved === "saved" ? "Saved" : saved === "error" ? "Couldn't save" : ""}
      </span>
    </div>
  );
}
