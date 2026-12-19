import { describe, expect, it } from "vitest";
import { ApiError, errorMessage, playlistEntryToQueue, trackToQueue } from "./api";
import type { PlaylistEntry, Track } from "./types";

describe("API helpers", () => {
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
});
