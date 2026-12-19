type TrackArtworkRef = {
  id: string;
  releaseId?: string | null;
};

export type ArtworkOwner = {
  kind: "release" | "track";
  id: string;
};

/**
 * The cover a track should show is the cover of its representative Release.
 *
 * Melodee registers cover art on the Release. The Track artwork route can fall
 * back to a different containing Release when the representative Release has no
 * cover, which displays an unrelated sleeve next to the track's Release title.
 */
export function trackArtwork(track: TrackArtworkRef): ArtworkOwner {
  return track.releaseId
    ? { kind: "release", id: track.releaseId }
    : { kind: "track", id: track.id };
}

type TrackArtistRef = {
  artistId?: string | null;
  artistName?: string | null;
  releaseArtistId?: string | null;
  releaseArtistName?: string | null;
};

export type DisplayArtist = {
  id: string | null;
  name: string | null;
};

/**
 * Playback surfaces name the main artist of the track's Release. Track rows
 * keep the performing credit, which can differ (for example on a compilation).
 */
export function trackArtist(track: TrackArtistRef): DisplayArtist {
  if (track.releaseArtistName) {
    return {
      id: track.releaseArtistId ?? null,
      name: track.releaseArtistName,
    };
  }
  return {
    id: track.artistId ?? null,
    name: track.artistName ?? null,
  };
}
