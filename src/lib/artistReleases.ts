import type { Release } from "./types";

export type ReleaseSortField = "title" | "year" | "trackTitle";
export type ReleaseSortDirection = "asc" | "desc";

export const DEFAULT_RELEASE_SORT_FIELD: ReleaseSortField = "year";
export const DEFAULT_RELEASE_SORT_DIRECTION: ReleaseSortDirection = "desc";

type EmbeddedTrack = {
  title?: string | null;
  displayTitle?: string | null;
  discNumber?: number | null;
  position?: number | null;
  track?: { title?: string | null } | null;
};

type ReleaseTrackData = {
  trackTitle?: string | null;
  trackTitles?: ReadonlyArray<string | null | undefined> | null;
  tracks?: ReadonlyArray<string | EmbeddedTrack | null | undefined> | null;
};

function cleanTitle(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  return text ? text : null;
}

function compareText(left: string, right: string): number {
  return left.localeCompare(right, undefined, { sensitivity: "base", numeric: true });
}

function orderedEmbeddedTracks(tracks: ReadonlyArray<string | EmbeddedTrack | null | undefined>) {
  return tracks
    .map((entry, index) => {
      if (typeof entry === "string") {
        return { title: cleanTitle(entry), discNumber: 0, position: index, index };
      }
      if (!entry) return null;
      const title = cleanTitle(entry.displayTitle) ?? cleanTitle(entry.track?.title) ?? cleanTitle(entry.title);
      return {
        title,
        discNumber: entry.discNumber ?? 0,
        position: entry.position ?? index,
        index,
      };
    })
    .filter((entry): entry is NonNullable<typeof entry> => Boolean(entry?.title))
    .sort(
      (left, right) =>
        left.discNumber - right.discNumber ||
        left.position - right.position ||
        left.index - right.index,
    )
    .map((entry) => entry.title as string);
}

/**
 * Track titles that arrived with a Release payload. The catalog summary
 * endpoint does not include tracks yet, but a Release detail (and additive
 * future fields) do, so the sort accepts either shape.
 */
export function embeddedReleaseTrackTitles(release: Release): string[] {
  const data = release as Release & ReleaseTrackData;
  if (Array.isArray(data.trackTitles)) {
    const titles = data.trackTitles.map(cleanTitle).filter((title): title is string => Boolean(title));
    if (titles.length > 0) return titles;
  }
  const single = cleanTitle(data.trackTitle);
  if (single) return [single];
  if (Array.isArray(data.tracks)) return orderedEmbeddedTracks(data.tracks);
  return [];
}

/** The release's "track title" sort value: its first track, or its own title. */
export function releaseTrackTitle(
  release: Release,
  trackTitlesByRelease?: ReadonlyMap<string, readonly string[]>,
): string {
  const embedded = embeddedReleaseTrackTitles(release);
  if (embedded.length > 0) return embedded[0];
  const supplied = trackTitlesByRelease?.get(release.id);
  for (const title of supplied ?? []) {
    const cleaned = cleanTitle(title);
    if (cleaned) return cleaned;
  }
  return release.title;
}

function releaseYear(release: Release): number | null {
  const year = Number(release.originalYear);
  return Number.isFinite(year) ? year : null;
}

/**
 * Sort artist releases without mutating the source list.
 *
 * The default (year, descending) puts the newest release first. Missing years
 * stay at the end in either direction; ties fall back to release title and id
 * so the order is deterministic.
 */
export function sortArtistReleases<T extends Release>(
  releases: readonly T[],
  field: ReleaseSortField = DEFAULT_RELEASE_SORT_FIELD,
  direction: ReleaseSortDirection = DEFAULT_RELEASE_SORT_DIRECTION,
  trackTitlesByRelease?: ReadonlyMap<string, readonly string[]>,
): T[] {
  const factor = direction === "asc" ? 1 : -1;
  return [...releases].sort((left, right) => {
    let comparison = 0;
    if (field === "year") {
      const leftYear = releaseYear(left);
      const rightYear = releaseYear(right);
      if (leftYear === null || rightYear === null) {
        if (leftYear !== rightYear) return leftYear === null ? 1 : -1;
      } else {
        comparison = leftYear - rightYear;
      }
    } else if (field === "trackTitle") {
      comparison = compareText(
        releaseTrackTitle(left, trackTitlesByRelease),
        releaseTrackTitle(right, trackTitlesByRelease),
      );
    } else {
      comparison = compareText(left.title, right.title);
    }

    if (comparison !== 0) return comparison * factor;
    const titleComparison = compareText(left.title, right.title);
    if (titleComparison !== 0) return titleComparison;
    return left.id.localeCompare(right.id);
  });
}
