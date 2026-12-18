import type { QueryClient } from "@tanstack/react-query";
import type { FeedbackKind } from "./types";

/**
 * Feedback can affect a listener-state query, the favorites shelves and every
 * list that renders a heart. Keep invalidation to those families so unrelated
 * caches (principal, playlists, history) are not refetched for every click.
 */
export function invalidateFeedbackQueries(
  queryClient: QueryClient,
  kind: FeedbackKind,
  id: string,
): void {
  const keys: Array<readonly unknown[]> = [
    ["listener-state", kind, id],
    ["favorites"],
    ["home"],
    ["library"],
    ["search"],
    ["playlist-count"],
    ["release"],
    ["artist"],
    [kind, id],
  ];
  for (const queryKey of keys) {
    void queryClient.invalidateQueries({ queryKey });
  }
}
