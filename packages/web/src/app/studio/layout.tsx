"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

const NAV = [
  { href: "/studio", label: "Dashboard" },
  { href: "/studio/upload", label: "Upload" },
  { href: "/studio/channels", label: "My Channels" },
  { href: "/studio/shop/live", label: "Live Shop" },
  { href: "/studio/haggle", label: "Haggle" },
  { href: "/studio/shop/promote", label: "Promote products" },
  { href: "/studio/moments", label: "Product moments" },
  { href: "/studio/books", label: "Books" },
  { href: "/studio/events", label: "Events" },
  { href: "/studio/print-on-demand", label: "Print on demand" },
  { href: "/studio/community", label: "Community" },
  { href: "/studio/patrons", label: "Patrons" },
  { href: "/studio/analytics", label: "Analytics" },
  { href: "/studio/earnings", label: "Earnings" },
  { href: "/studio/help", label: "Help & setup" },
];

export default function StudioLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const path = usePathname();
  const isActive = (href: string) =>
    href === "/studio" ? path === "/studio" : path.startsWith(href);
  return (
    <div>
      {/* mobile nav */}
      <nav className="md:hidden flex gap-2 overflow-x-auto border-b border-itv-border px-4 py-2">
        {NAV.map((n) => (
          <Link
            key={n.href}
            href={n.href}
            className={`shrink-0 whitespace-nowrap rounded-full px-3 py-1.5 text-xs ${
              isActive(n.href)
                ? "bg-itv-surface2 text-itv-text"
                : "text-itv-muted hover:text-itv-text"
            }`}
          >
            {n.label}
          </Link>
        ))}
      </nav>
      <div className="flex">
        <aside className="hidden w-52 shrink-0 border-r border-itv-border p-4 md:block">
          <Link href="/" className="mb-4 block px-2 font-display text-[11px] uppercase tracking-[2px] text-itv-muted hover:text-itv-accent">
            ← Influence TV
          </Link>
          <p className="mb-4 px-2 font-display text-sm">Creator Studio</p>
          <nav className="space-y-1">
            {NAV.map((n) => (
              <Link
                key={n.href}
                href={n.href}
                className={`block rounded px-3 py-2 text-sm ${
                  isActive(n.href) ? "bg-itv-surface2 text-itv-text" : "text-itv-muted hover:text-itv-text"
                }`}
              >
                {n.label}
              </Link>
            ))}
          </nav>
        </aside>
        <div className="flex-1">{children}</div>
      </div>
    </div>
  );
}
