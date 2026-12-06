import { apiFetch } from "./core";

export type PaletteType =
  | "complementary"
  | "analogous"
  | "monochromatic"
  | "triadic"
  | "tetradic"
  | "split-complementary"
  | "custom";

export interface Profile {
  displayName: string | null;
  tagline: string | null;
  industry: string | null;
  brandDescription: string | null;
  brandTones: string[];
  targetAudience: string[];
  valueProps: string[];
  paletteType: PaletteType | null;
  brandColors: Record<string, string>;
  logo: string | null;
  socialLinks: Record<string, string>;
  customData: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface UserWithProfile {
  id: number;
  username: string;
  email: string;
  createdAt: string;
  updatedAt: string;
  profile: Profile | null;
}

export interface ProfileUpdatePayload {
  displayName?: string;
  tagline?: string;
  industry?: string;
  brandDescription?: string;
  brandTones?: string[];
  targetAudience?: string[];
  valueProps?: string[];
  paletteType?: PaletteType;
  brandColors?: Record<string, string | undefined>;
  socialLinks?: Record<string, string | undefined>;
  customData?: Record<string, unknown>;
}

export interface BrandScrape {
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

export interface LogoPalette {
  success: true;
  colors: string[];
  format: "png" | "svg" | "unknown";
  width?: number;
  height?: number;
  warnings: string[];
}

// Build a flat record of the user's profile values using the same `profile.*`
// keys the server uses when rendering (e.g. `profile.displayName`,
// `profile.brandColors.primary`). Used to fill `{{ profile.* }}` placeholders in
// template previews from the brand profile.
export function buildProfilePreviewData(
  profile: Profile | null | undefined,
): Record<string, string> {
  const data: Record<string, string> = {};
  if (!profile) return data;
  if (profile.displayName) data["profile.displayName"] = profile.displayName;
  if (profile.tagline) data["profile.tagline"] = profile.tagline;
  if (profile.industry) data["profile.industry"] = profile.industry;
  if (profile.brandDescription) data["profile.brandDescription"] = profile.brandDescription;
  if (profile.paletteType) data["profile.paletteType"] = profile.paletteType;
  if (profile.logo) data["profile.logo"] = profile.logo;
  if (profile.brandTones.length) data["profile.brandTones"] = profile.brandTones.join(", ");
  if (profile.targetAudience.length) {
    data["profile.targetAudience"] = profile.targetAudience.join(", ");
  }
  if (profile.valueProps.length) {
    data["profile.valueProps"] = profile.valueProps.join(", ");
    profile.valueProps.forEach((value, index) => {
      data[`profile.valueProps.${index + 1}`] = value;
    });
  }
  for (const [key, value] of Object.entries(profile.brandColors ?? {})) {
    if (value) data[`profile.brandColors.${key}`] = value;
  }
  for (const [key, value] of Object.entries(profile.socialLinks ?? {})) {
    if (value) data[`profile.socialLinks.${key}`] = value;
  }
  for (const [key, value] of Object.entries(profile.customData ?? {})) {
    if (typeof value === "string") data[`profile.customData.${key}`] = value;
    else if (typeof value === "number" || typeof value === "boolean") {
      data[`profile.customData.${key}`] = String(value);
    }
  }
  return data;
}

export async function getUser(userId: number): Promise<{ success: true; user: UserWithProfile }> {
  return apiFetch<{ success: true; user: UserWithProfile }>(`/api/users/${userId}`);
}

export async function updateProfile(userId: number, payload: ProfileUpdatePayload): Promise<{ success: true; user: UserWithProfile }> {
  return apiFetch<{ success: true; user: UserWithProfile }>(`/api/users/${userId}/profile`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export async function scrapeWebsite(
  userId: number,
  url: string,
): Promise<{ success: true; scrape: BrandScrape }> {
  return apiFetch<{ success: true; scrape: BrandScrape }>(`/api/users/${userId}/profile/scrape`, {
    method: "POST",
    body: JSON.stringify({ url }),
  });
}

export async function importLogoFromUrl(
  userId: number,
  url: string,
): Promise<{ success: true; warnings: string[]; user: UserWithProfile }> {
  return apiFetch<{ success: true; warnings: string[]; user: UserWithProfile }>(
    `/api/users/${userId}/profile/logo/from-url`,
    {
      method: "POST",
      body: JSON.stringify({ url }),
    },
  );
}

export async function extractLogoPalette(userId: number): Promise<LogoPalette> {
  return apiFetch<LogoPalette>(`/api/users/${userId}/profile/palette/from-logo`, {
    method: "POST",
  });
}

export async function uploadProfileLogo(userId: number, file: File): Promise<{ success: true; user: UserWithProfile }> {
  const formData = new FormData();
  formData.append("logo", file);

  const response = await fetch(`/api/users/${userId}/profile/logo`, {
    method: "POST",
    body: formData,
  });

  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const message = data && typeof data.error === "string" ? data.error : response.statusText;
    throw new Error(message);
  }

  return data as { success: true; user: UserWithProfile };
}
