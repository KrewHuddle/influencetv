import { createPublicKey, verify } from "crypto";

// AdMob server-side verification for rewarded ads. When a viewer finishes a
// rewarded ad, Google calls our callback with the reward and a signature over
// the query string. Only a verified callback earns an "ad" unlock, so the app
// can't grant itself free episodes.
// https://developers.google.com/admob/android/ssv

const KEYS_URL = "https://www.gstatic.com/admob/reward/verifier-keys.json";
const KEYS_TTL_MS = 12 * 3600_000;

let keys: Map<string, string> | null = null;
let keysAt = 0;

async function loadKeys(force = false): Promise<Map<string, string>> {
  if (keys && !force && Date.now() - keysAt < KEYS_TTL_MS) return keys;
  const res = await fetch(KEYS_URL);
  if (!res.ok) throw new Error(`AdMob keys: HTTP ${res.status}`);
  const body = (await res.json()) as { keys?: Array<{ keyId: number | string; pem: string }> };
  keys = new Map((body.keys ?? []).map((k) => [String(k.keyId), k.pem]));
  keysAt = Date.now();
  return keys;
}

export interface AdReward {
  transactionId: string;
  userId: string;
  customData: string | null;
  adUnit: string | null;
}

/** The signed part of the callback: everything before "&signature=". */
export function signedContent(rawQuery: string): { content: string; signature: string; keyId: string } | null {
  const at = rawQuery.indexOf("&signature=");
  if (at < 0) return null;
  const content = rawQuery.slice(0, at);
  const rest = new URLSearchParams(rawQuery.slice(at + 1));
  const signature = rest.get("signature");
  const keyId = rest.get("key_id");
  if (!signature || !keyId) return null;
  return { content, signature, keyId };
}

function fromWebSafeBase64(s: string): Buffer {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/");
  return Buffer.from(b64 + "=".repeat((4 - (b64.length % 4)) % 4), "base64");
}

export function verifyWithPem(content: string, signature: string, pem: string): boolean {
  try {
    return verify("sha256", Buffer.from(content, "utf8"), { key: createPublicKey(pem), dsaEncoding: "der" }, fromWebSafeBase64(signature));
  } catch {
    return false;
  }
}

/**
 * Check an SSV callback. `rawQuery` is the request's query string exactly as
 * received (no re-encoding). Returns the reward, or null if it isn't genuine.
 */
export async function verifyAdmobCallback(rawQuery: string): Promise<AdReward | null> {
  const parts = signedContent(rawQuery);
  if (!parts) return null;
  let pem = (await loadKeys()).get(parts.keyId);
  if (!pem) pem = (await loadKeys(true)).get(parts.keyId); // keys rotate
  if (!pem || !verifyWithPem(parts.content, parts.signature, pem)) return null;
  const q = new URLSearchParams(parts.content);
  const transactionId = q.get("transaction_id");
  if (!transactionId) return null;
  // AdMob's "Verify url" test is signed but may carry no user id. It is genuine,
  // so it returns a reward with an empty user id, which earns nothing.
  return { transactionId, userId: q.get("user_id") ?? "", customData: q.get("custom_data"), adUnit: q.get("ad_unit") };
}
