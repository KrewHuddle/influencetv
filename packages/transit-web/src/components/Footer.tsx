import Link from "next/link";

const INFLUENCE = "https://influencetvnetwork.com";

export function Footer() {
  return (
    <footer className="mt-20 border-t border-tt-line px-4 py-10 text-sm text-tt-muted sm:px-8">
      <div className="flex flex-col gap-6 sm:flex-row sm:justify-between">
        <div>
          <p className="font-display text-lg font-extrabold text-tt-ink">Transit TV</p>
          <p className="mt-1">Short shows that move you. From Influence TV Network.</p>
        </div>
        <div className="flex flex-wrap gap-x-6 gap-y-2">
          <Link href="/browse" className="hover:text-tt-ink">Browse</Link>
          <Link href="/app" className="hover:text-tt-ink">Get the app</Link>
          <Link href="/support" className="hover:text-tt-ink">Help</Link>
          <a href={`${INFLUENCE}/terms`} className="hover:text-tt-ink">Terms of Use</a>
          <a href={`${INFLUENCE}/privacy`} className="hover:text-tt-ink">Privacy Policy</a>
          <a href={`${INFLUENCE}/partners`} className="hover:text-tt-ink">Make a show with us</a>
        </div>
      </div>
      <p className="mt-8 text-xs">© {new Date().getFullYear()} Influence TV Network. All rights reserved.</p>
    </footer>
  );
}
