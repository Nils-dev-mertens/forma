export interface RgbColor {
  r: number;
  g: number;
  b: number;
}

const HEX_SHORT = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i;
const HEX_LONG = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i;
const RGB_FUNCTIONAL = /^rgba?\(([^)]+)\)$/i;

export function normalizeColor(value: string): string | null {
  const raw = value.trim();
  if (raw === "") return null;

  const short = raw.match(HEX_SHORT);
  if (short) {
    const [, r, g, b] = short;
    if (r === undefined || g === undefined || b === undefined) return null;
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
  }

  const long = raw.match(HEX_LONG);
  if (long) return raw.toLowerCase();

  const longWithAlpha = raw.match(/^#([0-9a-f]{6})[0-9a-f]{2}$/i);
  const longWithAlphaBase = longWithAlpha?.[1];
  if (longWithAlphaBase) return `#${longWithAlphaBase}`.toLowerCase();

  const functional = raw.match(RGB_FUNCTIONAL);
  const functionalBody = functional?.[1];
  if (functionalBody) {
    const parts = functionalBody
      .split(/[,/\s]+/)
      .map((part) => part.trim())
      .filter((part) => part !== "");
    if (parts.length < 3) return null;
    const channels = parts.slice(0, 3).map((part) => {
      if (part.endsWith("%")) {
        const percent = Number.parseFloat(part.slice(0, -1));
        if (!Number.isFinite(percent)) return Number.NaN;
        return Math.round((percent / 100) * 255);
      }
      return Math.round(Number.parseFloat(part));
    });
    if (channels.some((channel) => !Number.isFinite(channel))) return null;
    if (channels.some((channel) => channel < 0 || channel > 255)) return null;
    const [r, g, b] = channels;
    if (r === undefined || g === undefined || b === undefined) return null;
    return rgbToHex({ r, g, b });
  }

  return null;
}

export function rgbToHex({ r, g, b }: RgbColor): string {
  const toHex = (channel: number) =>
    Math.max(0, Math.min(255, Math.round(channel)))
      .toString(16)
      .padStart(2, "0");
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

export function hexToRgb(hex: string): RgbColor | null {
  const normalized = normalizeColor(hex);
  if (!normalized) return null;
  return {
    r: Number.parseInt(normalized.slice(1, 3), 16),
    g: Number.parseInt(normalized.slice(3, 5), 16),
    b: Number.parseInt(normalized.slice(5, 7), 16),
  };
}

export function relativeLuminance(hex: string): number {
  const rgb = hexToRgb(hex);
  if (!rgb) return 0;
  const channel = (value: number) => {
    const scaled = value / 255;
    return scaled <= 0.03928 ? scaled / 12.92 : ((scaled + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(rgb.r) + 0.7152 * channel(rgb.g) + 0.0722 * channel(rgb.b);
}

export function colorDistance(a: string, b: string): number {
  const first = hexToRgb(a);
  const second = hexToRgb(b);
  if (!first || !second) return Number.POSITIVE_INFINITY;
  return Math.sqrt(
    (first.r - second.r) ** 2 + (first.g - second.g) ** 2 + (first.b - second.b) ** 2,
  );
}

export function isNearlyWhite(hex: string, threshold = 245): boolean {
  const rgb = hexToRgb(hex);
  if (!rgb) return false;
  return rgb.r >= threshold && rgb.g >= threshold && rgb.b >= threshold;
}

export interface RankedColor {
  color: string;
  count: number;
}

export function rankColors(counts: Map<string, number>): RankedColor[] {
  return [...counts.entries()]
    .map(([color, count]) => ({ color, count }))
    .sort((a, b) => b.count - a.count);
}

export function pickDistinctColors(
  ranked: RankedColor[],
  limit: number,
  minDistance = 48,
): string[] {
  const preferred = ranked.filter((entry) => !isNearlyWhite(entry.color));
  const pool = preferred.length > 0 ? preferred : ranked;
  const picked: string[] = [];
  for (const entry of pool) {
    if (picked.length >= limit) break;
    if (picked.some((color) => colorDistance(color, entry.color) < minDistance)) {
      continue;
    }
    picked.push(entry.color);
  }
  return picked;
}

export function lighten(hex: string, amount: number): string {
  const rgb = hexToRgb(hex);
  if (!rgb) return hex;
  const ratio = Math.max(0, Math.min(1, amount));
  return rgbToHex({
    r: rgb.r + (255 - rgb.r) * ratio,
    g: rgb.g + (255 - rgb.g) * ratio,
    b: rgb.b + (255 - rgb.b) * ratio,
  });
}

export function darken(hex: string, amount: number): string {
  const rgb = hexToRgb(hex);
  if (!rgb) return hex;
  const ratio = Math.max(0, Math.min(1, amount));
  return rgbToHex({
    r: rgb.r * (1 - ratio),
    g: rgb.g * (1 - ratio),
    b: rgb.b * (1 - ratio),
  });
}
