import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import AsyncStorage from "@react-native-async-storage/async-storage";

// Continue Watching and My List, kept on this phone.

export interface SavedVideo {
  id: string;
  title: string;
  thumbnail_url?: string | null;
  duration_seconds?: number | null;
  subtitle?: string | null;
}

interface Progress extends SavedVideo {
  position: number;
  updatedAt: number;
}

interface LibraryState {
  progress: Record<string, Progress>;
  myList: SavedVideo[];
  saveProgress: (v: SavedVideo, position: number, duration: number) => void;
  positionOf: (id: string) => number;
  toggleList: (v: SavedVideo) => void;
  inList: (id: string) => boolean;
}

const MAX_PROGRESS = 50;

export const useLibrary = create<LibraryState>()(
  persist(
    (set, get) => ({
      progress: {},
      myList: [],
      saveProgress: (v, position, duration) =>
        set((s) => {
          const next = { ...s.progress };
          // Finished (or barely started): drop it from Continue Watching.
          if (position < 10 || (duration > 0 && position > duration - 30)) {
            delete next[v.id];
          } else {
            next[v.id] = { ...v, duration_seconds: duration || v.duration_seconds, position, updatedAt: Date.now() };
          }
          const kept = Object.values(next)
            .sort((a, b) => b.updatedAt - a.updatedAt)
            .slice(0, MAX_PROGRESS);
          return { progress: Object.fromEntries(kept.map((p) => [p.id, p])) };
        }),
      positionOf: (id) => get().progress[id]?.position ?? 0,
      toggleList: (v) =>
        set((s) => ({
          myList: s.myList.some((x) => x.id === v.id) ? s.myList.filter((x) => x.id !== v.id) : [v, ...s.myList],
        })),
      inList: (id) => get().myList.some((x) => x.id === id),
    }),
    { name: "itv.library", storage: createJSONStorage(() => AsyncStorage) }
  )
);

export function continueWatching(progress: Record<string, Progress>): Progress[] {
  return Object.values(progress).sort((a, b) => b.updatedAt - a.updatedAt);
}
