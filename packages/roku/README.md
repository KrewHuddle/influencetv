# Influence TV Network for Roku

SceneGraph (BrightScript) app. Same API as the Fire TV app.

- **Home:** Live TV row (main channel first, then the other live channels), then one row per channel with its shows on demand.
- **Search:** keyboard + results grid (Search button at the top, or the * key).
- **Player:** Roku's built-in Video node. Live channels play their HLS stream; shows fetch `/api/videos/:id` for `hls_url`.
- Roku can't play YouTube, so the app asks for `?playable=native` and skips YouTube-only, vertical and premium videos.
- **Deep links** (Roku certification): `contentId` = video id with `mediaType` movie/episode/shortFormVideo/special/series/season, or channel id/slug with `mediaType=live`. Works at launch and while running (roInput).
- **Ads:** on-demand shows play through Roku's Advertising Framework (RAF): a pre-roll break, and a mid-roll halfway through shows of 8+ minutes. Our ads come from `/api/ads/vast` (same campaigns as the Fire TV app); 30% of breaks go to Roku's ad server (Roku's inventory split). Live channels keep the ads in their stream.
- Sends the `AppLaunchComplete` beacon when home loads (or playback starts from a deep link).

## Build

    npx -y brighterscript --project bsconfig.json   # compile check
    ./package.sh                                      # -> dist/influencetv-roku.zip

## Test on a Roku

1. Put the Roku in developer mode: on the remote press Home x3, Up x2, Right, Left, Right, Left, Right. Note the IP and set a password.
2. Open `http://<roku-ip>` in a browser, sign in as `rokudev`, upload `dist/influencetv-roku.zip`, Install.

## Store

Roku's store takes a signed `.pkg`, which is made on a developer-mode Roku:
`http://<roku-ip>/plugin_package` after running `genkey` over telnet (port 8080). Keep the key's
developer id and password; every future update must be signed with the same key. Then in the
Roku Developer Dashboard: Public apps -> Create app -> upload the `.pkg`, fill in the store
listing and submit for certification.

Bump `build_version` (and `minor_version` / `major_version` as needed) in `manifest` for each upload.
