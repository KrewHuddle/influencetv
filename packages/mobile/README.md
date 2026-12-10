# Influence TV — phone apps (iPhone and Android)

Expo (React Native) app in `packages/mobile`. One codebase for both stores.

**Tabs:** Home · Live · Transit · Search · Account

- **Home** — the main channel playing at the top, then Continue Watching,
  My List, Shows, Transit quick watches, Channels and each channel's videos.
- **Live** — every channel with what's on now and next.
- **Transit** — Transit TV as a vertical feed: swipe up for the next video.
- **Search** — channels and titles.
- **Account** — sign in or sign up (email and password), notification
  settings, delete account (the stores require it), links to the website.
- Videos: resume where you left off, My List, share, "Shop this video"
  (opens the product on the website, so no app-store fee on physical goods),
  next episode plays automatically from a show.
- AirPlay (iPhone) and Chromecast for streams. YouTube-hosted titles play in
  YouTube's own player (it has its own cast button).
- Push notifications: "<channel> is live" and "New episode" (API:
  `POST /api/push/tokens`, sent through Expo's push service).

Continue Watching and My List are kept on the phone for now.

## Run it

    pnpm install
    cd packages/mobile
    npx expo start

The app uses native modules (video, Chromecast), so it needs a development
build rather than Expo Go:

    npx eas-cli@latest build --profile development --platform ios     # or android

**Getting it on phones and into the stores: see [STORE.md](STORE.md).**

## First-time setup (once)

1. `npx eas-cli@latest login` — sign in to (or create) a free Expo account.
2. `npx eas-cli@latest init` — links this folder to an Expo project and adds
   its project ID to `app.json`. Push notifications need this.
3. App IDs are `com.influencetvnetwork.app` on both stores.

## Store builds

    npx eas-cli@latest build --profile production --platform all
    npx eas-cli@latest submit --platform ios       # App Store Connect
    npx eas-cli@latest submit --platform android   # Google Play

EAS asks for your Apple ID the first time and creates the signing
certificates. For Google Play, create the app in the Play Console first and
give EAS a service-account key (it walks you through it).

## Before submitting

- Store listing: screenshots (the app can make them in the simulator),
  description, support URL (https://influencetvnetwork.com), privacy policy URL
  (https://influencetvnetwork.com/privacy).
- Apple's review needs a test account: create one in the app and put it in
  App Store Connect → App Review Information.
- Privacy answers: the app collects email and name (for accounts) and a push
  token; no tracking, no ads ID.
