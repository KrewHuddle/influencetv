import { create } from "zustand";
import * as SecureStore from "expo-secure-store";
import type { User } from "@/lib/types";

// Same Influence TV account; its own saved session on this phone.
const KEY = "transit.session";

interface Saved {
  accessToken: string;
  refreshToken: string;
  user: User;
}

interface AuthState {
  hydrated: boolean;
  user: User | null;
  accessToken: string | null;
  refreshToken: string | null;
  hydrate: () => Promise<void>;
  signIn: (s: Saved) => Promise<void>;
  setTokens: (accessToken: string, refreshToken: string) => Promise<void>;
  signOut: () => Promise<void>;
}

async function save(s: Saved | null) {
  try {
    if (s) await SecureStore.setItemAsync(KEY, JSON.stringify(s));
    else await SecureStore.deleteItemAsync(KEY);
  } catch {
    /* secure storage unavailable (web preview) */
  }
}

export const useAuth = create<AuthState>((set, get) => ({
  hydrated: false,
  user: null,
  accessToken: null,
  refreshToken: null,
  hydrate: async () => {
    try {
      const raw = await SecureStore.getItemAsync(KEY);
      if (raw) {
        const s = JSON.parse(raw) as Saved;
        set({ user: s.user, accessToken: s.accessToken, refreshToken: s.refreshToken });
      }
    } catch {
      /* nothing saved */
    }
    set({ hydrated: true });
  },
  signIn: async (s) => {
    set({ user: s.user, accessToken: s.accessToken, refreshToken: s.refreshToken });
    await save(s);
  },
  setTokens: async (accessToken, refreshToken) => {
    set({ accessToken, refreshToken });
    const user = get().user;
    if (user) await save({ accessToken, refreshToken, user });
  },
  signOut: async () => {
    set({ user: null, accessToken: null, refreshToken: null });
    await save(null);
  },
}));
