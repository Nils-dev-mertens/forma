import { useEffect, useMemo, useRef, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import {
  extractLogoPalette,
  getUser,
  importLogoFromUrl,
  scrapeWebsite,
  updateProfile,
  uploadProfileLogo,
} from "@/lib/api/profile";
import type { BrandScrape, PaletteType, Profile } from "@/lib/api/profile";
import {
  BRAND_TONES,
  CURATED_PALETTES,
  INDUSTRIES,
  PALETTE_TYPES,
  brandCompleteness,
  isValidHex,
  normalizeHex,
  suggestPalette,
} from "@/lib/brand";
import { useAuth } from "@/lib/auth";

export const Route = createFileRoute("/profile/")({ component: ProfilePage });

const MIN_BRAND_COLORS = 2;
const MAX_BRAND_COLORS = 5;
const MAX_BRAND_DESCRIPTION = 1000;
const MAX_VALUE_PROPS = 5;
const SWATCH_NAMES = ["primary", "secondary", "accent", "surface", "neutral"];
const COMMON_CUSTOM_KEYS = ["email", "phone", "address", "founded", "slogan"];

const inputClass =
  "rounded-md border border-input bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring";

interface ColorSwatch {
  id: string;
  name: string;
  value: string;
}

function text(value: string | null | undefined): string {
  return value ?? "";
}

function generateId(): string {
  return Math.random().toString(36).slice(2, 9);
}

function sanitizeRecord(values: Record<string, string>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(values)
      .map(([k, v]) => [k.trim(), v.trim()] as const)
      .filter(([k, v]) => k !== "" && v !== "")
  );
}

function sanitizeList(values: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    const trimmed = value.trim();
    if (trimmed === "") continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(trimmed);
  }
  return result;
}

function swatchesFromProfile(profile: Profile): ColorSwatch[] {
  return Object.entries(profile.brandColors).map(([name, value]) => ({
    id: generateId(),
    name,
    value: text(value),
  }));
}

function swatchesFromRecord(colors: Record<string, string>): ColorSwatch[] {
  return Object.entries(colors)
    .slice(0, MAX_BRAND_COLORS)
    .map(([name, value]) => ({ id: generateId(), name, value }));
}

function ChipInput({
  id,
  values,
  onChange,
  placeholder,
  suggestions,
}: {
  id: string;
  values: string[];
  onChange: (next: string[]) => void;
  placeholder: string;
  suggestions?: readonly string[];
}) {
  const [draft, setDraft] = useState("");

  function commit(value: string) {
    const trimmed = value.trim();
    if (trimmed === "") return;
    onChange(sanitizeList([...values, trimmed]));
    setDraft("");
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        {values.map((value) => (
          <span
            key={value}
            className="flex items-center gap-1.5 rounded-full border border-input bg-muted px-3 py-1 text-xs"
          >
            {value}
            <button
              type="button"
              onClick={() => onChange(values.filter((item) => item !== value))}
              className="text-muted-foreground hover:text-destructive"
              aria-label={`Remove ${value}`}
            >
              ×
            </button>
          </span>
        ))}
      </div>
      <div className="flex gap-2">
        <input
          id={id}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === ",") {
              event.preventDefault();
              commit(draft);
            }
            if (event.key === "Backspace" && draft === "" && values.length > 0) {
              onChange(values.slice(0, -1));
            }
          }}
          onBlur={() => commit(draft)}
          placeholder={placeholder}
          className={`${inputClass} min-w-0 flex-1`}
        />
        <Button type="button" variant="outline" size="sm" onClick={() => commit(draft)}>
          Add
        </Button>
      </div>
      {suggestions && suggestions.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {suggestions
            .filter((suggestion) => !values.includes(suggestion))
            .map((suggestion) => (
              <button
                key={suggestion}
                type="button"
                onClick={() => commit(suggestion)}
                className="rounded-full border border-dashed border-input px-2.5 py-0.5 text-xs text-muted-foreground hover:border-primary hover:text-primary"
              >
                + {suggestion}
              </button>
            ))}
        </div>
      ) : null}
    </div>
  );
}

function ProfilePage() {
  const { user: authUser, isLoading: authLoading } = useAuth();
  const userId = authUser?.id;

  const queryClient = useQueryClient();
  const { data, isLoading } = useQuery({
    queryKey: ["profile", userId],
    queryFn: () => getUser(userId!),
    enabled: !!userId,
  });

  const [displayName, setDisplayName] = useState("");
  const [tagline, setTagline] = useState("");
  const [industry, setIndustry] = useState("");
  const [industryOther, setIndustryOther] = useState(false);
  const [brandDescription, setBrandDescription] = useState("");
  const [brandTones, setBrandTones] = useState<string[]>([]);
  const [targetAudience, setTargetAudience] = useState<string[]>([]);
  const [valueProps, setValueProps] = useState<string[]>(Array(MAX_VALUE_PROPS).fill(""));
  const [paletteType, setPaletteType] = useState<PaletteType>("custom");
  const [website, setWebsite] = useState("");
  const [linkedin, setLinkedin] = useState("");
  const [twitter, setTwitter] = useState("");
  const [customDataPairs, setCustomDataPairs] = useState<{ key: string; value: string }[]>([]);
  const [brandColors, setBrandColors] = useState<ColorSwatch[]>([
    { id: generateId(), name: "primary", value: "#0f172a" },
    { id: generateId(), name: "secondary", value: "#3b82f6" },
  ]);
  const [logoFile, setLogoFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [scrapeResult, setScrapeResult] = useState<BrandScrape | null>(null);
  const [scrapeError, setScrapeError] = useState<string | null>(null);
  const [scrapeNotice, setScrapeNotice] = useState<string | null>(null);
  const [logoNotice, setLogoNotice] = useState<string | null>(null);
  const [logoWarnings, setLogoWarnings] = useState<string[]>([]);

  const [hasSeeded, setHasSeeded] = useState(false);
  const lastScrapedUrl = useRef<string>("");

  useEffect(() => {
    if (!hasSeeded && data?.user.profile) {
      const profile = data.user.profile;
      setDisplayName(profile.displayName ?? "");
      setTagline(profile.tagline ?? "");
      setIndustry(profile.industry ?? "");
      setIndustryOther(
        profile.industry ? !(INDUSTRIES as readonly string[]).includes(profile.industry) : false
      );
      setBrandDescription(profile.brandDescription ?? "");
      setBrandTones(profile.brandTones);
      setTargetAudience(profile.targetAudience);
      setValueProps(
        Array.from({ length: MAX_VALUE_PROPS }, (_, index) => profile.valueProps.at(index) ?? "")
      );
      setWebsite(text(profile.socialLinks.website));
      setLinkedin(text(profile.socialLinks.linkedin));
      setTwitter(text(profile.socialLinks.twitter));

      const loadedColors = swatchesFromProfile(profile);
      if (loadedColors.length >= MIN_BRAND_COLORS) {
        setBrandColors(loadedColors);
      }
      setPaletteType(profile.paletteType ?? (loadedColors.length >= MIN_BRAND_COLORS ? "custom" : "complementary"));

      const custom = profile.customData;
      const pairs = Object.entries(custom).map(([key, value]) => ({
        key,
        value: typeof value === "string" ? value : JSON.stringify(value),
      }));
      setCustomDataPairs(pairs.length > 0 ? pairs : [{ key: "", value: "" }]);

      lastScrapedUrl.current = text(profile.socialLinks.website);
      setHasSeeded(true);
    }
  }, [data, hasSeeded]);

  const scrapeMutation = useMutation({
    mutationFn: (url: string) => scrapeWebsite(userId!, url),
    onMutate: () => {
      setScrapeError(null);
      setScrapeNotice(null);
    },
    onSuccess: (result) => {
      const scrape = result.scrape;
      lastScrapedUrl.current = scrape.url;
      setScrapeResult(scrape);

      const filled: string[] = [];
      if (scrape.displayName && displayName.trim() === "") {
        setDisplayName(scrape.displayName);
        filled.push("display name");
      }
      if (scrape.tagline && tagline.trim() === "") {
        setTagline(scrape.tagline);
        filled.push("tagline");
      }
      if (scrape.brandDescription && brandDescription.trim() === "") {
        setBrandDescription(scrape.brandDescription.slice(0, MAX_BRAND_DESCRIPTION));
        filled.push("brand description");
      }
      if (scrape.industry && industry.trim() === "") {
        setIndustry(scrape.industry);
        setIndustryOther(!(INDUSTRIES as readonly string[]).includes(scrape.industry));
        filled.push("industry");
      }
      if (scrape.socialLinks.website && website.trim() === "") {
        setWebsite(scrape.socialLinks.website);
        filled.push("website");
      }
      if (scrape.socialLinks.linkedin && linkedin.trim() === "") {
        setLinkedin(scrape.socialLinks.linkedin);
        filled.push("LinkedIn");
      }
      if (scrape.socialLinks.twitter && twitter.trim() === "") {
        setTwitter(scrape.socialLinks.twitter);
        filled.push("Twitter");
      }

      const extras = [
        Object.keys(scrape.brandColors).length > 0
          ? `${Object.keys(scrape.brandColors).length} colors`
          : null,
        Object.keys(scrape.socialLinks).length > 0
          ? `${Object.keys(scrape.socialLinks).length} social links`
          : null,
        scrape.logoUrl ? "a logo" : null,
      ].filter(Boolean);

      setScrapeNotice(
        filled.length > 0
          ? `Filled ${filled.join(", ")} from ${scrape.finalUrl}. Found ${extras.join(" and ") || "nothing else"} — review before saving.`
          : `Found ${extras.join(" and ") || "no usable brand data"} on ${scrape.finalUrl}.`
      );
    },
    onError: (err) => {
      setScrapeResult(null);
      setScrapeNotice(null);
      setScrapeError(err instanceof Error ? err.message : "Failed to analyse the website");
    },
  });

  const importLogoMutation = useMutation({
    mutationFn: (url: string) => importLogoFromUrl(userId!, url),
    onSuccess: (result) => {
      setLogoNotice("Logo imported from your website.");
      setLogoWarnings(result.warnings);
      void queryClient.invalidateQueries({ queryKey: ["profile", userId] });
    },
    onError: (err) => {
      setError(err instanceof Error ? err.message : "Failed to import logo");
    },
  });

  const logoPaletteMutation = useMutation({
    mutationFn: () => extractLogoPalette(userId!),
    onSuccess: (result) => {
      if (result.colors.length === 0) {
        setLogoWarnings(result.warnings);
        return;
      }
      const limit = Math.max(MIN_BRAND_COLORS, Math.min(MAX_BRAND_COLORS, result.colors.length));
      const next = result.colors.slice(0, limit).map((value, index) => {
        const existing = brandColors.at(index);
        return {
          id: existing?.id ?? generateId(),
          name: existing?.name.trim() || SWATCH_NAMES.at(index) || `color-${index + 1}`,
          value,
        };
      });
      setBrandColors(next);
      setLogoWarnings(result.warnings);
      setLogoNotice(`Seeded ${next.length} palette colors from your logo.`);
    },
    onError: (err) => {
      setError(err instanceof Error ? err.message : "Failed to extract colors from the logo");
    },
  });

  function validateBrandColors(): string | null {
    if (brandColors.length < MIN_BRAND_COLORS) {
      return `Add at least ${MIN_BRAND_COLORS} brand colors.`;
    }
    if (brandColors.length > MAX_BRAND_COLORS) {
      return `You can have at most ${MAX_BRAND_COLORS} brand colors.`;
    }
    const names = new Set<string>();
    for (const color of brandColors) {
      if (!color.name.trim()) return "Each brand color needs a name.";
      if (!isValidHex(color.value)) return `"${color.name}" must be a valid hex color (e.g. #3b82f6).`;
      if (names.has(color.name.trim().toLowerCase())) {
        return `Duplicate color name "${color.name}".`;
      }
      names.add(color.name.trim().toLowerCase());
    }
    return null;
  }

  const updateMutation = useMutation({
    mutationFn: () => {
      if (!userId) throw new Error("Not authenticated");

      const validationError = validateBrandColors();
      if (validationError) throw new Error(validationError);
      if (brandDescription.length > MAX_BRAND_DESCRIPTION) {
        throw new Error(`Brand description must be at most ${MAX_BRAND_DESCRIPTION} characters.`);
      }

      const brandColorsRecord: Record<string, string> = {};
      for (const color of brandColors) {
        brandColorsRecord[color.name.trim()] = normalizeHex(color.value).toLowerCase();
      }

      const socialLinks = sanitizeRecord({ website, linkedin, twitter });

      const seenKeys = new Set<string>();
      const customData: Record<string, string> = {};
      for (const pair of customDataPairs) {
        const key = pair.key.trim();
        if (!key) continue;
        if (seenKeys.has(key)) continue;
        seenKeys.add(key);
        customData[key] = pair.value;
      }

      return updateProfile(userId, {
        displayName: displayName.trim() || undefined,
        tagline: tagline.trim() || undefined,
        industry: industry.trim(),
        brandDescription: brandDescription.trim(),
        brandTones: sanitizeList(brandTones),
        targetAudience: sanitizeList(targetAudience),
        valueProps: valueProps.map((value) => value.trim()).filter((value) => value !== ""),
        paletteType,
        brandColors: brandColorsRecord,
        socialLinks,
        customData,
      });
    },
    onSuccess: () => {
      setSuccess("Profile updated.");
      setError(null);
      void queryClient.invalidateQueries({ queryKey: ["profile", userId] });
    },
    onError: (err) => {
      setError(err instanceof Error ? err.message : "Failed to update profile");
      setSuccess(null);
    },
  });

  const logoMutation = useMutation({
    mutationFn: (file: File) => uploadProfileLogo(userId!, file),
    onSuccess: () => {
      setLogoFile(null);
      setLogoNotice("Logo uploaded.");
      setLogoWarnings([]);
      setSuccess("Logo uploaded.");
      setError(null);
      void queryClient.invalidateQueries({ queryKey: ["profile", userId] });
    },
    onError: (err) => {
      setError(err instanceof Error ? err.message : "Failed to upload logo");
      setSuccess(null);
    },
  });

  function handleLogoSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!logoFile) {
      setError("Please select a logo file");
      return;
    }
    logoMutation.mutate(logoFile);
  }

  function addBrandColor() {
    setBrandColors((prev) => {
      if (prev.length >= MAX_BRAND_COLORS) return prev;
      const name = SWATCH_NAMES.find((candidate) => !prev.some((color) => color.name === candidate)) ?? "";
      return [...prev, { id: generateId(), name, value: "#000000" }];
    });
  }

  function updateBrandColor(id: string, updates: Partial<ColorSwatch>) {
    setBrandColors((prev) =>
      prev.map((color) => (color.id === id ? { ...color, ...updates } : color))
    );
  }

  function removeBrandColor(id: string) {
    setBrandColors((prev) => prev.filter((color) => color.id !== id));
  }

  function applySuggestedPalette() {
    const primary = brandColors[0]?.value ?? "";
    if (!isValidHex(primary)) {
      setError("Add a valid primary color before generating suggestions.");
      return;
    }
    const suggestions = suggestPalette(normalizeHex(primary), paletteType, brandColors.length);
    setBrandColors((prev) =>
      prev.map((color, index) => ({
        ...color,
        value: suggestions.at(index) ?? color.value,
      }))
    );
    setError(null);
    setSuccess("Palette colors updated from the selected harmony.");
  }

  function applyCuratedPalette(paletteId: string) {
    const palette = CURATED_PALETTES.find((candidate) => candidate.id === paletteId);
    if (!palette) return;
    setBrandColors(
      palette.colors.slice(0, MAX_BRAND_COLORS).map((color) => ({
        id: generateId(),
        name: color.name,
        value: color.value,
      }))
    );
    setSuccess(`Loaded the "${palette.label}" starter palette.`);
    setError(null);
  }

  function applyScrapedColors() {
    if (!scrapeResult) return;
    const swatches = swatchesFromRecord(scrapeResult.brandColors);
    if (swatches.length < MIN_BRAND_COLORS) {
      setError("The website did not expose enough colors.");
      return;
    }
    setBrandColors(swatches);
    setSuccess("Applied the palette found on your website.");
    setError(null);
  }

  function addCustomDataRow(key = "") {
    setCustomDataPairs((prev) =>
      prev.some((pair) => pair.key === key) ? prev : [...prev, { key, value: "" }]
    );
  }

  function updateCustomDataRow(index: number, key: string, value: string) {
    setCustomDataPairs((prev) => {
      const next = [...prev];
      next[index] = { key, value };
      return next;
    });
  }

  function removeCustomDataRow(index: number) {
    setCustomDataPairs((prev) => prev.filter((_, i) => i !== index));
  }

  function handleWebsiteBlur() {
    const trimmed = website.trim();
    if (!userId || trimmed === "" || trimmed === lastScrapedUrl.current) return;
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) && !/^[\w-]+(\.[\w-]+)+/.test(trimmed)) return;
    scrapeMutation.mutate(trimmed);
  }

  const profile = data?.user.profile;
  const completeness = useMemo(() => brandCompleteness(profile), [profile]);
  const primaryColor = brandColors.at(0)?.value ?? "";
  const suggestedColors = useMemo(() => {
    if (paletteType === "custom" || !isValidHex(primaryColor)) return [];
    return suggestPalette(normalizeHex(primaryColor), paletteType, brandColors.length);
  }, [paletteType, primaryColor, brandColors.length]);
  const industryOptions = INDUSTRIES as readonly string[];
  const industrySelectValue = industryOther
    ? "Other"
    : industryOptions.includes(industry)
      ? industry
      : "";

  if (authLoading || isLoading) {
    return (
      <div className="flex min-h-svh items-center justify-center">
        <p className="text-sm text-muted-foreground">Loading profile...</p>
      </div>
    );
  }

  if (!userId) {
    return (
      <div className="flex min-h-svh flex-col items-center justify-center gap-4 p-6">
        <p className="text-destructive">You must be logged in to view your profile.</p>
        <Link to="/login" className="text-primary hover:underline">
          Go to login
        </Link>
      </div>
    );
  }

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-6 p-4 md:p-6">
      <div className="flex flex-col gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Profile</h1>
          <p className="text-sm text-muted-foreground">
            Give the model real material to work with: brand context, palette, and links.
          </p>
        </div>
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>
              Profile {completeness.percent}% complete · {completeness.filled} of{" "}
              {completeness.total} fields
            </span>
            {completeness.nextField ? <span>Next: {completeness.nextField.label}</span> : null}
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
            <div
              className="h-full rounded-full bg-primary transition-all"
              style={{ width: `${completeness.percent}%` }}
            />
          </div>
        </div>
      </div>

      {error ? (
        <div className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
          {error}
        </div>
      ) : null}
      {success ? (
        <div className="rounded-md border border-emerald-500/30 bg-emerald-500/5 p-3 text-sm text-emerald-700">
          {success}
        </div>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>Website</CardTitle>
          <CardDescription>
            Save the website and Forma analyses the homepage to pre-fill your brand profile.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="website" className="text-sm font-medium">
              Website URL
            </label>
            <input
              id="website"
              value={website}
              onChange={(event) => setWebsite(event.target.value)}
              onBlur={handleWebsiteBlur}
              placeholder="https://example.com"
              className={inputClass}
            />
            {scrapeMutation.isPending ? (
              <p className="flex items-center gap-2 text-xs text-muted-foreground">
                <span className="h-3 w-3 animate-spin rounded-full border-2 border-primary border-t-transparent" />
                Analysing the website (up to 30s)...
              </p>
            ) : null}
            {scrapeError ? <p className="text-xs text-destructive">{scrapeError}</p> : null}
            {scrapeNotice ? <p className="text-xs text-muted-foreground">{scrapeNotice}</p> : null}
          </div>

          {scrapeResult ? (
            <div className="flex flex-col gap-3 rounded-md border border-input p-3">
              {Object.keys(scrapeResult.brandColors).length > 0 ? (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs text-muted-foreground">Colors found:</span>
                  {Object.entries(scrapeResult.brandColors).map(([name, value]) => (
                    <span
                      key={name}
                      className="flex items-center gap-1.5 rounded-full border border-input px-2 py-0.5 text-xs"
                    >
                      <span
                        className="h-3 w-3 rounded-full border border-black/10"
                        style={{ backgroundColor: value }}
                      />
                      {name}
                    </span>
                  ))}
                  <Button type="button" variant="outline" size="sm" onClick={applyScrapedColors}>
                    Apply colors
                  </Button>
                </div>
              ) : null}
              {scrapeResult.logoUrl ? (
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <span className="truncate">Logo found: {scrapeResult.logoUrl}</span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={importLogoMutation.isPending}
                    onClick={() => importLogoMutation.mutate(scrapeResult.logoUrl!)}
                  >
                    {importLogoMutation.isPending ? "Importing..." : "Import logo"}
                  </Button>
                </div>
              ) : null}
              {scrapeResult.warnings.length > 0 ? (
                <ul className="list-inside list-disc text-xs text-muted-foreground">
                  {scrapeResult.warnings.map((warning) => (
                    <li key={warning}>{warning}</li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Brand context</CardTitle>
          <CardDescription>Structured detail the model uses to design templates.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="displayName" className="text-sm font-medium">
                Display name
              </label>
              <input
                id="displayName"
                value={displayName}
                onChange={(event) => setDisplayName(event.target.value)}
                placeholder="Jane Doe"
                className={inputClass}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="tagline" className="text-sm font-medium">
                Tagline
              </label>
              <input
                id="tagline"
                value={tagline}
                onChange={(event) => setTagline(event.target.value)}
                placeholder="Branding for modern teams"
                className={inputClass}
              />
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="industry" className="text-sm font-medium">
              Industry
            </label>
            <select
              id="industry"
              value={industrySelectValue}
              onChange={(event) => {
                const value = event.target.value;
                if (value === "Other") {
                  setIndustryOther(true);
                  setIndustry("");
                  return;
                }
                setIndustryOther(false);
                setIndustry(value);
              }}
              className={inputClass}
            >
              <option value="">Select an industry</option>
              {industryOptions.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
            {industryOther ? (
              <input
                value={industry}
                onChange={(event) => setIndustry(event.target.value)}
                placeholder="Describe your industry"
                className={inputClass}
              />
            ) : null}
          </div>

          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between">
              <label htmlFor="brandDescription" className="text-sm font-medium">
                Brand description
              </label>
              <span className="text-xs text-muted-foreground">
                {brandDescription.length}/{MAX_BRAND_DESCRIPTION}
              </span>
            </div>
            <textarea
              id="brandDescription"
              value={brandDescription}
              maxLength={MAX_BRAND_DESCRIPTION}
              onChange={(event) => setBrandDescription(event.target.value)}
              rows={4}
              placeholder="Who you are, what you build, and why it matters."
              className={inputClass}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-sm font-medium">Brand tone of voice</span>
            <ChipInput
              id="brandTones"
              values={brandTones}
              onChange={setBrandTones}
              placeholder="Add a tone and press Enter"
              suggestions={BRAND_TONES}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-sm font-medium">Target audience</span>
            <ChipInput
              id="targetAudience"
              values={targetAudience}
              onChange={setTargetAudience}
              placeholder="e.g. early-stage founders"
            />
          </div>

          <div className="flex flex-col gap-2">
            <span className="text-sm font-medium">Value propositions</span>
            <div className="grid gap-2">
              {valueProps.map((value, index) => (
                <input
                  key={index}
                  value={value}
                  onChange={(event) =>
                    setValueProps((prev) => {
                      const next = [...prev];
                      next[index] = event.target.value;
                      return next;
                    })
                  }
                  placeholder={`Value proposition ${index + 1}`}
                  className={inputClass}
                />
              ))}
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Brand palette</CardTitle>
          <CardDescription>
            Pick a palette type, seed it from a starter or your logo, then fine-tune each swatch.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-5">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="paletteType" className="text-sm font-medium">
              Palette type
            </label>
            <select
              id="paletteType"
              value={paletteType}
              onChange={(event) => {
                setPaletteType(event.target.value as PaletteType);
                setSuccess(null);
              }}
              className={inputClass}
            >
              {PALETTE_TYPES.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
            <p className="text-xs text-muted-foreground">
              {PALETTE_TYPES.find((option) => option.value === paletteType)?.description}
              {paletteType === "custom"
                ? ""
                : " Switching the type does not overwrite your swatches until you apply the suggestions."}
            </p>
          </div>

          {suggestedColors.length > 0 ? (
            <div className="flex flex-wrap items-center gap-2 rounded-md border border-dashed border-input p-3">
              <span className="text-xs text-muted-foreground">Suggested from your primary color:</span>
              <div className="flex overflow-hidden rounded-md border border-black/10">
                {suggestedColors.map((color, index) => {
                  const swatch = brandColors[index];
                  return (
                    <button
                      key={swatch.id}
                      type="button"
                      title={`Apply ${color}`}
                      onClick={() => updateBrandColor(swatch.id, { value: color })}
                      className="h-8 w-10"
                      style={{ backgroundColor: color }}
                    />
                  );
                })}
              </div>
              <Button type="button" variant="outline" size="sm" onClick={applySuggestedPalette}>
                Use suggested palette
              </Button>
            </div>
          ) : null}

          <div className="flex flex-col gap-2">
            <span className="text-sm font-medium">Starter palettes</span>
            <div className="grid gap-2 sm:grid-cols-2">
              {CURATED_PALETTES.map((palette) => (
                <button
                  key={palette.id}
                  type="button"
                  onClick={() => applyCuratedPalette(palette.id)}
                  className="flex flex-col gap-2 rounded-md border border-input p-3 text-left hover:border-primary"
                >
                  <div className="flex overflow-hidden rounded">
                    {palette.colors.map((color) => (
                      <span
                        key={color.name}
                        className="h-6 flex-1"
                        style={{ backgroundColor: color.value }}
                      />
                    ))}
                  </div>
                  <span className="text-sm font-medium">{palette.label}</span>
                  <span className="text-xs text-muted-foreground">{palette.description}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <div>
                <span className="text-sm font-medium">Swatches</span>
                <p className="text-xs text-muted-foreground">
                  {MIN_BRAND_COLORS}–{MAX_BRAND_COLORS} colors
                </p>
              </div>
              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={logoPaletteMutation.isPending || !profile?.logo}
                  onClick={() => logoPaletteMutation.mutate()}
                >
                  {logoPaletteMutation.isPending ? "Reading logo..." : "Seed from logo"}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={addBrandColor}
                  disabled={brandColors.length >= MAX_BRAND_COLORS}
                >
                  Add color
                </Button>
              </div>
            </div>

            <div className="flex overflow-hidden rounded-md border border-black/10">
              {brandColors.map((color) => (
                <span
                  key={color.id}
                  className="h-10 flex-1"
                  style={{ backgroundColor: isValidHex(color.value) ? normalizeHex(color.value) : "#e5e7eb" }}
                  title={`${color.name}: ${color.value}`}
                />
              ))}
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              {brandColors.map((color) => (
                <div
                  key={color.id}
                  className="flex items-center gap-3 rounded-md border border-input p-2"
                >
                  <input
                    type="color"
                    value={isValidHex(color.value) ? normalizeHex(color.value) : "#000000"}
                    onChange={(event) => updateBrandColor(color.id, { value: event.target.value })}
                    className="h-10 w-10 shrink-0 cursor-pointer rounded border border-input bg-background"
                  />
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <label className="text-xs text-muted-foreground">Name</label>
                    <input
                      value={color.name}
                      onChange={(event) => updateBrandColor(color.id, { name: event.target.value })}
                      placeholder="e.g. primary"
                      className={`${inputClass} px-2 py-1.5`}
                    />
                  </div>
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <label className="text-xs text-muted-foreground">Hex</label>
                    <input
                      value={color.value}
                      onChange={(event) => updateBrandColor(color.id, { value: event.target.value })}
                      onBlur={(event) => updateBrandColor(color.id, { value: normalizeHex(event.target.value) })}
                      placeholder="#3b82f6"
                      className={`${inputClass} px-2 py-1.5 font-mono`}
                    />
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => removeBrandColor(color.id)}
                    disabled={brandColors.length <= MIN_BRAND_COLORS}
                    className="shrink-0"
                  >
                    Remove
                  </Button>
                </div>
              ))}
            </div>

            {logoNotice ? <p className="text-xs text-muted-foreground">{logoNotice}</p> : null}
            {logoWarnings.length > 0 ? (
              <ul className="list-inside list-disc text-xs text-muted-foreground">
                {logoWarnings.map((warning) => (
                  <li key={warning}>{warning}</li>
                ))}
              </ul>
            ) : null}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Logo</CardTitle>
          <CardDescription>
            PNG or SVG logos can also seed your palette colors automatically.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {profile?.logo ? (
            <p className="mb-2 text-sm text-muted-foreground">Current logo: {profile.logo}</p>
          ) : null}
          <form onSubmit={handleLogoSubmit} className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <input
              type="file"
              accept="image/*"
              onChange={(event) => setLogoFile(event.target.files?.[0] ?? null)}
              className="min-w-0 flex-1 rounded-md border border-input bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
            <Button type="submit" disabled={logoMutation.isPending || !logoFile}>
              {logoMutation.isPending ? "Uploading..." : "Upload logo"}
            </Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Social links</CardTitle>
          <CardDescription>Only the links you fill in are saved.</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="linkedin" className="text-xs text-muted-foreground">
                LinkedIn
              </label>
              <input
                id="linkedin"
                value={linkedin}
                onChange={(event) => setLinkedin(event.target.value)}
                placeholder="linkedin.com/in/..."
                className={inputClass}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="twitter" className="text-xs text-muted-foreground">
                Twitter / X
              </label>
              <input
                id="twitter"
                value={twitter}
                onChange={(event) => setTwitter(event.target.value)}
                placeholder="@handle"
                className={inputClass}
              />
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Custom data</CardTitle>
          <CardDescription>
            Extra keys become {"{{ profile.customData.<key> }}"} placeholders in templates.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-muted-foreground">Add common field:</span>
            {COMMON_CUSTOM_KEYS.map((key) => (
              <Button
                key={key}
                type="button"
                variant="outline"
                size="sm"
                onClick={() => addCustomDataRow(key)}
              >
                {key}
              </Button>
            ))}
            <Button type="button" variant="outline" size="sm" onClick={() => addCustomDataRow()}>
              Add field
            </Button>
          </div>
          <div className="flex flex-col gap-2">
            {customDataPairs.map((pair, index) => (
              <div key={index} className="flex items-center gap-2">
                <input
                  value={pair.key}
                  onChange={(event) => updateCustomDataRow(index, event.target.value, pair.value)}
                  placeholder="Key"
                  className={`${inputClass} min-w-0 flex-1`}
                />
                <input
                  value={pair.value}
                  onChange={(event) => updateCustomDataRow(index, pair.key, event.target.value)}
                  placeholder="Value"
                  className={`${inputClass} min-w-0 flex-1`}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => removeCustomDataRow(index)}
                >
                  Remove
                </Button>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      <div className="flex items-center gap-3">
        <Button
          type="button"
          onClick={() => updateMutation.mutate()}
          disabled={updateMutation.isPending}
        >
          {updateMutation.isPending ? "Saving..." : "Save profile"}
        </Button>
        <span className="text-xs text-muted-foreground">
          Changes are only saved when you press save.
        </span>
      </div>
    </div>
  );
}
