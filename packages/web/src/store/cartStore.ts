import { create } from "zustand";
import { api, apiGet } from "@/lib/api";

export interface CartItem {
  productId: string;
  variantId?: string;
  title: string;
  priceCents: number;
  quantity: number;
  thumbnail?: string | null;
  /** Nothing to ship (an ebook or audiobook): checkout skips the address. */
  digital?: boolean;
}

// Fire-and-forget server mirror. Requests without a valid token 401 and are
// ignored, so guest carts stay purely local until sign-in.
const mirror = {
  add: (productId: string, quantity: number, variantId?: string) =>
    void api.post("/api/cart/items", { productId, quantity, ...(variantId ? { variantId } : {}) }).catch(() => {}),
  remove: (key: string) => void api.delete(`/api/cart/items/${encodeURIComponent(key)}`).catch(() => {}),
  setQty: (key: string, quantity: number) => void api.patch(`/api/cart/items/${encodeURIComponent(key)}`, { quantity }).catch(() => {}),
  clear: () => void api.delete("/api/cart").catch(() => {}),
};

interface CartState {
  items: CartItem[];
  isOpen: boolean;
  add: (item: CartItem) => void;
  remove: (key: string) => void;
  setQuantity: (key: string, quantity: number) => void;
  clear: () => void;
  toggle: (open?: boolean) => void;
  subtotalCents: () => number;
  hydrate: () => void;
}

/** A cart line: the product, or the product in one size or color. Pass it to remove and setQuantity. */
export const lineKey = (i: Pick<CartItem, "productId" | "variantId">): string => (i.variantId ? `${i.productId}:${i.variantId}` : i.productId);

export const useCartStore = create<CartState>((set, get) => ({
  items: [],
  isOpen: false,
  add: (item) => {
    mirror.add(item.productId, item.quantity, item.variantId);
    const k = lineKey(item);
    set((s) => {
      const existing = s.items.find((i) => lineKey(i) === k);
      if (existing) {
        return {
          items: s.items.map((i) => (lineKey(i) === k ? { ...i, quantity: i.quantity + item.quantity } : i)),
          isOpen: true,
        };
      }
      return { items: [...s.items, item], isOpen: true };
    });
  },
  remove: (key) => {
    mirror.remove(key);
    set((s) => ({ items: s.items.filter((i) => lineKey(i) !== key) }));
  },
  setQuantity: (key, quantity) => {
    mirror.setQty(key, Math.max(1, quantity));
    set((s) => ({
      items: s.items.map((i) => (lineKey(i) === key ? { ...i, quantity: Math.max(1, quantity) } : i)),
    }));
  },
  clear: () => {
    mirror.clear();
    set({ items: [] });
  },
  toggle: (open) => set((s) => ({ isOpen: open ?? !s.isOpen })),
  subtotalCents: () =>
    get().items.reduce((n, i) => n + i.priceCents * i.quantity, 0),
  hydrate: () => {
    void apiGet<{ items: CartItem[] }>("/api/cart")
      .then((r) => set({ items: r.items ?? [] }))
      .catch(() => {});
  },
}));
