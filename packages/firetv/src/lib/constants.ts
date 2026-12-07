// The API is served from the main domain (nginx routes /api and /socket.io);
// there is no api. subdomain in DNS.
export const API_URL = "https://app.influencetvnetwork.com";
export const WS_URL = "https://app.influencetvnetwork.com";
export const ACTIVATE_URL = "https://app.influencetvnetwork.com/activate";

// Influence TV house style, matching the web tokens in
// packages/web/src/app/globals.css.
export const COLORS = {
  black: "#0B0B0B", // --itv-bg
  surface1: "#141414", // --itv-surface
  surface2: "#1C1C1C", // --itv-surface2
  surface3: "#262626", // --itv-surface3
  accent: "#E11D2E", // --itv-accent (brand red) — pair with white text
  gold: "#D9A441", // --itv-gold — premium / patron
  live: "#E11D2E", // --itv-live — on air
  white: "#FFFFFF", // --itv-text
  onAccent: "#FFFFFF",
  border: "#333333",
  textSecondary: "#B6B6B6",
  textMuted: "#7A7A7A",
  scrim: "rgba(0,0,0,0.8)",
  // The focus ring is white, not red: red on the dark tiles is too quiet to
  // read as "you are here" from across a room.
  focus: "#FFFFFF",
  /** @deprecated use `live` */
  red: "#E11D2E",
};

/** 10-foot UI safe area: keep content off the outer 5% of the screen. */
export const SAFE = { x: 64, y: 36 };
