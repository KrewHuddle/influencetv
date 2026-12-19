import crypto from "crypto";

// printify.ts pulls in the database, Redis and mail; only the signature check is tested here.
jest.mock("../config/database", () => ({ query: jest.fn(), transaction: jest.fn() }));
jest.mock("../config/redis", () => ({ redisClient: {} }));
jest.mock("../config/env", () => ({ env: { PUBLIC_API_URL: "https://api.test", FRONTEND_URL: "https://site.test" } }));
jest.mock("../config/logger", () => ({ logger: { warn: jest.fn(), info: jest.fn() } }));
jest.mock("../config/email", () => ({ sendEmail: jest.fn() }));
jest.mock("../utils/secretBox", () => ({ open: (s: string) => s, seal: (s: string) => s }));

import { validSignature } from "../services/printify";

describe("Printify webhook signature", () => {
  const secret = "s3cret";
  const body = Buffer.from('{"id":"e1","type":"order:updated"}');
  const good = `sha256=${crypto.createHmac("sha256", secret).update(body).digest("hex")}`;

  it("accepts Printify's sha256=<hex> HMAC of the raw body", () => {
    expect(validSignature(body, good, secret)).toBe(true);
  });
  it("refuses a missing, wrong or tampered signature", () => {
    expect(validSignature(body, undefined, secret)).toBe(false);
    expect(validSignature(body, "sha256=00", secret)).toBe(false);
    expect(validSignature(body, good, "other")).toBe(false);
    expect(validSignature(Buffer.from('{"id":"e2"}'), good, secret)).toBe(false);
  });
});
