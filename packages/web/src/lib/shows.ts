/** Shows on the network, with their poster art (files in public/art).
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
    tagline: "Faith for the journey. Fuel for the day.",
    host: "With host TR Burns",
    poster: "/art/shows/good-morning-dreamers-poster.png",
  },
  {
    slug: "dreamers-and-winners",
    title: "Dreamers & Winners",
    tagline: "Entrepreneurship, faith and life.",
    host: "The podcast with TR Burns",
    poster: "/art/channels/dreamers-and-winners-poster.png",
    channelName: "Dreamers",
  },
  {
    slug: "our-tapestry-life",
    title: "Our Tapestry Life",
    tagline: "Faith, marriage and life.",
    host: "Podcast with TR & Mya Burns",
    poster: "/art/channels/our-tapestry-life-poster.png",
    channelName: "Tapestry",
  },
];

/** Where a show's tile leads. `base` is "" on the website and "/tv" in the TV app. */
export function showHref(show: Show, channels: { slug: string; name: string }[], base = ""): string {
  const want = show.channelName?.toLowerCase();
  const home = want ? channels.find((c) => c.name.toLowerCase().startsWith(want)) : undefined;
  return home ? `${base}/live/${home.slug}` : `${base}/search?q=${encodeURIComponent(show.title)}`;
}
