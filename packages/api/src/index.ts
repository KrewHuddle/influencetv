// Sentry must load before Express so HTTP auto-instrumentation is in place.
import { Sentry, sentryEnabled } from "./config/sentry";
import http from "http";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import { allowedOrigins, env } from "./config/env";
import { buckets } from "./config/storage";
import { ensureUploadCors } from "./utils/s3";
import { assertDbConnection, isDbConnected } from "./config/database";
import { isRedisConnected } from "./config/redis";
import { requestLogger } from "./middleware/requestLogger";
import { httpMetrics } from "./middleware/httpMetrics";
import { globalLimiter } from "./middleware/rateLimiter";
import { errorHandler } from "./middleware/errorHandler";
import { logger } from "./config/logger";
import { registry } from "./config/metrics";
import { initSockets } from "./sockets";
import { channelMonitor } from "./services/ChannelMonitor";
import authRoutes from "./routes/auth";
import userRoutes from "./routes/users";
import streamRoutes from "./routes/streams";
import submissionRoutes from "./routes/submissions";
import scheduleRoutes from "./routes/schedule";
import uploadRoutes from "./routes/uploads";
import libraryRoutes from "./routes/library";
import subscriptionRoutes from "./routes/subscriptions";
import webhookRoutes from "./routes/webhooks";
import creatorRoutes from "./routes/creators";
import shopRoutes from "./routes/shop";
import sellerRoutes from "./routes/sellers";
import givingRoutes from "./routes/giving";
import patronRoutes from "./routes/patrons";
import communityRoutes from "./routes/community";
import videoRoutes from "./routes/videos";
import watchPartyRoutes from "./routes/watchParties";
import adminRoutes from "./routes/admin";
import liveShopRoutes from "./routes/liveShops";
import liveChatRoutes from "./routes/liveChat";
import haggleExtrasRoutes from "./routes/haggleExtras";
import haggleTvRoutes from "./routes/haggleTv";
import productCardRoutes from "./routes/productCards";
import channelRoutes from "./routes/channels";
import portalRoutes from "./routes/portal";
import mcpRoutes from "./routes/mcp";
import assistantRoutes from "./routes/assistant";
import browseRoutes from "./routes/browse";
import showRoutes from "./routes/shows";
import transitRoutes from "./routes/transit";
import pushRoutes from "./routes/push";
import imageAdRoutes from "./routes/imageAds";
import whitelabelRoutes from "./routes/whitelabel";
import adRoutes from "./routes/ads";
import adSalesRoutes from "./routes/adSales";
import billingRoutes from "./routes/billing";
import restreamRoutes from "./routes/restream";
import watchRoutes from "./routes/watch";
import analyticsRoutes from "./routes/analytics";
import { startAnalyticsJobs } from "./services/viewerSamples";
import advertiserRoutes from "./routes/advertisers";
import courseRoutes from "./routes/courses";
import cartRoutes from "./routes/cart";
import haggleRoutes from "./routes/haggle";
import paymentMethodRoutes from "./routes/paymentMethods";
import shippingAddressRoutes from "./routes/shippingAddress";
import orderRoutes from "./routes/orders";
import bookRoutes from "./routes/books";
import eventRoutes from "./routes/events";
import podRoutes from "./routes/pod";
import factoryRoutes from "./routes/factory";
import factoryProductionRoutes from "./routes/factoryProduction";
import factoryProgrammingRoutes from "./routes/factoryProgramming";
import factoryPipelineRoutes from "./routes/factoryPipeline";

async function bootstrap(): Promise<void> {
  await assertDbConnection();

  const app = express();
  const server = http.createServer(app);

  // Two proxy hops in prod: DO load balancer -> droplet nginx -> express.
  app.set("trust proxy", 2);
  app.use(helmet());
  app.use(
    cors({
      origin: allowedOrigins,
      credentials: true,
    })
  );
  // Stripe webhooks need the raw body for signature verification — mount
  // BEFORE the JSON body parser.
  app.use("/api/webhooks", webhookRoutes);

  app.use(express.json({ limit: "1mb" }));
  app.use(cookieParser());
  app.use(requestLogger);
  app.use(httpMetrics);

  // Prometheus scrape endpoint. Optionally gated by METRICS_TOKEN (Bearer) —
  // set it and restrict /metrics at the firewall/LB so internal-only scrapers
  // reach it. Mounted before the rate limiter so scrapes aren't throttled.
  app.get("/metrics", async (req, res) => {
    const token = process.env.METRICS_TOKEN;
    if (token && req.headers.authorization !== `Bearer ${token}`) {
      res.status(401).end();
      return;
    }
    res.set("Content-Type", registry.contentType);
    res.end(await registry.metrics());
  });

  app.use(globalLimiter);

  app.get("/health", async (_req, res) => {
    const [dbConnected, redisConnected] = await Promise.all([
      isDbConnected(),
      isRedisConnected(),
    ]);
    res.status(dbConnected && redisConnected ? 200 : 503).json({
      status: dbConnected && redisConnected ? "ok" : "degraded",
      timestamp: new Date().toISOString(),
      dbConnected,
      redisConnected,
    });
  });

  app.use("/api/auth", authRoutes);
  app.use("/api/users", userRoutes);
  app.use("/api/streams", streamRoutes);
  app.use("/api/uploads", uploadRoutes);
  app.use("/api/library", libraryRoutes);
  app.use("/api/submissions", submissionRoutes);
  app.use("/api/subscriptions", subscriptionRoutes);
  app.use("/api/creators", creatorRoutes);
  app.use("/api/shop", shopRoutes);
  app.use("/api/sellers", sellerRoutes);
  app.use("/api/giving", givingRoutes);
  app.use("/api/patrons", patronRoutes);
  app.use("/api/community", communityRoutes);
  app.use("/api/communities", communityRoutes); // web calls the plural form
  app.use("/api/videos", videoRoutes);
  app.use("/api/watch-parties", watchPartyRoutes);
  app.use("/api/admin/analytics", analyticsRoutes);
  app.use("/api/watch", watchRoutes);
  app.use("/api/admin", adminRoutes);
  app.use("/api/channels", channelRoutes);
  app.use("/api/portal", portalRoutes);
  app.use("/api/browse", browseRoutes);
  app.use("/api/shows", showRoutes);
  app.use("/api/transit", transitRoutes);
  app.use("/api/push", pushRoutes);
  app.use("/api/image-ads", imageAdRoutes);
  app.use("/api/whitelabel", whitelabelRoutes);
  app.use("/api/mcp", mcpRoutes);
  app.use("/api/assistant", assistantRoutes);
  app.use("/api/ads", adRoutes);
  app.use("/api/adsales", adSalesRoutes);
  app.use("/api/billing", billingRoutes);
  app.use("/api/restream", restreamRoutes);
  app.use("/api/advertisers", advertiserRoutes);
  app.use("/api/courses", courseRoutes);
  app.use("/api/cart", cartRoutes);
  app.use("/api/haggle", haggleRoutes);
  app.use("/api/account/payment-methods", paymentMethodRoutes);
  app.use("/api/account/shipping-address", shippingAddressRoutes);
  app.use("/api/orders", orderRoutes);
  app.use("/api/books", bookRoutes);
  app.use("/api/events", eventRoutes);
  app.use("/api/pod", podRoutes);
  app.use("/api/factory", factoryRoutes);
  app.use("/api/factory", factoryProductionRoutes);
  app.use("/api/factory", factoryProgrammingRoutes);
  app.use("/api/factory", factoryPipelineRoutes);
  // liveShops + schedule use full /api/* paths (live-shops, channels/:id/schedule,
  // channels/:id/now-playing, flash-sales). Mounted AFTER /api/channels so the
  // list/guide/slug routes win; the :id/* sub-paths fall through to here.
  app.use("/api", liveShopRoutes);
  app.use("/api", liveChatRoutes);
  app.use("/api", haggleExtrasRoutes);
  app.use("/api", haggleTvRoutes);
  app.use("/api", productCardRoutes);
  app.use("/api", scheduleRoutes);

  app.use(errorHandler);

  initSockets(server);

  server.listen(env.PORT, () => {
    logger.info({ port: env.PORT, env: env.NODE_ENV }, "Apex API listening");
  });
  // Live viewer counts every 5 minutes, and Stripe payments into the money ledger.
  if (env.NODE_ENV !== "test") startAnalyticsJobs();

  // Big video uploads go from the browser straight to Spaces in parts.
  if (env.NODE_ENV !== "test" && buckets.uploads) {
    const origins = allowedOrigins.filter((o) => o.startsWith("http"));
    ensureUploadCors(buckets.uploads, origins).catch((err) =>
      logger.warn({ err }, "Could not set CORS on the uploads bucket; large uploads from the browser will fail")
    );
  }
  // Authors upload ebook and audiobook files from the browser to the (private) assets bucket.
  if (env.NODE_ENV !== "test" && buckets.assets) {
    const origins = allowedOrigins.filter((o) => o.startsWith("http"));
    ensureUploadCors(buckets.assets, origins).catch((err) =>
      logger.warn({ err }, "Could not set CORS on the assets bucket; ebook uploads from the browser will fail")
    );
  }

  // Synthetic playout monitoring — runs here (API droplet) so it observes the
  // streaming droplet from outside. MONITOR_DISABLED=true to opt out.
  if (process.env.MONITOR_DISABLED !== "true") {
    channelMonitor.start();
  }
}

process.on("unhandledRejection", (reason) => {
  if (sentryEnabled) Sentry.captureException(reason);
  logger.error({ err: reason }, "Unhandled promise rejection");
});
process.on("uncaughtException", (err) => {
  if (sentryEnabled) Sentry.captureException(err);
  logger.fatal({ err }, "Uncaught exception");
  process.exit(1);
});

bootstrap().catch((err) => {
  if (sentryEnabled) Sentry.captureException(err);
  logger.fatal({ err }, "Fatal boot error");
  process.exit(1);
});
