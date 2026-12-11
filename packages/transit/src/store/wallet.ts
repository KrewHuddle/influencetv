import { create } from "zustand";
import { api } from "@/lib/api";
import type { TransitConfig, Wallet } from "@/lib/types";
import { useAuth } from "./auth";

// Coins, Transit Pass and prices, kept fresh after anything that changes them.

interface WalletState {
  config: TransitConfig | null;
  wallet: Wallet | null;
  loadConfig: () => Promise<TransitConfig | null>;
  refresh: () => Promise<Wallet | null>;
  set: (w: Partial<Wallet>) => void;
}

export const useWallet = create<WalletState>((set, get) => ({
  config: null,
  wallet: null,
  loadConfig: async () => {
    if (get().config) return get().config;
    try {
      const config = await api.get<TransitConfig>("/api/transit/config");
      set({ config });
      return config;
    } catch {
      return null;
    }
  },
  refresh: async () => {
    if (!useAuth.getState().user) {
      set({ wallet: null });
      return null;
    }
    try {
      const wallet = await api.get<Wallet>("/api/transit/me");
      set({ wallet });
      return wallet;
    } catch {
      return get().wallet;
    }
  },
  set: (w) => set((s) => ({ wallet: s.wallet ? { ...s.wallet, ...w } : null })),
}));

export const hasPass = (w: Wallet | null) => !!w?.pass && new Date(w.pass.current_period_end).getTime() > Date.now();
