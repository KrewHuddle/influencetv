import Link from "next/link";

/** The frame around sign-in, sign-up and password pages. */
export function AuthShell({ eyebrow, title, intro, children, footer }: { eyebrow: string; title: string; intro?: string; children: React.ReactNode; footer?: React.ReactNode }) {
  return (
    <div className="grid min-h-[calc(100vh-4rem)] place-items-center px-4 py-12">
      <div className="w-full max-w-[420px]">
        <p className="itv-eyebrow">{eyebrow}</p>
        <h1 className="mt-2 font-display text-[44px] font-extrabold leading-[0.9] tracking-[-0.02em]">{title}</h1>
        {intro ? <p className="mt-3 text-[15px] text-itv-muted">{intro}</p> : null}
        <div className="mt-8 border border-itv-border bg-itv-surface p-6 sm:p-8">{children}</div>
        {footer ? <div className="mt-5 text-[13px] text-itv-muted">{footer}</div> : null}
        <p className="mt-8 text-[12px] text-itv-faint">
          <Link href="/terms" className="hover:text-itv-text">Terms</Link> · <Link href="/privacy" className="hover:text-itv-text">Privacy</Link>
        </p>
      </div>
    </div>
  );
}
