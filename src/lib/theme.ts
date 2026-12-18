import { create } from "zustand";
import type { Appearance, Density, ModePreference, ThemeId } from "./types";

const STORAGE_KEY = "melojam.appearance";

export const THEMES: Array<{
  id: ThemeId;
  name: string;
  description: string;
  dark: { bg: string; surface: string; accent: string; text: string };
  light: { bg: string; surface: string; accent: string; text: string };
}> = [
  {
    id: "graphite",
    name: "Graphite",
    description: "Warm charcoal, amber highlights, focused and familiar.",
    dark: { bg: "#0b0b0c", surface: "#1e1e22", accent: "#f4b25f", text: "#f4f1ea" },
    light: { bg: "#f4f1eb", surface: "#ffffff", accent: "#b35c12", text: "#1d1b18" },
  },
  {
    id: "tide",
    name: "Tide",
    description: "Deep sea glass and cool aqua for late-night listening.",
    dark: { bg: "#051015", surface: "#132a35", accent: "#62ded5", text: "#eef7f6" },
    light: { bg: "#edf5f5", surface: "#ffffff", accent: "#0b7d78", text: "#0a2024" },
  },
  {
    id: "ember",
    name: "Ember",
    description: "Burnt sienna, roasted coffee and a slow golden glow.",
    dark: { bg: "#130d0a", surface: "#2b1c15", accent: "#ff8a56", text: "#fbf0e7" },
    light: { bg: "#f7efe7", surface: "#fffdfb", accent: "#bd4e1f", text: "#2a1810" },
  },
  {
    id: "iris",
    name: "Iris",
    description: "Inky violet and soft lavender with a gallery feel.",
    dark: { bg: "#0d0b16", surface: "#221a35", accent: "#b6a0ff", text: "#f3efff" },
    light: { bg: "#f3f0fb", surface: "#ffffff", accent: "#6b46d9", text: "#1c1532" },
  },
  {
    id: "moss",
    name: "Moss",
    description: "Forest shadows and new growth, easy on the eyes.",
    dark: { bg: "#0a110d", surface: "#192d23", accent: "#9bdb7d", text: "#edf6ee" },
    light: { bg: "#f0f5ed", surface: "#ffffff", accent: "#3e8b2e", text: "#17261c" },
  },
  {
    id: "paper",
    name: "Paper",
    description: "An editorial cream-and-ink palette inspired by record sleeves.",
    dark: { bg: "#171513", surface: "#2d2721", accent: "#e6b27d", text: "#f6efe3" },
    light: { bg: "#f4eee3", surface: "#fffcf6", accent: "#9f4d1e", text: "#221b13" },
  },
];

export const DEFAULT_APPEARANCE: Appearance = {
  theme: "graphite",
  mode: "system",
  density: "comfortable",
  accent: null,
  ambientArtwork: true,
};

function isTheme(value: unknown): value is ThemeId {
  return THEMES.some((theme) => theme.id === value);
}

export function loadAppearance(): Appearance {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}") as Partial<Appearance>;
    return {
      theme: isTheme(parsed.theme) ? parsed.theme : DEFAULT_APPEARANCE.theme,
      mode:
        parsed.mode === "light" || parsed.mode === "dark" || parsed.mode === "system"
          ? parsed.mode
          : DEFAULT_APPEARANCE.mode,
      density: parsed.density === "compact" ? "compact" : "comfortable",
      accent: typeof parsed.accent === "string" ? parsed.accent : null,
      ambientArtwork: parsed.ambientArtwork !== false,
    };
  } catch {
    return { ...DEFAULT_APPEARANCE };
  }
}

export function systemPrefersLight(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-color-scheme: light)").matches
  );
}

export function resolveMode(mode: ModePreference): "light" | "dark" {
  if (mode === "system") return systemPrefersLight() ? "light" : "dark";
  return mode;
}

export function applyAppearance(appearance: Appearance): void {
  const root = document.documentElement;
  const resolved = resolveMode(appearance.mode);
  root.dataset.theme = appearance.theme;
  root.dataset.mode = resolved;
  root.dataset.modePreference = appearance.mode;
  root.dataset.density = appearance.density;
  root.dataset.ambient = appearance.ambientArtwork ? "true" : "false";
  if (appearance.accent) {
    root.style.setProperty("--accent", appearance.accent);
  } else {
    root.style.removeProperty("--accent");
  }
  document.documentElement.style.colorScheme = resolved;
}

export function persistAppearance(appearance: Appearance): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(appearance));
  } catch {
    // A full or disabled localStorage should not prevent theme changes.
  }
}

type AppearanceStore = {
  appearance: Appearance;
  update: (patch: Partial<Appearance>) => void;
  setTheme: (theme: ThemeId) => void;
  setMode: (mode: ModePreference) => void;
  setDensity: (density: Density) => void;
};

export const useAppearanceStore = create<AppearanceStore>((set, get) => ({
  appearance: loadAppearance(),
  update: (patch) => {
    const next = { ...get().appearance, ...patch };
    applyAppearance(next);
    persistAppearance(next);
    set({ appearance: next });
  },
  setTheme: (theme) => get().update({ theme }),
  setMode: (mode) => get().update({ mode }),
  setDensity: (density) => get().update({ density }),
}));

applyAppearance(useAppearanceStore.getState().appearance);
