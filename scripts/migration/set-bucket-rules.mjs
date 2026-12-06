// One-time: set CORS + lifecycle rules on the new Spaces buckets. The old
// account's key was not allowed to read the old buckets' rules, so they are
// set here from how the app uses each bucket. Run on the new API server from
// /root/apex/packages/api. Reads credentials from /root/apex/.env; prints none.
import { readFileSync } from "node:fs";
import {
  S3Client, PutBucketCorsCommand, GetBucketCorsCommand,
  PutBucketLifecycleConfigurationCommand, GetBucketLifecycleConfigurationCommand,
} from "@aws-sdk/client-s3";

const env = {};
for (const line of readFileSync(process.env.LIVE_ENV_FILE ?? "/root/apex/.env", "utf8").split("\n")) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
  if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, "");
}
const s3 = new S3Client({
  endpoint: env.DO_SPACES_ENDPOINT || "https://nyc3.digitaloceanspaces.com",
  region: env.DO_SPACES_REGION || "nyc3",
  credentials: { accessKeyId: env.DO_SPACES_KEY, secretAccessKey: env.DO_SPACES_SECRET },
  requestChecksumCalculation: "WHEN_REQUIRED", responseChecksumValidation: "WHEN_REQUIRED",
});

const SITE = ["https://influencetvnetwork.com", "https://www.influencetvnetwork.com"];
const rules = {
  // HLS playlists/segments and thumbnails are fetched by players on any origin
  // (web, Fire TV, embeds) through the CDN.
  [env.DO_SPACES_VIDEOS_BUCKET]: [
    { AllowedOrigins: ["*"], AllowedMethods: ["GET", "HEAD"], AllowedHeaders: ["*"], MaxAgeSeconds: 3600 },
  ],
  // Browsers upload straight to this bucket with presigned multipart URLs and
  // must be able to read each part's ETag to complete the upload.
  [env.DO_SPACES_UPLOADS_BUCKET]: [
    { AllowedOrigins: SITE, AllowedMethods: ["PUT", "POST", "GET", "HEAD"], AllowedHeaders: ["*"], ExposeHeaders: ["ETag"], MaxAgeSeconds: 3600 },
  ],
  // Presigned downloads of purchased digital goods.
  [env.DO_SPACES_ASSETS_BUCKET]: [
    { AllowedOrigins: SITE, AllowedMethods: ["GET", "HEAD"], AllowedHeaders: ["*"], MaxAgeSeconds: 3600 },
  ],
};

for (const [Bucket, CORSRules] of Object.entries(rules)) {
  await s3.send(new PutBucketCorsCommand({ Bucket, CORSConfiguration: { CORSRules } }));
  const back = await s3.send(new GetBucketCorsCommand({ Bucket }));
  console.log(`${Bucket}: ${back.CORSRules.length} CORS rule set (${back.CORSRules[0].AllowedMethods.join(", ")})`);
}

// Only clean up abandoned (never-completed) multipart uploads. The old bucket
// reportedly expired raw uploads after 24 hours, but that rule could not be
// read back, and playout can still fall back to a raw upload for a video with
// no mezzanine copy — so nothing here deletes a completed file.
const uploads = env.DO_SPACES_UPLOADS_BUCKET;
await s3.send(new PutBucketLifecycleConfigurationCommand({
  Bucket: uploads,
  LifecycleConfiguration: { Rules: [{
    ID: "abort-incomplete-multipart", Status: "Enabled", Filter: { Prefix: "" },
    AbortIncompleteMultipartUpload: { DaysAfterInitiation: 7 },
  }] },
}));
const lc = await s3.send(new GetBucketLifecycleConfigurationCommand({ Bucket: uploads }));
console.log(`${uploads}: ${lc.Rules.length} lifecycle rule set (abandoned uploads cleaned after 7 days; no files expire)`);
console.log("RULES OK");
