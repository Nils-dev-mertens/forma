import { inflateSync } from "zlib";
import { normalizeColor, pickDistinctColors, rankColors } from "./colorUtils.ts";

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const MAX_SAMPLES = 20_000;

function byteAt(bytes: Uint8Array, index: number): number {
  return bytes[index] ?? 0;
}
const LOW_RES_DIMENSION = 128;

export interface LogoPaletteResult {
  colors: string[];
  format: "png" | "svg" | "unknown";
  width?: number;
  height?: number;
  warnings: string[];
}

interface DecodedPng {
  width: number;
  height: number;
  channels: number;
  palette?: Array<[number, number, number]>;
  transparency?: number[];
  data: Uint8Array;
}

function paethPredictor(left: number, above: number, upperLeft: number): number {
  const prediction = left + above - upperLeft;
  const distanceLeft = Math.abs(prediction - left);
  const distanceAbove = Math.abs(prediction - above);
  const distanceUpperLeft = Math.abs(prediction - upperLeft);
  if (distanceLeft <= distanceAbove && distanceLeft <= distanceUpperLeft) return left;
  if (distanceAbove <= distanceUpperLeft) return above;
  return upperLeft;
}

function decodePng(buffer: Buffer): DecodedPng | null {
  if (buffer.length < 8) return null;
  for (let index = 0; index < PNG_SIGNATURE.length; index += 1) {
    if (buffer[index] !== PNG_SIGNATURE[index]) return null;
  }

  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 8;
  let colorType = 6;
  let interlace = 0;
  let palette: Array<[number, number, number]> | undefined;
  let transparency: number[] | undefined;
  const idatChunks: Buffer[] = [];

  while (offset + 8 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString("ascii", offset + 4, offset + 8);
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd > buffer.length) break;
    const data = buffer.subarray(dataStart, dataEnd);

    if (type === "IHDR" && data.length >= 13) {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = byteAt(data, 8);
      colorType = byteAt(data, 9);
      interlace = byteAt(data, 12);
    } else if (type === "PLTE") {
      palette = [];
      for (let index = 0; index + 2 < data.length; index += 3) {
        palette.push([byteAt(data, index), byteAt(data, index + 1), byteAt(data, index + 2)]);
      }
    } else if (type === "tRNS") {
      transparency = [...data];
    } else if (type === "IDAT") {
      idatChunks.push(Buffer.from(data));
    } else if (type === "IEND") {
      break;
    }

    offset = dataEnd + 4;
  }

  if (width === 0 || height === 0 || idatChunks.length === 0) return null;
  if (bitDepth !== 8 || interlace !== 0) return null;

  const channelCounts: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
  const channels = channelCounts[colorType];
  if (channels === undefined) return null;

  let raw: Buffer;
  try {
    raw = inflateSync(Buffer.concat(idatChunks));
  } catch {
    return null;
  }

  const stride = width * channels;
  const data = new Uint8Array(height * stride);
  let previous = new Uint8Array(stride);

  for (let row = 0; row < height; row += 1) {
    const rowStart = row * (stride + 1);
    if (rowStart >= raw.length) return null;
    const filter = byteAt(raw, rowStart);
    const source = raw.subarray(rowStart + 1, rowStart + 1 + stride);
    if (source.length < stride) return null;
    const current = new Uint8Array(stride);

    for (let index = 0; index < stride; index += 1) {
      const above = byteAt(previous, index);
      const left = index >= channels ? byteAt(current, index - channels) : 0;
      const upperLeft = index >= channels ? byteAt(previous, index - channels) : 0;
      const value = byteAt(source, index);
      switch (filter) {
        case 0:
          current[index] = value;
          break;
        case 1:
          current[index] = (value + left) & 0xff;
          break;
        case 2:
          current[index] = (value + above) & 0xff;
          break;
        case 3:
          current[index] = (value + Math.floor((left + above) / 2)) & 0xff;
          break;
        case 4:
          current[index] = (value + paethPredictor(left, above, upperLeft)) & 0xff;
          break;
        default:
          return null;
      }
    }

    data.set(current, row * stride);
    previous = current;
  }

  return { width, height, channels, palette, transparency, data };
}

function pngPixelColors(image: DecodedPng): Map<string, number> {
  const counts = new Map<string, number>();
  const totalPixels = image.width * image.height;
  const step = Math.max(1, Math.ceil(totalPixels / MAX_SAMPLES));
  const { channels, data, palette, transparency } = image;

  for (let pixel = 0; pixel < totalPixels; pixel += step) {
    const offset = pixel * channels;
    let r = 0;
    let g = 0;
    let b = 0;
    let alpha = 255;

    if (palette) {
      const paletteIndex = byteAt(data, offset);
      const entry = palette[paletteIndex];
      if (!entry) continue;
      [r, g, b] = entry;
      alpha = transparency?.[paletteIndex] ?? 255;
    } else if (channels === 1 || channels === 2) {
      r = byteAt(data, offset);
      g = r;
      b = r;
      alpha = channels === 2 ? byteAt(data, offset + 1) : 255;
    } else {
      r = byteAt(data, offset);
      g = byteAt(data, offset + 1);
      b = byteAt(data, offset + 2);
      alpha = channels === 4 ? byteAt(data, offset + 3) : 255;
    }

    if (alpha < 128) continue;
    const hex = `#${[r, g, b].map((value) => value.toString(16).padStart(2, "0")).join("")}`;
    counts.set(hex, (counts.get(hex) ?? 0) + 1);
  }

  return counts;
}

const SVG_COLOR_PATTERN = /#[0-9a-fA-F]{6}|#[0-9a-fA-F]{3}\b|rgba?\([^)]*\)/g;

function svgColors(text: string): Map<string, number> {
  const counts = new Map<string, number>();
  const candidates = text.match(SVG_COLOR_PATTERN) ?? [];
  for (const candidate of candidates) {
    const color = normalizeColor(candidate);
    if (!color) continue;
    counts.set(color, (counts.get(color) ?? 0) + 1);
  }
  return counts;
}

function parseSvgDimension(text: string, attribute: "width" | "height"): number | undefined {
  const match = text.match(new RegExp(`${attribute}\\s*=\\s*["'](\\d+(?:\\.\\d+)?)(?:px)?["']`, "i"));
  const raw = match?.[1];
  if (!raw) return undefined;
  const value = Number.parseFloat(raw);
  return Number.isFinite(value) ? Math.round(value) : undefined;
}

export function extractLogoPalette(buffer: Buffer, limit = 5): LogoPaletteResult {
  const warnings: string[] = [];
  const head = buffer.subarray(0, 1024).toString("utf-8");
  const isSvg = /<svg[\s>]/i.test(head);

  if (isSvg) {
    const text = buffer.toString("utf-8");
    const counts = svgColors(text);
    const colors = pickDistinctColors(rankColors(counts), limit);
    if (colors.length === 0) {
      warnings.push("No colors found in the SVG logo; add palette colors manually");
    }
    return {
      colors,
      format: "svg",
      width: parseSvgDimension(text, "width"),
      height: parseSvgDimension(text, "height"),
      warnings,
    };
  }

  const png = decodePng(buffer);
  if (!png) {
    warnings.push(
      "Automatic color extraction supports PNG and SVG logos; add palette colors manually",
    );
    return { colors: [], format: "unknown", warnings };
  }

  const counts = pngPixelColors(png);
  const colors = pickDistinctColors(rankColors(counts), limit);
  if (colors.length === 0) {
    warnings.push("Could not read colors from the logo; add palette colors manually");
  }
  if (png.width < LOW_RES_DIMENSION || png.height < LOW_RES_DIMENSION) {
    warnings.push(
      `Logo is low resolution (${png.width}\u00d7${png.height}px) \u2014 extracted colors may be imprecise`,
    );
  }

  return { colors, format: "png", width: png.width, height: png.height, warnings };
}
