import crypto from "crypto";
import { env } from "../config/env";

/**
 * Encrypts small secrets we must store but never show again (a Facebook or
 * YouTube stream key). AES-256-GCM with a key derived from the server's
 * refresh-token secret, so no new secret has to be managed. Rotating that
 * secret means re-entering stored stream keys.
 */
let key: Buffer | null = null;
const getKey = () => (key ??= crypto.scryptSync(env.JWT_REFRESH_SECRET, "itv-secret-box-v1", 32));

export function seal(plain: string): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", getKey(), iv);
  const enc = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return ["v1", iv.toString("base64"), c.getAuthTag().toString("base64"), enc.toString("base64")].join(".");
}

export function open(sealed: string): string {
  const [v, iv, tag, enc] = sealed.split(".");
  if (v !== "v1" || !iv || !tag || !enc) throw new Error("bad sealed value");
  const d = crypto.createDecipheriv("aes-256-gcm", getKey(), Buffer.from(iv, "base64"));
  d.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([d.update(Buffer.from(enc, "base64")), d.final()]).toString("utf8");
}
