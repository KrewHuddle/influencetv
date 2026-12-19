"use client";
import { useState } from "react";
import Image from "next/image";
import Link from "next/link";
import useSWR from "swr";
import { api, swrFetcher } from "@/lib/api";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/components/ui/Toast";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { PayoutsBanner } from "@/components/shop/PayoutsBanner";
import { FORMAT_LABEL, money, type Book, type BookFormat, type BookFormatListing } from "@/lib/books";

interface Mine {
  books: Book[];
  formats: Array<{ format: BookFormat; label: string; feePercent: number }>;
}

const errMsg = (err: unknown, fallback: string): string =>
  (err as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error?.message ?? fallback;

const toCents = (dollars: string): number => Math.round(Number(dollars || 0) * 100);

export default function StudioBooksPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const { data, mutate } = useSWR<Mine>(user ? "/api/books/mine" : null, swrFetcher, { shouldRetryOnError: false });
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ title: "", subtitle: "", authorName: "", coverUrl: "", description: "", isbn: "", pageCount: "", publishedYear: "", sampleUrl: "" });
  const [busy, setBusy] = useState(false);

  const create = async () => {
    setBusy(true);
    try {
      await api.post("/api/books", {
        ...form,
        pageCount: form.pageCount ? Number(form.pageCount) : undefined,
        publishedYear: form.publishedYear ? Number(form.publishedYear) : undefined,
      });
      setForm({ title: "", subtitle: "", authorName: "", coverUrl: "", description: "", isbn: "", pageCount: "", publishedYear: "", sampleUrl: "" });
      setOpen(false);
      toast({ title: "Book added", description: "Now add the formats you're selling.", variant: "default" });
      await mutate();
    } catch (err) {
      toast({ title: "Couldn't add the book", description: errMsg(err, "Try again."), variant: "error" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="max-w-4xl">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl">Books</h1>
          <p className="mt-1 text-sm text-itv-muted">
            Sell your book on Haggle TV: paperbacks and signed copies (12% fee) and ebooks and audiobooks (10% fee).
            Each format works in video product cards, live shows, offers and auctions.
          </p>
        </div>
        <Button onClick={() => setOpen((v) => !v)}>{open ? "Close" : "Add a book"}</Button>
      </div>
      <PayoutsBanner />

      {open && (
        <div className="mb-8 grid gap-3 rounded-xl border border-itv-border bg-itv-surface p-4 sm:grid-cols-2">
          <Input label="Title" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
          <Input label="Subtitle" value={form.subtitle} onChange={(e) => setForm({ ...form, subtitle: e.target.value })} />
          <Input label="Author name" placeholder={user?.displayName ?? ""} value={form.authorName} onChange={(e) => setForm({ ...form, authorName: e.target.value })} />
          <Input label="Cover image link (https)" value={form.coverUrl} onChange={(e) => setForm({ ...form, coverUrl: e.target.value })} />
          <Input label="ISBN" value={form.isbn} onChange={(e) => setForm({ ...form, isbn: e.target.value })} />
          <div className="grid grid-cols-2 gap-3">
            <Input label="Pages" inputMode="numeric" value={form.pageCount} onChange={(e) => setForm({ ...form, pageCount: e.target.value })} />
            <Input label="Year" inputMode="numeric" value={form.publishedYear} onChange={(e) => setForm({ ...form, publishedYear: e.target.value })} />
          </div>
          <Input label="Free sample link (optional)" value={form.sampleUrl} onChange={(e) => setForm({ ...form, sampleUrl: e.target.value })} />
          <label className="block sm:col-span-2">
            <span className="mb-1.5 block text-xs font-medium uppercase tracking-wide text-itv-muted">Description</span>
            <textarea
              rows={4}
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              className="w-full rounded-lg border border-itv-border bg-itv-bg px-3 py-2 text-sm"
            />
          </label>
          <div className="sm:col-span-2">
            <Button disabled={busy || !form.title || !form.coverUrl} onClick={create}>{busy ? "Saving…" : "Save book"}</Button>
          </div>
        </div>
      )}

      {!data && <p className="text-sm text-itv-muted">Loading…</p>}
      {data && data.books.length === 0 && !open && <p className="text-sm text-itv-muted">No books yet. Add your first one.</p>}
      <div className="space-y-6">
        {data?.books.map((b) => <BookRow key={b.id} book={b} formatOptions={data.formats} onChange={() => mutate()} />)}
      </div>
    </div>
  );
}

function BookRow({ book, formatOptions, onChange }: { book: Book; formatOptions: Mine["formats"]; onChange: () => void }) {
  const { toast } = useToast();
  const [adding, setAdding] = useState(false);
  const missing = formatOptions.filter((o) => !book.formats.some((f) => f.format === o.format));
  const [nf, setNf] = useState({ format: (missing[0]?.format ?? "print") as BookFormat, price: "19.99", inventory: "10", shipping: "4.99", offers: false });

  const setStatus = async (status: Book["status"]) => {
    try {
      await api.patch(`/api/books/${book.id}`, { status });
      onChange();
    } catch (err) {
      toast({ title: "Couldn't update the book", description: errMsg(err, "Try again."), variant: "error" });
    }
  };

  const addFormat = async () => {
    const digital = nf.format === "ebook" || nf.format === "audiobook";
    try {
      await api.post(`/api/books/${book.id}/formats`, {
        format: nf.format,
        priceCents: toCents(nf.price),
        ...(digital ? {} : { inventoryCount: Number(nf.inventory || 0), shippingCents: toCents(nf.shipping), acceptsOffers: nf.offers }),
      });
      setAdding(false);
      toast({
        title: `${FORMAT_LABEL[nf.format]} added`,
        description: digital ? "Upload the file buyers will download." : "It goes live once it's reviewed.",
        variant: "default",
      });
      onChange();
    } catch (err) {
      toast({ title: "Couldn't add the format", description: errMsg(err, "Try again."), variant: "error" });
    }
  };

  const live = book.status === "published";
  return (
    <div className="rounded-xl border border-itv-border bg-itv-surface p-4">
      <div className="flex gap-4">
        <div className="relative h-28 w-[75px] shrink-0 overflow-hidden rounded bg-itv-surface2">
          {book.coverUrl && <Image src={book.coverUrl} alt="" fill unoptimized sizes="75px" className="object-cover" />}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <p className="font-display text-lg leading-tight">{book.title}</p>
              <p className="text-xs text-itv-muted">{book.authorName}</p>
            </div>
            <div className="flex items-center gap-2">
              <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold uppercase ${live ? "bg-itv-success/20 text-itv-success" : "bg-itv-surface2 text-itv-muted"}`}>
                {live ? "Published" : book.status === "hidden" ? "Hidden" : "Draft"}
              </span>
              {live ? (
                <>
                  <Link href={`/books/${book.id}`} className="text-xs text-itv-accent hover:underline">View</Link>
                  <Button size="sm" variant="subtle" onClick={() => setStatus("hidden")}>Hide</Button>
                </>
              ) : (
                <Button size="sm" disabled={book.formats.length === 0} onClick={() => setStatus("published")}>Publish</Button>
              )}
            </div>
          </div>

          <div className="mt-3 space-y-2">
            {book.formats.map((f) => <FormatRow key={f.productId} bookId={book.id} f={f} onChange={onChange} />)}
          </div>

          {missing.length > 0 && !adding && (
            <button className="mt-3 text-sm font-medium text-itv-accent hover:underline" onClick={() => setAdding(true)}>
              + Add a format
            </button>
          )}
          {adding && (
            <div className="mt-3 grid items-end gap-2 rounded-lg border border-itv-border p-3 sm:grid-cols-5">
              <label className="block">
                <span className="mb-1.5 block text-xs font-medium uppercase tracking-wide text-itv-muted">Format</span>
                <select
                  value={nf.format}
                  onChange={(e) => setNf({ ...nf, format: e.target.value as BookFormat })}
                  className="w-full rounded-lg border border-itv-border bg-itv-bg px-2 py-2 text-sm"
                >
                  {missing.map((o) => <option key={o.format} value={o.format}>{o.label} ({o.feePercent}% fee)</option>)}
                </select>
              </label>
              <Input label="Price ($)" inputMode="decimal" value={nf.price} onChange={(e) => setNf({ ...nf, price: e.target.value })} />
              {nf.format === "print" || nf.format === "signed" ? (
                <>
                  <Input label="Copies" inputMode="numeric" value={nf.inventory} onChange={(e) => setNf({ ...nf, inventory: e.target.value })} />
                  <Input label="Shipping ($)" inputMode="decimal" value={nf.shipping} onChange={(e) => setNf({ ...nf, shipping: e.target.value })} />
                </>
              ) : (
                <p className="text-xs text-itv-muted sm:col-span-2">You&apos;ll upload the file next.</p>
              )}
              <div className="flex gap-2">
                <Button size="sm" onClick={addFormat}>Add</Button>
                <Button size="sm" variant="subtle" onClick={() => setAdding(false)}>Cancel</Button>
              </div>
              {(nf.format === "print" || nf.format === "signed") && (
                <label className="flex items-center gap-2 text-xs text-itv-muted sm:col-span-5">
                  <input type="checkbox" checked={nf.offers} onChange={(e) => setNf({ ...nf, offers: e.target.checked })} />
                  Let buyers make offers
                </label>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function FormatRow({ bookId, f, onChange }: { bookId: string; f: BookFormatListing; onChange: () => void }) {
  const { toast } = useToast();
  const [uploading, setUploading] = useState(false);
  const accept = f.format === "ebook" ? ".pdf,.epub" : ".mp3,.m4a,.m4b,.zip";

  const upload = async (file: File) => {
    setUploading(true);
    try {
      const base = `/api/books/${bookId}/formats/${f.productId}`;
      const { data } = await api.post<{ data: { uploadUrl: string; headers: Record<string, string> } }>(`${base}/upload-url`, {
        fileName: file.name,
        bytes: file.size,
      });
      const put = await fetch(data.data.uploadUrl, { method: "PUT", headers: data.data.headers, body: file });
      if (!put.ok) throw new Error("upload failed");
      await api.post(`${base}/upload-complete`, { fileName: file.name });
      toast({ title: "File uploaded", description: "Buyers can download it after they pay.", variant: "default" });
      onChange();
    } catch (err) {
      toast({ title: "Upload failed", description: errMsg(err, "Check the file and try again."), variant: "error" });
    } finally {
      setUploading(false);
    }
  };

  const statusText =
    f.status === "approved" ? (f.isDigital && !f.fileReady ? "Needs file" : "For sale") : f.status === "pending" ? "In review" : f.status === "archived" ? "Off sale" : f.status ?? "";

  return (
    <div className="flex flex-wrap items-center gap-3 rounded-lg bg-itv-bg px-3 py-2 text-sm">
      <span className="w-24 font-medium">{FORMAT_LABEL[f.format]}</span>
      <span>{money(f.priceCents)}</span>
      {!f.isDigital && <span className="text-xs text-itv-muted">{f.inventoryCount} left</span>}
      <span className="text-xs text-itv-muted">{statusText}</span>
      <span className="ml-auto flex items-center gap-2">
        {f.isDigital && (
          <label className="cursor-pointer text-xs font-medium text-itv-accent hover:underline">
            {uploading ? "Uploading…" : f.fileReady ? `Replace file (${f.fileName ?? "uploaded"})` : "Upload file"}
            <input
              type="file"
              accept={accept}
              className="hidden"
              disabled={uploading}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) void upload(file);
              }}
            />
          </label>
        )}
        <button
          className="text-xs text-itv-muted hover:text-itv-text"
          onClick={async () => {
            await api.patch(`/api/books/${bookId}/formats/${f.productId}`, { active: f.status === "archived" }).catch(() => undefined);
            onChange();
          }}
        >
          {f.status === "archived" ? "Put back on sale" : "Take off sale"}
        </button>
      </span>
    </div>
  );
}
