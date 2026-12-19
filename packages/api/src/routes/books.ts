import { Router, type Router as ExpressRouter } from "express";
import { HeadObjectCommand } from "@aws-sdk/client-s3";
import { query, transaction } from "../config/database";
import { BOOK_FORMATS, formatFeePercent, isDigitalFormat, type BookFormat } from "../services/bookFees";
import { spacesClient, buckets } from "../config/storage";
import { authenticate } from "../middleware/auth";
import { requireRole } from "../middleware/requireRole";
import { asyncHandler } from "../utils/asyncHandler";
import { ok } from "../utils/response";
import { badRequest, forbidden, notFound } from "../middleware/errorHandler";
import { presignUpload } from "../utils/s3";
import type { AuthedRequest } from "../types";

/**
 * Haggle TV books. A book belongs to an approved seller (the author or their
 * publisher) and is sold in formats: print, signed copy, ebook, audiobook.
 * Each format is a product, so everything Haggle TV does with products
 * (video product cards, live selling, flash sales, offers, auctions) works
 * for books with no extra code. Ebooks and audiobooks carry the lower
 * digital fee and are downloaded by the buyer from their library.
 */
const router: ExpressRouter = Router();
const sellerRoles = requireRole("seller", "creator", "super_admin");

const FORMAT_LABEL: Record<BookFormat, string> = {
  print: "Paperback",
  signed: "Signed copy",
  ebook: "Ebook",
  audiobook: "Audiobook",
};

/** File types a buyer can download, by format. */
const FILE_TYPES: Record<"ebook" | "audiobook", Record<string, string>> = {
  ebook: { pdf: "application/pdf", epub: "application/epub+zip" },
  audiobook: { mp3: "audio/mpeg", m4a: "audio/mp4", m4b: "audio/mp4", zip: "application/zip" },
};
const MAX_FILE_BYTES = 2 * 1024 ** 3; // 2 GB

const isUuid = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v);
const str = (v: unknown, max: number): string | null =>
  typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null;
const httpsUrl = (v: unknown): string | null => {
  const s = str(v, 1000);
  if (!s) return null;
  try {
    return new URL(s).protocol === "https:" || s.startsWith("/") ? s : null;
  } catch {
    return s.startsWith("/") ? s : null;
  }
};
const cents = (v: unknown, max = 1_000_000): number | null => {
  const n = Number(v);
  return v == null || v === "" || !Number.isFinite(n) ? null : Math.min(max, Math.max(0, Math.round(n)));
};
const intOrNull = (v: unknown): number | null => {
  const n = Number(v);
  return v == null || v === "" || !Number.isFinite(n) ? null : Math.round(n);
};

async function assertCanSell(userId: string): Promise<void> {
  const { rows } = await query<{ seller_status: string }>("SELECT seller_status FROM users WHERE id = $1", [userId]);
  if (rows[0]?.seller_status === "suspended") throw forbidden("Your shop is paused");
}

interface BookRow {
  id: string;
  seller_id: string;
  title: string;
  author_name: string;
  cover_url: string | null;
  status: string;
}
/** The book, if the caller owns it (or is a super admin). */
async function ownBook(req: AuthedRequest, bookId: string): Promise<BookRow> {
  if (!isUuid(bookId)) throw notFound("Book not found");
  const { rows } = await query<BookRow>(
    "SELECT id, seller_id, title, author_name, cover_url, status FROM books WHERE id = $1",
    [bookId]
  );
  const b = rows[0];
  if (!b) throw notFound("Book not found");
  if (b.seller_id !== req.user!.id && req.user!.role !== "super_admin") throw forbidden("Not your book");
  return b;
}

/** Formats of these books. Public callers see only approved ones. */
async function formatsOf(bookIds: string[], all: boolean) {
  if (bookIds.length === 0) return [];
  const { rows } = await query<Record<string, unknown> & { bookId: string }>(
    `SELECT p.book_id AS "bookId", p.id AS "productId", p.book_format AS "format", p.base_price_cents AS "priceCents",
            p.compare_at_price_cents AS "compareAtPriceCents", p.inventory_count AS "inventoryCount",
            p.track_inventory AS "trackInventory", p.shipping_cents AS "shippingCents", p.accepts_offers AS "acceptsOffers",
            p.is_digital AS "isDigital", p.status, p.platform_fee_percent::float AS "feePercent",
            p.digital_file_name AS "fileName", (p.digital_uploaded_at IS NOT NULL) AS "fileReady"
       FROM products p
      WHERE p.book_id = ANY($1::uuid[]) ${all ? "" : "AND p.status = 'approved' AND (NOT p.is_digital OR p.digital_uploaded_at IS NOT NULL)"}
      ORDER BY array_position(ARRAY['signed','print','ebook','audiobook']::varchar[], p.book_format), p.created_at`,
    [bookIds]
  );
  return rows.map((r) => (all ? r : { ...r, fileName: undefined, status: undefined, feePercent: undefined }));
}

const BOOK_COLS = `b.id, b.seller_id AS "sellerId", b.title, b.subtitle, b.author_name AS "authorName", b.description,
  b.cover_url AS "coverUrl", b.isbn, b.page_count AS "pageCount", b.published_year AS "publishedYear",
  b.sample_url AS "sampleUrl", b.status, b.featured, b.created_at AS "createdAt"`;

/** A published book that has at least one format for sale. */
const PUBLIC_BOOK = `b.status = 'published' AND EXISTS (
  SELECT 1 FROM products p WHERE p.book_id = b.id AND p.status = 'approved'
     AND (NOT p.is_digital OR p.digital_uploaded_at IS NOT NULL))`;

async function withFormats<T extends { id: string }>(books: T[], all = false) {
  const formats = await formatsOf(books.map((b) => b.id), all);
  return books.map((b) => ({ ...b, formats: formats.filter((f) => f.bookId === b.id) }));
}

// ─────────────────────────── public ───────────────────────────

// GET /api/books?featured=1&q=
router.get(
  "/",
  asyncHandler(async (req, res) => {
    const q = str(req.query.q, 100) ?? "";
    const featured = req.query.featured === "1" || req.query.featured === "true";
    const { rows } = await query<{ id: string }>(
      `SELECT ${BOOK_COLS} FROM books b
        WHERE ${PUBLIC_BOOK} AND ($1 = '' OR b.title ILIKE $2 OR b.author_name ILIKE $2) AND (NOT $3 OR b.featured)
        ORDER BY b.featured DESC, b.created_at DESC LIMIT 60`,
      [q, `%${q}%`, featured]
    );
    ok(res, { books: await withFormats(rows) });
  })
);

// GET /api/books/mine (the signed-in author's books, every status)
router.get(
  "/mine",
  authenticate,
  sellerRoles,
  asyncHandler(async (req: AuthedRequest, res) => {
    const { rows } = await query<{ id: string }>(
      `SELECT ${BOOK_COLS} FROM books b WHERE b.seller_id = $1 ORDER BY b.created_at DESC`,
      [req.user!.id]
    );
    ok(res, { books: await withFormats(rows, true), formats: BOOK_FORMATS.map((f) => ({ format: f, label: FORMAT_LABEL[f], feePercent: formatFeePercent(f) })) });
  })
);

// GET /api/books/authors/:sellerId (author storefront)
router.get(
  "/authors/:sellerId",
  asyncHandler(async (req, res) => {
    if (!isUuid(req.params.sellerId)) throw notFound("Author not found");
    const seller = await query(
      `SELECT id, display_name AS "displayName", bio, avatar_url AS "avatarUrl", banner_url AS "bannerUrl"
         FROM users WHERE id = $1`,
      [req.params.sellerId]
    );
    if (!seller.rows[0]) throw notFound("Author not found");
    const { rows } = await query<{ id: string }>(
      `SELECT ${BOOK_COLS} FROM books b WHERE b.seller_id = $1 AND ${PUBLIC_BOOK} ORDER BY b.featured DESC, b.created_at DESC`,
      [req.params.sellerId]
    );
    const live = await query<{ n: number }>(
      "SELECT COUNT(*)::int AS n FROM live_shops WHERE host_id = $1 AND status = 'live'",
      [req.params.sellerId]
    );
    ok(res, { author: seller.rows[0], books: await withFormats(rows), live: (live.rows[0]?.n ?? 0) > 0 });
  })
);

// GET /api/books/:bookId
router.get(
  "/:bookId",
  asyncHandler(async (req, res) => {
    if (!isUuid(req.params.bookId)) throw notFound("Book not found");
    const { rows } = await query<{ id: string; sellerId: string }>(
      `SELECT ${BOOK_COLS} FROM books b WHERE b.id = $1 AND ${PUBLIC_BOOK}`,
      [req.params.bookId]
    );
    if (!rows[0]) throw notFound("Book not found");
    const [book] = await withFormats(rows);
    const author = await query(
      `SELECT id, display_name AS "displayName", avatar_url AS "avatarUrl" FROM users WHERE id = $1`,
      [rows[0].sellerId]
    );
    const more = await query<{ id: string }>(
      `SELECT ${BOOK_COLS} FROM books b WHERE b.seller_id = $1 AND b.id <> $2 AND ${PUBLIC_BOOK}
        ORDER BY b.created_at DESC LIMIT 6`,
      [rows[0].sellerId, req.params.bookId]
    );
    ok(res, { book, seller: author.rows[0] ?? null, moreByAuthor: await withFormats(more.rows) });
  })
);

// ─────────────────────────── authors ───────────────────────────

interface BookBody {
  title?: string; subtitle?: string; authorName?: string; description?: string; coverUrl?: string;
  isbn?: string; pageCount?: number; publishedYear?: number; sampleUrl?: string; status?: string; featured?: boolean;
}
function bookFields(b: BookBody) {
  const isbn = str(b.isbn, 20)?.replace(/[^0-9Xx-]/g, "") || null;
  const year = intOrNull(b.publishedYear);
  const pages = intOrNull(b.pageCount);
  return {
    title: str(b.title, 300),
    subtitle: str(b.subtitle, 300),
    authorName: str(b.authorName, 200),
    description: str(b.description, 10000),
    coverUrl: httpsUrl(b.coverUrl),
    isbn,
    pageCount: pages && pages > 0 ? pages : null,
    publishedYear: year && year >= 1400 && year <= 2100 ? year : null,
    sampleUrl: httpsUrl(b.sampleUrl),
  };
}

// POST /api/books
router.post(
  "/",
  authenticate,
  sellerRoles,
  asyncHandler(async (req: AuthedRequest, res) => {
    await assertCanSell(req.user!.id);
    const f = bookFields(req.body as BookBody);
    if (!f.title) throw badRequest("Book title required");
    if (!f.coverUrl) throw badRequest("A cover image (https link) is required");
    const author = f.authorName ?? ((await query<{ n: string }>("SELECT display_name AS n FROM users WHERE id=$1", [req.user!.id])).rows[0]?.n || null);
    if (!author) throw badRequest("Author name required");
    const { rows } = await query<{ id: string }>(
      `INSERT INTO books (seller_id, title, subtitle, author_name, description, cover_url, isbn, page_count, published_year, sample_url)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
      [req.user!.id, f.title, f.subtitle, author, f.description, f.coverUrl, f.isbn, f.pageCount, f.publishedYear, f.sampleUrl]
    );
    ok(res, { book: { id: rows[0].id, status: "draft" } }, 201);
  })
);

// PATCH /api/books/:bookId  (any field; status 'published' | 'hidden' | 'draft'; featured is admin-only)
router.patch(
  "/:bookId",
  authenticate,
  sellerRoles,
  asyncHandler(async (req: AuthedRequest, res) => {
    const book = await ownBook(req, req.params.bookId);
    const body = req.body as BookBody;
    const f = bookFields(body);
    const sets: string[] = [];
    const vals: unknown[] = [];
    const set = (col: string, v: unknown) => {
      vals.push(v);
      sets.push(`${col} = $${vals.length + 1}`);
    };
    if ("title" in body) {
      if (!f.title) throw badRequest("Book title can't be empty");
      set("title", f.title);
    }
    if ("subtitle" in body) set("subtitle", f.subtitle);
    if ("authorName" in body) {
      if (!f.authorName) throw badRequest("Author name can't be empty");
      set("author_name", f.authorName);
    }
    if ("description" in body) set("description", f.description);
    if ("coverUrl" in body) {
      if (!f.coverUrl) throw badRequest("Cover must be an https link");
      set("cover_url", f.coverUrl);
    }
    if ("isbn" in body) set("isbn", f.isbn);
    if ("pageCount" in body) set("page_count", f.pageCount);
    if ("publishedYear" in body) set("published_year", f.publishedYear);
    if ("sampleUrl" in body) set("sample_url", f.sampleUrl);
    if ("status" in body) {
      if (!["draft", "published", "hidden"].includes(String(body.status))) throw badRequest("status must be draft, published or hidden");
      set("status", body.status);
    }
    if ("featured" in body) {
      if (req.user!.role !== "super_admin") throw forbidden("Only the network can feature a book");
      set("featured", Boolean(body.featured));
    }
    if (sets.length === 0) throw badRequest("Nothing to change");
    await query(`UPDATE books SET ${sets.join(", ")}, updated_at = NOW() WHERE id = $1`, [book.id, ...vals]);
    // Keep the formats' names and pictures in step with the book.
    if ("title" in body || "coverUrl" in body) {
      const fresh = await query<{ title: string; cover_url: string | null }>("SELECT title, cover_url FROM books WHERE id=$1", [book.id]);
      const fr = fresh.rows[0];
      await query(
        `UPDATE products SET title = $2 || ' — ' || CASE book_format
              WHEN 'print' THEN 'Paperback' WHEN 'signed' THEN 'Signed copy' WHEN 'ebook' THEN 'Ebook' ELSE 'Audiobook' END,
            thumbnail_url = COALESCE($3, thumbnail_url),
            image_urls = CASE WHEN $3::text IS NULL THEN image_urls ELSE ARRAY[$3::text] END,
            updated_at = NOW()
          WHERE book_id = $1`,
        [book.id, fr.title, fr.cover_url]
      );
    }
    ok(res, { success: true });
  })
);

interface FormatBody {
  format?: string; priceCents?: number; compareAtPriceCents?: number; inventoryCount?: number;
  shippingCents?: number; weightGrams?: number; acceptsOffers?: boolean;
}

// POST /api/books/:bookId/formats
router.post(
  "/:bookId/formats",
  authenticate,
  sellerRoles,
  asyncHandler(async (req: AuthedRequest, res) => {
    await assertCanSell(req.user!.id);
    const book = await ownBook(req, req.params.bookId);
    const b = req.body as FormatBody;
    const format = b.format as BookFormat;
    if (!BOOK_FORMATS.includes(format)) throw badRequest("format must be print, signed, ebook or audiobook");
    const price = cents(b.priceCents);
    if (!price || price < 99) throw badRequest("Price must be at least $0.99");
    const dupe = await query("SELECT 1 FROM products WHERE book_id = $1 AND book_format = $2", [book.id, format]);
    if (dupe.rows.length) throw badRequest(`This book already has a ${FORMAT_LABEL[format].toLowerCase()} listing`);
    const digital = isDigitalFormat(format);
    // The network lists its own books at once; everyone else's go through product review.
    const status = req.user!.role === "super_admin" ? "approved" : "pending";
    const cover = book.cover_url;
    const productId = await transaction(async (c) => {
      const p = await c.query<{ id: string }>(
        `INSERT INTO products
           (seller_id, title, description, category, is_digital, base_price_cents, compare_at_price_cents,
            inventory_count, track_inventory, thumbnail_url, image_urls, tags, weight_grams, requires_shipping,
            status, kind, shipping_cents, accepts_offers, platform_fee_percent, book_id, book_format)
         SELECT $1, $2, b.description, 'books', $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 'sold', $14, $15, $16, b.id, $17
           FROM books b WHERE b.id = $18
         RETURNING id`,
        [
          book.seller_id, `${book.title} — ${FORMAT_LABEL[format]}`, digital, price, cents(b.compareAtPriceCents),
          digital ? 0 : cents(b.inventoryCount, 100000) ?? 0, !digital, cover, cover ? [cover] : null,
          ["book", format, book.author_name.slice(0, 60)], digital ? null : intOrNull(b.weightGrams),
          !digital, status, digital ? 0 : cents(b.shippingCents, 50000) ?? 0, Boolean(b.acceptsOffers) && !digital,
          formatFeePercent(format), format, book.id,
        ]
      );
      return p.rows[0].id;
    });
    ok(res, { format: { productId, format, status, feePercent: formatFeePercent(format), needsFile: digital } }, 201);
  })
);

/** A format of this book that the caller owns. */
async function ownFormat(req: AuthedRequest) {
  const book = await ownBook(req, req.params.bookId);
  if (!isUuid(req.params.productId)) throw notFound("Format not found");
  const { rows } = await query<{ id: string; book_format: BookFormat; is_digital: boolean }>(
    "SELECT id, book_format, is_digital FROM products WHERE id = $1 AND book_id = $2",
    [req.params.productId, book.id]
  );
  if (!rows[0]) throw notFound("Format not found");
  return { book, product: rows[0] };
}

// PATCH /api/books/:bookId/formats/:productId
router.patch(
  "/:bookId/formats/:productId",
  authenticate,
  sellerRoles,
  asyncHandler(async (req: AuthedRequest, res) => {
    const { product } = await ownFormat(req);
    const b = req.body as FormatBody & { active?: boolean };
    const sets: string[] = [];
    const vals: unknown[] = [];
    const set = (col: string, v: unknown) => {
      vals.push(v);
      sets.push(`${col} = $${vals.length + 1}`);
    };
    if ("priceCents" in b) {
      const p = cents(b.priceCents);
      if (!p || p < 99) throw badRequest("Price must be at least $0.99");
      set("base_price_cents", p);
    }
    if ("compareAtPriceCents" in b) set("compare_at_price_cents", cents(b.compareAtPriceCents));
    if (!product.is_digital) {
      if ("inventoryCount" in b) set("inventory_count", cents(b.inventoryCount, 100000) ?? 0);
      if ("shippingCents" in b) set("shipping_cents", cents(b.shippingCents, 50000) ?? 0);
      if ("weightGrams" in b) set("weight_grams", intOrNull(b.weightGrams));
      if ("acceptsOffers" in b) set("accepts_offers", Boolean(b.acceptsOffers));
    }
    // Taking a format off sale; putting it back sends it to review again (the network's own go straight back).
    if ("active" in b) set("status", b.active ? (req.user!.role === "super_admin" ? "approved" : "pending") : "archived");
    if (sets.length === 0) throw badRequest("Nothing to change");
    await query(`UPDATE products SET ${sets.join(", ")}, updated_at = NOW() WHERE id = $1`, [product.id, ...vals]);
    ok(res, { success: true });
  })
);

// POST /api/books/:bookId/formats/:productId/upload-url { fileName, contentType, bytes }
// → a one-hour link the author's browser PUTs the ebook or audiobook file to.
router.post(
  "/:bookId/formats/:productId/upload-url",
  authenticate,
  sellerRoles,
  asyncHandler(async (req: AuthedRequest, res) => {
    const { product } = await ownFormat(req);
    if (!product.is_digital || (product.book_format !== "ebook" && product.book_format !== "audiobook")) {
      throw badRequest("Only ebooks and audiobooks have a download file");
    }
    const b = req.body as { fileName?: string; bytes?: number };
    const fileName = str(b.fileName, 255);
    if (!fileName) throw badRequest("fileName required");
    const ext = fileName.split(".").pop()?.toLowerCase() ?? "";
    const allowed = FILE_TYPES[product.book_format];
    const contentType = allowed[ext];
    if (!contentType) throw badRequest(`Upload a ${Object.keys(allowed).map((e) => "." + e).join(", ")} file`);
    const bytes = Number(b.bytes);
    if (!Number.isFinite(bytes) || bytes <= 0) throw badRequest("bytes required");
    if (bytes > MAX_FILE_BYTES) throw badRequest("Files can be up to 2 GB");
    const uploadUrl = await presignUpload(`digital/${product.id}`, contentType, 3600);
    ok(res, { uploadUrl, method: "PUT", headers: { "Content-Type": contentType, "x-amz-acl": "private" }, fileName, contentType });
  })
);

// POST /api/books/:bookId/formats/:productId/upload-complete { fileName }
router.post(
  "/:bookId/formats/:productId/upload-complete",
  authenticate,
  sellerRoles,
  asyncHandler(async (req: AuthedRequest, res) => {
    const { product } = await ownFormat(req);
    if (!product.is_digital) throw badRequest("Only ebooks and audiobooks have a download file");
    const fileName = str((req.body as { fileName?: string }).fileName, 255);
    let head: { ContentLength?: number; ContentType?: string };
    try {
      head = await spacesClient.send(new HeadObjectCommand({ Bucket: buckets.assets, Key: `digital/${product.id}` }));
    } catch {
      throw badRequest("The file hasn't finished uploading");
    }
    await query(
      `UPDATE products SET digital_file_name = COALESCE($2, digital_file_name), digital_content_type = $3,
              digital_file_bytes = $4, digital_uploaded_at = NOW(), updated_at = NOW()
        WHERE id = $1`,
      [product.id, fileName, head.ContentType ?? null, head.ContentLength ?? null]
    );
    ok(res, { success: true, bytes: head.ContentLength ?? null });
  })
);

export default router;
