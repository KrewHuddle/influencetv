import { cleanRunOfShow, dueReminder, eventIcs, eventPhase, eventPromoText, eventSlug } from "../services/haggleEventsLogic";

const start = new Date("2027-01-15T00:00:00Z"); // 7 PM Eastern, Jan 14
const at = (minutesBeforeStart: number) => new Date(+start - minutesBeforeStart * 60_000);
const none = { day: false, hour: false, start: false };
const earlyRsvp = at(7 * 24 * 60);

describe("event reminders", () => {
  it("sends nothing more than a day out", () => {
    expect(dueReminder(start, none, earlyRsvp, at(25 * 60))).toBeNull();
  });
  it("sends the day-before reminder inside 24 hours", () => {
    expect(dueReminder(start, none, earlyRsvp, at(23 * 60))).toBe("day");
    expect(dueReminder(start, { ...none, day: true }, earlyRsvp, at(23 * 60))).toBeNull();
  });
  it("sends the hour reminder in the last hour, then the start one", () => {
    expect(dueReminder(start, { ...none, day: true }, earlyRsvp, at(59))).toBe("hour");
    expect(dueReminder(start, { day: true, hour: true, start: false }, earlyRsvp, at(0))).toBe("start");
    expect(dueReminder(start, { day: true, hour: true, start: false }, earlyRsvp, at(-31))).toBeNull();
  });
  it("skips a missed day reminder rather than sending it an hour out", () => {
    expect(dueReminder(start, none, earlyRsvp, at(30))).toBe("hour");
  });
  it("doesn't tell someone who RSVPs late what they already know", () => {
    expect(dueReminder(start, none, at(10 * 60), at(9 * 60))).toBeNull();
    expect(dueReminder(start, none, at(3), at(2.5))).toBeNull();
    expect(dueReminder(start, none, at(3), at(-1))).toBe("start");
  });
});

describe("event helpers", () => {
  it("knows upcoming, live and ended", () => {
    const end = new Date(+start + 90 * 60_000);
    expect(eventPhase(start, end, at(5))).toBe("upcoming");
    expect(eventPhase(start, end, at(-5))).toBe("live");
    expect(eventPhase(start, end, at(-91))).toBe("ended");
  });
  it("makes clean slugs", () => {
    expect(eventSlug("Build Big, Build You — Launch Night!", "a1B2c3d4")).toBe("build-big-build-you-launch-night-a1b2c3");
    expect(eventSlug("¡¡!!", "ff00")).toBe("event-ff00");
  });
  it("keeps a tidy run of show", () => {
    expect(
      cleanRunOfShow([{ minute: 40, title: "Launch deal" }, { minute: 0, title: " Interview ", note: "" }, { minute: -1, title: "x" }, { title: "no minute" }, "junk"])
    ).toEqual([{ minute: 0, title: "Interview" }, { minute: 40, title: "Launch deal" }]);
    expect(cleanRunOfShow(null)).toEqual([]);
  });
  it("writes a calendar invite", () => {
    const ics = eventIcs({ id: "e1", title: "Launch, Night; One", startsAt: start, endsAt: new Date(+start + 3600_000), url: "https://x.test/events/a" }, start);
    expect(ics).toContain("DTSTART:20270115T000000Z");
    expect(ics).toContain("DTEND:20270115T010000Z");
    expect(ics).toContain("SUMMARY:Launch\\, Night\\; One");
    expect(ics).toContain("TRIGGER:-PT1H");
    expect(ics.split("\r\n").every((l) => l.length <= 75)).toBe(true);
  });
  it("writes the social caption in Eastern time", () => {
    const text = eventPromoText({ title: "Launch Night", startsAt: start, url: "https://x.test/e", sellers: ["TR Burns", "Mya B", "Barber Plug"] });
    expect(text).toContain("with TR Burns, Mya B and Barber Plug");
    expect(text).toContain("Thursday, January 14");
    expect(text).toContain("7:00 PM EST");
    expect(text.endsWith("https://x.test/e")).toBe(true);
    expect(eventPromoText({ title: "T", tagline: "Signed copies", startsAt: start, url: "u", sellers: [] })).toContain("Signed copies. RSVP");
  });
});
