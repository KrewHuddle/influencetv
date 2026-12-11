import type { Metadata, Viewport } from "next";
import "./globals.css";
import { Footer } from "@/components/Footer";
import { Header } from "@/components/Header";
import { Session } from "@/components/Session";

export const metadata: Metadata = {
  metadataBase: new URL("https://gettransittv.com"),
  title: { default: "Transit TV — Short shows that move you", template: "%s | Transit TV" },
  description: "Inspiring short dramas, motivation, business tips, cooking and faith in 1–5 minute episodes. Watch free on the go.",
  icons: { icon: "/favicon.png", apple: "/icon.png" },
  openGraph: { siteName: "Transit TV", type: "website", images: [{ url: "/icon.png", width: 1024, height: 1024 }] },
  appLinks: { ios: { url: "transittv://", app_name: "Transit TV" }, android: { package: "com.gettransittv.app", app_name: "Transit TV" } },
};

export const viewport: Viewport = { themeColor: "#0B1020" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-tt-bg text-tt-ink">
        <Session />
        <Header />
        <main>{children}</main>
        <Footer />
      </body>
    </html>
  );
}
