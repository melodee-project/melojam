import { StrictMode, useEffect } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/manrope";
import "@fontsource/instrument-serif/400.css";
import "@fontsource/instrument-serif/400-italic.css";
import "./styles/themes.css";
import "./styles/app.css";
import { MiniPlayer } from "./components/MiniPlayer";
import { startPlayerSync } from "./lib/playerStore";
import { applyAppearance, loadAppearance, useAppearanceStore } from "./lib/theme";

function MiniApp() {
  const appearance = useAppearanceStore((state) => state.appearance);

  useEffect(() => startPlayerSync(), []);

  useEffect(() => {
    applyAppearance(appearance);
    if (appearance.mode !== "system") return;
    const media = window.matchMedia("(prefers-color-scheme: light)");
    const onChange = () => applyAppearance(useAppearanceStore.getState().appearance);
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, [appearance]);

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === "melojam.appearance") applyAppearance(loadAppearance());
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  return <MiniPlayer />;
}

const container = document.getElementById("root");
if (!container) throw new Error("Root element is missing.");

createRoot(container).render(
  <StrictMode>
    <MiniApp />
  </StrictMode>,
);
