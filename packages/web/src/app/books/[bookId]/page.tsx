"use client";
import { useEffect, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import useSWR from "swr";
import { swrFetcher } from "@/lib/api";
import { useCartStore } from "@/store/cartStore";
import { Button } from "@/components/ui/Button";
import { PriceTag } from "@/components/ui/PriceTag";
import { MakeOffer } from "@/components/shop/MakeOffer";
import { BookCard } from "@/components/shop/BookCard";
import { rememberSourceFromUrl } from "@/lib/haggleSource";
import { FORMAT_LABEL, FORMAT_NOTE, type Book } from "@/lib/books";

interface Resp {
  book: Book;
  seller: { id: string; displayName: string | null; avatarUrl: string | null } | null;
  moreByAuthor: Book[];
}

export default function BookPage({ params }: { params: { bookId: string } }) {
  const router = useRouter();
  const add = useCartStore((s) => s.add);
  const { data, error, mutate } = useSWR<Resp>(`/api/books/${params.bookId}`, swrFetcher, { shouldRetryOnError: false });
  const [picked, setPicked] = useState<string | null>(null);
  // Keep the video or channel the buyer came from, so its creator is credited.
  useEffect(() => void rememberSourceFromUrl(), []);

  if (error)
    return (
      <div className="flex flex-col items-start gap-3 p-8">
        <p className="text-sm text-itv-muted">Couldn&apos;t load this book.</p>
        <Button size="sm" variant="subtle" onClick={() => mutate()}>Try again</Button>
      </div>
    );
  if (!data) return <div className="p-8 text-sm text-itv-muted">Loading…</div>;

  const { book, seller, moreByAuthor } = data;
  const format = book.formats.find((f) => f.productId === picked) ?? book.formats[0];
  const soldOut = !!format && !format.isDigital && format.trackInventory && format.inventoryCount <= 0;

  const addToCart = () => {
    if (!format) return;
    add({
      productId: format.productId,
      title: `${book.title} — ${FORMAT_LABEL[format.format]}`,
      priceCents: format.priceCents,
      quantity: 1,
      thumbnail: book.coverUrl,
      digital: format.isDigital,
    });
  };

  return (
    <div className="mx-auto max-w-5xl px-6 py-8">
      <div className="grid gap-8 md:grid-cols-[320px_1fr]">
        <div className="relative mx-auto aspect-[2/3] w-full max-w-[320px] overflow-hidden rounded-xl bg-itv-surface2 shadow-lg">
          {book.coverUrl && (
            <Image src={book.coverUrl} alt={book.title} fill priority unoptimized sizes="320px" className="object-cover" />
          )}
        </div>

        <div>
          <h1 className="font-display text-3xl leading-tight">{book.title}</h1>
          {book.subtitle && <p className="mt-1 text-lg text-itv-muted">{book.subtitle}</p>}
          <p className="mt-2 text-sm">
            by{" "}
            <Link href={`/authors/${book.sellerId}`} className="font-medium text-itv-accent hover:underline">
              {book.authorName}
            </Link>
          </p>

          <div className="mt-6 grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Format">
            {book.formats.map((f) => {
              const on = f.productId === format?.productId;
              return (
                <button
                  key={f.productId}
                  role="radio"
                  aria-checked={on}
                  onClick={() => setPicked(f.productId)}
                  className={`rounded-lg border p-3 text-left transition-colors ${on ? "border-itv-accent bg-itv-surface2" : "border-itv-border bg-itv-surface hover:border-itv-muted"}`}
                >
                  <span className="flex items-baseline justify-between gap-2">
                    <span className="text-sm font-semibold">{FORMAT_LABEL[f.format]}</span>
                    <PriceTag cents={f.priceCents} compareAtCents={f.compareAtPriceCents} size="sm" />
                  </span>
                  <span className="mt-0.5 block text-xs text-itv-muted">{FORMAT_NOTE[f.format]}</span>
                </button>
              );
            })}
          </div>

          {format && (
            <div className="mt-5">
              {soldOut ? (
                <p className="text-sm font-medium text-itv-live">Sold out</p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  <Button onClick={addToCart}>Add to Cart</Button>
                  <Button
                    variant="ghost"
                    onClick={() => {
                      addToCart();
                      router.push("/shop/checkout");
                    }}
                  >
                    Buy Now
                  </Button>
                </div>
              )}
              {!format.isDigital && format.shippingCents > 0 && (
                <p className="mt-2 text-xs text-itv-faint">Shipping ${(format.shippingCents / 100).toFixed(2)}</p>
              )}
              {format.acceptsOffers && !soldOut && <MakeOffer productId={format.productId} priceCents={format.priceCents} />}
            </div>
          )}

          {book.sampleUrl && (
            <a href={book.sampleUrl} target="_blank" rel="noopener" className="mt-5 inline-block text-sm font-medium text-itv-accent hover:underline">
              Read a free sample
            </a>
          )}

          {book.description && <p className="mt-6 whitespace-pre-line text-sm leading-relaxed text-itv-muted">{book.description}</p>}

          <dl className="mt-6 grid grid-cols-3 gap-3 text-xs text-itv-muted">
            {book.pageCount && (<div><dt className="text-itv-faint">Pages</dt><dd>{book.pageCount}</dd></div>)}
            {book.publishedYear && (<div><dt className="text-itv-faint">Published</dt><dd>{book.publishedYear}</dd></div>)}
            {book.isbn && (<div><dt className="text-itv-faint">ISBN</dt><dd>{book.isbn}</dd></div>)}
          </dl>
        </div>
      </div>

      {moreByAuthor.length > 0 && (
        <section className="mt-12">
          <h2 className="mb-3 font-display text-lg">More from {seller?.displayName ?? book.authorName}</h2>
          <div className="grid grid-cols-2 gap-5 sm:grid-cols-4 md:grid-cols-6">
            {moreByAuthor.map((b) => <BookCard key={b.id} book={{ ...b, formats: b.formats ?? [] }} />)}
          </div>
        </section>
      )}
    </div>
  );
}
