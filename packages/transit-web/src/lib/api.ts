"use client";
import { useAuth } from "@/store/auth";

// Browser calls go to /api on this site (passed on to the Influence TV API),
// with the access token held in memory and the refresh cookie on this site.

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string, readonly extra?: Record<string, unknown>) {
    super(message);
  }
}

async function send<T>(path: string, init: RequestInit, token: string | null): Promise<T> {
  const res = await fetch(path, {
    ...init,
    credentials: "same-origin",
    headers: { "Content-Type": "application/json", "X-App": "transit", ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(init.headers ?? {}) },
  });
  let body: { data: T | null; error: ({ message: string; code: string } & Record<string, unknown>) | null } | null = null;
  try {
    body = await res.json();
  } catch {
    /* not JSON */
  }
  if (!res.ok || !body || body.error) {
    throw new ApiError(body?.error?.message ?? `Something went wrong (${res.status})`, res.status, body?.error?.code, body?.error ?? undefined);
  }
  return body.data as T;
}

let refreshing: Promise<string | null> | null = null;

/** Trade the refresh cookie for an access token (one request at a time: it rotates). */
export function refreshToken(): Promise<string | null> {
  refreshing ??= (async () => {
    try {
      const d = await send<{ accessToken: string; user?: unknown }>("/api/auth/refresh", { method: "POST", body: "{}" }, null);
      useAuth.getState().setToken(d.accessToken);
      return d.accessToken;
    } catch {
      useAuth.getState().clear();
      return null;
    }
  })().finally(() => {
    refreshing = null;
  });
  return refreshing;
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = useAuth.getState().token;
  try {
    return await send<T>(path, init, token);
  } catch (e) {
    if (e instanceof ApiError && e.status === 401 && token) {
      const fresh = await refreshToken();
      if (fresh) return send<T>(path, init, fresh);
    }
    throw e;
  }
}

export const api = {
  get: <T>(path: string) => request<T>(path),
  post: <T>(path: string, body?: unknown) => request<T>(path, { method: "POST", body: JSON.stringify(body ?? {}) }),
};
