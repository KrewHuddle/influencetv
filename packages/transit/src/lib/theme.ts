// Transit TV brand kit (Night theme): deep navy, electric amber, signal teal.
export const C = {
  bg: "#0B1020",
  raised: "#151B30",
  line: "#262E4A",
  ink: "#F4F1EA",
  muted: "#A3AAC2",
  amber: "#FFB020",
  onAmber: "#0B1020",
  teal: "#3DD6C4",
  coral: "#FF7A59",
  violet: "#9B8CFF",
  sky: "#5FB2FF",
  danger: "#FF5D5D",
  scrim: "rgba(11,16,32,0.72)",
};

export const F = {
  display: "Sora_800ExtraBold",
  title: "Sora_700Bold",
  body: "Inter_400Regular",
  medium: "Inter_500Medium",
  strong: "Inter_600SemiBold",
  bold: "Inter_700Bold",
};

export const PAD = 16;
export const GAP = 12;
export const R = { sm: 6, md: 12, lg: 20, pill: 999 };

export type Category = "drama" | "motivation" | "business" | "cooking" | "faith";

/** One colour per category, used only as a small tag. */
export const CATEGORY: Record<Category, { name: string; color: string }> = {
  drama: { name: "Drama", color: C.amber },
  motivation: { name: "Motivation", color: C.teal },
  business: { name: "Business", color: C.sky },
  cooking: { name: "Cooking", color: C.coral },
  faith: { name: "Faith", color: C.violet },
};
