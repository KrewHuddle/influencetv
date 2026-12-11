# Transit TV

Mobile-first short-form app from Influence TV Network. Niche: **inspiring
people on the go** — micro dramas plus motivation, business tips, cooking and
faith, 1–5 minute vertical episodes. Domain: gettransittv.com.

## What the category leaders do (clean-room study)

Studied from public sources only (store listings, help pages, reviews,
industry reports); no code, artwork or content was copied.

- **Format.** Vertical serial episodes of 1–2 minutes, 40–100 per series, each
  ending on a cliffhanger. The first several episodes are free.
- **Paywall.** Coins unlock single episodes (typically 5–100 coins, roughly
  $0.40–$1.00 an episode); a weekly VIP plan (about $15–$20/week in the US)
  removes ads and per-episode payments; rewarded ads unlock a few episodes a
  day; daily check-in coins.
- **Screens.** Swipe feed of hooks, a series page with a numbered episode
  grid and lock icons, a bottom-sheet paywall, a wallet.
- **Growth.** Mostly paid social ads (Meta first) using the most dramatic
  15–30 seconds of an episode, cut on a cliffhanger.
- **Complaints** (the opening for us): unclear episode prices, expensive
  weekly plans, subscriptions that still need coins, ads that don't credit
  the unlock, episodes re-locking after a plan ends.

## How Transit TV answers those

- Prices on every lock: "40 coins, a short ad, or free with the Transit Pass".
- Transit Pass at $4.99/week or $14.99/month unlocks **everything**, no coins.
- An episode bought with coins or an ad stays unlocked forever.
- Ad unlocks are credited from Google's server-side confirmation, retried
  automatically while it arrives.
- Non-drama series (motivation, tips, cooking, faith) are free by default.

## Where things are

- API: `packages/api/src/routes/transit.ts`, `services/transit.ts`,
  `services/transitBilling.ts`, `services/admobSsv.ts`, migration
  `044_transit_app.sql`, prices in `config/pricing.ts` (`TRANSIT`).
- Admin: `packages/web/src/app/(admin)/admin/transit/page.tsx`.
- App: `packages/transit` (see its README for store setup).
