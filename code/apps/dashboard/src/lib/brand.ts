export type PaletteType =
  | "complementary"
  | "analogous"
  | "monochromatic"
  | "triadic"
  | "tetradic"
  | "split-complementary"
  | "custom";

export const PALETTE_TYPES: Array<{ value: PaletteType; label: string; description: string }> = [
  {
    value: "complementary",
    label: "Complementary",
    description: "Two colors opposite each other — high contrast, strong accent.",
  },
  {
    value: "analogous",
    label: "Analogous",
    description: "Neighboring hues — calm, cohesive, easy on the eye.",
  },
  {
    value: "monochromatic",
    label: "Monochromatic",
    description: "One hue in tints and shades — clean and minimal.",
  },
  {
    value: "triadic",
    label: "Triadic",
    description: "Three evenly spaced hues — vivid but balanced.",
  },
  {
    value: "tetradic",
    label: "Tetradic",
    description: "Two complementary pairs — rich, needs careful weighting.",
  },
  {
    value: "split-complementary",
    label: "Split-complementary",
    description: "A base hue plus the two neighbors of its opposite — contrast with less tension.",
  },
  {
    value: "custom",
    label: "Custom",
    description: "Pick every swatch yourself.",
  },
];

export const INDUSTRIES = [
  "Advertising",
  "Architecture",
  "Consulting",
  "Developer tools",
  "E-commerce",
  "Education",
  "Finance",
  "Fitness & wellness",
  "Food & beverage",
  "Gaming",
  "Healthcare",
  "Hospitality",
  "Legal",
  "Manufacturing",
  "Media & entertainment",
  "Non-profit",
  "Photography",
  "Real estate",
  "Retail",
  "Software / SaaS",
  "Sports",
  "Travel",
  "Other",
] as const;

export const BRAND_TONES = [
  "Professional",
  "Playful",
  "Minimal",
  "Bold",
  "Friendly",
  "Technical",
  "Luxurious",
  "Warm",
  "Direct",
  "Inspirational",
  "Quirky",
] as const;

export interface CuratedPalette {
  id: string;
  label: string;
  description: string;
  colors: Array<{ name: string; value: string }>;
}

export const CURATED_PALETTES: CuratedPalette[] = [
  {
    id: "tech-saas",
    label: "Tech / SaaS",
    description: "Deep navy with electric blue and a cool grey support tone.",
    colors: [
      { name: "primary", value: "#0f172a" },
      { name: "secondary", value: "#3b82f6" },
      { name: "accent", value: "#22d3ee" },
      { name: "surface", value: "#f1f5f9" },
    ],
  },
  {
    id: "warm-organic",
    label: "Warm & organic",
    description: "Clay, moss and cream for food, wellness, and craft brands.",
    colors: [
      { name: "primary", value: "#7c2d12" },
      { name: "secondary", value: "#c2703c" },
      { name: "accent", value: "#4d7c0f" },
      { name: "surface", value: "#fdf6ec" },
    ],
  },
  {
    id: "bold-contrasty",
    label: "Bold & contrasty",
    description: "Near-black and vivid orange — built for loud, confident brands.",
    colors: [
      { name: "primary", value: "#111827" },
      { name: "secondary", value: "#f97316" },
      { name: "accent", value: "#facc15" },
      { name: "surface", value: "#f5f5f4" },
    ],
  },
  {
    id: "pastel-soft",
    label: "Pastel / soft",
    description: "Muted lilac and mint for friendly, approachable identities.",
    colors: [
      { name: "primary", value: "#6d28d9" },
      { name: "secondary", value: "#c4b5fd" },
      { name: "accent", value: "#99f6e4" },
      { name: "surface", value: "#faf5ff" },
    ],
  },
  {
    id: "editorial-mono",
    label: "Editorial monochrome",
    description: "Black, ink grey and paper white for a print-inspired look.",
    colors: [
      { name: "primary", value: "#111111" },
      { name: "secondary", value: "#525252" },
      { name: "accent", value: "#a3a3a3" },
      { name: "surface", value: "#fafafa" },
    ],
  },
  {
    id: "finance-trust",
    label: "Finance & trust",
    description: "Forest green and gold — steady, established, premium.",
    colors: [
      { name: "primary", value: "#064e3b" },
      { name: "secondary", value: "#0f766e" },
      { name: "accent", value: "#d4a017" },
      { name: "surface", value: "#f0fdf4" },
    ],
  },
];

export interface HslColor {
  h: number;
  s: number;
  l: number;
}

export function normalizeHex(value: string): string {
  const trimmed = value.trim();
  if (trimmed === "") return "";
  if (trimmed.startsWith("#")) return trimmed;
  if (/^[0-9a-f]{3}([0-9a-f]{3})?$/i.test(trimmed)) return `#${trimmed}`;
  return trimmed;
}

export function isValidHex(value: string): boolean {
  return /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(normalizeHex(value));
}

export function hexToHsl(hex: string): HslColor | null {
  const normalized = value3(hex);
  if (!normalized) return null;
  const r = Number.parseInt(normalized.slice(1, 3), 16) / 255;
  const g = Number.parseInt(normalized.slice(3, 5), 16) / 255;
  const b = Number.parseInt(normalized.slice(5, 7), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const lightness = (max + min) / 2;
  const delta = max - min;

  if (delta === 0) return { h: 0, s: 0, l: lightness };

  const saturation = delta / (1 - Math.abs(2 * lightness - 1));
  let hue: number;
  if (max === r) {
    hue = 60 * (((g - b) / delta) % 6);
  } else if (max === g) {
    hue = 60 * ((b - r) / delta + 2);
  } else {
    hue = 60 * ((r - g) / delta + 4);
  }
  if (hue < 0) hue += 360;

  return { h: hue, s: saturation, l: lightness };
}

export function hslToHex({ h, s, l }: HslColor): string {
  const hue = ((h % 360) + 360) % 360;
  const saturation = clamp(s, 0, 1);
  const lightness = clamp(l, 0, 1);
  const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation;
  const secondary = chroma * (1 - Math.abs(((hue / 60) % 2) - 1));
  const match = lightness - chroma / 2;

  let rgb: [number, number, number];
  if (hue < 60) rgb = [chroma, secondary, 0];
  else if (hue < 120) rgb = [secondary, chroma, 0];
  else if (hue < 180) rgb = [0, chroma, secondary];
  else if (hue < 240) rgb = [0, secondary, chroma];
  else if (hue < 300) rgb = [secondary, 0, chroma];
  else rgb = [chroma, 0, secondary];

  return `#${rgb
    .map((channel) => Math.round((channel + match) * 255).toString(16).padStart(2, "0"))
    .join("")}`;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function value3(value: string): string | null {
  const trimmed = value.trim();
  const short = trimmed.match(/^#([0-9a-f])([0-9a-f])([0-9a-f])$/i);
  if (short) return `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`.toLowerCase();
  if (/^#[0-9a-f]{6}$/i.test(trimmed)) return trimmed.toLowerCase();
  return null;
}

const HARMONY_HUE_OFFSETS: Record<Exclude<PaletteType, "custom">, number[]> = {
  complementary: [0, 180, 20, 200, 40],
  analogous: [0, 30, -30, 60, -60],
  monochromatic: [0, 0, 0, 0, 0],
  triadic: [0, 120, 240, 60, 300],
  tetradic: [0, 90, 180, 270, 45],
  "split-complementary": [0, 150, 210, 30, 330],
};

const MONOCHROMATIC_LIGHTNESS_STEPS = [0, 0.16, -0.16, 0.3, -0.3];

export function suggestPalette(
  baseColor: string,
  paletteType: PaletteType,
  count: number,
): string[] {
  const hsl = hexToHsl(baseColor);
  if (!hsl || count <= 0) return [];

  if (paletteType === "custom") return [hslToHex(hsl)].slice(0, count);

  const offsets = HARMONY_HUE_OFFSETS[paletteType];
  const suggestions: string[] = [];

  for (let index = 0; index < count; index += 1) {
    const offset = offsets[index % offsets.length];
    if (paletteType === "monochromatic") {
      const step = MONOCHROMATIC_LIGHTNESS_STEPS[index % MONOCHROMATIC_LIGHTNESS_STEPS.length];
      suggestions.push(
        hslToHex({
          h: hsl.h,
          s: hsl.s,
          l: clamp(hsl.l + step, 0.08, 0.94),
        }),
      );
      continue;
    }
    suggestions.push(
      hslToHex({
        h: hsl.h + offset,
        s: applySaturationShift(hsl.s, index),
        l: applyLightnessShift(hsl.l, index),
      }),
    );
  }

  return suggestions;
}

function applySaturationShift(saturation: number, index: number): number {
  if (index === 0) return saturation;
  return clamp(saturation * (index % 2 === 0 ? 1.1 : 0.85), 0.15, 1);
}

function applyLightnessShift(lightness: number, index: number): number {
  if (index === 0) return lightness;
  return clamp(lightness + (index % 2 === 0 ? 0.08 : -0.08), 0.12, 0.9);
}

export interface BrandCompletenessProfile {
  displayName?: string | null;
  tagline?: string | null;
  industry?: string | null;
  brandDescription?: string | null;
  brandTones?: string[];
  targetAudience?: string[];
  valueProps?: string[];
  paletteType?: string | null;
  brandColors?: Record<string, string | undefined>;
  logo?: string | null;
  socialLinks?: Record<string, string | undefined>;
}

export interface CompletenessField {
  key: string;
  label: string;
  filled: boolean;
}

export interface BrandCompleteness {
  fields: CompletenessField[];
  filled: number;
  total: number;
  percent: number;
  missing: CompletenessField[];
  nextField: CompletenessField | null;
  percentWithNextField: number;
}

const COMPLETENESS_FIELDS: Array<{
  key: string;
  label: string;
  isFilled: (profile: BrandCompletenessProfile) => boolean;
}> = [
  { key: "displayName", label: "Display name", isFilled: (p) => Boolean(p.displayName?.trim()) },
  { key: "tagline", label: "Tagline", isFilled: (p) => Boolean(p.tagline?.trim()) },
  { key: "industry", label: "Industry", isFilled: (p) => Boolean(p.industry?.trim()) },
  {
    key: "brandDescription",
    label: "Brand description",
    isFilled: (p) => Boolean(p.brandDescription?.trim()),
  },
  {
    key: "brandTones",
    label: "Brand tone of voice",
    isFilled: (p) => (p.brandTones ?? []).length > 0,
  },
  {
    key: "targetAudience",
    label: "Target audience",
    isFilled: (p) => (p.targetAudience ?? []).length > 0,
  },
  {
    key: "valueProps",
    label: "Value propositions",
    isFilled: (p) => (p.valueProps ?? []).some((value) => value.trim() !== ""),
  },
  {
    key: "brandColors",
    label: "Brand palette",
    isFilled: (p) => Object.keys(p.brandColors ?? {}).length >= 2,
  },
  { key: "paletteType", label: "Palette type", isFilled: (p) => Boolean(p.paletteType) },
  { key: "logo", label: "Logo", isFilled: (p) => Boolean(p.logo) },
  {
    key: "website",
    label: "Website",
    isFilled: (p) => Boolean(p.socialLinks?.website?.trim()),
  },
];

export function brandCompleteness(profile: BrandCompletenessProfile | null | undefined): BrandCompleteness {
  const safeProfile = profile ?? {};
  const fields = COMPLETENESS_FIELDS.map((field) => ({
    key: field.key,
    label: field.label,
    filled: field.isFilled(safeProfile),
  }));
  const filled = fields.filter((field) => field.filled).length;
  const total = fields.length;
  const missing = fields.filter((field) => !field.filled);
  const nextField = missing.at(0) ?? null;

  return {
    fields,
    filled,
    total,
    percent: Math.round((filled / total) * 100),
    missing,
    nextField,
    percentWithNextField: nextField
      ? Math.round(((filled + 1) / total) * 100)
      : Math.round((filled / total) * 100),
  };
}

export const COMPLETENESS_DASHBOARD_THRESHOLD = 80;
