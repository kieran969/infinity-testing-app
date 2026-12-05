import type { Config } from "tailwindcss";
import { theme } from "./config/theme";

const config: Config = {
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        sun: theme.colors.sun,
        "sun-hover": theme.colors.sunHover,
        "sun-deep": theme.colors.sunDeep,
        "sun-tint": theme.colors.sunTint,
        ink: theme.colors.ink,
        "ink-soft": theme.colors.inkSoft,
        paper: theme.colors.bg,
        surface: theme.colors.surface,
        line: theme.colors.line,
        muted: theme.colors.muted,
        danger: theme.colors.danger,
        alert: theme.colors.alert,
        ok: theme.colors.ok,
      },
      fontFamily: {
        sans: ['"Arial Narrow"', '"Segoe UI"', "system-ui", "sans-serif"],
      },
      boxShadow: {
        card: "0 6px 20px rgba(18, 18, 18, 0.08)",
      },
    },
  },
  plugins: [],
};

export default config;
