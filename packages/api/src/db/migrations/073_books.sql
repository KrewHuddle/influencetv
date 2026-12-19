-- Haggle TV books: an author's book, sold in one or more formats.
-- Each format is an ordinary product (books.id ← products.book_id), so video
-- product cards, live selling, flash sales, offers and auctions all work on it.
CREATE TABLE IF NOT EXISTS books (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  seller_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  title VARCHAR(300) NOT NULL,
  subtitle VARCHAR(300),
  author_name VARCHAR(200) NOT NULL,
  description TEXT,
  cover_url VARCHAR(1000),
  isbn VARCHAR(20),
  page_count INTEGER CHECK (page_count IS NULL OR page_count > 0),
  published_year INTEGER CHECK (published_year IS NULL OR published_year BETWEEN 1400 AND 2100),
  -- A free preview (a sample chapter), public.
  sample_url VARCHAR(1000),
  -- 'draft' until the author publishes it; formats still go through product review.
  status VARCHAR(20) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'hidden')),
  featured BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_books_seller ON books (seller_id);
CREATE INDEX IF NOT EXISTS idx_books_status ON books (status);

ALTER TABLE products ADD COLUMN IF NOT EXISTS book_id UUID REFERENCES books(id) ON DELETE SET NULL;
ALTER TABLE products ADD COLUMN IF NOT EXISTS book_format VARCHAR(20)
  CHECK (book_format IS NULL OR book_format IN ('print', 'signed', 'ebook', 'audiobook'));
-- The buyer's download file (ebook or audiobook), stored at digital/<product id>.
ALTER TABLE products ADD COLUMN IF NOT EXISTS digital_file_name VARCHAR(255);
ALTER TABLE products ADD COLUMN IF NOT EXISTS digital_content_type VARCHAR(100);
ALTER TABLE products ADD COLUMN IF NOT EXISTS digital_file_bytes BIGINT;
ALTER TABLE products ADD COLUMN IF NOT EXISTS digital_uploaded_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS idx_products_book ON products (book_id);
