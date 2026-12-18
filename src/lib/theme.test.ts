import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_APPEARANCE,
  applyAppearance,
  loadAppearance,
  persistAppearance,
  resolveMode,
  systemPrefersLight,
} from "./theme";

const STORAGE_KEY = "melojam.appearance";

function stubMatchMedia(matches: boolean): void {
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({
      matches,
      media: "(prefers-color-scheme: light)",
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })) as unknown as typeof window.matchMedia,
  );
}

describe("theme helpers", () => {
  beforeEach(() => {
    window.localStorage.clear();
    const root = document.documentElement;
    delete root.dataset.theme;
    delete root.dataset.mode;
    delete root.dataset.modePreference;
    delete root.dataset.density;
    delete root.dataset.ambient;
    root.style.removeProperty("--accent");
    root.style.colorScheme = "";
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("parses a stored appearance", () => {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        theme: "tide",
        mode: "light",
        density: "compact",
        accent: "#0b7d78",
        ambientArtwork: false,
      }),
    );
    expect(loadAppearance()).toEqual({
      theme: "tide",
      mode: "light",
      density: "compact",
      accent: "#0b7d78",
      ambientArtwork: false,
    });
  });

  it("falls back on corrupt or invalid values", () => {
    window.localStorage.setItem(STORAGE_KEY, "{not valid json");
    expect(loadAppearance()).toEqual(DEFAULT_APPEARANCE);

    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ theme: "neon", mode: "sepia", density: "tiny", accent: 42 }),
    );
    expect(loadAppearance()).toEqual(DEFAULT_APPEARANCE);
  });

  it("resolves explicit and system modes", () => {
    expect(resolveMode("light")).toBe("light");
    expect(resolveMode("dark")).toBe("dark");
    stubMatchMedia(true);
    expect(systemPrefersLight()).toBe(true);
    expect(resolveMode("system")).toBe("light");
    stubMatchMedia(false);
    expect(systemPrefersLight()).toBe(false);
    expect(resolveMode("system")).toBe("dark");
  });

  it("applies and persists appearance tokens", () => {
    const appearance = {
      theme: "iris" as const,
      mode: "dark" as const,
      density: "compact" as const,
      accent: "#6b46d9",
      ambientArtwork: false,
    };
    applyAppearance(appearance);
    const root = document.documentElement;
    expect(root.dataset.theme).toBe("iris");
    expect(root.dataset.mode).toBe("dark");
    expect(root.dataset.modePreference).toBe("dark");
    expect(root.dataset.density).toBe("compact");
    expect(root.dataset.ambient).toBe("false");
    expect(root.style.getPropertyValue("--accent")).toBe("#6b46d9");
    expect(root.style.colorScheme).toBe("dark");

    persistAppearance(appearance);
    expect(JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "{}")).toEqual(appearance);

    applyAppearance({ ...appearance, accent: null, mode: "system" });
    expect(root.style.getPropertyValue("--accent")).toBe("");
  });
});
