# Transit TV — phone app

Short shows that move you: inspiring micro dramas, motivation, business tips,
cooking and faith series in 1–5 minute vertical episodes. Expo app for iPhone
and Android, run entirely from the Influence TV back end (same API, same
accounts). Brand: deep navy `#0B1020`, electric amber `#FFB020`, teal
`#3DD6C4`, Sora + Inter (see the Transit TV brand kit).

## Screens

| Screen | What it does |
| --- | --- |
| For You (`app/(tabs)/index.tsx`) | Vertical swipe feed: every show's Episode 1, then the free episodes. "Watch the series" opens the binge player. |
| Discover (`app/(tabs)/discover.tsx`) | Featured hero, Continue watching, Must-sees, Trending, New releases, Hidden gems, a shelf per category. |
| Browse (`app/(tabs)/browse.tsx`) | Search, Most trending, category and tag chips, poster grid. |
| My List (`app/(tabs)/mylist.tsx`) | Saved shows and history. |
| Show (`app/show/[slug].tsx`) | Poster, tags, Play/Continue, My List, EP cards with thumbnails and locks, View more, More like this. |
| Player (`app/play/[id].tsx`) | A show's episodes one per screen; each rolls into the next; a locked one opens the paywall. |
| Paywall (`components/Paywall.tsx`) | Unlock with coins, watch a rewarded ad (5 a day), or get the Transit Pass. |
| Coins & Pass (`app/wallet.tsx`) | Coin packs, Transit Pass, restore purchases. |
| Me (`app/(tabs)/me.tsx`) | Sign in / create account, coin balance, daily bonus, coin activity, delete account. |

## Managing content

Everything is managed in Influence TV: **Admin → Transit TV**.
Episodes are uploaded and ordered in each channel's **Shows** tab as usual;
the Transit TV page puts a show in the app (category), sets free episodes,
coin price and featured order. Prices and coin packs live in
`packages/api/src/config/pricing.ts` (`TRANSIT`).

## Before the first store build

1. **EAS project.** From this folder run `npx eas-cli init` (signed in as
   trburns7). It writes the project id into `app.json`.
2. **Store products.** Create these in App Store Connect and Google Play with
   the same ids:
   - Consumables: `transittv.coins.300`, `transittv.coins.600`,
     `transittv.coins.1200`, `transittv.coins.2500`
   - Auto-renewing subscriptions (one group): `transittv.pass.weekly`,
     `transittv.pass.monthly`, `transittv.pass.yearly`
3. **RevenueCat.** Create a project with the iOS and Android apps, add the
   products, and put the two public SDK keys in `app.json` →
   `extra.revenueCatAppleKey` / `extra.revenueCatGoogleKey`. Add a webhook
   to `https://app.influencetvnetwork.com/api/transit/revenuecat` with an
   Authorization header value of your choosing, and put the same value on the
   API server as `REVENUECAT_WEBHOOK_AUTH`.
4. **AdMob.** Create an app per platform and a rewarded ad unit each. Replace
   the test app ids in `app.json` (`react-native-google-mobile-ads` plugin)
   and put the unit ids in `extra.admobRewardedIos` /
   `extra.admobRewardedAndroid`. In each ad unit turn on server-side
   verification with callback URL
   `https://app.influencetvnetwork.com/api/transit/admob-ssv`.
5. **Domain.** Point gettransittv.com at the website; set
   `TRANSIT_SITE_URL` on the API server if it differs.

Until steps 3 and 4 are done the app runs with purchases switched off and
Google's test ads.

## Develop

```bash
pnpm --filter @apex/transit start          # Expo dev server
EXPO_PUBLIC_API_URL=http://localhost:3000 pnpm --filter @apex/transit start
pnpm --filter @apex/transit lint           # type check
```

Rewarded ads and store purchases need a development build
(`npx eas-cli build --profile development`), not Expo Go.
