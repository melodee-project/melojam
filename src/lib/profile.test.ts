import { describe, expect, it } from "vitest";
import {
  buildProfileUpdate,
  DEFAULT_MAX_AVATAR_BYTES,
  formatByteLimit,
  normalizeWebsiteUrl,
  profileDraft,
  resolveAvatarMaxBytes,
  supportsWebpAvatars,
  validateAvatarSize,
  validateProfileDraft,
} from "./profile";
import type { ProfileSettings } from "./types";

const settings: ProfileSettings = {
  profileKey: "0123456789abcdef0123456789abcdef",
  profilePath: "/user/0123456789abcdef0123456789abcdef",
  emailPath: null,
  isPublic: false,
  displayName: "Listener",
  tagline: null,
  showEmail: false,
  email: null,
  websiteUrl: null,
  showWebsiteUrl: false,
  avatarRevision: null,
  updatedAtMillis: 1,
};

describe("profile editing helpers", () => {
  it("offers WebP avatars only from API 1.20", () => {
    expect(supportsWebpAvatars("1.19.9")).toBe(false);
    expect(supportsWebpAvatars("1.20.0")).toBe(true);
    expect(supportsWebpAvatars("1.20.2")).toBe(true);
    expect(supportsWebpAvatars(undefined)).toBe(false);
  });

  it("creates a draft from nullable settings", () => {
    expect(profileDraft(settings)).toEqual({
      displayName: "Listener",
      tagline: "",
      isPublic: false,
      showEmail: false,
      email: "",
      websiteUrl: "",
      showWebsiteUrl: false,
    });
  });

  it("normalizes valid website URLs and rejects unsafe ones", () => {
    expect(normalizeWebsiteUrl("https://example.com")).toBe("https://example.com/");
    expect(normalizeWebsiteUrl("  ")).toBeNull();
    expect(() => normalizeWebsiteUrl("javascript:alert(1)")).toThrow(/http/);
    expect(() => normalizeWebsiteUrl("https://user:pass@example.com")).toThrow(/username or password/);
    expect(() => normalizeWebsiteUrl("not a url")).toThrow(/http/);
  });

  it("validates display name, tagline and public display switches", () => {
    const draft = profileDraft(settings);
    expect(validateProfileDraft(draft)).toBeNull();
    expect(validateProfileDraft({ ...draft, displayName: "  " })).toMatch(/required/);
    expect(validateProfileDraft({ ...draft, tagline: "x".repeat(201) })).toMatch(/Taglines/);
    expect(validateProfileDraft({ ...draft, showEmail: true })).toMatch(/verified email/);
    expect(validateProfileDraft({ ...draft, showWebsiteUrl: true })).toMatch(/website URL/);
    expect(validateProfileDraft({ ...draft, email: "not-an-email" })).toMatch(/email/);
  });

  it("sends only changed fields and clears nullable values with explicit null", () => {
    const populated: ProfileSettings = {
      ...settings,
      displayName: "Old Name",
      tagline: "Old tagline",
      isPublic: true,
      email: "old@example.com",
      showEmail: true,
      websiteUrl: "https://old.example.com/",
      showWebsiteUrl: true,
    };
    const draft = profileDraft(populated);
    expect(buildProfileUpdate(populated, draft)).toEqual({});

    expect(
      buildProfileUpdate(populated, {
        ...draft,
        displayName: " New Name ",
        tagline: "",
        isPublic: false,
        email: "",
        showEmail: false,
        websiteUrl: "",
        showWebsiteUrl: false,
      }),
    ).toEqual({
      displayName: "New Name",
      tagline: null,
      isPublic: false,
      email: null,
      showEmail: false,
      websiteUrl: null,
      showWebsiteUrl: false,
    });
  });

  it("normalizes website URLs before sending an update", () => {
    const draft = { ...profileDraft(settings), websiteUrl: "https://example.com" };
    expect(buildProfileUpdate(settings, draft)).toEqual({
      websiteUrl: "https://example.com/",
    });
  });

  it("uses the server-advertised avatar limit with a 50 MiB fallback", () => {
    expect(DEFAULT_MAX_AVATAR_BYTES).toBe(50 * 1024 * 1024);
    expect(resolveAvatarMaxBytes(undefined)).toBe(DEFAULT_MAX_AVATAR_BYTES);
    expect(resolveAvatarMaxBytes(0)).toBe(DEFAULT_MAX_AVATAR_BYTES);
    expect(resolveAvatarMaxBytes(2 * 1024 * 1024)).toBe(2 * 1024 * 1024);
    expect(validateAvatarSize(0)).toMatch(/Choose an avatar/);
    expect(validateAvatarSize(2 * 1024 * 1024, 2 * 1024 * 1024)).toBeNull();
    expect(validateAvatarSize(2 * 1024 * 1024 + 1, 2 * 1024 * 1024)).toBe(
      "Avatars must be 2 MiB or smaller.",
    );
    expect(formatByteLimit(50 * 1024 * 1024)).toBe("50 MiB");
    expect(formatByteLimit(1536 * 1024)).toBe("1.5 MiB");
  });
});
