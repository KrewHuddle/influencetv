import { API_URL } from "./constants";
import { useAuthStore } from "../store/authStore";

interface Envelope<T> {
  data: T | null;
  error: { message: string; code: string } | null;
}

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

async function send<T>(path: string, options: RequestInit, token: string | null): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    ...options,
    // The TV keeps its tokens in AsyncStorage; never rely on the cookie jar.
    credentials: "omit",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options.headers ?? {}),
    },
  });
  let body: Envelope<T> | null = null;
  try {
    body = (await res.json()) as Envelope<T>;
  } catch {
    /* non-JSON response (proxy error page, etc.) */
  }
  if (!res.ok || !body || body.error) {
    throw new ApiError(body?.error?.message ?? `HTTP ${res.status}`, res.status);
  }
  return body.data as T;
}

// One refresh at a time — refresh tokens rotate, so parallel calls would
// invalidate each other.
let refreshing: Promise<string | null> | null = null;

function refreshAccessToken(): Promise<string | null> {
  if (!refreshing) {
    refreshing = (async () => {
      const { refreshToken, setTokens, signOut } = useAuthStore.getState();
      if (!refreshToken) return null;
      try {
        const data = await send<{ accessToken: string; refreshToken?: string }>(
          "/api/auth/refresh",
          { method: "POST", body: JSON.stringify({ refreshToken }) },
          null
        );
        setTokens(data.accessToken, data.refreshToken ?? refreshToken);
        return data.accessToken;
      } catch (err) {
        // Session is really gone → back to guest. Network blips keep the session.
        if (err instanceof ApiError && err.status === 401) await signOut();
        return null;
      }
    })().finally(() => {
      refreshing = null;
    });
  }
  return refreshing;
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = useAuthStore.getState().accessToken;
  try {
    return await send<T>(path, options, token);
  } catch (err) {
    if (err instanceof ApiError && err.status === 401 && token) {
      const fresh = await refreshAccessToken();
      // Public endpoints still work signed-out, so retry either way.
      return send<T>(path, options, fresh);
    }
    throw err;
  }
}

export const api = {
  get: <T>(path: string) => request<T>(path),
  post: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: "POST", body: JSON.stringify(body ?? {}) }),
  /** Returns a valid access token (refreshing if needed) or null for guests. */
  refreshAccessToken,
};
