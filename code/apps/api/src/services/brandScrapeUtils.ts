import { normalizeColor, rankColors, type RankedColor } from "./colorUtils.ts";

const SOCIAL_HOSTS: Array<{ key: string; hosts: string[] }> = [
  { key: "twitter", hosts: ["twitter.com", "x.com"] },
  { key: "linkedin", hosts: ["linkedin.com"] },
  { key: "instagram", hosts: ["instagram.com"] },
  { key: "facebook", hosts: ["facebook.com", "fb.com"] },
  { key: "github", hosts: ["github.com"] },
  { key: "youtube", hosts: ["youtube.com", "youtu.be"] },
  { key: "tiktok", hosts: ["tiktok.com"] },
  { key: "dribbble", hosts: ["dribbble.com"] },
  { key: "behance", hosts: ["behance.net"] },
  { key: "medium", hosts: ["medium.com"] },
  { key: "threads", hosts: ["threads.net"] },
  { key: "pinterest", hosts: ["pinterest.com"] },
];

const COLOR_ROLE_PATTERN =
  /^--(?:[\w-]*-)?(primary|secondary|accent|brand|highlight|tertiary|link|cta)(?:-[\w-]+)?$/i;

const ORGANIZATION_TYPES = [
  "organization",
  "localbusiness",
  "corporation",
  "onlinebusiness",
  "professionalservice",
  "store",
  "ngo",
  "educationalorganization",
];

const PRIVATE_HOST_PATTERNS = [
  /^localhost$/i,
  /^127\./,
  /^10\./,
  /^192\.168\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^169\.254\./,
  /^0\.0\.0\.0$/,
  /^\[?::1\]?$/,
  /\.local$/i,
  /\.internal$/i,
];

export const MAX_SCRAPE_BYTES = 2_000_000;

export function isScrapableUrl(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return false;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return false;
  if (url.username !== "" || url.password !== "") return false;
  const host = url.hostname.toLowerCase();
  if (host === "") return false;
  return !PRIVATE_HOST_PATTERNS.some((pattern) => pattern.test(host));
}

export function normalizeWebsiteUrl(value: string): string | null {
  const trimmed = value.trim();
  if (trimmed === "") return null;
  const scheme = trimmed.match(/^([a-z][a-z0-9+.-]*):/i)?.[1];
  if (scheme && !/^https?$/i.test(scheme)) return null;
  const withProtocol = scheme ? trimmed : `https://${trimmed}`;
  try {
    const url = new URL(withProtocol);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.toString();
  } catch {
    return null;
  }
}

export function absoluteUrl(value: string, base: string): string | null {
  const trimmed = value.trim();
  if (trimmed === "" || trimmed.startsWith("data:")) return null;
  try {
    return new URL(trimmed, base).toString();
  } catch {
    return null;
  }
}

export function socialKeyForUrl(value: string): string | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  for (const entry of SOCIAL_HOSTS) {
    if (entry.hosts.some((candidate) => host === candidate || host.endsWith(`.${candidate}`))) {
      return entry.key;
    }
  }
  return null;
}

export function extractSocialLinks(
  hrefs: string[],
  baseUrl?: string,
): Record<string, string> {
  const links: Record<string, string> = {};
  for (const href of hrefs) {
    const absolute = baseUrl ? absoluteUrl(href, baseUrl) : href;
    if (!absolute) continue;
    const key = socialKeyForUrl(absolute);
    if (!key || links[key]) continue;
    links[key] = absolute;
  }
  return links;
}

export function extractCssCustomProperties(css: string): Record<string, string> {
  const colors: Record<string, string> = {};
  const declaration = /(--[\w-]+)\s*:\s*([^;{}]+)[;}]/g;
  let match: RegExpExecArray | null;
  while ((match = declaration.exec(css)) !== null) {
    const name = match[1];
    const rawValue = match[2];
    if (name === undefined || rawValue === undefined) continue;
    const key = name.match(COLOR_ROLE_PATTERN)?.[1]?.toLowerCase();
    if (!key) continue;
    const color = normalizeColor(rawValue.trim());
    if (!color || colors[key]) continue;
    colors[key] = color;
  }
  return colors;
}

export function countCssColors(css: string): Map<string, number> {
  const counts = new Map<string, number>();
  const hex = /#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3})\b/gi;
  const functional = /rgba?\([^)]*\)/gi;
  const candidates = [...(css.match(hex) ?? []), ...(css.match(functional) ?? [])];
  for (const candidate of candidates) {
    const color = normalizeColor(candidate);
    if (!color) continue;
    counts.set(color, (counts.get(color) ?? 0) + 1);
  }
  return counts;
}

export function rankCssColors(css: string, limit = 6): RankedColor[] {
  return rankColors(countCssColors(css)).slice(0, limit);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function collectJsonLdNodes(value: unknown, depth = 0): Record<string, unknown>[] {
  if (depth > 6) return [];
  if (Array.isArray(value)) {
    return value.flatMap((item) => collectJsonLdNodes(item, depth + 1));
  }
  if (!isRecord(value)) return [];
  const nodes: Record<string, unknown>[] = [value];
  if (value["@graph"] !== undefined) {
    nodes.push(...collectJsonLdNodes(value["@graph"], depth + 1));
  }
  return nodes;
}

function typeNames(node: Record<string, unknown>): string[] {
  const raw = node["@type"];
  if (typeof raw === "string") return [raw.toLowerCase()];
  if (Array.isArray(raw)) {
    return raw
      .filter((item): item is string => typeof item === "string")
      .map((item) => item.toLowerCase());
  }
  return [];
}

export interface JsonLdOrganization {
  name?: string;
  description?: string;
  industry?: string;
  socialLinks: Record<string, string>;
}

export function extractJsonLdOrganization(values: unknown[]): JsonLdOrganization {
  const nodes = values.flatMap((value) => collectJsonLdNodes(value));
  const organization = nodes.find((node) =>
    typeNames(node).some((type) => ORGANIZATION_TYPES.some((candidate) => type === candidate)),
  );
  if (!organization) return { socialLinks: {} };

  const result: JsonLdOrganization = { socialLinks: {} };
  const name = organization.name ?? organization.legalName;
  if (typeof name === "string" && name.trim() !== "") result.name = name.trim();

  const description = organization.description;
  if (typeof description === "string" && description.trim() !== "") {
    result.description = description.trim();
  }

  const industry = organization.industry ?? organization.knowsAbout;
  if (typeof industry === "string" && industry.trim() !== "") {
    result.industry = industry.trim();
  } else if (Array.isArray(industry)) {
    const first = industry.find((item): item is string => typeof item === "string");
    if (first && first.trim() !== "") result.industry = first.trim();
  }

  const sameAs = organization.sameAs;
  if (Array.isArray(sameAs)) {
    const hrefs = sameAs.filter((item): item is string => typeof item === "string");
    result.socialLinks = extractSocialLinks(hrefs);
  }

  return result;
}

export function truncateText(value: string, max: number): string {
  const collapsed = value.replace(/\s+/g, " ").trim();
  return collapsed.length > max ? `${collapsed.slice(0, max - 1).trimEnd()}\u2026` : collapsed;
}
