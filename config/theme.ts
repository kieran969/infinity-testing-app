/**
 * Infinity Electrical Solar brand.
 * Yellow and ink values are the site tokens from infinityelectricalsolar.com.au
 * (--color-sun #f8c321, --color-ink #121212). Swap the logo by replacing
 * public/brand/logo.png — the app and the PDF both read this path.
 */
export const theme = {
  name: "Infinity Electrical Solar",
  logo: "/brand/logo.png",
  logoFile: "public/brand/logo.png",
  colors: {
    sun: "#f8c321",
    sunHover: "#ffd34d",
    sunDeep: "#8a6300",
    sunTint: "#fbf0c8",
    ink: "#121212",
    inkSoft: "#1c1c1b",
    text: "#17160f",
    muted: "#5c5a51",
    bg: "#f5f3ed",
    surface: "#fbfaf6",
    line: "#e3e0d6",
    white: "#ffffff",
    danger: "#a12c2c",
    alert: "#D32F2F",
    ok: "#1f6b3a",
  },
} as const;

export const GUIDANCE_DISCLAIMER =
  "Guidance only for a licensed electrician. It is not a substitute for the current AS/NZS 3000, AS/NZS 5033, AS/NZS 4777.1, AS/NZS 4777.2, AS/NZS 5139, the manufacturer's instructions, or Western Power and other WA network requirements. The standards take precedence.";
