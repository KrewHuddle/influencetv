"use client";
import { create } from "zustand";
import type { User, Wallet } from "@/lib/types";

interface AuthState {
  ready: boolean;
  token: string | null;
  user: User | null;
  wallet: Wallet | null;
  setToken: (t: string) => void;
  signedIn: (token: string, user: User) => void;
  setUser: (u: User | null) => void;
  setWallet: (w: Wallet | null) => void;
  setReady: () => void;
  clear: () => void;
}

export const useAuth = create<AuthState>((set) => ({
  ready: false,
  token: null,
  user: null,
  wallet: null,
  setToken: (token) => set({ token }),
  signedIn: (token, user) => set({ token, user }),
  setUser: (user) => set({ user }),
  setWallet: (wallet) => set({ wallet }),
  setReady: () => set({ ready: true }),
  clear: () => set({ token: null, user: null, wallet: null }),
}));
