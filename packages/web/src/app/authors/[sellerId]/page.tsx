"use client";
import Image from "next/image";
import Link from "next/link";
import useSWR from "swr";
import { swrFetcher } from "@/lib/api";
import { BookCard } from "@/components/shop/BookCard";
import { FollowSellerButton } from "@/components/shop/FollowSellerButton";
import type { Book } from "@/lib/books";

interface Resp {
  author: { id: string; displayName: string | null; bio: string | null; avatarUrl: string | null; bannerUrl: string | null };
  books: Book[];
  live: boolean;
}

export default function AuthorPage({ params }: { params: { sellerId: string } }) {
  const { data, error } = useSWR<Resp>(`/api/books/authors/${params.sellerId}`, swrFetcher, { shouldRetryOnError: false });
  if (error) return <div className="p-8 text-sm text-itv-muted">Couldn&apos;t find this author.</div>;
  if (!data) return <div className="p-8 text-sm text-itv-muted">Loading…</div>;
  const { author, books, live } = data;
  const name = author.displayName ?? books[0]?.authorName ?? "Author";

  return (
    <div className="mx-auto max-w-6xl px-6 py-8">
      <div className="flex flex-wrap items-center gap-5">
        <div className="relative h-20 w-20 overflow-hidden rounded-full bg-itv-surface2">
          {author.avatarUrl && <Image src={author.avatarUrl} alt={name} fill unoptimized sizes="80px" className="object-cover" />}
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-xs font-semibold uppercase tracking-[2px] text-itv-accent">Author</p>
          <h1 className="font-display text-3xl">{name}</h1>
          {author.bio && <p className="mt-1 max-w-2xl text-sm text-itv-muted">{author.bio}</p>}
        </div>
        <div className="flex items-center gap-2">
          {live && (
            <Link href="/haggle" className="rounded-full bg-itv-live px-3 py-1.5 text-xs font-semibold uppercase text-white">
              Live now
            </Link>
          )}
          <FollowSellerButton sellerId={author.id} />
        </div>
      </div>

      <h2 className="mb-3 mt-10 font-display text-lg">Books</h2>
      {books.length === 0 ? (
        <p className="text-sm text-itv-muted">No books for sale yet.</p>
      ) : (
        <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 md:grid-cols-5">
          {books.map((b) => <BookCard key={b.id} book={b} />)}
        </div>
      )}
    </div>
  );
}
