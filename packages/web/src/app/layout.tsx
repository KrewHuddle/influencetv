import type { Metadata } from "next";
import { Barlow, Barlow_Condensed, JetBrains_Mono } from "next/font/google";
import "./globals.css";
import { Providers } from "@/components/layout/Providers";
import { AppShell } from "@/components/layout/AppShell";

// House type, shared with the Influence TV Nation site: condensed headlines,
// plain body, mono for timecodes / prices / countdowns.
const display = Barlow_Condensed({
  subsets: ["latin"],
  weight: ["600", "700", "800"],
  variable: "--font-display-face",
  display: "swap",
});
const body = Barlow({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-body-face",
  display: "swap",
});
const mono = JetBrains_Mono({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-mono-face",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Influence TV Network | Stories. Culture. Faith. Life.",
  description: "Free live channels and on-demand shows from the Influence TV Network.",
  metadataBase: new URL("https://app.influencetvnetwork.com"),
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
