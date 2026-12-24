import { beforeEach, describe, expect, it, vi } from "vitest";

const { invokeMock } = vi.hoisted(() => ({ invokeMock: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: invokeMock }));

import {
  ApiError,
  api,
  catalogApi,
  errorMessage,
  playlistApi,
  playlistEntryToQueue,
  SESSION_EXPIRED_EVENT,
  setFavorite,
  trackToQueue,
} from "./api";
import type { PlaylistEntry, Track } from "./types";

describe("API helpers", () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });

  it("models API errors", () => {
    const error = new ApiError("Not permitted", 403, "forbidden");
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("ApiError");
    expect(error.message).toBe("Not permitted");
    expect(error.status).toBe(403);
    expect(error.code).toBe("forbidden");
    expect(new ApiError("plain").status).toBe(0);
    expect(new ApiError("plain").code).toBe("error");
  });

  it("extracts readable error messages", () => {
    expect(errorMessage("raw error")).toBe("raw error");
    expect(errorMessage(new Error("boom"))).toBe("boom");
    expect(errorMessage(new ApiError("denied", 401, "unauthorized"))).toBe("denied");
    expect(errorMessage({ message: "object error" })).toBe("object error");
    expect(errorMessage({ message: 42 })).toBe("42");
    expect(errorMessage(null)).toBe("Something went wrong.");
  });

  it("maps tracks into queue objects", () => {
    const track: Track = {
      id: "track-1",
      title: "A Song",
      favorite: true,
      durationMs: 123_000,
      artistId: "artist-1",
      artistName: "An Artist",
      releaseId: "release-1",
      releaseTitle: "An Album",
      releaseYear: 1999,
    };
    expect(trackToQueue(track)).toEqual({
      id: "track-1",
      title: "A Song",
      artistId: "artist-1",
      artistName: "An Artist",
      releaseId: "release-1",
      releaseTitle: "An Album",
      releaseYear: 1999,
      durationMs: 123_000,
      available: true,
    });
    expect(trackToQueue({ id: "track-2", title: "Bare", favorite: false })).toEqual({
      id: "track-2",
      title: "Bare",
      artistId: null,
      artistName: null,
      releaseId: null,
      releaseTitle: null,
      releaseYear: null,
      durationMs: null,
      available: true,
    });
  });

  it("maps playlist entries into queue objects", () => {
    const entry: PlaylistEntry = {
      id: "entry-1",
      trackId: "track-1",
      title: "A Song",
      position: 2,
      available: false,
      artistId: "artist-1",
      artistName: "An Artist",
      releaseId: null,
      releaseTitle: null,
      releaseYear: 2005,
    };
    expect(playlistEntryToQueue(entry)).toEqual({
      id: "track-1",
      title: "A Song",
      artistId: "artist-1",
      artistName: "An Artist",
      releaseId: null,
      releaseTitle: null,
      releaseYear: 2005,
      durationMs: null,
      available: false,
    });
  });

  it("api_get_dispatches_session_expired_for_a_401_envelope", async () => {
    invokeMock.mockResolvedValue({
      status: 401,
      data: { error: { code: "unauthorized", message: "expired" } },
    });
    const listener = vi.fn();
    window.addEventListener(SESSION_EXPIRED_EVENT, listener);
    try {
      await expect(api.get("/api/v1/tracks")).rejects.toMatchObject({ status: 401 });
      expect(listener).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener(SESSION_EXPIRED_EVENT, listener);
    }
  });

  it("api_get_does_not_dispatch_session_expired_for_a_403_envelope", async () => {
    invokeMock.mockResolvedValue({
      status: 403,
      data: { error: { code: "forbidden", message: "no" } },
    });
    const listener = vi.fn();
    window.addEventListener(SESSION_EXPIRED_EVENT, listener);
    try {
      await expect(api.get("/api/v1/tracks")).rejects.toMatchObject({ status: 403 });
      expect(listener).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener(SESSION_EXPIRED_EVENT, listener);
    }
  });

  it("api_get_does_not_dispatch_on_a_rejected_invoke", async () => {
    const legacyExpiry = ["Your Melodee ", "sign-in has ", "expired. Sign in again."].join("");
    invokeMock.mockRejectedValue(legacyExpiry);
    const listener = vi.fn();
    window.addEventListener(SESSION_EXPIRED_EVENT, listener);
    try {
      await expect(api.get("/api/v1/tracks")).rejects.toBe(legacyExpiry);
      expect(listener).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener(SESSION_EXPIRED_EVENT, listener);
    }
  });

  function lastInvocation(): Record<string, unknown> {
    const call = invokeMock.mock.calls[invokeMock.mock.calls.length - 1];
    return call[1] as Record<string, unknown>;
  }

  it("percent_encodes_reserved_ids_in_entity_paths", async () => {
    invokeMock.mockResolvedValue({ status: 200, data: {} });
    await catalogApi.artist("a b?c#d");
    expect(lastInvocation().path).toBe("/api/v1/artists/a%20b%3Fc%23d");
    await playlistApi.detail("a b?c#d");
    expect(lastInvocation().path).toBe("/api/v1/playlists/a%20b%3Fc%23d");
    await playlistApi.removeEntry("a b?c#d", "entry?x y", 3);
    expect(lastInvocation().path).toBe("/api/v1/playlists/a%20b%3Fc%23d/entries/entry%3Fx%20y?revision=3");
    await playlistApi.createEvaluation("a b?c#d", { revision: 1 });
    expect(lastInvocation().path).toBe("/api/v1/playlists/a%20b%3Fc%23d/evaluations");
    await setFavorite("track", "a b?c#d", true);
    expect(lastInvocation().path).toBe("/api/v1/tracks/a%20b%3Fc%23d/favorite");
    await catalogApi.track("11111111-2222-4333-8444-555555555555");
    expect(lastInvocation().path).toBe("/api/v1/tracks/11111111-2222-4333-8444-555555555555");
  });

  it("encodes_dot_segments", async () => {
    invokeMock.mockResolvedValue({ status: 200, data: {} });
    await catalogApi.artist(".");
    expect(lastInvocation().path).toBe("/api/v1/artists/%2E");
    await catalogApi.artist("..");
    expect(lastInvocation().path).toBe("/api/v1/artists/%2E%2E");
    await catalogApi.artist("a/b");
    expect(lastInvocation().path).toBe("/api/v1/artists/a%2Fb");
  });

  it("encodes_server_evaluation_ids_in_transient_paths", async () => {
    invokeMock.mockImplementation(async (_command: string, args: { method: string; path: string }) => {
      if (args.method === "POST" && args.path === "/api/v1/playlists/p1/evaluations") {
        return {
          status: 201,
          data: {
            evaluationId: "e ?#",
            resultCount: 0,
            hasMoreMatches: false,
            appliedPolicy: { order: "title_asc", maxTracks: 1 },
          },
        };
      }
      if (args.method === "DELETE") {
        return { status: 204, data: null };
      }
      throw new Error(`unexpected ${args.method} ${args.path}`);
    });
    await playlistApi.count("p1", 1);
    const deleteCall = invokeMock.mock.calls.find(
      (call) => (call[1] as { method: string }).method === "DELETE",
    );
    if (!deleteCall) throw new Error("missing DELETE call");
    expect((deleteCall[1] as { path: string }).path).toBe("/api/v1/playlist-evaluations/e%20%3F%23");
  });
});
