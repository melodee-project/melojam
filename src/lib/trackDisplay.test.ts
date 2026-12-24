import { describe, expect, it } from "vitest";
import { trackArtist, trackArtwork } from "./trackDisplay";

describe("track artwork", () => {
  it("uses the representative release cover when the track knows its release", () => {
    expect(trackArtwork({ id: "track-1", releaseId: "release-1" })).toEqual({
      kind: "release",
      id: "release-1",
    });
  });

  it("falls back to the track image without a release", () => {
    expect(trackArtwork({ id: "track-1", releaseId: null })).toEqual({
      kind: "track",
      id: "track-1",
    });
    expect(trackArtwork({ id: "track-1" })).toEqual({
      kind: "track",
      id: "track-1",
    });
  });
});

describe("playback artist", () => {
  it("shows the release main artist when the metadata resolved one", () => {
    expect(
      trackArtist({
        artistId: "performer",
        artistName: "Performer",
        releaseArtistId: "release-artist",
        releaseArtistName: "Release Artist",
      }),
    ).toEqual({ id: "release-artist", name: "Release Artist" });
  });

  it("keeps the performing artist when no release artist is known", () => {
    expect(trackArtist({ artistId: "performer", artistName: "Performer" })).toEqual({
      id: "performer",
      name: "Performer",
    });
    expect(trackArtist({})).toEqual({ id: null, name: null });
  });
});
