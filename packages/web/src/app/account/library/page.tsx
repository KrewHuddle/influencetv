"use client";
import { useState } from "react";
import Image from "next/image";
import Link from "next/link";
import useSWR from "swr";
import { apiGet, swrFetcher } from "@/lib/api";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/components/ui/Toast";
import { Button } from "@/components/ui/Button";
import { FORMAT_LABEL, type BookFormat } from "@/lib/books";

interface Item {
  orderId: string;
  orderNumber: string;
  boughtAt: string;
  productId: string;
  title: string;
  thumbnailUrl: string | null;
  bookFormat: BookFormat | null;
  ready: boolean;
  bookId: string | null;
  bookTitle: string | null;
  authorName: string | null;
  coverUrl: string | null;
}

export default function LibraryPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const { data, error } = useSWR<{ items: Item[] }>(user ? "/api/orders/library" : null, swrFetcher, { shouldRetryOnError: false });
  const [busy, setBusy] = useState<string | null>(null);

  const download = async (it: Item) => {
    setBusy(it.productId);
    try {
      const r = await apiGet<{ downloadUrl: string }>(`/api/orders/${it.orderId}/download?productId=${it.productId}`);
      window.location.href = r.downloadUrl;
    } catch {
      toast({ title: "Download failed", description: "Try again in a moment.", variant: "error" });
    } finally {
      setBusy(null);
    }
  };

  if (!user)
    return (
      <div className="p-8 text-sm text-itv-muted">
        <Link href="/login?next=/account/library" className="text-itv-accent hover:underline">Sign in</Link> to see your library.
      </div>
    );

  const items = data?.items ?? [];
  return (
    <div className="mx-auto max-w-3xl px-6 py-8">
      <h1 className="font-display text-2xl">My library</h1>
      <p className="mt-1 text-sm text-itv-muted">Ebooks and audiobooks you&apos;ve bought. Download them as often as you like.</p>
      {error && <p className="mt-6 text-sm text-itv-muted">Couldn&apos;t load your library.</p>}
      {!error && !data && <p className="mt-6 text-sm text-itv-muted">Loading…</p>}
      {data && items.length === 0 && (
        <p className="mt-6 text-sm text-itv-muted">
          Nothing here yet. <Link href="/books" className="text-itv-accent hover:underline">Browse books</Link>
        </p>
      )}
      <ul className="mt-6 space-y-3">
        {items.map((it) => (
          <li key={`${it.orderId}-${it.productId}`} className="flex items-center gap-4 rounded-lg border border-itv-border bg-itv-surface p-3">
            <div className="relative h-20 w-14 shrink-0 overflow-hidden rounded bg-itv-surface2">
              {(it.coverUrl ?? it.thumbnailUrl) && (
                <Image src={(it.coverUrl ?? it.thumbnailUrl)!} alt="" fill unoptimized sizes="56px" className="object-cover" />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">{it.bookTitle ?? it.title}</p>
              <p className="text-xs text-itv-muted">
                {[it.authorName, it.bookFormat ? FORMAT_LABEL[it.bookFormat] : null].filter(Boolean).join(" · ")}
              </p>
            </div>
            {it.ready ? (
              <Button size="sm" disabled={busy === it.productId} onClick={() => download(it)}>
                {busy === it.productId ? "Getting link…" : "Download"}
              </Button>
            ) : (
              <span className="text-xs text-itv-faint">Being prepared</span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
