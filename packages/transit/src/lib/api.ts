import { API_URL } from "./config";
import { useAuth } from "@/store/auth";

interface Envelope<T> {
  data: T | null;
  error: { message: string; code: string } | null;
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string
  ) {
    super(message);
  }
}

async function send<T>(path: string, init: RequestInit, token: string | null): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    ...init,
    // Tokens live in the phone's secure storage, never in cookies.
    credentials: "omit",
    headers: {
      "Content-Type": "application/json",
      "X-Client": "native",
      "X-App": "transit",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init.headers ?? {}),
    },
  });
  let body: Envelope<T> | null = null;
  try {
    body = (await res.json()) as Envelope<T>;
  } catch {
    /* not JSON (proxy error page) */
  }
  if (!res.ok || !body || body.error) {
    throw new ApiError(body?.error?.message ?? `Something went wrong (${res.status})`, res.status, body?.error?.code);
  }
  return body.data as T;
}

// One refresh at a time: refresh tokens rotate.
let refreshing: Promise<string | null> | null = null;

export function refreshAccessToken(): Promise<string | null> {
  if (!refreshing) {
    refreshing = (async () => {
      const { refreshToken, setTokens, signOut } = useAuth.getState();
      if (!refreshToken) return null;
      try {
        const d = await send<{ accessToken: string; refreshToken?: string }>(
          "/api/auth/refresh",
          { method: "POST", body: JSON.stringify({ refreshToken }) },
          null
        );
        await setTokens(d.accessToken, d.refreshToken ?? refreshToken);
        return d.accessToken;
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) await signOut();
        return null;
      }
    })().finally(() => {
      refreshing = null;
    });
  }
  return refreshing;
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = useAuth.getState().accessToken;
  try {
    return await send<T>(path, init, token);
  } catch (err) {
    if (err instanceof ApiError && err.status === 401 && token) {
      const fresh = await refreshAccessToken();
      return send<T>(path, init, fresh);
    }
    throw err;
  }
}

export const api = {
  get: <T>(path: string) => request<T>(path),
  post: <T>(path: string, body?: unknown) => request<T>(path, { method: "POST", body: JSON.stringify(body ?? {}) }),
  del: <T>(path: string, body?: unknown) => request<T>(path, { method: "DELETE", body: JSON.stringify(body ?? {}) }),
};
