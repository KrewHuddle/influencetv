"use client";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useAuth } from "@/hooks/useAuth";
import { LEGAL } from "@/components/layout/LegalPage";
import { HELP_SECTIONS, type HelpGuide } from "@/lib/helpGuides";

function Guide({ g, open, onToggle }: { g: HelpGuide; open: boolean; onToggle: () => void }) {
  return (
    <div id={g.id} className="scroll-mt-6 border border-itv-border bg-itv-surface">
      <button onClick={onToggle} className="flex w-full items-start justify-between gap-4 px-5 py-4 text-left" aria-expanded={open}>
        <span>
          <span className="block text-[15px] font-bold">{g.title}</span>
          <span className="mt-0.5 block text-[13px] text-itv-muted">{g.summary}</span>
        </span>
        <span className="mt-1 text-itv-faint" aria-hidden>{open ? "−" : "+"}</span>
      </button>
      {open && (
        <div className="border-t border-itv-border px-5 pb-5 pt-4">
          <ol className="space-y-3">
            {g.steps.map((s, i) => (
              <li key={i} className="flex gap-3 text-[14px] leading-snug">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-itv-accent text-[12px] font-bold text-itv-on-accent">
                  {i + 1}
                </span>
                <span className="pt-0.5">{s}</span>
              </li>
            ))}
          </ol>
          {g.tip && (
            <p className="mt-4 border-l-2 border-itv-accent bg-itv-bg px-3 py-2 text-[13px] text-itv-muted">
              <strong className="text-itv-text">Tip:</strong> {g.tip}
            </p>
          )}
          {g.link && (
            <Link href={g.link.href} className="mt-4 inline-block bg-itv-accent px-4 py-2 text-[12px] font-bold uppercase tracking-[1px] text-itv-on-accent">
              {g.link.label} →
            </Link>
          )}
        </div>
      )}
    </div>
  );
}

export default function HelpPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === "super_admin";
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string | null>(null);

  // /studio/help#payouts opens that guide.
  useEffect(() => {
    const id = window.location.hash.slice(1);
    if (id) {
      setOpen(id);
      setTimeout(() => document.getElementById(id)?.scrollIntoView({ block: "start" }), 50);
    }
  }, []);

  const sections = useMemo(() => {
    const term = q.trim().toLowerCase();
    return HELP_SECTIONS.map((s) => ({
      ...s,
      guides: s.guides.filter(
        (g) =>
          (!g.admin || isAdmin) &&
          (!term ||
            [g.title, g.summary, g.keywords ?? "", ...g.steps].join(" ").toLowerCase().includes(term))
      ),
    })).filter((s) => s.guides.length);
  }, [q, isAdmin]);

  return (
    <div className="mx-auto max-w-3xl px-6 py-8">
      <h1 className="font-display text-3xl">Help &amp; setup</h1>
      <p className="mt-1 text-[14px] text-itv-muted">Short, step-by-step guides. Tap one to open it.</p>

      <input
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="What do you want to do? Try “upload”, “go live” or “get paid”"
        className="mt-5 w-full border border-itv-border bg-itv-bg px-4 py-3 text-[14px]"
        aria-label="Search help"
      />

      {!q && (
        <div className="mt-5 border border-itv-accent bg-itv-surface px-5 py-4 text-[14px]">
          <p className="font-bold">New here? Do these 4 things in order:</p>
          <ol className="mt-2 list-decimal space-y-1 pl-5">
            <li><a href="#setup-channel" onClick={() => setOpen("setup-channel")} className="text-itv-accent">Set up your channel</a></li>
            <li><a href="#upload" onClick={() => setOpen("upload")} className="text-itv-accent">Upload a video</a></li>
            <li><a href="#on-air" onClick={() => setOpen("on-air")} className="text-itv-accent">Put videos on your live channel</a></li>
            <li><a href="#payouts" onClick={() => setOpen("payouts")} className="text-itv-accent">Set up payouts</a></li>
          </ol>
        </div>
      )}

      {sections.length === 0 && (
        <p className="mt-8 text-[14px] text-itv-muted">No guide matches that. Try another word, or email us below.</p>
      )}

      {sections.map((s) => (
        <section key={s.id} className="mt-10">
          <h2 className="text-[20px] font-black">{s.title}</h2>
          <p className="mb-3 text-[13px] text-itv-muted">{s.blurb}</p>
          <div className="space-y-2">
            {s.guides.map((g) => (
              <Guide key={g.id} g={g} open={open === g.id || Boolean(q)} onToggle={() => setOpen(open === g.id ? null : g.id)} />
            ))}
          </div>
        </section>
      ))}

      <div className="mt-12 border-t border-itv-border pt-6 text-[14px] text-itv-muted">
        Still stuck? Email <a href={`mailto:${LEGAL.contactEmail}`} className="text-itv-accent">{LEGAL.contactEmail}</a> and tell us
        what you were trying to do. A screenshot helps.
      </div>
    </div>
  );
}
