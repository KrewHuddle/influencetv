// One-time: copy the three Spaces buckets from the old DigitalOcean account to
// the new one, carry over CORS + lifecycle rules, and point .env at the new
// buckets. Run on the NEW API server from /root/apex/packages/api (so the AWS
// SDK resolves), with NEW_SPACES_KEY / NEW_SPACES_SECRET in the environment.
// Never prints a credential.
import { readFileSync, writeFileSync } from "node:fs";
import {
  S3Client, CreateBucketCommand, HeadBucketCommand, ListObjectsV2Command,
  GetObjectCommand, PutObjectCommand, HeadObjectCommand,
  GetBucketCorsCommand, PutBucketCorsCommand,
  GetBucketLifecycleConfigurationCommand, PutBucketLifecycleConfigurationCommand,
} from "@aws-sdk/client-s3";

const OLD_ENV = process.env.OLD_ENV_FILE ?? "/root/apex/.env.pre-migration";
const LIVE_ENV = process.env.LIVE_ENV_FILE ?? "/root/apex/.env";
const DRY = process.env.DRY_RUN === "1";

function parseEnv(path) {
  const out = {};
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
  return out;
}

const old = parseEnv(OLD_ENV);
const newKey = (process.env.NEW_SPACES_KEY ?? "").trim();
const newSecret = (process.env.NEW_SPACES_SECRET ?? "").trim();
if (!old.DO_SPACES_KEY || !old.DO_SPACES_SECRET) throw new Error(`No Spaces credentials in ${OLD_ENV}`);
if (!/^\S{16,64}$/.test(newKey) || !/^\S{30,128}$/.test(newSecret)) {
  // Report shape only — never the values.
  console.error(
    `STOP: the new key pair does not look right. Access key: ${newKey.length} characters` +
      `${/\s/.test(newKey) ? " (contains spaces)" : ""}; secret: ${newSecret.length} characters` +
      `${/\s/.test(newSecret) ? " (contains spaces)" : ""}. Expected about 20 and about 43.`
  );
  process.exit(1);
}
if (newKey === old.DO_SPACES_KEY) {
  console.error("STOP: that is the OLD account's key. Create a key in the NEW account.");
  process.exit(1);
}

const endpoint = old.DO_SPACES_ENDPOINT || "https://nyc3.digitaloceanspaces.com";
const region = old.DO_SPACES_REGION || "nyc3";
const mk = (accessKeyId, secretAccessKey) =>
  new S3Client({
    endpoint, region, forcePathStyle: false, credentials: { accessKeyId, secretAccessKey },
    // Newer SDKs add streaming checksums by default, which Spaces can reject.
    requestChecksumCalculation: "WHEN_REQUIRED", responseChecksumValidation: "WHEN_REQUIRED",
  });
const src = mk(old.DO_SPACES_KEY, old.DO_SPACES_SECRET);
const dst = mk(newKey, newSecret);

// videos is the only public bucket (HLS + thumbnails behind the CDN).
const plan = [
  { env: "DO_SPACES_VIDEOS_BUCKET", from: old.DO_SPACES_VIDEOS_BUCKET || "itvn-videos", base: "influencetv-videos", acl: "public-read" },
  { env: "DO_SPACES_UPLOADS_BUCKET", from: old.DO_SPACES_UPLOADS_BUCKET || "itvn-uploads", base: "influencetv-uploads", acl: "private" },
  { env: "DO_SPACES_ASSETS_BUCKET", from: old.DO_SPACES_ASSETS_BUCKET || "itvn-assets", base: "influencetv-assets", acl: "private" },
];

// Bucket names are unique across all DigitalOcean customers in a region.
async function ensureBucket(base) {
  for (const name of [base, `${base}-net`, `${base}-${Date.now().toString(36)}`]) {
    try {
      await dst.send(new HeadBucketCommand({ Bucket: name }));
      return name; // already ours (re-run)
    } catch { /* not ours yet */ }
    try {
      if (!DRY) await dst.send(new CreateBucketCommand({ Bucket: name, ACL: "private" }));
      return name;
    } catch (e) {
      if (!/BucketAlreadyExists|BucketAlreadyOwnedByYou|Conflict|409/.test(`${e.name} ${e.message}`)) throw e;
    }
  }
  throw new Error(`Could not create a bucket for ${base}`);
}

async function copyConfig(from, to) {
  const notes = [];
  try {
    const cors = await src.send(new GetBucketCorsCommand({ Bucket: from }));
    if (cors.CORSRules?.length) {
      if (!DRY) await dst.send(new PutBucketCorsCommand({ Bucket: to, CORSConfiguration: { CORSRules: cors.CORSRules } }));
      notes.push(`${cors.CORSRules.length} CORS rule(s)`);
    }
  } catch (e) { if (!/NoSuchCORS/.test(e.name)) notes.push(`CORS not copied (${e.name})`); }
  try {
    const lc = await src.send(new GetBucketLifecycleConfigurationCommand({ Bucket: from }));
    if (lc.Rules?.length) {
      if (!DRY) await dst.send(new PutBucketLifecycleConfigurationCommand({ Bucket: to, LifecycleConfiguration: { Rules: lc.Rules } }));
      notes.push(`${lc.Rules.length} lifecycle rule(s)`);
    }
  } catch (e) { if (!/NoSuchLifecycle/.test(e.name)) notes.push(`lifecycle not copied (${e.name})`); }
  return notes.join(", ") || "no CORS/lifecycle rules";
}

async function listAll(client, Bucket) {
  const items = [];
  let ContinuationToken;
  do {
    const r = await client.send(new ListObjectsV2Command({ Bucket, ContinuationToken }));
    for (const o of r.Contents ?? []) items.push({ Key: o.Key, Size: o.Size });
    ContinuationToken = r.IsTruncated ? r.NextContinuationToken : undefined;
  } while (ContinuationToken);
  return items;
}

async function copyObject(from, to, acl, { Key, Size }) {
  try {
    const h = await dst.send(new HeadObjectCommand({ Bucket: to, Key }));
    if (h.ContentLength === Size) return "skipped";
  } catch { /* not there yet */ }
  if (DRY) return "copied";
  const g = await src.send(new GetObjectCommand({ Bucket: from, Key }));
  await dst.send(new PutObjectCommand({
    Bucket: to, Key, Body: g.Body, ContentLength: g.ContentLength,
    ContentType: g.ContentType, CacheControl: g.CacheControl,
    ContentDisposition: g.ContentDisposition, ContentEncoding: g.ContentEncoding,
    Metadata: g.Metadata, ACL: acl,
  }));
  return "copied";
}

const gb = (n) => (n / 1e9).toFixed(2) + " GB";
const result = {};
let failed = 0;
for (const b of plan) {
  const to = await ensureBucket(b.base);
  result[b.env] = to;
  const cfg = await copyConfig(b.from, to);
  const objects = await listAll(src, b.from);
  const total = objects.reduce((s, o) => s + o.Size, 0);
  console.log(`\n${b.from} -> ${to} (${b.acl}): ${objects.length} files, ${gb(total)}; ${cfg}`);
  let copied = 0, skipped = 0, done = 0;
  const queue = [...objects];
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let o; (o = queue.shift()); ) {
      try {
        (await copyObject(b.from, to, b.acl, o)) === "copied" ? copied++ : skipped++;
      } catch (e) {
        failed++;
        console.log(`  FAILED ${o.Key}: ${e.name}`);
      }
      if (++done % 200 === 0) console.log(`  ${done}/${objects.length}`);
    }
  }));
  const after = DRY ? objects : await listAll(dst, to);
  console.log(`  copied ${copied}, already there ${skipped}; new bucket now has ${after.length} files (old has ${objects.length})`);
}

if (failed) {
  console.error(`\n${failed} file(s) failed. .env was NOT changed. Run the same command again to retry.`);
  process.exit(1);
}

if (!DRY) {
  const set = { DO_SPACES_KEY: newKey, DO_SPACES_SECRET: newSecret, ...result };
  let text = readFileSync(LIVE_ENV, "utf8");
  for (const [k, v] of Object.entries(set)) {
    const re = new RegExp(`^${k}=.*$`, "m");
    text = re.test(text) ? text.replace(re, () => `${k}=${v}`) : `${text.replace(/\n*$/, "\n")}${k}=${v}\n`;
  }
  writeFileSync(LIVE_ENV, text);
}
console.log(`\nALL COPIED. ${LIVE_ENV} now uses: ${Object.values(result).join(", ")}`);
