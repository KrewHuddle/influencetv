import type { Metadata } from "next";
import localFont from "next/font/local";
import "./globals.css";
import { Providers } from "@/components/layout/Providers";
import { AppShell } from "@/components/layout/AppShell";

// House type, shared with the Influence TV Nation site: condensed headlines,
// plain body, mono for timecodes / prices / countdowns.
// Self-hosted (see ./fonts/README.md) so the production build never depends
// on fetching Google Fonts, which failed intermittently in CI.
const display = localFont({
  src: [
    { path: "./fonts/barlow-condensed-latin-600-normal.woff2", weight: "600", style: "normal" },
    { path: "./fonts/barlow-condensed-latin-700-normal.woff2", weight: "700", style: "normal" },
    { path: "./fonts/barlow-condensed-latin-800-normal.woff2", weight: "800", style: "normal" },
  ],
  variable: "--font-display-face",
  display: "swap",
  fallback: ["Arial Narrow", "sans-serif"],
});
const body = localFont({
  src: [
    { path: "./fonts/barlow-latin-400-normal.woff2", weight: "400", style: "normal" },
    { path: "./fonts/barlow-latin-500-normal.woff2", weight: "500", style: "normal" },
    { path: "./fonts/barlow-latin-600-normal.woff2", weight: "600", style: "normal" },
    { path: "./fonts/barlow-latin-700-normal.woff2", weight: "700", style: "normal" },
  ],
  variable: "--font-body-face",
  display: "swap",
  fallback: ["Arial", "sans-serif"],
});
const mono = localFont({
  src: [
    { path: "./fonts/jetbrains-mono-latin-400-normal.woff2", weight: "400", style: "normal" },
    { path: "./fonts/jetbrains-mono-latin-500-normal.woff2", weight: "500", style: "normal" },
    { path: "./fonts/jetbrains-mono-latin-600-normal.woff2", weight: "600", style: "normal" },
  ],
  variable: "--font-mono-face",
  display: "swap",
  fallback: ["ui-monospace", "monospace"],
});

export const metadata: Metadata = {
  title: "Influence TV Network | Stories. Culture. Faith. Life.",
  description: "Free live channels and on-demand shows from the Influence TV Network.",
  metadataBase: new URL("https://influencetvnetwork.com"),
  openGraph: {
    title: "Influence TV Network",
    description: "Stories. Culture. Faith. Life. Free live channels and on-demand shows.",
    images: [{ url: "/art/brand/network-banner-1920x1080.png", width: 1920, height: 1080 }],
  },
  twitter: { card: "summary_large_image", images: ["/art/brand/network-banner-1920x1080.png"] },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className={`${display.variable} ${body.variable} ${mono.variable}`}>
      <body className="min-h-screen bg-itv-bg text-itv-text antialiased">
        <a
          href="#content"
          className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-toast focus:rounded-md focus:bg-itv-accent focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-itv-on-accent"
        >
          Skip to content
        </a>
        <Providers>
          <AppShell>{children}</AppShell>
        </Providers>
      </body>
    </html>
  );
}
