"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import { useAuth } from "@/store/auth";
import { Coin } from "./ui";

const NAV = [
  { href: "/", label: "Home" },
  { href: "/for-you", label: "For You" },
  { href: "/browse", label: "Browse" },
  { href: "/my-list", label: "My List" },
];

export function Header() {
  const path = usePathname();
  const router = useRouter();
  const { user, wallet, ready } = useAuth();
  const [q, setQ] = useState("");
  const active = (h: string) => (h === "/" ? path === "/" : path.startsWith(h));

  return (
    <header className="sticky top-0 z-40 border-b border-tt-line bg-[rgba(11,16,32,0.92)] backdrop-blur">
      <div className="flex h-16 items-center gap-4 px-4 sm:gap-6 sm:px-8">
        <Link href="/" className="flex items-center gap-2" aria-label="Transit TV home">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/icon.png" alt="" className="h-8 w-8 rounded-md" />
          <span className="hidden font-display text-lg font-extrabold sm:inline">Transit TV</span>
        </Link>
        <nav className="no-scrollbar flex gap-4 overflow-x-auto text-sm font-semibold sm:gap-6">
          {NAV.map((n) => (
            <Link key={n.href} href={n.href} className={`whitespace-nowrap ${active(n.href) ? "text-tt-amber" : "text-tt-muted hover:text-tt-ink"}`}>
              {n.label}
            </Link>
          ))}
        </nav>
        <form
          className="ml-auto hidden md:block"
          onSubmit={(e) => {
            e.preventDefault();
            router.push(`/search?q=${encodeURIComponent(q)}`);
          }}
        >
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search shows"
            aria-label="Search shows"
            className="w-56 rounded-full border border-tt-line bg-tt-raised px-4 py-2 text-sm placeholder:text-tt-muted"
          />
        </form>
        <Link href="/search" className="ml-auto text-tt-muted md:hidden" aria-label="Search">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
        </Link>
        <Link href="/app" className="hidden whitespace-nowrap rounded-full border border-tt-line px-4 py-2 text-sm font-semibold hover:border-tt-muted lg:inline-block">
          Get the app
        </Link>
        {!ready ? (
          <span className="w-16" />
        ) : user ? (
          <Link href="/wallet" className="flex items-center gap-2 rounded-full border border-tt-line bg-tt-raised px-3 py-1.5 text-sm font-bold" aria-label={`${wallet?.coins ?? 0} coins`}>
            <Coin size={16} />
            {(wallet?.coins ?? 0).toLocaleString()}
          </Link>
        ) : (
          <Link href={`/login?next=${encodeURIComponent(path)}`} className="whitespace-nowrap rounded-full bg-tt-amber px-4 py-2 text-sm font-bold text-tt-on-amber">
            Log in
          </Link>
        )}
      </div>
    </header>
  );
}
