import Link from "next/link";

/** "Better in the app" strip, as on the category leaders' show pages. */
export function AppBanner() {
  return (
    <div className="flex items-center gap-3 border-b border-tt-line bg-tt-raised px-4 py-2.5 text-sm sm:px-8">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/icon.png" alt="" className="h-8 w-8 rounded-md" />
      <p className="flex-1">
        <span className="font-semibold">Watch on the go in the Transit TV app.</span>{" "}
        <span className="hidden text-tt-muted sm:inline">Free coins from ads and your place saved on every device.</span>
      </p>
      <Link href="/app" className="rounded-full bg-tt-amber px-4 py-1.5 font-bold text-tt-on-amber">
        Open
      </Link>
    </div>
  );
}
