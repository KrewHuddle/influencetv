import Link from "next/link";

/** Who runs the service, as shown on the legal pages. Confirm before launch. */
export const LEGAL = {
  service: "Influence TV Network",
  operator: "Influence TV Network",
  contactEmail: "support@influencetvnetwork.com",
  updated: "December 12, 2026",
};

export function LegalPage({ title, intro, children }: { title: string; intro: string; children: React.ReactNode }) {
  return (
    <div className="mx-auto max-w-3xl px-4 pb-8 pt-10 sm:px-8">
      <p className="itv-eyebrow">Legal</p>
      <h1 className="mt-2 font-display text-[44px] font-extrabold leading-[0.9] tracking-[-0.02em] sm:text-[56px]">{title}</h1>
      <p className="mt-3 text-[13px] text-itv-faint">Last updated {LEGAL.updated}</p>
      <p className="mt-6 text-[16px] leading-relaxed text-itv-muted">{intro}</p>
      <div className="mt-8 space-y-8 text-[15px] leading-relaxed text-itv-muted [&_a]:text-itv-text [&_a]:underline [&_h2]:font-display [&_h2]:text-[24px] [&_h2]:font-bold [&_h2]:leading-tight [&_h2]:text-itv-text [&_li]:mt-1.5 [&_p]:mt-3 [&_ul]:mt-3 [&_ul]:list-disc [&_ul]:pl-5">
        {children}
      </div>
      <p className="mt-12 border-t border-itv-border pt-6 text-[13px] text-itv-faint">
        See also <Link href="/terms" className="text-itv-text underline">Terms of Service</Link> and{" "}
        <Link href="/privacy" className="text-itv-text underline">Privacy Policy</Link>.
      </p>
    </div>
  );
}
