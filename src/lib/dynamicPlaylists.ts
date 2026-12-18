import type {
  DynamicPlaylistOrder,
  DynamicPlaylistResultPolicy,
  MqlField,
  MqlValidationError,
  PlaylistCount,
} from "./types";

export const DEFAULT_RESULT_POLICY: DynamicPlaylistResultPolicy = {
  order: "random",
  maxTracks: 100,
};

export const RESULT_ORDERS: Array<{
  value: DynamicPlaylistOrder;
  label: string;
}> = [
  { value: "title_asc", label: "Title A–Z" },
  { value: "title_desc", label: "Title Z–A" },
  { value: "random", label: "Shuffle (stable per evaluation)" },
  { value: "play_count_desc", label: "Most played" },
  { value: "last_played_desc", label: "Recently played" },
  { value: "rating_desc", label: "Highest rated" },
];

export const RESULT_ORDER_LABELS: Record<DynamicPlaylistOrder, string> = Object.fromEntries(
  RESULT_ORDERS.map((order) => [order.value, order.label]),
) as Record<DynamicPlaylistOrder, string>;

export type SmartPlaylistTemplate = {
  id: string;
  label: string;
  description: string;
  mqlQuery: string;
  order: DynamicPlaylistOrder;
  maxTracks: number;
};

export const SMART_PLAYLIST_TEMPLATES: SmartPlaylistTemplate[] = [
  {
    id: "favorites",
    label: "My favorite tracks",
    description: "Tracks you have favorited (starred).",
    mqlQuery: "preference.favorite = true",
    order: "random",
    maxTracks: 100,
  },
  {
    id: "rated",
    label: "My rated tracks",
    description: "Tracks you have rated.",
    mqlQuery: "preference.rating > 0",
    order: "random",
    maxTracks: 100,
  },
  {
    id: "community",
    label: "Community rated",
    description: "Tracks participating listeners have rated.",
    mqlQuery: "community.has_rating = true",
    order: "random",
    maxTracks: 100,
  },
  {
    id: "top-played",
    label: "My top played tracks",
    description: "Tracks you have played, most played first.",
    mqlQuery: "history.play_count > 0",
    order: "play_count_desc",
    maxTracks: 100,
  },
];

export const MQL_SCOPE_LABELS: Record<NonNullable<MqlField["scope"]>, string> = {
  catalog: "Catalog",
  current_listener: "Your listening",
  community: "Community",
};

export function formatResultOrder(order: DynamicPlaylistOrder): string {
  return RESULT_ORDER_LABELS[order] ?? order;
}

export function pluralizeSongs(count: number): string {
  return `${count} ${count === 1 ? "song" : "songs"}`;
}

export function formatPlaylistCount(count: PlaylistCount): string {
  return `${count.capped ? `${count.count}+` : count.count} ${count.count === 1 ? "song" : "songs"}`;
}

/** Convert the server's UTF-8 byte offsets to a human-readable line and column. */
export function mqlLineColumn(query: string, byteOffset: number): { line: number; column: number } {
  const encoder = new TextEncoder();
  const bytes = encoder.encode(query);
  const prefix = new TextDecoder().decode(bytes.slice(0, Math.max(0, Math.min(byteOffset, bytes.length))));
  const lines = prefix.split("\n");
  return { line: lines.length, column: (lines[lines.length - 1]?.length ?? 0) + 1 };
}

export function formatMqlError(query: string, error: MqlValidationError): string {
  const { line, column } = mqlLineColumn(query, error.start);
  return `${error.message} (line ${line}, column ${column})`;
}

export function insertAtSelection(
  value: string,
  selectionStart: number,
  selectionEnd: number,
  insertion: string,
): { value: string; caret: number } {
  const start = Math.max(0, Math.min(selectionStart, value.length));
  const end = Math.max(start, Math.min(selectionEnd, value.length));
  return {
    value: `${value.slice(0, start)}${insertion}${value.slice(end)}`,
    caret: start + insertion.length,
  };
}
