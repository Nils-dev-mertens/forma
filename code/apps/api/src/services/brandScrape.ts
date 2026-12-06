import { load } from "cheerio";
import { rankCssColors } from "./brandScrapeUtils.ts";
import {
  MAX_SCRAPE_BYTES,
  absoluteUrl,
  extractCssCustomProperties,
  extractJsonLdOrganization,
  extractSocialLinks,
  isScrapableUrl,
  truncateText,
} from "./brandScrapeUtils.ts";
import { normalizeColor } from "./colorUtils.ts";

type CheerioApi = ReturnType<typeof load>;

const SCRAPE_TIMEOUT_MS = 30_000;
const STYLESHEET_LIMIT = 3;
const STYLESHEET_BYTES = 400_000;

export interface BrandScrapeResult {
  url: string;
  finalUrl: string;
  displayName?: string;
  tagline?: string;
  brandDescription?: string;
  industry?: string;
  brandColors: Record<string, string>;
  socialLinks: Record<string, string>;
  logoUrl?: string;
  warnings: string[];
}

export class BrandScrapeError extends Error {
  status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.name = "BrandScrapeError";
    this.status = status;
  }
}

async function fetchText(
  url: string,
  maxBytes: number,
  timeoutMs = SCRAPE_TIMEOUT_MS,
): Promise<{ body: string; finalUrl: string; contentType: string }> {
  const response = await fetch(url, {
    redirect: "follow",
    signal: AbortSignal.timeout(timeoutMs),
    headers: {
      "user-agent": "FormaBrandScraper/1.0 (+https://github.com/Nils-dev-mertens/forma)",
      accept: "text/html,application/xhtml+xml,text/css;q=0.9,*/*;q=0.5",
    },
  });

  if (!response.ok) {
    throw new BrandScrapeError(
      `Website responded with ${response.status} ${response.statusText}`,
      400,
    );
  }

  const declaredLength = Number(response.headers.get("content-length") ?? "0");
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    throw new BrandScrapeError("Website response is too large to analyse", 400);
  }

  const body = await response.text();
  return {
    body: body.slice(0, maxBytes),
    finalUrl: response.url || url,
    contentType: response.headers.get("content-type") ?? "",
  };
}

interface PageMetadata {
  siteName?: string;
  title?: string;
  description?: string;
  themeColor?: string;
  iconCandidates: string[];
}

function readMeta($: CheerioApi, names: string[]): string | undefined {
  for (const name of names) {
    const value =
      $(`meta[property="${name}"]`).attr("content") ??
      $(`meta[name="${name}"]`).attr("content");
    if (value && value.trim() !== "") return value.trim();
  }
  return undefined;
}

function readMetadata($: CheerioApi, baseUrl: string): PageMetadata {
  const iconCandidates: string[] = [];
  const pushCandidate = (value: string | undefined) => {
    if (!value) return;
    const absolute = absoluteUrl(value, baseUrl);
    if (absolute && !iconCandidates.includes(absolute)) iconCandidates.push(absolute);
  };

  $('link[rel~="icon"], link[rel="shortcut icon"], link[rel="apple-touch-icon"], link[rel="mask-icon"]').each(
    (_index, element) => {
      pushCandidate($(element).attr("href"));
    },
  );
  pushCandidate(readMeta($, ["og:image", "og:image:url", "twitter:image", "twitter:image:src"]));

  return {
    siteName: readMeta($, ["og:site_name", "application-name"]),
    title: readMeta($, ["og:title", "twitter:title"]),
    description: readMeta($, ["og:description", "twitter:description", "description"]),
    themeColor: readMeta($, ["theme-color", "msapplication-TileColor"]),
    iconCandidates,
  };
}

async function collectStylesheetText($: CheerioApi, baseUrl: string): Promise<string> {
  const chunks: string[] = [];

  $("style").each((_index, element) => {
    chunks.push($(element).text());
  });

  $("[style]").each((_index, element) => {
    chunks.push($(element).attr("style") ?? "");
  });

  const hrefs: string[] = [];
  $('link[rel~="stylesheet"]').each((_index, element) => {
    const href = $(element).attr("href");
    if (!href) return;
    const absolute = absoluteUrl(href, baseUrl);
    if (!absolute) return;
    if (new URL(absolute).origin !== new URL(baseUrl).origin) return;
    if (hrefs.length >= STYLESHEET_LIMIT) return;
    hrefs.push(absolute);
  });

  const results = await Promise.allSettled(
    hrefs.map((href) => fetchText(href, STYLESHEET_BYTES, 10_000)),
  );
  for (const result of results) {
    if (result.status === "fulfilled") chunks.push(result.value.body);
  }

  return chunks.join("\n");
}

function buildColors(css: string, themeColor: string | undefined): Record<string, string> {
  const colors: Record<string, string> = {};
  const customProperties = extractCssCustomProperties(css);

  for (const role of ["primary", "secondary", "accent", "highlight", "tertiary"]) {
    const value = customProperties[role];
    if (value) colors[role] = value;
  }

  const normalizedTheme = themeColor ? normalizeColor(themeColor) : null;

  if (Object.keys(colors).length === 0) {
    const ranked = rankCssColors(css, 8);
    const fallbackRoles = ["primary", "secondary", "accent", "neutral"];
    for (const entry of ranked) {
      const used = Object.keys(colors).length;
      if (used >= fallbackRoles.length) break;
      if (Object.values(colors).includes(entry.color)) continue;
      const role = fallbackRoles[used];
      if (role) colors[role] = entry.color;
    }
  }

  if (normalizedTheme && Object.values(colors).length < 5) {
    const taken = Object.values(colors).includes(normalizedTheme);
    if (!taken) {
      const role = colors.primary ? `accent${Object.keys(colors).length}` : "primary";
      colors[role] = normalizedTheme;
    }
  }

  return colors;
}

function readJsonLdScripts($: CheerioApi): unknown[] {
  const values: unknown[] = [];
  $('script[type="application/ld+json"]').each((_index, element) => {
    const raw = $(element).text().trim();
    if (raw === "") return;
    try {
      values.push(JSON.parse(raw));
    } catch {
      return;
    }
  });
  return values;
}

export async function scrapeBrandProfile(rawUrl: string): Promise<BrandScrapeResult> {
  const normalizedUrl = rawUrl.includes("://") ? rawUrl.trim() : `https://${rawUrl.trim()}`;

  if (!isScrapableUrl(normalizedUrl)) {
    throw new BrandScrapeError("Enter a public website URL (http or https)", 400);
  }

  const warnings: string[] = [];
  let page: { body: string; finalUrl: string; contentType: string };
  try {
    page = await fetchText(normalizedUrl, MAX_SCRAPE_BYTES);
  } catch (error) {
    if (error instanceof BrandScrapeError) throw error;
    if (error instanceof Error && error.name === "TimeoutError") {
      throw new BrandScrapeError("Website did not respond within 30 seconds", 408);
    }
    throw new BrandScrapeError("Could not reach the website", 400);
  }

  if (page.contentType !== "" && !page.contentType.includes("html")) {
    throw new BrandScrapeError("URL does not point to an HTML page", 400);
  }

  const $ = load(page.body);
  const metadata = readMetadata($, page.finalUrl);
  const jsonLd = extractJsonLdOrganization(readJsonLdScripts($));

  const socialHrefs: string[] = [];
  $("a[href]").each((_index, element) => {
    const href = $(element).attr("href");
    if (href) socialHrefs.push(href);
  });
  const socialLinks = {
    ...extractSocialLinks(socialHrefs, page.finalUrl),
    ...jsonLd.socialLinks,
  };

  const css = await collectStylesheetText($, page.finalUrl);
  const brandColors = buildColors(css, metadata.themeColor);

  const displayName = truncateText(metadata.siteName ?? metadata.title ?? "", 200);
  const tagline = truncateText(metadata.title ?? metadata.description ?? "", 200);
  const description = truncateText(metadata.description ?? jsonLd.description ?? "", 1000);

  if (displayName === "") warnings.push("No site name found in the page metadata");
  if (Object.keys(brandColors).length === 0) {
    warnings.push("Could not detect brand colors from the page CSS; add them manually");
  }
  if (Object.keys(socialLinks).length === 0) {
    warnings.push("No social links found on the homepage");
  }

  return {
    url: normalizedUrl,
    finalUrl: page.finalUrl,
    displayName: displayName === "" ? undefined : displayName,
    tagline: tagline === "" ? undefined : tagline,
    brandDescription: description === "" ? undefined : description,
    industry: jsonLd.industry,
    brandColors,
    socialLinks,
    logoUrl: metadata.iconCandidates[0],
    warnings,
  };
}

const ALLOWED_IMAGE_TYPES = [
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/gif",
  "image/webp",
  "image/svg+xml",
  "image/avif",
  "image/x-icon",
  "image/vnd.microsoft.icon",
];

export interface DownloadedImage {
  buffer: Buffer;
  contentType: string;
  filename: string;
}

export async function downloadRemoteImage(
  rawUrl: string,
  maxBytes: number,
): Promise<DownloadedImage> {
  if (!isScrapableUrl(rawUrl)) {
    throw new BrandScrapeError("Enter a public image URL (http or https)", 400);
  }

  let response: Response;
  try {
    response = await fetch(rawUrl, {
      redirect: "follow",
      signal: AbortSignal.timeout(SCRAPE_TIMEOUT_MS),
      headers: {
        "user-agent": "FormaBrandScraper/1.0 (+https://github.com/Nils-dev-mertens/forma)",
        accept: "image/*",
      },
    });
  } catch (error) {
    if (error instanceof Error && error.name === "TimeoutError") {
      throw new BrandScrapeError("Image download timed out", 408);
    }
    throw new BrandScrapeError("Could not download the image", 400);
  }

  if (!response.ok) {
    throw new BrandScrapeError(`Image responded with ${response.status}`, 400);
  }

  const contentType = (response.headers.get("content-type") ?? "")
    .split(";")
    .at(0)
    ?.trim()
    .toLowerCase() ?? "";
  if (!ALLOWED_IMAGE_TYPES.includes(contentType)) {
    throw new BrandScrapeError(`Unsupported image type: ${contentType || "unknown"}`, 400);
  }

  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.byteLength === 0) {
    throw new BrandScrapeError("Downloaded image is empty", 400);
  }
  if (buffer.byteLength > maxBytes) {
    throw new BrandScrapeError("Image is larger than the upload limit", 400);
  }

  const subtype = contentType.split("/")[1] ?? "png";
  const extension = subtype.replace("svg+xml", "svg").replace("vnd.microsoft.icon", "ico");

  return {
    buffer,
    contentType,
    filename: `remote-logo.${extension}`,
  };
}
