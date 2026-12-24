import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetPlayerStore, usePlayerStore } from "../lib/playerStore";
import { PlayerBar } from "./PlayerBar";

vi.mock("./Artwork", () => ({ Artwork: () => <span data-testid="artwork" /> }));
vi.mock("./NowPlayingOverlay", () => ({
  NowPlayingOverlay: () => <div data-testid="now-playing" />,
}));
vi.mock("./QueueDrawer", () => ({
  QueueDrawer: () => <div data-testid="queue" />,
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const snapshot = {
  status: "playing",
  isPlaying: true,
  currentOccurrenceId: "occurrence-1",
  currentTrack: {
    id: "track-1",
    title: "A song",
    artistName: "An artist",
    releaseId: "release-1",
    releaseTitle: "A release",
  },
  queueRevision: 1,
  queueLength: 1,
  queuePosition: 0,
  shuffle: false,
  repeatMode: "off" as const,
  volume: 0.8,
  positionMs: 1000,
  durationMs: 2000,
  error: null,
  canGoNext: false,
  canGoPrevious: false,
  autoplay: false,
  autoplayPending: false,
  autoplayError: null,
};

describe("PlayerBar now playing toggle", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    usePlayerStore.setState({ snapshot, queue: null, ready: true });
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

  it("opens and closes the full-screen now playing view from the icon", async () => {
    await act(async () => {
      root.render(<PlayerBar />);
    });
    const button = () => container.querySelector<HTMLButtonElement>(".playerbar__expand");

    expect(container.querySelector('[data-testid="now-playing"]')).toBeNull();
    expect(button()?.getAttribute("aria-label")).toBe("Now playing");

    await act(async () => {
      button()?.click();
    });
    expect(container.querySelector('[data-testid="now-playing"]')).not.toBeNull();
    expect(button()?.getAttribute("aria-label")).toBe("Close now playing");

    await act(async () => {
      button()?.click();
    });
    expect(container.querySelector('[data-testid="now-playing"]')).toBeNull();
    expect(button()?.getAttribute("aria-label")).toBe("Now playing");
  });
});
