import { readFile } from "fs/promises";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import {
  getProfileByUserId,
  decodeProfileBrandColors,
  decodeProfileSocialLinks,
  decodeProfileCustomData,
  decodeProfileBrandTones,
  decodeProfileTargetAudience,
  decodeProfileValueProps,
} from "@repo/db";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const ALLOWED_PROMPTS = ["template"];

export interface ProfileContext {
  displayName: string;
  tagline: string;
  industry: string;
  brandDescription: string;
  brandTones: string;
  targetAudience: string;
  valueProps: string;
  paletteType: string;
  brandColors: string;
  socialLinks: string;
  customData: string;
  logo: string;
}

export async function buildProfileContext(userId: number): Promise<ProfileContext> {
  const profile = await getProfileByUserId(userId);
  if (!profile) {
    return {
      displayName: "",
      tagline: "",
      industry: "",
      brandDescription: "",
      brandTones: "",
      targetAudience: "",
      valueProps: "",
      paletteType: "",
      brandColors: "{}",
      socialLinks: "{}",
      customData: "{}",
      logo: "",
    };
  }

  return {
    displayName: profile.displayName
      ? `{{ profile.displayName }} = ${profile.displayName}`
      : "",
    tagline: profile.tagline
      ? `{{ profile.tagline }} = ${profile.tagline}`
      : "",
    industry: profile.industry
      ? `{{ profile.industry }} = ${profile.industry}`
      : "",
    brandDescription: profile.brandDescription
      ? `{{ profile.brandDescription }} = ${profile.brandDescription}`
      : "",
    brandTones: formatProfileList("brandTones", decodeProfileBrandTones(profile)),
    targetAudience: formatProfileList(
      "targetAudience",
      decodeProfileTargetAudience(profile),
    ),
    valueProps: decodeProfileValueProps(profile)
      .map((value, index) => `{{ profile.valueProps.${index + 1} }} = ${value}`)
      .join("\n"),
    paletteType: profile.paletteType
      ? `{{ profile.paletteType }} = ${profile.paletteType}`
      : "",
    brandColors: formatProfileTokens("brandColors", decodeProfileBrandColors(profile)),
    socialLinks: formatProfileTokens("socialLinks", decodeProfileSocialLinks(profile)),
    customData: formatProfileTokens("customData", decodeProfileCustomData(profile)),
    logo: profile.logo ? `{{ profile.logo }} = ${profile.logo}` : "",
  };
}

function formatProfileList(namespace: string, values: string[]): string {
  return values.length > 0
    ? `{{ profile.${namespace} }} = ${values.join(", ")}`
    : "";
}

// Render a decoded profile map as "<placeholder> = <value>" lines so the model
// copies the exact {{ profile.* }} token verbatim into the template.
function formatProfileTokens(namespace: string, map: Record<string, unknown>): string {
  return Object.entries(map)
    .filter(([, v]) => v !== undefined && v !== null && v !== "")
    .map(
      ([k, v]) =>
        `{{ profile.${namespace}.${k} }} = ${typeof v === "string" ? v : JSON.stringify(v)}`,
    )
    .join("\n");
}

function buildBrandContextBlock(context: ProfileContext): string {
  const sections: string[] = [];
  if (context.displayName.trim() !== "") {
    sections.push(
      `- Display name (use this placeholder in the template):\n  ${context.displayName.trim()}`,
    );
  }
  if (context.tagline.trim() !== "") {
    sections.push(
      `- Tagline (use this placeholder in the template):\n  ${context.tagline.trim()}`,
    );
  }
  if (context.industry.trim() !== "") {
    sections.push(`- Industry (use this placeholder in the template):\n  ${context.industry.trim()}`);
  }
  if (context.brandDescription.trim() !== "") {
    sections.push(
      `- Brand description (use this placeholder for longer copy):\n  ${context.brandDescription.trim()}`,
    );
  }
  if (context.brandTones.trim() !== "") {
    sections.push(`- Brand tone of voice:\n  ${context.brandTones.trim()}`);
  }
  if (context.targetAudience.trim() !== "") {
    sections.push(`- Target audience:\n  ${context.targetAudience.trim()}`);
  }
  if (context.valueProps.trim() !== "") {
    sections.push(
      `- Value propositions (each has its own numbered placeholder):\n  ${context.valueProps.split("\n").join("\n  ")}`,
    );
  }
  if (context.paletteType.trim() !== "") {
    sections.push(`- Palette harmony type:\n  ${context.paletteType.trim()}`);
  }
  if (context.brandColors.trim() !== "") {
    sections.push(
      `- Brand colors (reference each with its {{ profile.brandColors.<name> }} placeholder, e.g. style="background-color: {{ profile.brandColors.primary }}"):\n  ${context.brandColors.split("\n").join("\n  ")}`,
    );
  }
  if (context.socialLinks.trim() !== "") {
    sections.push(
      `- Social links (use their {{ profile.socialLinks.<name> }} placeholders):\n  ${context.socialLinks.split("\n").join("\n  ")}`,
    );
  }
  if (context.customData.trim() !== "") {
    sections.push(
      `- Custom data (use their {{ profile.customData.<name> }} placeholders):\n  ${context.customData.split("\n").join("\n  ")}`,
    );
  }
  if (context.logo.trim() !== "") {
    sections.push(
      `- Logo (use this placeholder in the template):\n  ${context.logo.trim()}`,
    );
  }
  return sections.join("\n");
}

export async function loadSystemPrompt(
  name: string,
  userId: number,
): Promise<string> {
  if (!ALLOWED_PROMPTS.includes(name)) {
    throw new Error(`Unknown prompt: ${name}`);
  }
  const path = join(__dirname, "..", "..", "prompts", `${name}.md`);
  const raw = await readFile(path, "utf-8");
  const context = await buildProfileContext(userId);
  const brandContext = buildBrandContextBlock(context);
  return raw.replace(
    /{{brandContext}}/g,
    brandContext || "No brand information has been set up yet — design a clean, generic template the user can customize later.",
  );
}
