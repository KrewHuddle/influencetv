# Getting the phone app onto phones and into the stores

App ID on both stores: `com.influencetvnetwork.app` · App name: **Influence TV**

## 1. One-time setup (about 15 minutes)

1. **Expo account** (free): sign up at https://expo.dev/signup.
2. **Expo token:** expo.dev → avatar → Account settings → Access tokens →
   Create token, name it `github`.
3. **Add it to GitHub:** github.com/KrewHuddle/influencetv → Settings →
   Secrets and variables → Actions → New repository secret →
   Name `EXPO_TOKEN`, value = the token.
4. **Apple Developer Program** ($99/year, needed for any iPhone install):
   https://developer.apple.com/programs/enroll — enroll as Guru Boxz
   Technologies LLC (needs a D-U-N-S number) or as yourself.
5. **Google Play Console** ($25 once): https://play.google.com/console/signup.

## 2. Android on your phone (no store needed)

GitHub → Actions → **Phone app builds** → Run workflow →
platform `android`, profile `preview`. About 15 minutes later the build page on
expo.dev shows a QR code / link: open it on the Android phone and install the
APK (allow "install from this source" when asked).

## 3. iPhone on your phone (TestFlight)

Apple needs a one-time sign-in to create the signing certificate, and that has
to be you. On your Mac, in this folder:

    npx eas-cli@latest login
    npx eas-cli@latest build --platform ios --profile production --auto-submit

Answer "yes" to creating the certificate and the App Store Connect app. When
it finishes (~20 min build + ~10 min Apple processing), install **TestFlight**
from the App Store on your iPhone; the build shows up there. After this first
run, later iPhone builds can be started from GitHub Actions
(platform `ios`, profile `production`, submit ✓).

## 4. Store listing

**Name:** Influence TV
**Subtitle (iOS, 30 chars):** Faith, business & culture TV
**Short description (Play, 80 chars):**
Free live channels and shows on faith, entrepreneurship, family and culture.

**Full description:**

Influence TV Network is free TV for people building something — a family, a
business, a ministry, a life that matters.

• Live channels, 24/7 — tune in like TV, with what's on now and next
• Shows and episodes on demand, picking up where you left off
• Transit TV — quick watches you can swipe through on the go
• Save to My List and get notified when your favorite channel goes live
• Cast to your TV with AirPlay or Chromecast
• Shop products from the shows

Watching is free, no account needed. Sign in to keep your place across your
phone, TV and the website.

**Category:** Entertainment (secondary: Lifestyle)
**Keywords (iOS, 100 chars):**
faith,christian,tv,live tv,entrepreneur,business,podcast,family,ministry,streaming,free tv,motivation
**Support URL:** https://influencetvnetwork.com/support
**Marketing URL:** https://influencetvnetwork.com
**Privacy policy URL:** https://influencetvnetwork.com/privacy
**Account deletion URL (Play):** https://influencetvnetwork.com/delete-account
**Age rating:** 12+ / Teen is safest while channels add their own shows
(occasional mild language). Answer the questionnaires honestly per show content.

**Screenshots:** take them on the test builds (iPhone 6.7"/6.9" and an Android
phone): Home, Live, a show playing, Transit, My List. Apple needs at least 3
per size; Play needs 2+. Tablet screenshots are needed only for iPad
(`supportsTablet` is on — turn it off in app.json to skip iPad).

## 5. Privacy answers

Both stores ask what the app collects. Accurate answers for this app:

| Data | Collected | Linked to the person | Used for tracking | Why |
|---|---|---|---|---|
| Name, email | Yes (only if they sign up) | Yes | No | Account |
| User ID | Yes (signed in) | Yes | No | Account, app functionality |
| Product interaction / viewing history | Yes | Yes | No | Resume playback, analytics |
| Device ID (push token) | Yes | Yes | No | Notifications |
| Purchases | On the website, not in the app | — | — | — |
| Location, contacts, photos, health, ads ID | No | — | — | — |

- Data is encrypted in transit: **Yes**. Users can request deletion: **Yes**.
- Apple "Tracking": **No** (no ads ID, no data sold).
- Ads: the app itself shows **no** ads (channels' own sponsor mentions are
  part of the video). Play's "Contains ads": **No** unless in-stream ads are
  turned on later.
- YouTube-hosted titles play in YouTube's player; mention it under
  third-party SDKs if asked.

## 6. App review notes

- Create a test account in the app (Account → Create an account), confirm the
  email, and enter it under App Store Connect → App Review Information and Play
  Console → App access.
- Review note: "Free video app. Watching needs no account. Physical products
  open on our website (no digital goods sold in the app). Account deletion:
  Account → Delete account."
