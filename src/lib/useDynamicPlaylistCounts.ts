import { useQueries } from "@tanstack/react-query";
import { useMemo } from "react";
import { playlistApi } from "./api";
import type { Playlist, PlaylistCount } from "./types";

export type PlaylistCountQuery = {
  data?: PlaylistCount;
  isLoading: boolean;
  isError: boolean;
};

/**
 * Load counts for active dynamic playlists. A list that opts into dynamic
 * counts supplies the bounded count directly. Older servers and entries the
 * list cannot count fall back to a bounded evaluation; those counts are cached
 * and serialized by playlistApi to avoid exhausting evaluation session limits.
 */
export function useDynamicPlaylistCounts(playlists: Playlist[]): Map<string, PlaylistCountQuery> {
  const dynamic = useMemo(() => playlists.filter((playlist) => playlist.kind === "dynamic"), [playlists]);
  const uncounted = useMemo(
    () => dynamic.filter((playlist) => typeof playlist.resultCount !== "number"),
    [dynamic],
  );
  const queries = useQueries({
    queries: uncounted.map((playlist) => ({
      queryKey: ["playlist-count", playlist.id, playlist.revision],
      queryFn: () => playlistApi.count(playlist.id, playlist.revision),
      staleTime: 5 * 60_000,
      refetchOnWindowFocus: false,
      retry: false,
    })),
  });
  const results = new Map<string, PlaylistCountQuery>();
  for (const playlist of dynamic) {
    if (typeof playlist.resultCount === "number") {
      results.set(playlist.id, {
        data: {
          count: playlist.resultCount,
          hasMoreMatches: playlist.hasMoreMatches ?? false,
          capped: playlist.hasMoreMatches ?? false,
          legacy: false,
        },
        isLoading: false,
        isError: false,
      });
    }
  }
  uncounted.forEach((playlist, index) => {
    results.set(playlist.id, queries[index]);
  });
  return results;
}
