import type { Config } from "tailwindcss";

// Transit TV brand kit (Night theme).
const config: Config = {
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        tt: {
          bg: "#0B1020",
          raised: "#151B30",
          line: "#262E4A",
          ink: "#F4F1EA",
          muted: "#A3AAC2",
          amber: "#FFB020",
          "on-amber": "#0B1020",
          teal: "#3DD6C4",
          coral: "#FF7A59",
          violet: "#9B8CFF",
          sky: "#5FB2FF",
          danger: "#FF5D5D",
        },
      },
      fontFamily: {
        display: ["Sora", "Avenir Next", "system-ui", "sans-serif"],
        sans: ["Inter", "system-ui", "-apple-system", "sans-serif"],
      },
      borderRadius: { sm: "6px", md: "12px", lg: "20px" },
    },
  },
  plugins: [],
};
export default config;
