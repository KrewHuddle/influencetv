"use client";
import { useEffect, useState } from "react";
import useSWR from "swr";
import { api, swrFetcher } from "@/lib/api";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { useToast } from "@/components/ui/Toast";

interface Address {
  name: string; line1: string; line2?: string; city: string; state: string; postalCode: string; country: string; phone?: string;
}
const EMPTY: Address = { name: "", line1: "", line2: "", city: "", state: "", postalCode: "", country: "US", phone: "" };
const field = "mt-1 w-full rounded border border-itv-border bg-itv-bg px-3 py-2 text-sm";

/** The address Haggle TV wins ship to (or, for sellers, the ship-from address on labels). */
export function ShippingAddressCard({
  onSaved,
  endpoint = "/api/account/shipping-address",
  title = "Shipping address",
  blurb = "Where the things you win in a live auction are shipped.",
  anchor = "shipping",
}: {
  onSaved?: () => void;
  endpoint?: string;
  title?: string;
  blurb?: string;
  anchor?: string;
}) {
  const { toast } = useToast();
  const { data, mutate } = useSWR<{ address: Address | null }>(endpoint, swrFetcher);
  const [a, setA] = useState<Address>(EMPTY);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (data?.address) setA({ ...EMPTY, ...data.address });
    if (data && !data.address) setEditing(true);
  }, [data]);

  const set = (k: keyof Address) => (e: React.ChangeEvent<HTMLInputElement>) => setA({ ...a, [k]: e.target.value });
  const valid = a.name.trim().length >= 2 && a.line1.trim().length >= 3 && a.city.trim().length >= 2 && a.state.trim().length >= 2 && a.postalCode.trim().length >= 3;

  const save = async () => {
    setBusy(true);
    try {
      await api.put(endpoint, { ...a, country: a.country.toUpperCase() || "US" });
      await mutate();
      setEditing(false);
      toast({ title: `${title} saved` });
      onSaved?.();
    } catch (e) {
      const msg = (e as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error?.message;
      toast({ title: "Couldn't save the address", description: msg ?? "Check each field and try again.", variant: "error" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card id={anchor} className="mt-8 p-5">
      <h2 className="font-display text-lg font-bold text-itv-text">{title}</h2>
      <p className="mb-4 text-sm text-itv-muted">{blurb}</p>
      {!editing && data?.address ? (
        <div className="flex items-start justify-between gap-4 text-sm">
          <p className="leading-relaxed">
            {data.address.name}<br />{data.address.line1}{data.address.line2 ? <><br />{data.address.line2}</> : null}<br />
            {data.address.city}, {data.address.state} {data.address.postalCode}
          </p>
          <Button variant="subtle" size="sm" onClick={() => setEditing(true)}>Change</Button>
        </div>
      ) : (
        <div className="grid gap-3 text-sm sm:grid-cols-2">
          <label className="sm:col-span-2">Full name<input className={field} value={a.name} onChange={set("name")} autoComplete="shipping name" /></label>
          <label className="sm:col-span-2">Street address<input className={field} value={a.line1} onChange={set("line1")} autoComplete="shipping address-line1" /></label>
          <label className="sm:col-span-2">Apt, suite (optional)<input className={field} value={a.line2 ?? ""} onChange={set("line2")} autoComplete="shipping address-line2" /></label>
          <label>City<input className={field} value={a.city} onChange={set("city")} autoComplete="shipping address-level2" /></label>
          <label>State<input className={field} value={a.state} onChange={set("state")} autoComplete="shipping address-level1" /></label>
          <label>ZIP code<input className={field} value={a.postalCode} onChange={set("postalCode")} autoComplete="shipping postal-code" /></label>
          <label>Phone (optional)<input className={field} value={a.phone ?? ""} onChange={set("phone")} autoComplete="tel" /></label>
          <div className="flex gap-2 sm:col-span-2">
            <Button onClick={save} disabled={!valid || busy}>{busy ? "Saving…" : "Save address"}</Button>
            {data?.address && <Button variant="ghost" onClick={() => setEditing(false)}>Cancel</Button>}
          </div>
        </div>
      )}
    </Card>
  );
}
