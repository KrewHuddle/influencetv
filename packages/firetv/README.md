# Influence TV — Fire TV app

React Native (react-native-tvos 0.74) app for Fire OS devices: live 24/7
channels, the live guide, and the on-demand catalogue. Watching needs no
account; signing in (code on your phone) unlocks Premium content.

## Run on a Fire TV

1. On the Fire TV: Settings → My Fire TV → Developer Options → turn on ADB
   Debugging. Note the IP under About → Network.
2. `adb connect <fire-tv-ip>:5555`
3. From the repo root: `pnpm install`, then in this folder `pnpm start` and, in
   a second terminal, `pnpm android`.

To install a built APK instead: `adb install -r path/to/app-release.apk`.
Every push/PR that touches this package also builds one in GitHub Actions
(workflow "Fire TV app" → Artifacts).

## Remote controls

| Where | Key | Does |
|---|---|---|
| Live channel | Up / Down | Next / previous on-air channel |
| Video | Select or Play/Pause | Pause / resume |
| Video | Left / Right, Rewind / FF | Skip 10 s (hold to keep skipping) |
| Anywhere | Back | Go back |

## Release build

`pnpm build:release` → `android/app/build/outputs/apk/release/`.

Create the upload keystore once (keep it out of git — it is gitignored):

    keytool -genkeypair -v -storetype PKCS12 -keystore android/app/apex-release.keystore \
      -alias apex-upload -keyalg RSA -keysize 2048 -validity 10000

then put these in `~/.gradle/gradle.properties`:

    APEX_UPLOAD_STORE_FILE=apex-release.keystore
    APEX_UPLOAD_KEY_ALIAS=apex-upload
    APEX_UPLOAD_STORE_PASSWORD=...
    APEX_UPLOAD_KEY_PASSWORD=...

## Before submitting to the Amazon Appstore

- **Package name** is `com.amazon.rialto.cordova.webapp.webappda85a5000c9f4824b165ba500a2731a7`, the package of the Influence TV Network
  listing that has been live since 2016 (Amazon converted the old web app). Updates
  must keep this name and raise `versionCode` (now 1500000200).
- Replace the placeholder banner (`android/app/src/main/res/drawable-xhdpi/tv_banner.png`,
  320×180) and launcher icons (`mipmap-*/ic_launcher.png`) with final artwork.
- `src/lib/constants.ts` holds the API and activation URLs.

## Not covered

- **Vega OS** sticks (Fire TV Stick 4K Select, 2026 Fire TV Stick HD) cannot
  run this build. Vega needs a separate React Native for Vega port; the
  screens and API client here are plain React Native and carry over.
- In-app purchase of subscriptions. Viewers subscribe on the web and sign in.
