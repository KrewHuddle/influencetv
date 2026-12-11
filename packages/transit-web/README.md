# gettransittv.com

The Transit TV website (Next.js). Same back end and accounts as Influence TV:
the browser calls `/api/...` here and Next passes it to the API
(`API_ORIGIN`, default `https://app.influencetvnetwork.com`), so the sign-in
cookie belongs to gettransittv.com.

| Page | Path |
| --- | --- |
| Home: carousel, Continue watching, Must-sees, Trending, New releases, Hidden gems, a row per category | `/` |
| For You: swipe feed | `/for-you` |
| Browse: category and tag chips, Popular/Newest, pages of 24 | `/browse?category=&tag=&sort=&page=` |
| Show: breadcrumb, poster, tags, introduction, Play now, My List, Share, EP cards with View more, More like this | `/drama/<slug>` |
| Episode: vertical player, episode list, unlock with coins or the Transit Pass | `/watch/<slug>/episode-<n>` |
| Search with Most trending | `/search` |
| My List and history (this browser) | `/my-list` |
| Coins & Pass (Stripe), daily bonus, coin activity | `/wallet` |
| Log in / create account | `/login` |
| Get the app, Help | `/app`, `/support` |

Content is managed in Influence TV: **Admin → Transit TV**.

```bash
pnpm --filter @apex/transit-web dev                         # :3002, production API
API_ORIGIN=http://localhost:3000 pnpm --filter @apex/transit-web dev
```

Deploy: build and run with `next start` behind gettransittv.com (port 3002),
or as its own DigitalOcean App Platform component. Set
`NEXT_PUBLIC_APP_STORE_URL` and `NEXT_PUBLIC_PLAY_STORE_URL` once the apps
are live.
