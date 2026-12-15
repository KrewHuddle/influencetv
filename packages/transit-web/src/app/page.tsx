import { Carousel } from "@/components/Carousel";
import { ContinueRow } from "@/components/ContinueRow";
import { Row } from "@/components/ui";
import { get } from "@/lib/server";
import type { Home } from "@/lib/types";

export const revalidate = 60;

export default async function HomePage() {
  const home = await get<Home>("/api/transit/home");
  if (!home) {
    return <p className="px-8 py-24 text-center text-tt-muted">Transit TV is taking a short break. Please try again in a minute.</p>;
  }
  return (
    <>
      <Carousel shows={home.carousel} />
      <ContinueRow />
      <Row title="Must-sees" shows={home.mustSees} more="/browse?sort=popular" />
      <Row title="Trending" shows={home.trending} more="/browse?sort=popular" />
      <Row title="New releases" shows={home.newReleases} more="/browse?sort=new" />
      <Row title="Hidden gems" shows={home.hiddenGems} />
      {home.shelves.map((s) => (
        <Row key={s.id} title={s.name} shows={s.shows} more={`/browse?category=${s.id}`} />
      ))}
      {(home.genreShelves ?? []).map((g) => (
        <Row key={g.id} title={g.name} shows={g.shows} more={`/browse?tag=${encodeURIComponent(g.name)}`} />
      ))}
    </>
  );
}
