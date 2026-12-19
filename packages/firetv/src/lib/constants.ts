import { Platform } from "react-native";
// The API is served from the main domain (nginx routes /api and /socket.io);
// there is no api. subdomain in DNS.
export const API_URL = "https://app.influencetvnetwork.com";
export const WS_URL = "https://app.influencetvnetwork.com";
export const ACTIVATE_URL = "https://app.influencetvnetwork.com/activate";

// The logo's magenta and cyan on near-black — the same tokens as the website
// (packages/web/src/app/globals.css).
export const COLORS = {
  black: "#0B0B0B", // --itv-bg
  surface1: "#141414", // --itv-surface
  surface2: "#1C1C1C", // --itv-surface2
  surface3: "#262626", // --itv-surface3
  accent: "#EF00D8", // --itv-accent (magenta) — pair with white text
  cyan: "#00AEEF", // --itv-cyan
  gold: "#D9A441", // --itv-gold — premium / patron
  live: "#E11D2E", // --itv-live — on air
  white: "#FFFFFF", // --itv-text
  onAccent: "#FFFFFF",
  border: "rgba(255,255,255,0.09)",
  textSecondary: "rgba(255,255,255,0.7)",
  textMuted: "rgba(255,255,255,0.45)",
  scrim: "rgba(11,11,11,0.8)",
  // The focus ring: cyan stands out against magenta buttons and artwork.
  focus: "#00AEEF",
  /** @deprecated use `live` */
  red: "#E11D2E",
};

/** 10-foot UI safe area: keep content off the outer 5% of the screen. */
export const SAFE = { x: 64, y: 36 };

/**
 * Which TV this is: the same app ships to Fire TV (Amazon Appstore) and to
 * Google TV / Android TV (Google Play). Used to label watch time and links.
 */
const maker = String((Platform.constants as { Manufacturer?: string }).Manufacturer ?? "").toLowerCase();
export const TV_PLATFORM: "firetv" | "googletv" = maker === "amazon" ? "firetv" : "googletv";
