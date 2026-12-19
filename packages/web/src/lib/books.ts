export type BookFormat = "print" | "signed" | "ebook" | "audiobook";

export interface BookFormatListing {
  productId: string;
  format: BookFormat;
  priceCents: number;
  compareAtPriceCents: number | null;
  inventoryCount: number;
  trackInventory: boolean;
  shippingCents: number;
  acceptsOffers: boolean;
  isDigital: boolean;
  /** Author's own view only. */
  status?: string;
  feePercent?: number;
  fileName?: string | null;
  fileReady?: boolean;
}

export interface Book {
  id: string;
  sellerId: string;
  title: string;
  subtitle: string | null;
  authorName: string;
  description: string | null;
  coverUrl: string | null;
  isbn: string | null;
  pageCount: number | null;
  publishedYear: number | null;
  sampleUrl: string | null;
  status: "draft" | "published" | "hidden";
  featured: boolean;
  formats: BookFormatListing[];
}

export const FORMAT_LABEL: Record<BookFormat, string> = {
  print: "Paperback",
  signed: "Signed copy",
  ebook: "Ebook",
  audiobook: "Audiobook",
};

export const FORMAT_NOTE: Record<BookFormat, string> = {
  print: "Shipped by the author",
  signed: "Signed by the author and shipped to you",
  ebook: "PDF or EPUB, download right after you pay",
  audiobook: "Audio files, download right after you pay",
};

export const money = (cents: number): string => `$${(cents / 100).toFixed(2)}`;

/** The lowest price among a book's formats. */
export const fromPrice = (b: Pick<Book, "formats">): number | null =>
  b.formats.length ? Math.min(...b.formats.map((f) => f.priceCents)) : null;
