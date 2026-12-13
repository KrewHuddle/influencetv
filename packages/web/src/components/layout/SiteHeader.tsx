"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Search, ShoppingBag } from "lucide-react";
import { useCartStore } from "@/store/cartStore";
import { AccountMenu } from "./AccountMenu";

// What a viewer comes for first; the rest of the network sits behind it.
const PRIMARY = [
  { href: "/", label: "Home" },
  { href: "/live", label: "Live TV" },
  { href: "/browse", label: "On Demand" },
  { href: "/transit", label: "Transit TV" },
] as const;
const SECONDARY = [
  { href: "/training", label: "Learn" },
  { href: "/shop", label: "Shop" },
  { href: "/community", label: "Community" },
  { href: "/get-on-influence", label: "Get on Influence" },
] as const;

/** Network logo: the IN mark beside the wordmark. */
export function Wordmark({ className = "" }: { className?: string }) {
  return (
    <Link href="/" aria-label="Influence TV Network, home" className={`flex shrink-0 items-center gap-2.5 leading-none ${className}`}>
      <svg viewBox="0 0 512 512" aria-hidden className="h-9 w-9 shrink-0">
        <rect x="24" y="24" width="464" height="464" rx="20" fill="#373d40" />
        <rect x="88" y="84" width="98" height="314" fill="#ef00d8" />
        <path d="M215 84h70l87 124V84h55v314h-62l-95-130v130h-55z" fill="#ef00d8" />
      </svg>
      <span className="block">
        <span className="block font-display text-[25px] font-bold uppercase tracking-[-0.5px] text-itv-text">
          Influence <span className="text-itv-accent">TV</span>
        </span>
        <span className="mt-0.5 block text-[8px] font-semibold uppercase tracking-[0.5em] text-itv-cyan">
          Network
        </span>
      </span>
    </Link>
  );
}

/**
 * Viewer-facing top navigation, all screen sizes. A hairline appears under it
 * once the page scrolls.
 */
export function SiteHeader() {
  const path = usePathname();
  const router = useRouter();
  const [scrolled, setScrolled] = useState(false);
  const [query, setQuery] = useState("");
  const cartCount = useCartStore((s) => s.items.reduce((n, i) => n + i.quantity, 0));
  const openCart = useCartStore((s) => s.toggle);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  const isActive = (href: string) => (href === "/" ? path === "/" : path.startsWith(href));

  const submitSearch = (e: React.FormEvent) => {
    e.preventDefault();
    const q = query.trim();
    if (!q) return;
    setQuery("");
    router.push(`/search?q=${encodeURIComponent(q)}`);
  };

  const linkClass = (href: string, quiet = false) =>
    `relative py-2 text-[14px] transition-colors ${
      isActive(href)
        ? "font-semibold text-itv-text after:absolute after:inset-x-0 after:-bottom-[13px] after:h-[2px] after:bg-itv-accent"
        : `${quiet ? "text-itv-faint" : "text-itv-muted"} hover:text-itv-text`
    }`;

  return (
    <header
      className={`fixed inset-x-0 top-0 z-header h-[var(--topbar-h)] bg-itv-bg/95 backdrop-blur transition-[border-color] duration-200 ${
        scrolled ? "border-b border-itv-border2" : "border-b border-transparent"
      }`}
    >
      <div className="mx-auto flex h-full max-w-[1600px] items-center gap-8 px-4 sm:px-8 lg:px-16">
        <Wordmark />

        <nav aria-label="Main" className="hidden items-center gap-7 lg:flex">
          {PRIMARY.map((l) => (
            <Link key={l.href} href={l.href} className={linkClass(l.href)}>
              {l.href === "/live" ? (
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-1.5 w-1.5 rounded-full bg-itv-live" />
                  {l.label}
                </span>
              ) : (
                l.label
              )}
            </Link>
          ))}
          <span aria-hidden className="h-4 w-px bg-itv-border" />
          {SECONDARY.map((l) => (
            <Link key={l.href} href={l.href} className={linkClass(l.href, true)}>
              {l.label}
            </Link>
          ))}
        </nav>

        <div className="ml-auto flex items-center gap-1 sm:gap-3">
          <form onSubmit={submitSearch} role="search" className="relative hidden md:block">
            <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-itv-faint" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Find shows, channels, people"
              aria-label="Search"
              className="h-9 w-56 border border-itv-border bg-black/40 pl-9 pr-3 text-[13px] text-itv-text outline-none transition-[width,border-color] placeholder:text-itv-faint focus:w-72 focus:border-itv-muted"
            />
          </form>
          <Link
            href="/search"
            aria-label="Search"
            className="grid h-11 w-11 place-items-center text-itv-muted hover:text-itv-text md:hidden"
          >
            <Search size={18} />
          </Link>
          <button
            onClick={() => openCart(true)}
            aria-label={`Cart${cartCount ? `, ${cartCount} items` : ""}`}
            className="relative grid h-11 w-11 place-items-center text-itv-muted transition-colors hover:text-itv-text"
          >
            <ShoppingBag size={18} />
            {cartCount > 0 && (
              <span className="absolute right-1 top-1 grid h-4 min-w-4 place-items-center bg-itv-accent px-1 font-mono text-[10px] font-bold leading-none text-itv-on-accent">
                {cartCount > 9 ? "9+" : cartCount}
              </span>
            )}
          </button>
          <AccountMenu />
        </div>
      </div>
    </header>
  );
}
