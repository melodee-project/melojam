import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetPlayerStore, usePlayerStore } from "../lib/playerStore";
import type { PlayerSnapshot } from "../lib/types";
import { MiniPlayer } from "./MiniPlayer";

vi.mock("./Artwork", () => ({ Artwork: () => <span data-testid="artwork" /> }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function snapshot(current: boolean): PlayerSnapshot {
  return {
    status: current ? "playing" : "idle",
    isPlaying: current,
    currentOccurrenceId: current ? "occurrence-1" : null,
    currentTrack: current
      ? {
          id: "track-1",
          title: "A song",
          artistName: "An artist",
          releaseArtistName: "The release artist",
          durationMs: 180_000,
        }
      : null,
    queueRevision: 1,
    queueLength: current ? 1 : 0,
    queuePosition: current ? 0 : null,
    shuffle: false,
    repeatMode: "off" as const,
    volume: 0.8,
    positionMs: 60_000,
    durationMs: current ? 180_000 : null,
    error: null,
    canGoNext: current,
    canGoPrevious: false,
    autoplay: false,
    autoplayPending: false,
    autoplayError: null,
  };
}

describe("MiniPlayer", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    resetPlayerStore();
  });

  it("shows the current track, transport and seek position", async () => {
    usePlayerStore.setState({ snapshot: snapshot(true), queue: null, ready: true });
    await act(async () => {
      root.render(<MiniPlayer />);
    });
    expect(container.querySelector(".mini-player__meta strong")?.textContent).toBe("A song");
    expect(container.querySelector(".mini-player__meta span")?.textContent).toBe("The release artist");
    const play = container.querySelector<HTMLButtonElement>(".play-button");
    expect(play?.getAttribute("aria-label")).toBe("Pause");
    expect(play?.disabled).toBe(false);
    const next = container.querySelector<HTMLButtonElement>('[aria-label="Next"]');
    expect(next?.disabled).toBe(false);
    const previous = container.querySelector<HTMLButtonElement>('[aria-label="Previous"]');
    expect(previous?.disabled).toBe(true);
    const seek = container.querySelector<HTMLInputElement>('input[aria-label="Seek"]');
    expect(seek?.disabled).toBe(false);
    expect(seek?.value).toBe("60000");
  });

  it("stays usable when nothing is playing", async () => {
    usePlayerStore.setState({ snapshot: snapshot(false), queue: null, ready: true });
    await act(async () => {
      root.render(<MiniPlayer />);
    });
    expect(container.querySelector(".mini-player__meta strong")?.textContent).toBe("Nothing playing");
    expect(container.querySelector<HTMLButtonElement>(".play-button")?.disabled).toBe(true);
    expect(container.querySelector<HTMLInputElement>('input[aria-label="Seek"]')?.disabled).toBe(true);
  });
});
