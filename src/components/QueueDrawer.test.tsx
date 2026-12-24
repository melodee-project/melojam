import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { usePlayerStore } from "../lib/playerStore";
import type { PlayerSnapshot } from "../lib/types";
import { QueueDrawer } from "./QueueDrawer";

vi.mock("./Artwork", () => ({ Artwork: () => <span data-testid="artwork" /> }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function snapshot(autoplay: { enabled: boolean; pending?: boolean; error?: string | null }): PlayerSnapshot {
  return {
    status: "idle",
    isPlaying: false,
    currentOccurrenceId: null,
    currentTrack: null,
    queueRevision: 1,
    queueLength: 0,
    queuePosition: null,
    shuffle: false,
    repeatMode: "off",
    volume: 0.8,
    positionMs: 0,
    durationMs: null,
    error: null,
    canGoNext: false,
    canGoPrevious: false,
    autoplay: autoplay.enabled,
    autoplayPending: autoplay.pending ?? false,
    autoplayError: autoplay.error ?? null,
  };
}

describe("QueueDrawer autoplay", () => {
  let container: HTMLDivElement;
  let root: Root;
  let originalSetAutoplay: ReturnType<typeof usePlayerStore.getState>["setAutoplay"];

  beforeEach(() => {
    originalSetAutoplay = usePlayerStore.getState().setAutoplay;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    usePlayerStore.setState({ setAutoplay: originalSetAutoplay, snapshot: null, queue: null, ready: false });
  });

  it("toggles autoplay from the queue drawer", async () => {
    const toggle = vi.fn();
    usePlayerStore.setState({
      snapshot: snapshot({ enabled: false }),
      queue: { revision: 1, currentOccurrenceId: null, entries: [] },
      ready: true,
      setAutoplay: toggle,
    });
    await act(async () => {
      root.render(<QueueDrawer onClose={() => undefined} />);
    });
    const button = container.querySelector<HTMLButtonElement>(
      '[aria-label="Keep playing similar tracks after the queue"]',
    );
    expect(button?.getAttribute("aria-checked")).toBe("false");
    expect(button?.disabled).toBe(false);
    await act(async () => {
      button?.click();
    });
    expect(toggle).toHaveBeenCalledWith(true);
  });

  it("shows pending and error states while autoplay is on", async () => {
    usePlayerStore.setState({
      snapshot: snapshot({ enabled: true, pending: true }),
      queue: null,
      ready: true,
    });
    await act(async () => {
      root.render(<QueueDrawer onClose={() => undefined} />);
    });
    expect(container.querySelector(".queue-autoplay__status")?.textContent).toBe("Looking for more tracks…");

    await act(async () => {
      usePlayerStore.setState({
        snapshot: snapshot({ enabled: true, error: "No more tracks are available." }),
      });
    });
    const status = container.querySelector(".queue-autoplay__status");
    expect(status?.getAttribute("role")).toBe("alert");
    expect(status?.textContent).toBe("No more tracks are available.");
  });
});
