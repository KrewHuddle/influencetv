import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import AsyncStorage from "@react-native-async-storage/async-storage";

// Where you left off in each show, kept on this phone: "Continue watching".

export interface ShowProgress {
  showSlug: string;
  showTitle: string;
  image: string | null;
  episodeId: string;
  episodeIndex: number;
  episodeCount: number;
  updatedAt: number;
}

interface ProgressState {
  shows: Record<string, ShowProgress>;
  save: (p: Omit<ShowProgress, "updatedAt">) => void;
  forget: (showSlug: string) => void;
}

export const useProgress = create<ProgressState>()(
  persist(
    (set) => ({
      shows: {},
      save: (p) =>
        set((s) => {
          const next = { ...s.shows, [p.showSlug]: { ...p, updatedAt: Date.now() } };
          const kept = Object.values(next).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 30);
          return { shows: Object.fromEntries(kept.map((x) => [x.showSlug, x])) };
        }),
      forget: (slug) =>
        set((s) => {
          const next = { ...s.shows };
          delete next[slug];
          return { shows: next };
        }),
    }),
    { name: "transit.progress", storage: createJSONStorage(() => AsyncStorage) }
  )
);

export const continueWatching = (shows: Record<string, ShowProgress>) =>
  Object.values(shows).sort((a, b) => b.updatedAt - a.updatedAt);
