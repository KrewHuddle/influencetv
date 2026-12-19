"use client";

import { useState } from "react";
import { apiPost } from "@/lib/api";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";

interface Rate {
  rateId: string;
  carrier: string;
  service: string;
  amountCents: number;
  days: number | null;
}

const money = (c: number) => `$${(c / 100).toFixed(2)}`;
const errMsg = (e: unknown, fallback: string) =>
  (e as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error?.message ?? fallback;

// Common box sizes, so most sellers just pick one and weigh it.
const BOXES = [
  { label: "Padded envelope (10×13)", l: 13, w: 10, h: 1 },
  { label: "Small box (8×6×4)", l: 8, w: 6, h: 4 },
  { label: "Medium box (12×10×6)", l: 12, w: 10, h: 6 },
  { label: "Large box (16×12×10)", l: 16, w: 12, h: 10 },
];

/** Buy a prepaid label for an order's box; its cost comes out of the sale. */
export function LabelBuyer({ orderId, onDone }: { orderId: string; onDone: () => void }) {
  const { toast } = useToast();
  const [box, setBox] = useState(1);
  const [lb, setLb] = useState("0");
  const [oz, setOz] = useState("8");
  const [rates, setRates] = useState<Rate[] | null>(null);
  const [payout, setPayout] = useState(0);
  const [busy, setBusy] = useState(false);
  const [label, setLabel] = useState<string | null>(null);

  const quote = async () => {
    const weightOz = (Number(lb) || 0) * 16 + (Number(oz) || 0);
    if (weightOz < 1) {
      toast({ title: "Enter the package weight", variant: "error" });
      return;
    }
    const b = BOXES[box];
    setBusy(true);
    try {
      const r = await apiPost<{ rates: Rate[]; payoutCents: number }>(`/api/shop/orders/${orderId}/label-rates`, {
        weightOz,
        lengthIn: b.l,
        widthIn: b.w,
        heightIn: b.h,
      });
      setRates(r.rates);
      setPayout(r.payoutCents);
      if (!r.rates.length) toast({ title: "No shipping options came back", description: "Check both addresses.", variant: "error" });
    } catch (e) {
      toast({ title: "Couldn't get shipping prices", description: errMsg(e, "Try again."), variant: "error" });
    } finally {
      setBusy(false);
    }
  };

  const buy = async (r: Rate) => {
    setBusy(true);
    try {
      const res = await apiPost<{ labelUrl: string; trackingNumber: string; orders: number }>(`/api/shop/orders/${orderId}/label`, { rateId: r.rateId });
      setLabel(res.labelUrl);
      toast({ title: "Label ready", description: `Tracking ${res.trackingNumber}. The buyer was emailed.` });
      onDone();
    } catch (e) {
      toast({ title: "Couldn't buy the label", description: errMsg(e, "Try again."), variant: "error" });
    } finally {
      setBusy(false);
    }
  };

  if (label)
    return (
      <a href={label} target="_blank" rel="noreferrer" className="inline-block bg-itv-cyan px-3 py-1.5 text-xs font-bold text-black">
        Print label (PDF)
      </a>
    );

  const field = "rounded border border-itv-border bg-itv-bg px-2 py-1.5 text-sm";
  return (
    <div className="mt-3 space-y-2 border-t border-itv-border pt-3 text-sm">
      <p className="text-xs font-semibold text-itv-muted">Prepaid label (cost comes out of this sale)</p>
      <div className="flex flex-wrap items-center gap-2">
        <select aria-label="Box size" value={box} onChange={(e) => setBox(Number(e.target.value))} className={field}>
          {BOXES.map((b, i) => (
            <option key={b.label} value={i}>
              {b.label}
            </option>
          ))}
        </select>
        <input aria-label="Pounds" inputMode="numeric" value={lb} onChange={(e) => setLb(e.target.value)} className={`${field} w-14`} />
        <span className="text-xs text-itv-muted">lb</span>
        <input aria-label="Ounces" inputMode="numeric" value={oz} onChange={(e) => setOz(e.target.value)} className={`${field} w-14`} />
        <span className="text-xs text-itv-muted">oz</span>
        <Button size="sm" variant="subtle" disabled={busy} onClick={() => void quote()}>
          See prices
        </Button>
      </div>
      {rates && rates.length > 0 && (
        <ul className="space-y-1">
          {rates.map((r) => (
            <li key={r.rateId} className="flex items-center justify-between gap-2">
              <span>
                {r.carrier} {r.service}
                {r.days ? <span className="text-xs text-itv-muted"> · {r.days} day{r.days === 1 ? "" : "s"}</span> : null}
              </span>
              <Button size="sm" disabled={busy} onClick={() => void buy(r)}>
                Buy {money(r.amountCents)}
              </Button>
            </li>
          ))}
          <li className="text-[11px] text-itv-faint">You&apos;ll be paid {money(payout)} for this box, less the label.</li>
        </ul>
      )}
    </div>
  );
}
