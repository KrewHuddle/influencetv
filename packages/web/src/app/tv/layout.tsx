import type { Metadata, Viewport } from "next";

export const metadata: Metadata = {
  title: "Influence TV Network",
  robots: { index: false },
};
export const viewport: Viewport = { width: 1920, initialScale: 1 };

/**
 * The 10-foot interface: what the TV apps show. Sized in vw so one layout
 * holds from 720p to 4K, with no pointer and no page chrome.
 */
export default function TVLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="tv-root fixed inset-0 cursor-none select-none overflow-hidden bg-itv-bg text-itv-text">
      {children}
    </div>
  );
}
