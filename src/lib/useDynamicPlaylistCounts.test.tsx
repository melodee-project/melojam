import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Playlist } from "./types";
import { type PlaylistCountQuery, useDynamicPlaylistCounts } from "./useDynamicPlaylistCounts";

const { countMock } = vi.hoisted(() => ({ countMock: vi.fn() }));
vi.mock("./api", () => ({ playlistApi: { count: countMock } }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function playlist(overrides: Partial<Playlist> = {}): Playlist {
  return {
    id: "playlist-1",
    ownerId: "account-1",
    title: "Smart mix",
    kind: "dynamic",
    visibility: "private",
    revision: 1,
    entryCount: 0,
    updatedAtMillis: 1,
    owned: true,
    ...overrides,
  };
}

function Probe({
  playlists,
  onCounts,
}: {
  playlists: Playlist[];
  onCounts: (counts: Map<string, PlaylistCountQuery>) => void;
}) {
  onCounts(useDynamicPlaylistCounts(playlists));
  return null;
}

describe("useDynamicPlaylistCounts", () => {
  let container: HTMLDivElement;
  let root: Root;
  let queryClient: QueryClient;
  let counts: Map<string, PlaylistCountQuery> = new Map();

  async function render(playlists: Playlist[]) {
    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <Probe
            playlists={playlists}
            onCounts={(next) => {
              counts = next;
            }}
          />
        </QueryClientProvider>,
      );
    });
    for (let attempt = 0; attempt < 8; attempt += 1) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }
  }

  beforeEach(() => {
    countMock.mockReset();
    countMock.mockResolvedValue({ count: 7, hasMoreMatches: false, legacy: false });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: 0 } },
    });
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    queryClient.clear();
    container.remove();
  });

  it("uses bounded list counts without starting an evaluation", async () => {
    await render([playlist({ resultCount: 42, hasMoreMatches: true })]);

    expect(countMock).not.toHaveBeenCalled();
    expect(counts.get("playlist-1")?.data).toMatchObject({
      count: 42,
      hasMoreMatches: true,
      capped: true,
      legacy: false,
    });
  });

  it("falls back to a bounded evaluation when the list has no count", async () => {
    await render([playlist()]);

    expect(countMock).toHaveBeenCalledWith("playlist-1", 1);
    expect(counts.get("playlist-1")?.data).toMatchObject({ count: 7 });
  });
});
