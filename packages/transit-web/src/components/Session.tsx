"use client";
import { useEffect } from "react";
import { api, refreshToken } from "@/lib/api";
import type { User, Wallet } from "@/lib/types";
import { useAuth } from "@/store/auth";

/** On load: pick the session back up from the refresh cookie, then the wallet. */
export function Session() {
  useEffect(() => {
    (async () => {
      const token = await refreshToken();
      if (token) {
        try {
          const me = await api.get<{ user: User }>("/api/users/me");
          useAuth.getState().setUser(me.user);
          useAuth.getState().setWallet(await api.get<Wallet>("/api/transit/me"));
        } catch {
          /* signed out */
        }
      }
      useAuth.getState().setReady();
    })();
  }, []);
  return null;
}

export async function reloadWallet() {
  try {
    useAuth.getState().setWallet(await api.get<Wallet>("/api/transit/me"));
  } catch {
    /* keep what we have */
  }
}
