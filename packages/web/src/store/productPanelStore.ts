import { create } from "zustand";

/** Where a product was opened from, so the sale credits the right show or channel. */
export interface PanelSource {
  videoId?: string | null;
  channelId?: string | null;
  promotionId?: string | null;
}

interface PanelState {
  productId: string | null;
  source: PanelSource;
  open: (productId: string, source?: PanelSource) => void;
  close: () => void;
}

/** The product panel that opens beside a playing show (the show keeps going). */
export const useProductPanel = create<PanelState>((set) => ({
  productId: null,
  source: {},
  open: (productId, source = {}) => set({ productId, source }),
  close: () => set({ productId: null, source: {} }),
}));
