import { describe, expect, test } from "bun:test";
import { deflateSync } from "zlib";
import {
  colorDistance,
  darken,
  hexToRgb,
  isNearlyWhite,
  lighten,
  normalizeColor,
  pickDistinctColors,
  rankColors,
} from "../src/services/colorUtils";
import {
  absoluteUrl,
  countCssColors,
  extractCssCustomProperties,
  extractJsonLdOrganization,
  extractSocialLinks,
  isScrapableUrl,
  normalizeWebsiteUrl,
  rankCssColors,
  socialKeyForUrl,
  truncateText,
} from "../src/services/brandScrapeUtils";
import { extractLogoPalette } from "../src/services/logoPalette";

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[index] = value >>> 0;
  }
  return table;
})();

function crc32(buffer: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const typeBuffer = Buffer.from(type, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])));
  return Buffer.concat([length, typeBuffer, data, crc]);
}

function buildPng(width: number, height: number, pixel: (x: number, y: number) => [number, number, number]): Buffer {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const raw = Buffer.alloc(height * (width * 3 + 1));
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (width * 3 + 1);
    raw[rowStart] = 0;
    for (let x = 0; x < width; x += 1) {
      const [r, g, b] = pixel(x, y);
      const offset = rowStart + 1 + x * 3;
      raw[offset] = r;
      raw[offset + 1] = g;
      raw[offset + 2] = b;
    }
  }
  return Buffer.concat([
    signature,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", deflateSync(raw)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

describe("color utils", () => {
  test("normalizes hex and rgb notation", () => {
    expect(normalizeColor("#ABC")).toBe("#aabbcc");
    expect(normalizeColor("#A1B2C3")).toBe("#a1b2c3");
    expect(normalizeColor("rgb(255, 0, 128)")).toBe("#ff0080");
    expect(normalizeColor("rgba(0, 0, 0, 0.5)")).toBe("#000000");
    expect(normalizeColor("not-a-color")).toBeNull();
  });

  test("converts hex to rgb and measures distance", () => {
    expect(hexToRgb("#ff0080")).toEqual({ r: 255, g: 0, b: 128 });
    expect(colorDistance("#000000", "#ffffff")).toBeGreaterThan(400);
    expect(colorDistance("#123456", "#123456")).toBe(0);
  });

  test("flags near-white colors", () => {
    expect(isNearlyWhite("#fefefe")).toBe(true);
    expect(isNearlyWhite("#0f172a")).toBe(false);
  });

  test("lightens and darkens", () => {
    expect(lighten("#000000", 1)).toBe("#ffffff");
    expect(darken("#ffffff", 1)).toBe("#000000");
  });

  test("picks distinct colors while skipping near-white backgrounds", () => {
    const ranked = rankColors(
      new Map([
        ["#ffffff", 500],
        ["#1d4ed8", 200],
        ["#1d4ed9", 100],
        ["#dc2626", 80],
      ]),
    );
    expect(pickDistinctColors(ranked, 3)).toEqual(["#1d4ed8", "#dc2626"]);
  });
});

describe("brand scrape utils", () => {
  test("only accepts public http(s) urls", () => {
    expect(isScrapableUrl("https://example.com")).toBe(true);
    expect(isScrapableUrl("http://example.com/about?x=1")).toBe(true);
    expect(isScrapableUrl("ftp://example.com")).toBe(false);
    expect(isScrapableUrl("http://localhost:3000")).toBe(false);
    expect(isScrapableUrl("http://192.168.0.10")).toBe(false);
    expect(isScrapableUrl("http://user:pass@example.com")).toBe(false);
    expect(isScrapableUrl("not a url")).toBe(false);
  });

  test("normalizes user supplied website values", () => {
    expect(normalizeWebsiteUrl("example.com")).toBe("https://example.com/");
    expect(normalizeWebsiteUrl("  https://example.com/path ")).toBe("https://example.com/path");
    expect(normalizeWebsiteUrl("mailto:hi@example.com")).toBeNull();
    expect(normalizeWebsiteUrl("")).toBeNull();
  });

  test("resolves relative urls", () => {
    expect(absoluteUrl("/logo.png", "https://example.com/page")).toBe("https://example.com/logo.png");
    expect(absoluteUrl("data:image/png;base64,abc", "https://example.com")).toBeNull();
  });

  test("maps known social hosts", () => {
    expect(socialKeyForUrl("https://twitter.com/forma")).toBe("twitter");
    expect(socialKeyForUrl("https://x.com/forma")).toBe("twitter");
    expect(socialKeyForUrl("https://www.linkedin.com/company/forma")).toBe("linkedin");
    expect(socialKeyForUrl("https://example.com")).toBeNull();
  });

  test("extracts one link per social platform", () => {
    const links = extractSocialLinks(
      ["/about", "https://twitter.com/forma", "https://x.com/other", "https://github.com/forma"],
      "https://example.com",
    );
    expect(links).toEqual({
      twitter: "https://twitter.com/forma",
      github: "https://github.com/forma",
    });
  });

  test("reads brand css custom properties", () => {
    const css = `:root{--brand-primary:#1d4ed8;--color-accent: rgb(220, 38, 38);--spacing:4px;}`;
    expect(extractCssCustomProperties(css)).toEqual({
      primary: "#1d4ed8",
      accent: "#dc2626",
    });
  });

  test("ranks css colors by frequency", () => {
    const css = `a{color:#111827}b{color:#111827}c{background:#f97316}`;
    expect(countCssColors(css).get("#111827")).toBe(2);
    expect(rankCssColors(css)[0]).toEqual({ color: "#111827", count: 2 });
  });

  test("extracts organization data from JSON-LD graphs", () => {
    const organization = extractJsonLdOrganization([
      {
        "@context": "https://schema.org",
        "@graph": [
          { "@type": "WebSite", name: "Ignored" },
          {
            "@type": ["Organization", "Corporation"],
            name: "Forma",
            description: "Brand asset pipeline",
            industry: "Software",
            sameAs: ["https://twitter.com/forma", "https://linkedin.com/company/forma"],
          },
        ],
      },
    ]);
    expect(organization.name).toBe("Forma");
    expect(organization.description).toBe("Brand asset pipeline");
    expect(organization.industry).toBe("Software");
    expect(organization.socialLinks.twitter).toBe("https://twitter.com/forma");
  });

  test("returns empty organization when no schema is present", () => {
    expect(extractJsonLdOrganization([{ "@type": "Article" }])).toEqual({ socialLinks: {} });
  });

  test("truncates meta text on whitespace boundaries", () => {
    expect(truncateText("  Brand   assets\nfor teams  ", 100)).toBe("Brand assets for teams");
    expect(truncateText("abcdefghij", 5)).toBe("abcd\u2026");
  });
});

describe("logo palette extraction", () => {
  test("reads dominant colors from a PNG logo", () => {
    const png = buildPng(160, 160, (x) => (x < 80 ? [255, 255, 255] : [29, 78, 216]));
    const result = extractLogoPalette(png);
    expect(result.format).toBe("png");
    expect(result.width).toBe(160);
    expect(result.colors[0]).toBe("#1d4ed8");
    expect(result.colors).not.toContain("#ffffff");
    expect(result.warnings).toEqual([]);
  });

  test("warns about low resolution logos", () => {
    const png = buildPng(32, 32, () => [220, 38, 38]);
    const result = extractLogoPalette(png);
    expect(result.warnings.some((warning) => warning.includes("low resolution"))).toBe(true);
  });

  test("reads colors from an SVG logo", () => {
    const svg = Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512"><rect fill="#0f766e"/><circle fill="#f59e0b"/></svg>`,
    );
    const result = extractLogoPalette(svg);
    expect(result.format).toBe("svg");
    expect(result.width).toBe(512);
    expect(result.colors).toContain("#0f766e");
    expect(result.colors).toContain("#f59e0b");
  });

  test("reports unsupported formats instead of failing", () => {
    const result = extractLogoPalette(Buffer.from("GIF89a not really an image"));
    expect(result.format).toBe("unknown");
    expect(result.colors).toEqual([]);
    expect(result.warnings.length).toBe(1);
  });
});
