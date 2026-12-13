"use client";
import { useState } from "react";
import Link from "next/link";
import { CARRIAGE_VERSION } from "@/lib/agreements";

export interface CarriageSignature {
  version: string;
  signerName: string;
  organization?: string;
  agree: true;
}

/**
 * Sign the Non-Exclusive Carriage Agreement and the Content Standards: typed
 * legal name (the signature), optional organization, and two boxes. Calls
 * onChange with a signature once everything is filled in, otherwise null.
 */
export function CarriageAcceptance({ onChange, compact = false }: { onChange: (s: CarriageSignature | null) => void; compact?: boolean }) {
  const [name, setName] = useState("");
  const [org, setOrg] = useState("");
  const [carriage, setCarriage] = useState(false);
  const [standards, setStandards] = useState(false);

  const update = (next: { name?: string; org?: string; carriage?: boolean; standards?: boolean }) => {
    const n = next.name ?? name;
    const o = next.org ?? org;
    const c = next.carriage ?? carriage;
    const s = next.standards ?? standards;
    onChange(
      c && s && n.trim().length >= 2
        ? { version: CARRIAGE_VERSION, signerName: n.trim(), ...(o.trim() ? { organization: o.trim() } : {}), agree: true }
        : null
    );
  };

  const field = "w-full rounded-md border border-itv-border bg-itv-bg px-3 py-2 text-[14px]";
  return (
    <div className={`space-y-3 ${compact ? "text-[13px]" : "text-[14px]"}`}>
      <div className="border border-itv-border bg-itv-bg/40 p-3 text-[13px] text-itv-muted">
        <p className="font-bold text-itv-text">Before anything airs, please read and sign:</p>
        <ul className="mt-1.5 list-disc space-y-1 pl-5">
          <li>
            <Link href="/carriage-agreement" target="_blank" className="text-itv-accent">Non-Exclusive Carriage Agreement</Link>.
            You keep your rights and can show your content anywhere else. Influence TV carries it with ads and shares the ad money.
          </li>
          <li>
            <Link href="/content-standards" target="_blank" className="text-itv-accent">Morality &amp; Content Standards</Link>.
            No sex, nudity or violence, or other destructive behavior or lifestyle, that glorifies or promotes it, unless it serves a clear purpose that ends in a lesson or teaching.
          </li>
        </ul>
      </div>
      <label className="flex items-start gap-2">
        <input type="checkbox" className="mt-1" checked={carriage} onChange={(e) => { setCarriage(e.target.checked); update({ carriage: e.target.checked }); }} />
        <span>I&rsquo;ve read and accept the Non-Exclusive Carriage Agreement (version {CARRIAGE_VERSION}), and I own or have permission for everything in my content.</span>
      </label>
      <label className="flex items-start gap-2">
        <input type="checkbox" className="mt-1" checked={standards} onChange={(e) => { setStandards(e.target.checked); update({ standards: e.target.checked }); }} />
        <span>My content follows the Morality &amp; Content Standards, including the clause on sex, nudity, violence and destructive lifestyles.</span>
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block">
          <span className="mb-1 block text-xs font-medium uppercase tracking-wide text-itv-muted">Your full legal name (signature)</span>
          <input className={field} value={name} maxLength={150} onChange={(e) => { setName(e.target.value); update({ name: e.target.value }); }} placeholder="First and last name" />
        </label>
        <label className="block">
          <span className="mb-1 block text-xs font-medium uppercase tracking-wide text-itv-muted">Signing for (optional)</span>
          <input className={field} value={org} maxLength={200} onChange={(e) => { setOrg(e.target.value); update({ org: e.target.value }); }} placeholder="Company, ministry or church" />
        </label>
      </div>
    </div>
  );
}
