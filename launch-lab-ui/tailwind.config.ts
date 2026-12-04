import type { Config } from "tailwindcss";
import plugin from "tailwindcss/plugin";
import twColors from "tailwindcss/colors";
import animate from "tailwindcss-animate";

/*
 * Launch Lab design system.
 *
 * The screens were built with Tailwind's stock palette (bg-gray-800, text-slate-400,
 * bg-orange-500...). Rather than rewrite every class, each palette here resolves to a
 * CSS variable, so one class renders the brand in dark and light mode:
 *
 *   - Neutrals (gray/slate/zinc/neutral/stone) share navy-tinted brand surfaces, with a
 *     separate ramp per role (background, text, line) so contrast holds in both themes.
 *   - orange is the brand orange ramp built on #EF8633; blue/sky (and the purple family,
 *     which the brand does not use) are the brand blue ramp built on #002D5B / #6EAADC.
 *   - Status hues (red/green/amber...) keep Tailwind's ramps; in light mode text tints and
 *     dark washes are mirrored (300 <-> 700 ...) so a dark-UI tint still reads on white.
 */

const SHADES = ["50", "100", "200", "300", "400", "500", "600", "700", "800", "900", "950"] as const;
type Shade = (typeof SHADES)[number];
type Ramp = Record<Shade, string>;
const MIRROR: Record<Shade, Shade> = {
  "50": "950", "100": "900", "200": "800", "300": "700", "400": "600", "500": "500",
  "600": "400", "700": "300", "800": "200", "900": "100", "950": "50",
};

const BRAND_ORANGE: Ramp = {
  "50": "#FEF4EC", "100": "#FDE6D3", "200": "#FACBA7", "300": "#F6AE7A", "400": "#F39A57",
  "500": "#EF8633", "600": "#D96F1D", "700": "#B45716", "800": "#8C4415", "900": "#6E3714", "950": "#3D1C08",
};
const BRAND_BLUE: Ramp = {
  "50": "#EAF3FB", "100": "#D3E6F6", "200": "#A9CDEB", "300": "#8BBDE4", "400": "#6EAADC",
  "500": "#3F86C2", "600": "#1F67A3", "700": "#0F4C82", "800": "#003A70", "900": "#002D5B", "950": "#001A36",
};
const RED = twColors.red as Ramp;

const CHROMA: Record<string, Ramp> = {
  orange: BRAND_ORANGE,
  blue: BRAND_BLUE, sky: BRAND_BLUE, indigo: BRAND_BLUE, violet: BRAND_BLUE, purple: BRAND_BLUE, fuchsia: BRAND_BLUE,
  red: RED, rose: RED, pink: RED,
  green: twColors.green as Ramp, emerald: twColors.emerald as Ramp, lime: twColors.lime as Ramp,
  amber: twColors.amber as Ramp, yellow: twColors.yellow as Ramp,
  teal: twColors.teal as Ramp, cyan: twColors.cyan as Ramp,
};
const NEUTRAL_FAMILIES = ["gray", "slate", "zinc", "neutral", "stone"];

type NeutralKey = Shade | "black" | "white";
type NeutralRamp = Record<NeutralKey, string>;

// Surfaces. Dark: Background #0B1628, Surface #112240, Container #162844.
// Light: Background #F4FAFF, Surface #FFFFFF, Container Low #E9F6FD, Container #E3F0F8,
// Container High #DDE9F2, Surface Dim #CFE0E4.
const NEUTRAL_BG: { dark: NeutralRamp; light: NeutralRamp } = {
  dark: {
    black: "#0B1628", "950": "#0E1B31", "900": "#112240", "800": "#162844", "700": "#1E3354",
    "600": "#2A4166", "500": "#3D557C", "400": "#6B819F", "300": "#9DAEC4", "200": "#C5D1DF",
    "100": "#DDE6EF", "50": "#EEF3F8", white: "#FFFFFF",
  },
  light: {
    black: "#F4FAFF", "950": "#EEF6FC", "900": "#E9F6FD", "800": "#FFFFFF", "700": "#E3F0F8",
    "600": "#DDE9F2", "500": "#CFE0E4", "400": "#A9BCC8", "300": "#7F95A3", "200": "#4C616C",
    "100": "#2B3C46", "50": "#111D23", white: "#FFFFFF",
  },
};
// Text. Light mode: On Background #111D23, Secondary #4C616C.
const NEUTRAL_TEXT: { dark: NeutralRamp; light: NeutralRamp } = {
  dark: {
    white: "#F4F8FC", "50": "#EEF3F8", "100": "#E2EAF2", "200": "#CFDAE6", "300": "#B4C2D4",
    "400": "#8EA1B9", "500": "#6F84A0", "600": "#566B88", "700": "#42566F", "800": "#2E405A",
    "900": "#1E2E45", "950": "#14223A", black: "#0B1628",
  },
  light: {
    white: "#111D23", "50": "#111D23", "100": "#1A2A33", "200": "#23343E", "300": "#34474F",
    "400": "#4C616C", "500": "#5E727C", "600": "#76888F", "700": "#9AA9B0", "800": "#C1CCD2",
    "900": "#DCE4E9", "950": "#EEF3F6", black: "#0B1628",
  },
};
// Lines. Light mode uses the brand's warm Outline #897365 / Outline Variant #DCC1B2.
const NEUTRAL_LINE: { dark: NeutralRamp; light: NeutralRamp } = {
  dark: {
    black: "#0B1628", "950": "#0F1C33", "900": "#14243F", "800": "#1A2D4B", "700": "#233A5C",
    "600": "#2F4870", "500": "#43608A", "400": "#6B819F", "300": "#9DAEC4", "200": "#C5D1DF",
    "100": "#DDE6EF", "50": "#EEF3F8", white: "#FFFFFF",
  },
  light: {
    black: "#DCE6EF", "950": "#EEF1F3", "900": "#EDE4DE", "800": "#EBDDD3", "700": "#DCC1B2",
    "600": "#C9AC9B", "500": "#A88E7E", "400": "#897365", "300": "#6F5C50", "200": "#4C616C",
    "100": "#33454F", "50": "#1E2E38", white: "#111D23",
  },
};

const rgb = (hex: string) => {
  const n = parseInt(hex.replace("#", ""), 16);
  return `${(n >> 16) & 255} ${(n >> 8) & 255} ${n & 255}`;
};

// role prefixes: b = background/gradient, t = text/fill/stroke, l = border/ring/divide/outline
const NEUTRAL_KEYS: NeutralKey[] = ["black", "white", ...SHADES];
// Cards and panels (800/900 and their washes) are see-through so the wallpaper glows through.
const GLASS: Partial<Record<NeutralKey, string>> = { "800": "--glass-card", "900": "--glass-sunken", "950": "--glass-sunken" };

const neutralColor = (role: "b" | "t" | "l", key: NeutralKey) =>
  role === "b" && GLASS[key]
    ? `rgb(var(--${role}-n-${key}) / calc(<alpha-value> * var(${GLASS[key]}, 1)))`
    : `rgb(var(--${role}-n-${key}) / <alpha-value>)`;

const familyColors = (role: "b" | "t" | "l") => {
  const out: Record<string, Record<string, string> | string> = {};
  const neutral: Record<string, string> = {};
  for (const s of SHADES) neutral[s] = neutralColor(role, s);
  for (const f of NEUTRAL_FAMILIES) out[f] = neutral;
  out.black = neutralColor(role, "black");
  out.white = neutralColor(role, "white");
  for (const f of Object.keys(CHROMA)) {
    const ramp: Record<string, string> = {};
    for (const s of SHADES) ramp[s] = `rgb(var(--${role}-${f}-${s}) / <alpha-value>)`;
    out[f] = ramp;
  }
  return out;
};

const cssVars = (mode: "dark" | "light") => {
  const vars: Record<string, string> = {};
  for (const key of NEUTRAL_KEYS) {
    vars[`--b-n-${key}`] = rgb(NEUTRAL_BG[mode][key]);
    vars[`--t-n-${key}`] = rgb(NEUTRAL_TEXT[mode][key]);
    vars[`--l-n-${key}`] = rgb(NEUTRAL_LINE[mode][key]);
  }
  for (const [family, ramp] of Object.entries(CHROMA)) {
    for (const s of SHADES) {
      const deep = ["800", "900", "950"].includes(s);
      const strongLine = ["600", "700", "800", "900", "950"].includes(s);
      vars[`--b-${family}-${s}`] = rgb(mode === "light" && deep ? ramp[MIRROR[s]] : ramp[s]);
      vars[`--t-${family}-${s}`] = rgb(mode === "light" ? ramp[MIRROR[s]] : ramp[s]);
      vars[`--l-${family}-${s}`] = rgb(mode === "light" && strongLine ? ramp[MIRROR[s]] : ramp[s]);
    }
  }
  return vars;
};

// Solid status fills keep white labels in light mode too; brand orange always takes ink.
const SOLID_FILLS = ["red", "rose", "pink", "green", "emerald", "blue", "sky", "indigo", "violet", "purple", "teal", "cyan"]
  .flatMap((f) => ["500", "600", "700"].map((s) => `[class~="bg-${f}-${s}"]`))
  .concat(['[class~="bg-destructive"]']);
const ORANGE_FILLS = ["500", "600"].map((s) => `[class~="bg-orange-${s}"]`).concat(['[class~="bg-primary"]']);

const semantic = (name: string) => `rgb(var(--${name}) / <alpha-value>)`;

export default {
  darkMode: ["class"],
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  prefix: "",
  theme: {
    container: { center: true, padding: "2rem", screens: { "2xl": "1400px" } },
    extend: {
      colors: {
        ...familyColors("b"),
        border: semantic("border"),
        input: semantic("input"),
        ring: semantic("ring"),
        background: semantic("background"),
        foreground: semantic("foreground"),
        primary: { DEFAULT: semantic("primary"), foreground: semantic("primary-foreground") },
        secondary: { DEFAULT: semantic("secondary"), foreground: semantic("secondary-foreground") },
        destructive: { DEFAULT: semantic("destructive"), foreground: semantic("destructive-foreground") },
        muted: { DEFAULT: semantic("muted"), foreground: semantic("muted-foreground") },
        accent: { DEFAULT: semantic("accent"), foreground: semantic("accent-foreground") },
        popover: { DEFAULT: semantic("popover"), foreground: semantic("popover-foreground") },
        card: { DEFAULT: semantic("card"), foreground: semantic("card-foreground") },
        brand: { orange: "#EF8633", blue: "#002D5B", sky: "#6EAADC" },
        // Camera and 3D viewports stay dark in both themes, like a monitor.
        screen: "#060E1C",
      },
      textColor: familyColors("t"),
      fill: familyColors("t"),
      stroke: familyColors("t"),
      placeholderColor: familyColors("t"),
      borderColor: familyColors("l"),
      divideColor: familyColors("l"),
      ringColor: familyColors("l"),
      ringOffsetColor: { ...familyColors("l"), background: semantic("background") },
      outlineColor: familyColors("l"),
      fontFamily: {
        sans: ['system-ui', '-apple-system', 'BlinkMacSystemFont', '"Segoe UI"', 'Roboto', '"Helvetica Neue"', 'Arial', 'sans-serif'],
        display: ['"Space Grotesk Variable"', '"Space Grotesk"', 'system-ui', 'sans-serif'],
      },
      borderRadius: {
        lg: "var(--radius)",
        md: "calc(var(--radius) - 4px)",
        sm: "calc(var(--radius) - 8px)",
        xl: "calc(var(--radius) + 4px)",
        "2xl": "calc(var(--radius) + 8px)",
      },
      boxShadow: {
        glass: "var(--shadow-glass)",
        lift: "var(--shadow-lift)",
      },
      transitionTimingFunction: {
        out: "cubic-bezier(.2,.8,.2,1)",
      },
      keyframes: {
        "accordion-down": { from: { height: "0" }, to: { height: "var(--radix-accordion-content-height)" } },
        "accordion-up": { from: { height: "var(--radix-accordion-content-height)" }, to: { height: "0" } },
      },
      animation: {
        "accordion-down": "accordion-down 0.2s ease-out",
        "accordion-up": "accordion-up 0.2s ease-out",
      },
    },
  },
  plugins: [
    animate,
    plugin(({ addBase }) => {
      addBase({
        ":root": {
          ...cssVars("dark"),
          "--background": "11 22 40",
          "--foreground": "244 248 252",
          "--card": "17 34 64",
          "--card-foreground": "244 248 252",
          "--popover": "17 34 64",
          "--popover-foreground": "244 248 252",
          "--primary": "239 134 51",
          "--primary-foreground": "11 22 40",
          "--secondary": "22 40 68",
          "--secondary-foreground": "226 234 242",
          "--muted": "22 40 68",
          "--muted-foreground": "142 161 185",
          "--accent": "30 51 84",
          "--accent-foreground": "244 248 252",
          "--destructive": "220 38 38",
          "--destructive-foreground": "255 255 255",
          "--border": "35 58 92",
          "--input": "47 72 112",
          "--ring": "239 134 51",
          "--radius": "14px",
          "--glass-card": "0.72",
          "--glass-sunken": "0.78",
          "--glass-fill": "17 34 64",
          "--glass-alpha": "0.62",
          "--glass-edge": "255 255 255",
          "--glass-edge-alpha": "0.09",
          "--shadow-glass": "0 8px 32px rgb(0 0 0 / 0.35)",
          "--shadow-lift": "0 2px 10px rgb(0 0 0 / 0.25)",
          "--glow-orange": "rgb(239 134 51 / 0.10)",
          "--glow-blue": "rgb(110 170 220 / 0.14)",
          "--dots": "rgb(255 255 255 / 0.045)",
          "color-scheme": "dark",
        },
        ":root.light": {
          ...cssVars("light"),
          "--background": "244 250 255",
          "--foreground": "17 29 35",
          "--card": "255 255 255",
          "--card-foreground": "17 29 35",
          "--popover": "255 255 255",
          "--popover-foreground": "17 29 35",
          "--primary": "239 134 51",
          "--primary-foreground": "0 45 91",
          "--secondary": "227 240 248",
          "--secondary-foreground": "17 29 35",
          "--muted": "233 246 253",
          "--muted-foreground": "76 97 108",
          "--accent": "221 233 242",
          "--accent-foreground": "17 29 35",
          "--destructive": "220 38 38",
          "--destructive-foreground": "255 255 255",
          "--border": "220 193 178",
          "--input": "201 172 155",
          "--ring": "239 134 51",
          "--glass-card": "0.74",
          "--glass-sunken": "0.70",
          "--glass-fill": "255 255 255",
          "--glass-alpha": "0.66",
          "--glass-edge": "17 29 35",
          "--glass-edge-alpha": "0.08",
          "--shadow-glass": "0 8px 32px rgb(17 29 35 / 0.12)",
          "--shadow-lift": "0 2px 10px rgb(17 29 35 / 0.08)",
          "--glow-orange": "rgb(239 134 51 / 0.12)",
          "--glow-blue": "rgb(0 45 91 / 0.08)",
          "--dots": "rgb(0 45 91 / 0.06)",
          "color-scheme": "light",
        },
        [`:root.light :is(${SOLID_FILLS.join(",")})`]: { "--t-n-white": "255 255 255" },
        [`:is(${ORANGE_FILLS.join(",")})`]: { "--t-n-white": "11 22 40" },
        [`:root.light :is(${ORANGE_FILLS.join(",")})`]: { "--t-n-white": "0 45 91" },
      });
    }),
  ],
} satisfies Config;
