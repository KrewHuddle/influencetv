/**
 * SSRF-guarded HTTP(S) client for remote media sources.
 *
 * - https only
 * - host must match the caller's allowlist ("*.archive.org" matches subdomains)
 * - DNS is resolved in the socket's own lookup, and private / loopback /
 *   link-local / multicast addresses are refused, so the address that was
 *   checked is the address that is connected to (no rebinding window)
 * - redirects are followed by hand, each hop re-checked, at most 5
 */
import https from "https";
import dns from "dns";
import net from "net";
import type { IncomingMessage } from "http";

export class SafeFetchError extends Error {
  constructor(message: string, readonly code: string, readonly status?: number) {
    super(message);
  }
}

const USER_AGENT = "InfluenceMediaFactory/1.0 (+https://influencetvnetwork.com)";

export function hostAllowed(host: string, allowed: string[]): boolean {
  const h = host.toLowerCase().replace(/\.$/, "");
  return allowed.some((rule) => {
    const r = rule.toLowerCase();
    if (r.startsWith("*.")) return h.endsWith(r.slice(1)) && h.length > r.length - 1;
    return h === r;
  });
}

/** True for any address a server-side fetch must never reach. */
export function isPrivateAddress(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    return (
      a === 0 || a === 10 || a === 127 ||
      (a === 100 && b >= 64 && b <= 127) || // CGNAT
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224
    );
  }
  if (net.isIPv6(ip)) {
    const v = ip.toLowerCase();
    if (v === "::" || v === "::1") return true;
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(v);
    if (mapped) return isPrivateAddress(mapped[1]);
    return /^(fc|fd|fe8|fe9|fea|feb|ff)/.test(v);
  }
  return true;
}

function guardedLookup(
  hostname: string,
  options: dns.LookupOneOptions | dns.LookupAllOptions | number,
  callback: (err: NodeJS.ErrnoException | null, address: string | dns.LookupAddress[], family?: number) => void
): void {
  dns.lookup(hostname, { all: true }, (err, addresses) => {
    if (err) return callback(err, "", 4);
    const list = addresses as dns.LookupAddress[];
    const bad = list.find((a) => isPrivateAddress(a.address));
    if (bad || list.length === 0) {
      const e = new Error(`Refusing to connect to private address for ${hostname}`) as NodeJS.ErrnoException;
      e.code = "EPRIVATE";
      return callback(e, "", 4);
    }
    const wantAll = typeof options === "object" && (options as dns.LookupAllOptions).all;
    if (wantAll) return callback(null, list);
    callback(null, list[0].address, list[0].family);
  });
}

export interface SafeRequest {
  url: string;
  allowedHosts: string[];
  method?: "GET" | "HEAD";
  headers?: Record<string, string>;
  timeoutMs?: number;
  maxRedirects?: number;
}

export interface SafeResponse {
  status: number;
  finalUrl: string;
  headers: IncomingMessage["headers"];
  stream: IncomingMessage;
}

/** Open a response stream. Caller must consume or destroy `stream`. */
export async function safeRequest(req: SafeRequest): Promise<SafeResponse> {
  let current = req.url;
  const max = req.maxRedirects ?? 5;
  for (let hop = 0; hop <= max; hop++) {
    let u: URL;
    try {
      u = new URL(current);
    } catch {
      throw new SafeFetchError(`Invalid URL`, "BAD_URL");
    }
    if (u.protocol !== "https:") throw new SafeFetchError("Only https URLs are allowed", "NOT_HTTPS");
    if (u.username || u.password) throw new SafeFetchError("Credentials in URL are not allowed", "BAD_URL");
    if (net.isIP(u.hostname)) throw new SafeFetchError("Raw IP hosts are not allowed", "HOST_NOT_ALLOWED");
    if (!hostAllowed(u.hostname, req.allowedHosts)) {
      throw new SafeFetchError(`Host ${u.hostname} is not on this source's allowlist`, "HOST_NOT_ALLOWED");
    }

    const res = await new Promise<IncomingMessage>((resolve, reject) => {
      const r = https.request(
        u,
        {
          method: req.method ?? "GET",
          headers: { "User-Agent": USER_AGENT, Accept: "*/*", ...(req.headers ?? {}) },
          lookup: guardedLookup as unknown as typeof dns.lookup,
          timeout: req.timeoutMs ?? 30_000,
        },
        resolve
      );
      r.on("timeout", () => r.destroy(new SafeFetchError("Request timed out", "TIMEOUT")));
      r.on("error", (err: NodeJS.ErrnoException) =>
        reject(err.code === "EPRIVATE" ? new SafeFetchError(err.message, "PRIVATE_ADDRESS") : err)
      );
      r.end();
    });

    const status = res.statusCode ?? 0;
    if (status >= 300 && status < 400 && res.headers.location) {
      res.resume();
      current = new URL(res.headers.location, u).toString();
      continue;
    }
    return { status, finalUrl: current, headers: res.headers, stream: res };
  }
  throw new SafeFetchError("Too many redirects", "TOO_MANY_REDIRECTS");
}

/** GET a JSON document through the guard (size-capped). */
export async function safeJson<T = unknown>(
  url: string,
  allowedHosts: string[],
  opts: { maxBytes?: number; timeoutMs?: number } = {}
): Promise<T> {
  const res = await safeRequest({ url, allowedHosts, timeoutMs: opts.timeoutMs ?? 20_000, headers: { Accept: "application/json" } });
  const max = opts.maxBytes ?? 20 * 1024 * 1024;
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of res.stream) {
    size += (chunk as Buffer).length;
    if (size > max) {
      res.stream.destroy();
      throw new SafeFetchError("Response too large", "TOO_LARGE");
    }
    chunks.push(chunk as Buffer);
  }
  if (res.status < 200 || res.status >= 300) {
    throw new SafeFetchError(`Source returned HTTP ${res.status}`, "HTTP_ERROR", res.status);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as T;
  } catch {
    throw new SafeFetchError("Source returned invalid JSON", "BAD_JSON");
  }
}
