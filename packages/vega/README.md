# Influence TV for Vega OS (newest Fire TV devices)

Fire TV sticks running Vega OS can't run the Android-based app in
`packages/firetv`. This app wraps the website's TV app
(https://influencetvnetwork.com/tv) in Amazon's web view, so it has the same
channels, On Demand, shows, search and players — and every change to the /tv
pages reaches Vega devices without a store release.

- Package ID: `com.amazon.rialto.cordova.webapp.webappda85a5000c9f4824b165ba500a2731a7` (manifest.toml)
- Built on GitHub by `.github/workflows/vega.yml` with Amazon's Vega SDK; the
  `.vpkg` is attached to each run as the `influencetv-vega` artifact.
- Back on the TV home asks the page; the page sends `{type: "exit"}` (see
  `exitTVApp` in packages/web/src/components/tv/useTVNav.ts) to close the app.

## Try it on your Fire TV

With the Vega SDK on your computer and the Fire TV in developer mode:

    vega device list
    vega run-app influencetv_aarch64.vpkg com.amazon.rialto.cordova.webapp.webappda85a5000c9f4824b165ba500a2731a7.main -d <device serial>

## Store

Submit the `.vpkg` in the Amazon Developer Console. Raise `build-number` in
`manifest.toml` for every upload.
