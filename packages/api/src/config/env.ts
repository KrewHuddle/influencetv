import { config as loadEnv } from "dotenv";
import { existsSync } from "fs";
import { join } from "path";
import { z } from "zod";

// Load env from the monorepo root .env (then a package-local .env override).
const rootEnv = join(__dirname, "../../../../.env");
if (existsSync(rootEnv)) loadEnv({ path: rootEnv });
loadEnv(); // package-local .env, if present (does not override already-set vars)

const envSchema = z.object({
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
  PORT: z.coerce.number().default(3000),

  DATABASE_URL: z.string().url(),
  // Name of the DigitalOcean connection pool (PgBouncer) on the same database.
  // When set, the app connects through it (port 25061, database = pool name,
  // same user and password); migrations always use DATABASE_URL directly.
  DB_POOL_NAME: z.string().regex(/^[a-z0-9_-]+$/i).optional(),
  // Most connections one program may hold. The database allows ~22 in all.
  DB_POOL_MAX: z.coerce.number().int().min(1).max(50).optional(),
  REDIS_URL: z.string().url(),

  // DigitalOcean Spaces (S3-compatible object storage).
  DO_SPACES_KEY: z.string().optional(),
  DO_SPACES_SECRET: z.string().optional(),
  DO_SPACES_ENDPOINT: z
    .string()
    .default("https://nyc3.digitaloceanspaces.com"),
  DO_SPACES_REGION: z.string().default("nyc3"),
  // "true" for S3-compatible servers that need path-style URLs (local MinIO / rclone serve s3). Spaces uses virtual-host style.
  DO_SPACES_FORCE_PATH_STYLE: z.enum(["true", "false"]).optional(),
  DO_SPACES_VIDEOS_BUCKET: z.string().default("itvn-videos"),
  DO_SPACES_UPLOADS_BUCKET: z.string().default("itvn-uploads"),
  DO_SPACES_ASSETS_BUCKET: z.string().default("itvn-assets"),
  DO_CDN_ENDPOINT: z
    .string()
    .default("https://cdn.influencetvnetwork.com"),
  // Public base for live/linear HLS (served by the streaming server's nginx,
  // reached through the platform's own domain). Unset → the CDN endpoint.
  LIVE_HLS_BASE: z.string().url().optional(),
  // Where broadcasters send a live feed (the streaming server's rtmp "live" app).
  // The built-in assistant (admin "Assistant" page). Unset → chat is off; the
  // MCP endpoint works either way.
  ANTHROPIC_API_KEY: z.string().optional(),
  ASSISTANT_MODEL: z.string().default("claude-sonnet-5-5"),
  // The streaming server, as the platform server reaches it (private network).
  STREAMING_INTERNAL_URL: z.string().default("http://10.108.0.6"),
  LIVE_INGEST_URL: z.string().default("rtmp://live.influencetvnetwork.com/live"),

  JWT_ACCESS_SECRET: z.string().min(16),
  JWT_REFRESH_SECRET: z.string().min(16),
  JWT_ACCESS_EXPIRY: z.string().default("15m"),
  JWT_REFRESH_EXPIRY: z.string().default("30d"),

  STRIPE_SECRET_KEY: z.string().optional(),
  // Prepaid shipping labels for Haggle TV sellers (shippo.com). Without it, sellers enter tracking by hand.
  SHIPPO_API_KEY: z.string().optional(),
  STRIPE_WEBHOOK_SECRET: z.string().optional(),
  STRIPE_CONNECT_CLIENT_ID: z.string().optional(),
  STRIPE_PREMIUM_PRICE_ID: z.string().optional(),
  STRIPE_ULTRA_PRICE_ID: z.string().optional(),

  // Transit TV app. RevenueCat sends App Store / Google Play purchases to
  // /api/transit/revenuecat with this value as its Authorization header.
  REVENUECAT_WEBHOOK_AUTH: z.string().optional(),
  // Where web checkouts for coins and the Transit Pass come back to.
  TRANSIT_SITE_URL: z.string().default("https://gettransittv.com"),

  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  GOOGLE_REDIRECT_URI: z
    .string()
    .default("http://localhost:3000/api/auth/google/callback"),
  FRONTEND_URL: z.string().default("http://localhost:3001"),
  // Where outside services (Printify webhooks) reach this API.
  PUBLIC_API_URL: z.string().default("https://app.influencetvnetwork.com"),

  // SMTP email (Resend / SendGrid — replaces AWS SES).
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().default(587),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  SMTP_FROM: z.string().default("noreply@influencetvnetwork.com"),
  YOUTUBE_API_KEY: z.string().optional(),
  // Path to a Google service account's JSON key on this server, for importing
  // from Drive folders shared with that account. Unset: link-shared files only.
  GOOGLE_DRIVE_KEY_FILE: z.string().optional(),

  ALLOWED_ORIGINS: z.string().default("http://localhost:3001"),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  // eslint-disable-next-line no-console
  console.error(
    "❌ Invalid environment variables:",
    parsed.error.flatten().fieldErrors
  );
  process.exit(1);
}

export const env = parsed.data;

export const allowedOrigins = env.ALLOWED_ORIGINS.split(",").map((o) =>
  o.trim()
);
