import { loopSeconds, positionAt, slotsBetween, type PlaylistEntry } from "../services/playlistClock";

const v = (id: string, durationSeconds: number, extra: Partial<PlaylistEntry> = {}): PlaylistEntry => ({
  videoId: id, title: id.toUpperCase(), durationSeconds, hlsUrl: `https://cdn/${id}.m3u8`, youtubeVideoId: null, thumbnail: null, ...extra,
});
const T0 = Date.UTC(2026, 11, 8, 12, 0, 0);
const at = (s: number) => T0 + s * 1000;

describe("playlist clock", () => {
  const list = [v("a", 600), v("b", 300), v("c", 900)];

  it("adds up one pass, with a break after every video", () => {
    expect(loopSeconds(list, 0)).toBe(1800);
    expect(loopSeconds(list, 60)).toBe(1980);
  });

  it("gives every viewer the same video and the same second", () => {
    const p = positionAt(list, 0, T0, at(700))!;
    expect(p.kind).toBe("video");
    expect(p.entry.videoId).toBe("b");
    expect(p.elapsedSeconds).toBe(100);
    expect(p.remainingSeconds).toBe(200);
    expect(p.next.videoId).toBe("c");
  });

  it("loops back to the top and keeps going", () => {
    const p = positionAt(list, 0, T0, at(1800 * 3 + 30))!;
    expect(p.entry.videoId).toBe("a");
    expect(p.elapsedSeconds).toBe(30);
    expect(positionAt(list, 0, T0, at(1799))!.next.videoId).toBe("a");
  });

  it("puts an ad break after each video when breaks are on", () => {
    const b = positionAt(list, 60, T0, at(620))!;
    expect(b.kind).toBe("break");
    expect(b.entry.videoId).toBe("a");
    expect(b.next.videoId).toBe("b");
    expect(b.elapsedSeconds).toBe(20);
    expect(b.remainingSeconds).toBe(40);
    const after = positionAt(list, 60, T0, at(660))!;
    expect(after.kind).toBe("video");
    expect(after.entry.videoId).toBe("b");
    expect(after.elapsedSeconds).toBe(0);
  });

  it("skips videos that can't play: no length or no source", () => {
    const mixed = [v("a", 600), v("x", 0), v("y", 300, { hlsUrl: null }), v("yt", 120, { hlsUrl: null, youtubeVideoId: "abc123" })];
    expect(loopSeconds(mixed, 0)).toBe(720);
    expect(positionAt(mixed, 0, T0, at(650))!.entry.videoId).toBe("yt");
  });

  it("has nothing on when the playlist is empty", () => {
    expect(positionAt([], 30, T0, at(5))).toBeNull();
    expect(positionAt([v("x", 0)], 30, T0, at(5))).toBeNull();
    expect(slotsBetween([], 0, T0, T0, at(3600))).toEqual([]);
  });

  it("plays a one-video playlist on repeat", () => {
    const p = positionAt([v("a", 100)], 0, T0, at(250))!;
    expect(p.entry.videoId).toBe("a");
    expect(p.next.videoId).toBe("a");
    expect(p.elapsedSeconds).toBe(50);
  });

  it("lists what is coming up for the guide, back to back", () => {
    const slots = slotsBetween(list, 0, T0, at(700), at(700 + 3600));
    expect(slots[0]).toMatchObject({ kind: "video", startMs: at(600), endMs: at(900) });
    expect(slots.map((s) => s.entry.videoId).slice(0, 5)).toEqual(["b", "c", "a", "b", "c"]);
    for (let i = 1; i < slots.length; i++) expect(slots[i].startMs).toBe(slots[i - 1].endMs);
    expect(slots[slots.length - 1].endMs).toBeGreaterThanOrEqual(at(700 + 3600));
  });
});
