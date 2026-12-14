"use client";
import type { ReactNode } from "react";
import { Film } from "lucide-react";
import { cn } from "@/lib/cn";
import { safeHref } from "@/lib/factory";

/** Remote or signed thumbnail. Plain <img>: hosts vary per source, so next/image can't allowlist them. */
export function Thumb({
  src,
  alt,
  className,
}: {
  src: string | null | undefined;
  alt: string;
  className?: string;
}) {
  const href = safeHref(src);
  return (
    <div className={cn("relative shrink-0 overflow-hidden rounded bg-itv-surface3", className)}>
      {href ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={href}
          alt={alt}
          loading="lazy"
          referrerPolicy="no-referrer"
          className="h-full w-full object-cover"
        />
      ) : (
        <div className="grid h-full w-full place-items-center text-itv-faint">
          <Film size={20} aria-hidden />
        </div>
      )}
    </div>
  );
}

export function PageHeader({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <p className="text-[10px] uppercase tracking-[0.2em] text-itv-muted">Media Factory</p>
        <h1 className="font-display text-2xl">{title}</h1>
        {subtitle ? <p className="mt-1 max-w-3xl text-sm text-itv-muted">{subtitle}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

export function Kpi({
  label,
  value,
  sub,
  tone,
}: {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  tone?: "live" | "warn" | "success" | "gold";
}) {
  const color =
    tone === "live"
      ? "text-itv-live"
      : tone === "warn"
        ? "text-itv-warn"
        : tone === "success"
          ? "text-itv-success"
          : tone === "gold"
            ? "text-itv-gold"
            : "text-itv-text";
  return (
    <div className="rounded-lg border border-itv-border bg-itv-surface px-4 py-3">
      <p className="text-[10px] font-medium uppercase tracking-wider text-itv-muted">{label}</p>
      <p className={cn("mt-1 font-display text-2xl tabular-nums", color)}>{value}</p>
      {sub ? <p className="mt-0.5 text-xs text-itv-muted">{sub}</p> : null}
    </div>
  );
}

export function ErrorLine({ children }: { children: ReactNode }) {
  if (!children) return null;
  return (
    <p role="alert" className="rounded-md border border-itv-live bg-itv-live-dim px-3 py-2 text-sm text-itv-live">
      {children}
    </p>
  );
}

export function Section({
  title,
  actions,
  children,
  className,
}: {
  title: string;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("rounded-lg border border-itv-border bg-itv-surface", className)}>
      <div className="flex items-center justify-between gap-2 border-b border-itv-border px-4 py-2.5">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-itv-muted">{title}</h2>
        {actions}
      </div>
      <div className="p-4">{children}</div>
    </section>
  );
}

export function ExtLink({ href, children, className }: { href: string | null | undefined; children: ReactNode; className?: string }) {
  const safe = safeHref(href);
  if (!safe) return <span className={className}>{children}</span>;
  return (
    <a href={safe} target="_blank" rel="noopener noreferrer nofollow" className={cn("text-itv-accent hover:underline", className)}>
      {children}
    </a>
  );
}
