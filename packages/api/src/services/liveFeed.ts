/**
 * True when nginx-rtmp's stat XML shows a publisher on application "live",
 * stream `key`. Exported for tests.
 */
export function liveFeedInStat(xml: string, key: string): boolean {
  const app = xml.split("<application>").find((a) => /<name>\s*live\s*<\/name>/.test(a.slice(0, 200)));
  if (!app) return false;
  return app.split("<stream>").slice(1).some((st) => {
    const name = /<name>([^<]*)<\/name>/.exec(st)?.[1]?.trim();
    return name === key && /<publishing\s*\/>/.test(st.split("</stream>")[0]);
  });
}

export interface LiveFeedInfo {
  connected: boolean;
  width?: number;
  height?: number;
  fps?: number;
  kbps?: number;
  seconds?: number;
}

/** What nginx-rtmp's stat XML says about the feed on live/<key>. */
export function liveFeedInfo(xml: string, key: string): LiveFeedInfo {
  const app = xml.split("<application>").find((a) => /<name>\s*live\s*<\/name>/.test(a.slice(0, 200)));
  const st = app
    ?.split("<stream>")
    .slice(1)
    .map((s) => s.split("</stream>")[0])
    .find((s) => /<name>([^<]*)<\/name>/.exec(s)?.[1]?.trim() === key);
  if (!st || !/<publishing\s*\/>/.test(st)) return { connected: false };
  const num = (re: RegExp) => {
    const m = re.exec(st);
    return m ? Number(m[1]) : undefined;
  };
  const video = /<video>([\s\S]*?)<\/video>/.exec(st)?.[1] ?? "";
  const vnum = (tag: string) => {
    const m = new RegExp(`<${tag}>([\\d.]+)</${tag}>`).exec(video);
    return m ? Number(m[1]) : undefined;
  };
  const bw = num(/<bw_in>(\d+)<\/bw_in>/);
  const ms = num(/<time>(\d+)<\/time>/);
  return {
    connected: true,
    width: vnum("width"),
    height: vnum("height"),
    fps: vnum("frame_rate"),
    kbps: bw ? Math.round(bw / 1000) : undefined,
    seconds: ms ? Math.round(ms / 1000) : undefined,
  };
}
