import type { ProfileSettings, ProfileSettingsUpdate } from "./types";

export const PROFILE_LIMITS = {
  displayName: 200,
  tagline: 200,
  email: 320,
  websiteUrl: 500,
} as const;

/** Matches Melodee 1.17's default artwork source limit when capabilities are absent. */
export const DEFAULT_MAX_AVATAR_BYTES = 50 * 1024 * 1024;

export function formatByteLimit(bytes: number): string {
  const mib = 1024 * 1024;
  if (bytes >= mib && bytes % mib === 0) return `${bytes / mib} MiB`;
  if (bytes >= mib) return `${(bytes / mib).toFixed(1)} MiB`;
  if (bytes >= 1024 && bytes % 1024 === 0) return `${bytes / 1024} KiB`;
  return `${bytes} bytes`;
}

export function resolveAvatarMaxBytes(maxBytes?: number | null): number {
  return typeof maxBytes === "number" && Number.isFinite(maxBytes) && maxBytes > 0
    ? maxBytes
    : DEFAULT_MAX_AVATAR_BYTES;
}

export function validateAvatarSize(size: number, maxBytes?: number | null): string | null {
  const limit = resolveAvatarMaxBytes(maxBytes);
  if (size <= 0) return "Choose an avatar image to upload.";
  if (size > limit) {
    return `Avatars must be ${formatByteLimit(limit)} or smaller.`;
  }
  return null;
}

/** Melodee 1.20 is the first contract that accepts WebP account avatars. */
export function supportsWebpAvatars(apiVersion?: string | null): boolean {
  const [major = 0, minor = 0] = (apiVersion ?? "")
    .split(/[^0-9]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map(Number);
  return major === 1 && minor >= 20;
}

export type ProfileDraft = {
  displayName: string;
  tagline: string;
  isPublic: boolean;
  showEmail: boolean;
  email: string;
  websiteUrl: string;
  showWebsiteUrl: boolean;
};

export function profileDraft(settings: ProfileSettings): ProfileDraft {
  return {
    displayName: settings.displayName,
    tagline: settings.tagline ?? "",
    isPublic: settings.isPublic,
    showEmail: settings.showEmail,
    email: settings.email ?? "",
    websiteUrl: settings.websiteUrl ?? "",
    showWebsiteUrl: settings.showWebsiteUrl,
  };
}

export function normalizeWebsiteUrl(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.length > PROFILE_LIMITS.websiteUrl) {
    throw new Error(`Website URLs must be ${PROFILE_LIMITS.websiteUrl} characters or fewer.`);
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("Enter a complete website URL beginning with http:// or https://.");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Website URLs must use http:// or https://.");
  }
  if (parsed.username || parsed.password) {
    throw new Error("Website URLs cannot contain a username or password.");
  }
  if (!parsed.hostname) {
    throw new Error("Website URLs must include a host name.");
  }
  return parsed.toString();
}

export function validateProfileDraft(draft: ProfileDraft): string | null {
  const displayName = draft.displayName.trim();
  if (!displayName) return "Display name is required.";
  if (displayName.length > PROFILE_LIMITS.displayName) {
    return `Display names must be ${PROFILE_LIMITS.displayName} characters or fewer.`;
  }
  if (draft.tagline.trim().length > PROFILE_LIMITS.tagline) {
    return `Taglines must be ${PROFILE_LIMITS.tagline} characters or fewer.`;
  }
  const email = draft.email.trim();
  if (email.length > PROFILE_LIMITS.email) {
    return `Email addresses must be ${PROFILE_LIMITS.email} characters or fewer.`;
  }
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return "Enter a complete verified email address.";
  }
  if (draft.showEmail && !email) {
    return "Choose a verified email address before showing it on your public profile.";
  }
  try {
    const website = normalizeWebsiteUrl(draft.websiteUrl);
    if (draft.showWebsiteUrl && !website) {
      return "Enter a website URL before showing it on your public profile.";
    }
  } catch (error) {
    return error instanceof Error ? error.message : "Enter a valid website URL.";
  }
  return null;
}

export function buildProfileUpdate(settings: ProfileSettings, draft: ProfileDraft): ProfileSettingsUpdate {
  const update: ProfileSettingsUpdate = {};
  const displayName = draft.displayName.trim();
  if (displayName !== settings.displayName) {
    update.displayName = displayName;
  }
  const tagline = draft.tagline.trim();
  if (tagline !== (settings.tagline ?? "")) {
    update.tagline = tagline || null;
  }
  if (draft.isPublic !== settings.isPublic) {
    update.isPublic = draft.isPublic;
  }
  const email = draft.email.trim();
  if (email !== (settings.email ?? "")) {
    update.email = email || null;
  }
  if (draft.showEmail !== settings.showEmail) {
    update.showEmail = draft.showEmail;
  }
  const website = draft.websiteUrl.trim();
  const normalizedWebsite = website ? normalizeWebsiteUrl(website) : null;
  const currentWebsite = settings.websiteUrl ?? "";
  if ((normalizedWebsite ?? "") !== currentWebsite && website !== currentWebsite) {
    update.websiteUrl = normalizedWebsite;
  }
  if (draft.showWebsiteUrl !== settings.showWebsiteUrl) {
    update.showWebsiteUrl = draft.showWebsiteUrl;
  }
  return update;
}
