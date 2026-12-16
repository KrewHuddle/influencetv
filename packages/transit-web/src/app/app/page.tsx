import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";

export const metadata: Metadata = { title: "Get the app" };

// Live store listings. The env vars can still override them.
const IOS = process.env.NEXT_PUBLIC_APP_STORE_URL || "https://apps.apple.com/app/id6846221358";
const ANDROID =
  process.env.NEXT_PUBLIC_PLAY_STORE_URL || "https://play.google.com/store/apps/details?id=com.gettransittv.app";

// Smart link: phones go straight to their store; computers see both buttons.
export default function AppPage() {
  const ua = headers().get("user-agent") || "";
  if (/iPhone|iPad|iPod/i.test(ua)) redirect(IOS);
  if (/Android/i.test(ua)) redirect(ANDROID);

  return (
    <div className="mx-auto max-w-2xl px-4 py-16 text-center">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/icon.png" alt="" className="mx-auto h-24 w-24 rounded-[22px]" />
      <h1 className="mt-6 font-display text-4xl font-extrabold">Transit TV in your pocket</h1>
      <p className="mt-3 text-tt-muted">
        Swipe through short shows, pick up where you left off, and earn free coins by watching short ads. Your coins and Transit Pass
        work on the web and in the app.
      </p>
      <div className="mt-8 flex flex-wrap justify-center gap-3">
        {IOS ? (
          <a href={IOS} className="rounded-full bg-tt-amber px-6 py-3 font-bold text-tt-on-amber">Download for iPhone</a>
        ) : (
          <span className="rounded-full border border-tt-line px-6 py-3 font-bold text-tt-muted">iPhone: coming soon</span>
        )}
        {ANDROID ? (
          <a href={ANDROID} className="rounded-full bg-tt-amber px-6 py-3 font-bold text-tt-on-amber">Get it on Google Play</a>
        ) : (
          <span className="rounded-full border border-tt-line px-6 py-3 font-bold text-tt-muted">Android: coming soon</span>
        )}
      </div>
    </div>
  );
}
