/** Shows on the network, with their square cover art (files in public/art/shows).
 *  A show opens its home channel when one matches by name, otherwise a search
 *  for its episodes. */
export type Show = {
  slug: string;
  title: string;
  tagline: string;
  host: string;
  poster: string;
  /** Start of the home channel's name, when the show has one. */
  channelName?: string;
};

export const SHOWS: Show[] = [
  {
    slug: "good-morning-dreamers",
    title: "Good Morning Dreamers",
    tagline: "A new day. A new possibility.",
    host: "With host TR Burns",
    poster: "/art/shows/good-morning-dreamers.jpg",
  },
  {
    slug: "dreamers-and-winners",
    title: "Dreamers & Winners",
    tagline: "Building people. Building businesses. Building a better tomorrow.",
    host: "The podcast with TR Burns",
    poster: "/art/shows/dreamers-and-winners.jpg",
    channelName: "Dreamers",
  },
  {
    slug: "our-tapestry-life",
    title: "Our Tapestry Life",
    tagline: "Marriage, life, faith and real talk.",
    host: "Hosted by TR & Mya Burns",
    poster: "/art/shows/our-tapestry-life.jpg",
    channelName: "Tapestry",
  },
  {
    slug: "titus-and-the-dream-riders",
    title: "Titus & The Dream Riders",
    tagline: "Let the adventure begin.",
    host: "Animated series",
    poster: "/art/shows/titus-and-the-dream-riders.jpg",
  },
];

/** Where a show's tile leads. `base` is "" on the website and "/tv" in the TV app. */
export function showHref(show: Show, channels: { slug: string; name: string }[], base = ""): string {
  const want = show.channelName?.toLowerCase();
  const home = want ? channels.find((c) => c.name.toLowerCase().startsWith(want)) : undefined;
  return home ? `${base}/live/${home.slug}` : `${base}/search?q=${encodeURIComponent(show.title)}`;
}
