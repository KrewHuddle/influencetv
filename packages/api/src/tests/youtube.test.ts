import { isYouTubeVideoId, parseIsoDuration, parseYouTubeLink } from "../services/youtubeLinks";

const ID = "dQw4w9WgXcQ";

describe("parseYouTubeLink", () => {
  it.each([
    [`https://www.youtube.com/watch?v=${ID}`],
    [`https://youtube.com/watch?v=${ID}&t=42s&list=PL123`],
    [`https://m.youtube.com/watch?v=${ID}`],
    [`https://youtu.be/${ID}?si=abc`],
    [`https://www.youtube.com/shorts/${ID}`],
    [`https://www.youtube.com/live/${ID}`],
    [`https://www.youtube.com/embed/${ID}`],
    [`youtube.com/watch?v=${ID}`],
    [ID],
  ])("reads a video link: %s", (url) => {
    expect(parseYouTubeLink(url)).toEqual({ kind: "video", videoId: ID });
  });

  it("reads a playlist link", () => {
    expect(parseYouTubeLink("https://www.youtube.com/playlist?list=PLabc_123")).toEqual({
      kind: "playlist",
      playlistId: "PLabc_123",
    });
  });

  it.each([
    ["https://www.youtube.com/@SomeChannel", { kind: "channel", handle: "@SomeChannel" }],
    ["https://www.youtube.com/@SomeChannel/videos", { kind: "channel", handle: "@SomeChannel" }],
    ["https://www.youtube.com/channel/UCabc123", { kind: "channel", channelId: "UCabc123" }],
    ["https://www.youtube.com/user/legacyname", { kind: "channel", username: "legacyname" }],
    ["https://www.youtube.com/c/CustomName", { kind: "channel", handle: "@CustomName" }],
  ])("reads a channel link: %s", (url, expected) => {
    expect(parseYouTubeLink(url)).toEqual(expected);
  });

  it.each([
    ["https://vimeo.com/123456"],
    ["https://evil.example/watch?v=" + ID],
    ["https://youtube.com.evil.example/watch?v=" + ID],
    ["not a link at all"],
    ["https://www.youtube.com/"],
  ])("refuses %s", (url) => {
    expect(() => parseYouTubeLink(url)).toThrow();
  });
});

describe("parseIsoDuration", () => {
  it.each([
    ["PT45S", 45],
    ["PT3M21S", 201],
    ["PT1H2M3S", 3723],
    ["PT2H", 7200],
    ["P1DT1H", 90000],
    ["P0D", 0],
    ["", 0],
    [undefined, 0],
    ["garbage", 0],
  ])("%s → %d", (iso, seconds) => {
    expect(parseIsoDuration(iso as string | undefined)).toBe(seconds);
  });
});

describe("isYouTubeVideoId", () => {
  it("accepts an 11-character id and nothing else", () => {
    expect(isYouTubeVideoId(ID)).toBe(true);
    expect(isYouTubeVideoId("short")).toBe(false);
    expect(isYouTubeVideoId(`${ID}x`)).toBe(false);
    expect(isYouTubeVideoId("dQw4w9WgXc!")).toBe(false);
    expect(isYouTubeVideoId(undefined)).toBe(false);
  });
});
