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
