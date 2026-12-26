import { beforeEach, describe, expect, it, vi } from "vitest";

const { invokeMock } = vi.hoisted(() => ({ invokeMock: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: invokeMock }));

import { catalogApi, playlistApi } from "./api";

function requestedPath(index: number): URL {
  const [, args] = invokeMock.mock.calls[index] as [string, { path: string }];
  return new URL(args.path, "https://melodee.test");
}

describe("catalog list sorting", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    invokeMock.mockResolvedValue({ status: 200, data: { items: [], nextCursor: null } });
  });

  it("requests newest-first Artists by creation when browsing the Library", async () => {
    await catalogApi.artists(null, 60, "created", "desc");

    const path = requestedPath(0);
    expect(path.pathname).toBe("/api/v1/artists");
    expect(path.searchParams.get("limit")).toBe("60");
    expect(path.searchParams.get("sort")).toBe("created");
    expect(path.searchParams.get("direction")).toBe("desc");
  });

  it("requests newest-first Releases by last update when browsing the Library", async () => {
    await catalogApi.releases(null, 60, "updated", "desc");

    const path = requestedPath(0);
    expect(path.pathname).toBe("/api/v1/releases");
    expect(path.searchParams.get("limit")).toBe("60");
    expect(path.searchParams.get("sort")).toBe("updated");
    expect(path.searchParams.get("direction")).toBe("desc");
  });

  it("asks for dynamic playlist counts only when the caller opts in", async () => {
    await playlistApi.all();
    await playlistApi.all(true);

    expect(requestedPath(0).searchParams.has("includeDynamicCounts")).toBe(false);
    expect(requestedPath(1).searchParams.get("includeDynamicCounts")).toBe("true");
  });

  it("keeps historical cursor pagination when no sort is requested", async () => {
    await catalogApi.artists("cursor-1", 25);
    await catalogApi.releases("cursor-2", 25);

    const artistsPath = requestedPath(0);
    expect(artistsPath.pathname).toBe("/api/v1/artists");
    expect(artistsPath.searchParams.get("limit")).toBe("25");
    expect(artistsPath.searchParams.get("cursor")).toBe("cursor-1");
    expect(artistsPath.searchParams.has("sort")).toBe(false);
    expect(artistsPath.searchParams.has("direction")).toBe(false);

    const releasesPath = requestedPath(1);
    expect(releasesPath.pathname).toBe("/api/v1/releases");
    expect(releasesPath.searchParams.get("limit")).toBe("25");
    expect(releasesPath.searchParams.get("cursor")).toBe("cursor-2");
    expect(releasesPath.searchParams.has("sort")).toBe(false);
    expect(releasesPath.searchParams.has("direction")).toBe(false);
  });
});
