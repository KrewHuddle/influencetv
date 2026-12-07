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
