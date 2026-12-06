// The API is served from the main domain (nginx routes /api and /socket.io);
// there is no api. subdomain in DNS.
export const API_URL = "https://app.influencetvnetwork.com";
export const WS_URL = "https://app.influencetvnetwork.com";
export const ACTIVATE_URL = "https://app.influencetvnetwork.com/activate";

// "Lemon Signal" — hex equivalents of the web theme tokens in
// packages/web/src/app/globals.css (React Native has no oklch()).
export const COLORS = {
  black: "#0A0B0D", // --itv-bg
  surface1: "#121417", // --itv-surface
  surface2: "#1B1D20", // --itv-surface2
  surface3: "#27292D", // --itv-surface3
  accent: "#F1DA00", // --itv-accent (lemon) — pair with dark text
  gold: "#F09031", // --itv-gold — premium / patron
  live: "#F93247", // --itv-live — on air
  white: "#F1F2F3", // --itv-text
  onAccent: "#0A0B0D",
  border: "rgba(255,255,255,0.09)",
  textSecondary: "rgba(243,244,246,0.55)",
  textMuted: "rgba(243,244,246,0.3)",
  scrim: "rgba(10,11,13,0.8)",
  focus: "#F1DA00",
  /** @deprecated use `live` */
  red: "#F93247",
};

/** 10-foot UI safe area: keep content off the outer 5% of the screen. */
export const SAFE = { x: 64, y: 36 };
