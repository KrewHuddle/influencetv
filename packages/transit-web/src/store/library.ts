"use client";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

// My List and watch history, kept in this browser.

export interface Saved {
  slug: string;
  title: string;
  image: string | null;
  episode?: number;
  episodes?: number;
  at: number;
}

interface Library {
  list: Saved[];
  history: Saved[];
  toggle: (s: Omit<Saved, "at">) => void;
  watched: (s: Omit<Saved, "at">) => void;
  removeHistory: (slug: string) => void;
}

export const useLibrary = create<Library>()(
  persist(
    (set) => ({
      list: [],
      history: [],
      toggle: (s) =>
        set((st) => ({
          list: st.list.some((x) => x.slug === s.slug) ? st.list.filter((x) => x.slug !== s.slug) : [{ ...s, at: Date.now() }, ...st.list],
        })),
      watched: (s) => set((st) => ({ history: [{ ...s, at: Date.now() }, ...st.history.filter((x) => x.slug !== s.slug)].slice(0, 50) })),
      removeHistory: (slug) => set((st) => ({ history: st.history.filter((x) => x.slug !== slug) })),
    }),
    { name: "transit.library", storage: createJSONStorage(() => localStorage) }
  )
);
