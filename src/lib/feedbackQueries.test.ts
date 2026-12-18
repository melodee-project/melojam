import { describe, expect, it, vi } from "vitest";
import type { QueryClient } from "@tanstack/react-query";
import { invalidateFeedbackQueries } from "./feedbackQueries";

describe("invalidateFeedbackQueries", () => {
  it("invalidates feedback, favorite shelves, catalog lists and smart-playlist counts", () => {
    const invalidateQueries = vi.fn();
    const client = { invalidateQueries } as unknown as QueryClient;
    invalidateFeedbackQueries(client, "release", "release-1");
    const keys = invalidateQueries.mock.calls.map(
      ([options]) => (options as { queryKey: unknown }).queryKey,
    );
    expect(keys).toContainEqual(["listener-state", "release", "release-1"]);
    expect(keys).toContainEqual(["favorites"]);
    expect(keys).toContainEqual(["home"]);
    expect(keys).toContainEqual(["library"]);
    expect(keys).toContainEqual(["search"]);
    expect(keys).toContainEqual(["playlist-count"]);
    expect(keys).toContainEqual(["release"]);
    expect(keys).toContainEqual(["artist"]);
    expect(keys).toContainEqual(["release", "release-1"]);
    expect(keys).not.toContainEqual(["principal"]);
    expect(keys).not.toContainEqual(["playlists"]);
    expect(keys).not.toContainEqual(["history"]);
  });
});
