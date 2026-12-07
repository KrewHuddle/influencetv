import { liveFeedInStat } from "../services/liveFeed";

const stat = (liveStreams: string, vodStreams = "") => `<?xml version="1.0"?><rtmp><server>
<application><name>live</name><live>${liveStreams}<nclients>1</nclients></live></application>
<application><name>vod</name><live>${vodStreams}</live></application></server></rtmp>`;
const stream = (name: string, publishing: boolean) =>
  `<stream><name>${name}</name><time>1</time>${publishing ? "<publishing/>" : ""}<active/></stream>`;

describe("liveFeedInStat", () => {
  it("is true when the key is publishing on the live application", () => {
    expect(liveFeedInStat(stat(stream("other", true) + stream("abc123", true)), "abc123")).toBe(true);
  });
  it("is false when the stream exists but nobody is publishing", () => {
    expect(liveFeedInStat(stat(stream("abc123", false)), "abc123")).toBe(false);
  });
  it("ignores a same-named stream on another application", () => {
    expect(liveFeedInStat(stat("", stream("abc123", true)), "abc123")).toBe(false);
  });
  it("is false for an unknown key or unreadable page", () => {
    expect(liveFeedInStat(stat(stream("abc123", true)), "zzz")).toBe(false);
    expect(liveFeedInStat("<html>502</html>", "abc123")).toBe(false);
  });
});

import { liveFeedInfo } from "../services/liveFeed";

describe("liveFeedInfo", () => {
  const xml = `<rtmp><server><application><name>live</name><live>
    <stream><name>k1</name><time>61500</time><bw_in>2534000</bw_in>
      <meta><video><width>1280</width><height>720</height><frame_rate>30</frame_rate></video></meta>
      <publishing/><active/></stream>
    <stream><name>k2</name><time>10</time></stream>
  </live></application></server></rtmp>`;
  it("reports size, frame rate, bitrate and time for a connected feed", () => {
    expect(liveFeedInfo(xml, "k1")).toEqual({ connected: true, width: 1280, height: 720, fps: 30, kbps: 2534, seconds: 62 });
  });
  it("is not connected for an idle or unknown key", () => {
    expect(liveFeedInfo(xml, "k2")).toEqual({ connected: false });
    expect(liveFeedInfo(xml, "nope")).toEqual({ connected: false });
  });
});
