import { describe, expect, it } from "vitest";
import {
  DEFAULT_RELEASE_SORT_DIRECTION,
  DEFAULT_RELEASE_SORT_FIELD,
  embeddedReleaseTrackTitles,
  releaseTrackTitle,
  sortArtistReleases,
} from "./artistReleases";
import type { Release } from "./types";

function release(id: string, title: string, originalYear: number): Release {
  return {
    id,
    title,
    kind: "real",
    classification: "studio",
    originalYear,
    revision: 1,
    mainArtist: { id: "artist-1", name: "Artist" },
  };
}

describe("artist release sorting", () => {
  const releases = [
    release("a", "Blue", 2001),
    release("b", "Alpha", 2024),
    release("c", "crimson", 1990),
    release("d", "Beta", 2024),
  ];

  it("defaults to newest first", () => {
    expect(DEFAULT_RELEASE_SORT_FIELD).toBe("year");
    expect(DEFAULT_RELEASE_SORT_DIRECTION).toBe("desc");
    expect(sortArtistReleases(releases).map((item) => item.id)).toEqual(["b", "d", "a", "c"]);
  });

  it("sorts release titles ascending and descending without changing case differences", () => {
    expect(sortArtistReleases(releases, "title", "asc").map((item) => item.title)).toEqual([
      "Alpha",
      "Beta",
      "Blue",
      "crimson",
    ]);
    expect(sortArtistReleases(releases, "title", "desc").map((item) => item.title)).toEqual([
      "crimson",
      "Blue",
      "Beta",
      "Alpha",
    ]);
  });

  it("sorts release years in both directions and keeps missing years last", () => {
    const withMissing = [...releases, { ...release("e", "No year", 2020), originalYear: Number.NaN }];
    expect(sortArtistReleases(withMissing, "year", "asc").map((item) => item.id)).toEqual([
      "c",
      "a",
      "b",
      "d",
      "e",
    ]);
    expect(sortArtistReleases(withMissing, "year", "desc").map((item) => item.id)).toEqual([
      "b",
      "d",
      "a",
      "c",
      "e",
    ]);
  });

  it("sorts releases by their first track title and falls back to the release title", () => {
    const withTracks = [
      { ...release("a", "One", 2001), tracks: [{ title: "Zebra" }, { title: "Apple" }] },
      { ...release("b", "Two", 2002), tracks: [{ displayTitle: "Mango", track: { title: "Original" } }] },
      release("c", "Aardvark", 2003),
    ];
    expect(embeddedReleaseTrackTitles(withTracks[0])).toEqual(["Zebra", "Apple"]);
    expect(releaseTrackTitle(withTracks[0])).toBe("Zebra");
    expect(sortArtistReleases(withTracks, "trackTitle", "asc").map((item) => item.id)).toEqual([
      "c",
      "b",
      "a",
    ]);
    expect(sortArtistReleases(withTracks, "trackTitle", "desc").map((item) => item.id)).toEqual([
      "a",
      "b",
      "c",
    ]);
  });

  it("uses fetched release detail track titles when the summary has none", () => {
    const titles = new Map([
      ["a", ["Yellow"]],
      ["b", ["Blue"]],
    ]);
    expect(
      sortArtistReleases(releases.slice(0, 3), "trackTitle", "asc", titles).map((item) => item.id),
    ).toEqual(["b", "c", "a"]);
  });

  it("does not mutate the input list", () => {
    const input = [...releases];
    const sorted = sortArtistReleases(input, "title", "asc");
    expect(sorted).not.toBe(input);
    expect(input.map((item) => item.id)).toEqual(["a", "b", "c", "d"]);
  });
});
