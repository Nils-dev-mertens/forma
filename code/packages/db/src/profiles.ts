import { db } from "./client.ts";
import { profiles, type Profile, type NewProfile } from "./schema.ts";
import { eq, inArray } from "drizzle-orm";

export interface ProfileBrandColors {
  [key: string]: string | undefined;
}

export interface ProfileSocialLinks {
  website?: string;
  linkedin?: string;
  twitter?: string;
  [key: string]: string | undefined;
}

export interface ProfileCustomData {
  [key: string]: unknown;
}

export const PALETTE_TYPES = [
  "complementary",
  "analogous",
  "monochromatic",
  "triadic",
  "tetradic",
  "split-complementary",
  "custom",
] as const;

export type PaletteType = (typeof PALETTE_TYPES)[number];

export const MAX_BRAND_DESCRIPTION_LENGTH = 1000;
export const MAX_VALUE_PROPS = 5;

export interface ProfileData {
  displayName?: string | null;
  tagline?: string | null;
  industry?: string | null;
  brandDescription?: string | null;
  brandTones?: string[];
  targetAudience?: string[];
  valueProps?: string[];
  paletteType?: PaletteType | null;
  brandColors?: ProfileBrandColors;
  logo?: string | null;
  socialLinks?: ProfileSocialLinks;
  customData?: ProfileCustomData;
}

/**
 * Create an empty identity profile for a user.
 * Should be called right after user creation.
 */
export async function createProfile(userId: number): Promise<Profile> {
  const result = await db
    .insert(profiles)
    .values({
      userId,
      displayName: null,
      tagline: null,
      industry: null,
      brandDescription: null,
      brandTones: JSON.stringify([]),
      targetAudience: JSON.stringify([]),
      valueProps: JSON.stringify([]),
      paletteType: null,
      brandColors: JSON.stringify({}),
      logo: null,
      socialLinks: JSON.stringify({}),
      customData: JSON.stringify({}),
      createdAt: new Date(),
      updatedAt: new Date(),
    } as NewProfile)
    .returning();
  if (!result[0]) {
    throw new Error("Profile insert did not return a row");
  }
  return result[0];
}

/**
 * Get the identity profile for a user.
 */
export async function getProfileByUserId(userId: number): Promise<Profile | null> {
  const result = await db
    .select()
    .from(profiles)
    .where(eq(profiles.userId, userId))
    .limit(1);
  return result[0] ?? null;
}

/**
 * Fetch profiles for many users in a single query.
 * Returns a map keyed by user ID for O(1) lookups.
 */
export async function getProfilesByUserIds(userIds: number[]): Promise<Map<number, Profile>> {
  if (userIds.length === 0) return new Map();
  const rows = await db
    .select()
    .from(profiles)
    .where(inArray(profiles.userId, userIds));
  return new Map(rows.map((profile) => [profile.userId, profile]));
}

/**
 * Update a user's identity profile.
 * Pass null for logo to remove the logo reference (caller should delete the file).
 */
export async function updateProfile(
  userId: number,
  data: ProfileData,
): Promise<Profile | null> {
  const existing = await getProfileByUserId(userId);
  if (!existing) return null;

  const set: Partial<NewProfile> = {
    updatedAt: new Date(),
  };

  if (data.displayName !== undefined) set.displayName = data.displayName ?? null;
  if (data.tagline !== undefined) set.tagline = data.tagline ?? null;
  if (data.industry !== undefined) set.industry = data.industry ?? null;
  if (data.brandDescription !== undefined) {
    set.brandDescription = data.brandDescription ?? null;
  }
  if (data.paletteType !== undefined) set.paletteType = data.paletteType ?? null;
  if (data.brandTones !== undefined) set.brandTones = JSON.stringify(data.brandTones);
  if (data.targetAudience !== undefined) {
    set.targetAudience = JSON.stringify(data.targetAudience);
  }
  if (data.valueProps !== undefined) {
    set.valueProps = JSON.stringify(data.valueProps);
  }
  if (data.logo !== undefined) set.logo = data.logo ?? null;
  if (data.brandColors !== undefined) {
    set.brandColors = JSON.stringify(data.brandColors ?? {});
  }
  if (data.socialLinks !== undefined) {
    set.socialLinks = JSON.stringify(data.socialLinks ?? {});
  }
  if (data.customData !== undefined) {
    set.customData = JSON.stringify(data.customData ?? {});
  }

  const result = await db
    .update(profiles)
    .set(set)
    .where(eq(profiles.userId, userId))
    .returning();
  return result[0] ?? null;
}

/**
 * Delete a profile by user ID.
 */
export async function deleteProfile(userId: number): Promise<boolean> {
  const result = await db.delete(profiles).where(eq(profiles.userId, userId)).run();
  // @ts-ignore - changes property exists on the result
  return (result as any).changes > 0;
}

/**
 * Decode a JSON column that stores a list of strings.
 */
export function decodeProfileStringList(raw: string | null | undefined): string[] {
  try {
    const parsed = JSON.parse(raw ?? "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is string => typeof item === "string")
      .map((item) => item.trim())
      .filter((item) => item !== "");
  } catch {
    return [];
  }
}

/**
 * Decode the brand tone keyword list.
 */
export function decodeProfileBrandTones(profile: Profile): string[] {
  return decodeProfileStringList(profile.brandTones);
}

/**
 * Decode the target audience tag list.
 */
export function decodeProfileTargetAudience(profile: Profile): string[] {
  return decodeProfileStringList(profile.targetAudience);
}

/**
 * Decode the value proposition list.
 */
export function decodeProfileValueProps(profile: Profile): string[] {
  return decodeProfileStringList(profile.valueProps);
}

/**
 * Decode the brand colors JSON column.
 */
export function decodeProfileBrandColors(profile: Profile): ProfileBrandColors {
  try {
    const parsed = JSON.parse(profile.brandColors ?? "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as ProfileBrandColors)
      : {};
  } catch {
    return {};
  }
}

/**
 * Decode the social links JSON column.
 */
export function decodeProfileSocialLinks(profile: Profile): ProfileSocialLinks {
  try {
    const parsed = JSON.parse(profile.socialLinks ?? "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as ProfileSocialLinks)
      : {};
  } catch {
    return {};
  }
}

/**
 * Decode the custom data JSON column.
 */
export function decodeProfileCustomData(profile: Profile): ProfileCustomData {
  try {
    const parsed = JSON.parse(profile.customData ?? "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as ProfileCustomData)
      : {};
  } catch {
    return {};
  }
}

/**
 * Build a flat record of profile values suitable for template substitution.
 * Keys are prefixed with "profile." (e.g. profile.brandName).
 * Nested objects (brandColors, socialLinks, customData) are flattened with dot notation.
 */
export function profileToRecords(profile: Profile): Record<string, string> {
  const records: Record<string, string> = {};

  if (profile.displayName) records["profile.displayName"] = profile.displayName;
  if (profile.tagline) records["profile.tagline"] = profile.tagline;
  if (profile.industry) records["profile.industry"] = profile.industry;
  if (profile.brandDescription) {
    records["profile.brandDescription"] = profile.brandDescription;
  }
  if (profile.paletteType) records["profile.paletteType"] = profile.paletteType;
  if (profile.logo) records["profile.logo"] = profile.logo;

  const brandTones = decodeProfileBrandTones(profile);
  if (brandTones.length > 0) records["profile.brandTones"] = brandTones.join(", ");

  const targetAudience = decodeProfileTargetAudience(profile);
  if (targetAudience.length > 0) {
    records["profile.targetAudience"] = targetAudience.join(", ");
  }

  const valueProps = decodeProfileValueProps(profile);
  if (valueProps.length > 0) records["profile.valueProps"] = valueProps.join(", ");
  valueProps.forEach((value, index) => {
    records[`profile.valueProps.${index + 1}`] = value;
  });

  const brandColors = decodeProfileBrandColors(profile);
  for (const [key, value] of Object.entries(brandColors)) {
    if (value !== undefined && value !== null) {
      records[`profile.brandColors.${key}`] = value;
    }
  }

  const socialLinks = decodeProfileSocialLinks(profile);
  for (const [key, value] of Object.entries(socialLinks)) {
    if (value !== undefined && value !== null) {
      records[`profile.socialLinks.${key}`] = value;
    }
  }

  const customData = decodeProfileCustomData(profile);
  for (const [key, value] of Object.entries(customData)) {
    if (value === undefined || value === null) continue;
    if (typeof value === "string") {
      records[`profile.customData.${key}`] = value;
    } else if (typeof value === "number" || typeof value === "boolean") {
      records[`profile.customData.${key}`] = String(value);
    } else {
      records[`profile.customData.${key}`] = JSON.stringify(value);
    }
  }

  return records;
}
