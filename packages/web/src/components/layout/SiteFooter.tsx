import Link from "next/link";
import { Wordmark } from "./SiteHeader";

const COLUMNS: Array<{ title: string; links: Array<{ href: string; label: string }> }> = [
  {
    title: "Watch",
    links: [
      { href: "/live", label: "Live TV" },
      { href: "/browse", label: "On Demand" },
      { href: "/search", label: "Search" },
    ],
  },
  {
    title: "Network",
    links: [
      { href: "/training", label: "Learn" },
      { href: "/shop", label: "Shop" },
      { href: "/community", label: "Community" },
    ],
  },
  {
    title: "Account",
    links: [
      { href: "/login", label: "Sign in" },
      { href: "/register", label: "Create account" },
      { href: "/advertise", label: "Advertise" },
      { href: "/get-on-influence", label: "Submit your content" },
      { href: "/partners/start", label: "Start a channel" },
      { href: "/partners", label: "Partners" },
      { href: "/content-standards", label: "Content standards" },
      { href: "/activate", label: "Activate a TV" },
    ],
  },
];

export function SiteFooter() {
  return (
    <footer className="mt-20 border-t border-itv-border2 bg-itv-surface">
      <div className="mx-auto grid max-w-[1600px] gap-10 px-4 py-12 sm:px-8 md:grid-cols-[1.4fr_repeat(3,1fr)] lg:px-16">
        <div>
          <Wordmark />
          <p className="mt-4 max-w-xs text-[14px] leading-relaxed text-itv-muted">
            Stories. Culture. Faith. Life. Free live channels and on-demand shows, on the web and
            on your TV.
          </p>
        </div>
        {COLUMNS.map((col) => (
          <nav key={col.title} aria-label={col.title}>
            <p className="itv-eyebrow">{col.title}</p>
            <ul className="mt-4 space-y-2.5">
              {col.links.map((l) => (
                <li key={l.href}>
                  <Link href={l.href} className="text-[14px] text-itv-muted transition-colors hover:text-itv-text">
                    {l.label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        ))}
      </div>
      <div className="border-t border-itv-border2">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-3 px-4 py-5 text-[12px] text-itv-faint sm:px-8 lg:px-16">
          <p>© {new Date().getFullYear()} Influence TV Network</p>
          <p className="flex gap-5">
            <Link href="/terms" className="hover:text-itv-text">Terms of Service</Link>
            <Link href="/privacy" className="hover:text-itv-text">Privacy Policy</Link>
            <Link href="/support" className="hover:text-itv-text">Help</Link>
          </p>
        </div>
      </div>
    </footer>
  );
}
