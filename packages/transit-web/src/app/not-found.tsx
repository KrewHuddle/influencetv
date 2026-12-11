import Link from "next/link";

export default function NotFound() {
  return (
    <div className="px-4 py-24 text-center">
      <h1 className="font-display text-3xl font-extrabold">Wrong stop</h1>
      <p className="mt-2 text-tt-muted">That page isn&apos;t here. It may have moved.</p>
      <Link href="/browse" className="mt-6 inline-block rounded-full bg-tt-amber px-6 py-3 font-bold text-tt-on-amber">Browse shows</Link>
    </div>
  );
}
