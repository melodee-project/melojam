import { describe, expect, it } from "vitest";
import {
  formatMqlError,
  formatPlaylistCount,
  formatResultOrder,
  insertAtSelection,
  mqlLineColumn,
} from "./dynamicPlaylists";
import type { PlaylistCount } from "./types";

function bytes(text: string): number {
  return new TextEncoder().encode(text).length;
}

describe("dynamic playlist helpers", () => {
  it("formats counts without presenting a cap as extra items", () => {
    const base: PlaylistCount = { count: 1, hasMoreMatches: false, legacy: false };
    expect(formatPlaylistCount(base)).toBe("1 song");
    expect(formatPlaylistCount({ ...base, count: 25, maxTracks: 25, hasMoreMatches: true })).toBe("25 songs");
    expect(formatPlaylistCount({ ...base, count: 0 })).toBe("0 songs");
    expect(formatPlaylistCount({ count: 1000, hasMoreMatches: true, legacy: true, capped: true })).toBe(
      "1000+ songs",
    );
  });

  it("labels result policies", () => {
    expect(formatResultOrder("random")).toBe("Shuffle (stable per evaluation)");
    expect(formatResultOrder("rating_desc")).toBe("Highest rated");
  });

  it("converts UTF-8 byte offsets into editor locations", () => {
    const firstLine = "artist.name = 'Björk' and ";
    const query = `${firstLine}genre.name = 'Café'\nand track.title contains '💿'`;
    expect(mqlLineColumn(query, bytes(firstLine))).toEqual({ line: 1, column: firstLine.length + 1 });
    expect(mqlLineColumn(query, bytes(`${firstLine}genre.name = 'Café'\n`))).toEqual({ line: 2, column: 1 });
    const secondLine = "and track.title contains '💿'";
    expect(mqlLineColumn(query, bytes(`${firstLine}genre.name = 'Café'\n${secondLine}`))).toEqual({
      line: 2,
      column: secondLine.length + 1,
    });
  });

  it("inserts a field at the caret and reports the new caret position", () => {
    const prefix = "artist.name = 'A' and ";
    expect(insertAtSelection(prefix, prefix.length, prefix.length, "genre.name")).toEqual({
      value: "artist.name = 'A' and genre.name",
      caret: prefix.length + "genre.name".length,
    });
    expect(insertAtSelection("track.title", 0, 11, "artist.name")).toEqual({
      value: "artist.name",
      caret: 11,
    });
  });

  it("adds a readable location to validation errors", () => {
    const query = "artist.name = 'Björk'\nand genre.name = 'Café'";
    const error = { code: "type_mismatch", message: "expected an int", start: 39, end: 40 };
    expect(formatMqlError(query, error)).toMatch(/expected an int \(line 2, column \d+\)/);
  });
});
