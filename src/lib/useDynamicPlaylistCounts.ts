import { useMemo } from "react";
import { useQueries, type UseQueryResult } from "@tanstack/react-query";
import { playlistApi } from "./api";
import type { Playlist, PlaylistCount } from "./types";

export type PlaylistCountQuery = UseQueryResult<PlaylistCount, Error>;

/**
 * Load counts for active dynamic playlists. The legacy list endpoint exposes
 * only stored entryCount, which is always zero for a definition. A bounded
 * evaluation is the source of the real item count; counts are cached and
 * serialized by playlistApi to avoid exhausting evaluation session limits.
 */
export function useDynamicPlaylistCounts(playlists: Playlist[]): Map<string, PlaylistCountQuery> {
  const dynamic = useMemo(
    () => playlists.filter((playlist) => playlist.kind === "dynamic"),
    [playlists],
  );
  const queries = useQueries({
    queries: dynamic.map((playlist) => ({
      queryKey: ["playlist-count", playlist.id, playlist.revision],
      queryFn: () => playlistApi.count(playlist.id, playlist.revision),
      staleTime: 5 * 60_000,
      refetchOnWindowFocus: false,
      retry: false,
    })),
  });
  const results = new Map<string, PlaylistCountQuery>();
  dynamic.forEach((playlist, index) => results.set(playlist.id, queries[index]));
  return results;
}
