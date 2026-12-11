"use client";
import { useLibrary } from "@/store/library";

export function ListButton({ slug, title, image }: { slug: string; title: string; image: string | null }) {
  const { list, toggle } = useLibrary();
  const saved = list.some((x) => x.slug === slug);
  return (
    <button
      type="button"
      onClick={() => toggle({ slug, title, image })}
      aria-pressed={saved}
      className="inline-flex min-h-[44px] items-center gap-2 rounded-full border border-tt-line bg-tt-raised px-5 font-bold hover:border-tt-muted"
    >
      {saved ? "✓ In My List" : "+ My List"}
    </button>
  );
}

export function ShareButton({ url, title }: { url: string; title: string }) {
  return (
    <button
      type="button"
      onClick={async () => {
        if (navigator.share) await navigator.share({ title, url }).catch(() => undefined);
        else {
          await navigator.clipboard.writeText(url);
          alert("Link copied");
        }
      }}
      className="inline-flex min-h-[44px] items-center gap-2 rounded-full border border-tt-line bg-tt-raised px-5 font-bold hover:border-tt-muted"
    >
      Share
    </button>
  );
}
