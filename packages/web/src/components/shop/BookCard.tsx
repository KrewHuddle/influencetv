import Image from "next/image";
import Link from "next/link";
import { fromPrice, money, type Book } from "@/lib/books";

/** A book cover tile for shelves and author pages. */
export function BookCard({ book }: { book: Pick<Book, "id" | "title" | "authorName" | "coverUrl" | "formats"> }) {
  const from = fromPrice(book);
  const signed = book.formats.some((f) => f.format === "signed");
  return (
    <Link href={`/books/${book.id}`} className="group block">
      <div className="relative aspect-[2/3] overflow-hidden rounded-lg bg-itv-surface2 shadow-sm transition-transform group-hover:-translate-y-0.5">
        {book.coverUrl && (
          <Image
            src={book.coverUrl}
            alt={book.title}
            fill
            unoptimized
            sizes="(max-width: 768px) 45vw, 200px"
            className="object-cover"
          />
        )}
        {signed && (
          <span className="absolute left-2 top-2 rounded-full bg-itv-accent px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white">
            Signed copies
          </span>
        )}
      </div>
      <p className="mt-2 line-clamp-2 text-sm font-medium text-itv-text">{book.title}</p>
      <p className="text-xs text-itv-muted">{book.authorName}</p>
      {from != null && <p className="mt-0.5 text-xs text-itv-text">From {money(from)}</p>}
    </Link>
  );
}
