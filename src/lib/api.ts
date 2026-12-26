import { invoke } from "@tauri-apps/api/core";
import type {
  AccountAvatar,
  Artist,
  ArtistDetail,
  DevicePollResult,
  DevicePrompt,
  DynamicPlaylistCreated,
  DynamicPlaylistDefinition,
  DynamicPlaylistPage,
  DynamicPlaylistPreviewRequest,
  DynamicPlaylistRevision,
  FeedbackKind,
  ListenerState,
  ListeningStats,
  MqlRegistry,
  MqlValidation,
  NotificationSettings,
  Page,
  PlayerQueue,
  PlayerSnapshot,
  Playlist,
  PlaylistCount,
  PlaylistDetail,
  PlaylistEntry,
  PlaylistEvaluationPage,
  PlaylistSnapshot,
  Principal,
  ProfileSettings,
  ProfileSettingsUpdate,
  QueueTrack,
  RecentTrack,
  Release,
  ReleaseDetail,
  RepeatMode,
  SearchResults,
  ServerCapabilities,
  ServerConfig,
  ServerProbe,
  SessionInfo,
  Track,
} from "./types";

export class ApiError extends Error {
  status: number;
  code: string;

  constructor(message: string, status = 0, code = "error") {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

export const SESSION_EXPIRED_EVENT = "melojam:session-expired";

export function errorMessage(error: unknown): string {
  if (typeof error === "string") return error;
  if (error instanceof Error) return error.message;
  if (error && typeof error === "object" && "message" in error) {
    return String((error as { message: unknown }).message);
  }
  return "Something went wrong.";
}

type ApiEnvelope = { status: number; data: unknown };

function unwrapEnvelope<T>(envelope: ApiEnvelope): T {
  if (envelope.status === 401) {
    window.dispatchEvent(new CustomEvent(SESSION_EXPIRED_EVENT));
  }
  if (envelope.status >= 400) {
    const data = envelope.data as { error?: { code?: string; message?: string } } | null;
    const code = data?.error?.code ?? "request_failed";
    const message = data?.error?.message ?? `The server returned HTTP ${envelope.status}.`;
    throw new ApiError(message, envelope.status, code);
  }
  return envelope.data as T;
}

async function request<T>(method: string, path: string, body?: unknown, idempotencyKey?: string): Promise<T> {
  const envelope = await invoke<ApiEnvelope>("api_request", {
    method,
    path,
    body: body === undefined ? null : body,
    idempotencyKey: idempotencyKey ?? null,
  });
  return unwrapEnvelope<T>(envelope);
}

const segment = (value: string) => encodeURIComponent(value).replaceAll(".", "%2E");

function query(params: Record<string, string | number | boolean | null | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== "") {
      search.set(key, String(value));
    }
  }
  const text = search.toString();
  return text ? `?${text}` : "";
}

export const api = {
  get: <T>(path: string) => request<T>("GET", path),
  post: <T>(path: string, body: unknown, idempotencyKey?: string) =>
    request<T>("POST", path, body, idempotencyKey),
  put: <T>(path: string, body?: unknown, idempotencyKey?: string) =>
    request<T>("PUT", path, body, idempotencyKey),
  patch: <T>(path: string, body?: unknown) => request<T>("PATCH", path, body),
  delete: <T>(path: string, idempotencyKey?: string) => request<T>("DELETE", path, undefined, idempotencyKey),
};

export const playerCommands = {
  state: () => invoke<PlayerSnapshot>("player_state"),
  queue: () => invoke<PlayerQueue>("player_queue"),
  playTracks: (tracks: QueueTrack[], startIndex = 0, shuffle = false) =>
    invoke<PlayerSnapshot>("player_play_tracks", {
      request: { tracks, startIndex, ...(shuffle ? { shuffle: true } : {}) },
    }),
  enqueue: (tracks: QueueTrack[], mode: "next" | "end") =>
    invoke<PlayerSnapshot>("player_enqueue", { request: { tracks, mode } }),
  removeEntry: (occurrenceId: string) => invoke<PlayerSnapshot>("player_remove_entry", { occurrenceId }),
  moveEntry: (occurrenceId: string, offset: number) =>
    invoke<PlayerSnapshot>("player_move_entry", { occurrenceId, offset }),
  clear: () => invoke<PlayerSnapshot>("player_clear_queue"),
  playIndex: (index: number) => invoke<PlayerSnapshot>("player_play_index", { index }),
  next: () => invoke<PlayerSnapshot>("player_next"),
  previous: () => invoke<PlayerSnapshot>("player_previous"),
  toggle: () => invoke<PlayerSnapshot>("player_toggle"),
  pause: () => invoke<PlayerSnapshot>("player_pause"),
  resume: () => invoke<PlayerSnapshot>("player_resume"),
  seek: (positionMs: number) => invoke<PlayerSnapshot>("player_seek", { positionMs }),
  setVolume: (volume: number) => invoke<PlayerSnapshot>("player_set_volume", { volume }),
  setShuffle: (shuffle: boolean) => invoke<PlayerSnapshot>("player_set_shuffle", { shuffle }),
  setRepeat: (repeatMode: RepeatMode) => invoke<PlayerSnapshot>("player_set_repeat", { repeatMode }),
  setAutoplay: (enabled: boolean) => invoke<PlayerSnapshot>("player_set_autoplay", { enabled }),
  showMiniPlayer: () => invoke<void>("show_mini_player"),
};

export const auth = {
  probeServer: (config: ServerConfig) => invoke<ServerProbe>("probe_server", { config }),
  begin: (config: ServerConfig) => invoke<DevicePrompt>("auth_begin", { config }),
  poll: () => invoke<DevicePollResult>("auth_poll"),
  cancel: () => invoke<void>("auth_cancel"),
  restore: () => invoke<SessionInfo | null>("auth_restore"),
  logout: () => invoke<void>("auth_logout"),
  sessionInfo: () => invoke<SessionInfo | null>("session_info"),
  lastConfig: () => invoke<ServerConfig | null>("last_server_config"),
  openExternal: (url: string) => invoke<void>("open_external", { url }),
};

export const appInfo = {
  decentDbVersion: () => invoke<string>("decentdb_version"),
};

export const media = {
  artworkDataUrl: (kind: "artist" | "release" | "track" | "playlist", id: string, size = 256) =>
    invoke<string>("artwork_data_url", { kind, id, size }),
  avatarDataUrl: (revision: number | null, size = 128) =>
    invoke<string>("avatar_data_url", { revision, size }),
  clearImageCache: () => invoke<void>("clear_image_cache"),
};

export const profileApi = {
  settings: () => api.get<ProfileSettings>("/api/v1/profile/settings"),
  updateSettings: (patch: ProfileSettingsUpdate) =>
    api.patch<ProfileSettings>("/api/v1/profile/settings", patch),
  uploadAvatar: async (bytesBase64: string, mediaType: string) =>
    unwrapEnvelope<AccountAvatar>(
      await invoke<ApiEnvelope>("profile_upload_avatar", {
        bytesBase64,
        mediaType,
      }),
    ),
  deleteAvatar: async () => unwrapEnvelope<null>(await invoke<ApiEnvelope>("profile_delete_avatar")),
};

export const notificationApi = {
  settings: () => invoke<NotificationSettings>("notification_settings_get"),
  updateSettings: (settings: NotificationSettings) =>
    invoke<NotificationSettings>("notification_settings_set", { settings }),
  sendTest: (track?: QueueTrack | null) => invoke<void>("notification_send_test", { track: track ?? null }),
};

export type CatalogDirection = "asc" | "desc";
export type ArtistSort = "artist" | "created";
export type ReleaseSort = "mainArtist" | "release" | "originalYear" | "created" | "updated";

export const catalogApi = {
  artists: (cursor?: string | null, limit = 48, sort?: ArtistSort, direction?: CatalogDirection) =>
    api.get<Page<Artist>>(`/api/v1/artists${query({ limit, cursor, sort, direction })}`),
  releases: (cursor?: string | null, limit = 48, sort?: ReleaseSort, direction?: CatalogDirection) =>
    api.get<Page<Release>>(`/api/v1/releases${query({ limit, cursor, sort, direction })}`),
  tracks: (params: {
    cursor?: string | null;
    limit?: number;
    q?: string;
    artist?: string;
    release?: string;
    genre?: string;
    sort?: "title" | "artist" | "release" | "year";
    direction?: "asc" | "desc";
  }) => api.get<Page<Track>>(`/api/v1/tracks${query(params)}`),
  artist: (id: string, params: { cursor?: string | null; limit?: number } = {}) =>
    api.get<ArtistDetail>(`/api/v1/artists/${segment(id)}${query(params)}`),
  release: (id: string) => api.get<ReleaseDetail>(`/api/v1/releases/${segment(id)}`),
  track: (id: string) => api.get<Track & { preferredAsset?: unknown }>(`/api/v1/tracks/${segment(id)}`),
  search: (
    q: string,
    cursor?: string | null,
    type: "all" | "artists" | "releases" | "tracks" = "all",
    limit = 50,
  ) => api.get<SearchResults>(`/api/v1/search${query({ q, type, cursor, limit })}`),
  randomTracks: (limit = 24) => api.get<Page<Track>>(`/api/v1/tracks/random${query({ limit })}`),
  favoritesTracks: (cursor?: string | null, limit = 100) =>
    api.get<Page<Track>>(`/api/v1/favorites${query({ cursor, limit })}`),
  favoritesArtists: (cursor?: string | null, limit = 100) =>
    api.get<Page<Artist>>(`/api/v1/favorites/artists${query({ cursor, limit })}`),
  favoritesReleases: (cursor?: string | null, limit = 100) =>
    api.get<Page<Release>>(`/api/v1/favorites/releases${query({ cursor, limit })}`),
  recentTracks: (limit = 12) =>
    api.get<{ items: RecentTrack[] }>(`/api/v1/history/recent${query({ limit })}`),
  principal: () => api.get<Principal>("/api/v1/auth/principal"),
  listeningStats: (fromMillis: number, toMillis: number, timezone: string, limit = 10) =>
    api.get<ListeningStats>(`/api/v1/stats/listening${query({ fromMillis, toMillis, timezone, limit })}`),
  genres: () => api.get<{ items?: Array<{ name: string }> }>("/api/v1/genres"),
  capabilities: () => api.get<ServerCapabilities>("/api/v1/capabilities"),
};

export function newIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `melojam-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

// Evaluation starts are serialized for count lookups. The API allows only a
// small number of live evaluation sessions per account, and a count request is
// deliberately short-lived (create, read the count, cancel).
let evaluationCountQueue: Promise<void> = Promise.resolve();

function inEvaluationCountSlot<T>(task: () => Promise<T>): Promise<T> {
  const run = evaluationCountQueue.then(task, task);
  evaluationCountQueue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

const LEGACY_EVALUATION_PAGE_SIZE = 100;
const LEGACY_EVALUATION_MAX_PAGES = 10;

async function loadLegacyDynamicEvaluation(
  id: string,
): Promise<{ items: Track[]; hasMoreMatches: boolean; capped: boolean }> {
  const items: Track[] = [];
  let cursor: string | null | undefined;
  for (let page = 0; page < LEGACY_EVALUATION_MAX_PAGES; page += 1) {
    const detail = await api.get<PlaylistDetail>(
      `/api/v1/playlists/${segment(id)}${query({ limit: LEGACY_EVALUATION_PAGE_SIZE, cursor })}`,
    );
    items.push(...(detail.evaluated?.items ?? []));
    cursor = detail.evaluated?.nextCursor;
    if (!cursor) {
      return { items, hasMoreMatches: false, capped: false };
    }
  }
  return { items, hasMoreMatches: true, capped: true };
}

async function legacyDynamicCount(id: string): Promise<PlaylistCount> {
  const result = await loadLegacyDynamicEvaluation(id);
  return {
    count: result.items.length,
    hasMoreMatches: result.hasMoreMatches,
    legacy: true,
    capped: result.capped,
  };
}

async function cancelDynamicEvaluation(evaluationId: string): Promise<void> {
  try {
    await api.delete(`/api/v1/playlist-evaluations/${segment(evaluationId)}`);
  } catch {
    // The session may already have expired or been cleaned up.
  }
}

async function loadAllDynamicEvaluation(
  first: PlaylistEvaluationPage,
  pageSize: number,
): Promise<PlaylistEvaluationPage> {
  const items = [...first.items];
  let cursor = first.nextCursor;
  while (cursor) {
    const page = await api.get<PlaylistEvaluationPage>(
      `/api/v1/playlist-evaluations/${segment(first.evaluationId)}${query({ pageSize, cursor })}`,
    );
    items.push(...page.items);
    cursor = page.nextCursor;
  }
  return { ...first, items, nextCursor: null };
}

export const playlistApi = {
  list: (cursor?: string | null, limit = 100, includeDynamicCounts = false) =>
    api.get<{ items: Playlist[]; nextCursor?: string | null }>(
      `/api/v1/playlists${query({
        cursor,
        limit,
        includeDynamicCounts: includeDynamicCounts || undefined,
      })}`,
    ),
  async all(includeDynamicCounts = false): Promise<Playlist[]> {
    const playlists: Playlist[] = [];
    let cursor: string | null | undefined;
    for (let page = 0; page < 20; page += 1) {
      const result = await this.list(cursor, 100, includeDynamicCounts);
      playlists.push(...result.items);
      if (!result.nextCursor) break;
      cursor = result.nextCursor;
    }
    return playlists;
  },
  async allOwned(includeDynamicCounts = false): Promise<Playlist[]> {
    return (await this.all(includeDynamicCounts)).filter((playlist) => playlist.owned);
  },
  detail: (id: string, params: { limit?: number; cursor?: string | null } = {}) =>
    api.get<PlaylistDetail>(`/api/v1/playlists/${segment(id)}${query(params)}`),
  create: (body: {
    title: string;
    description?: string;
    visibility?: "private" | "public";
    kind?: "static";
  }) => api.post<Playlist>("/api/v1/playlists", { ...body, kind: body.kind ?? "static" }),
  update: (
    id: string,
    body: {
      revision: number;
      title?: string;
      description?: string | null;
      visibility?: "private" | "public";
      mqlQuery?: string;
      resultPolicy?: { order: string; maxTracks: number } | null;
    },
  ) => api.put<Playlist>(`/api/v1/playlists/${segment(id)}`, body),
  remove: (id: string, revision: number) =>
    api.delete<null>(`/api/v1/playlists/${segment(id)}${query({ revision })}`),
  addEntry: (id: string, revision: number, trackId: string, position?: number) =>
    api.post<{ revision: number; entryId: string }>(`/api/v1/playlists/${segment(id)}/entries`, {
      revision,
      trackId,
      ...(position ? { position } : {}),
    }),
  removeEntry: (id: string, entryId: string, revision: number) =>
    api.delete<{ revision: number }>(
      `/api/v1/playlists/${segment(id)}/entries/${segment(entryId)}${query({ revision })}`,
    ),
  reorder: (id: string, revision: number, entryIds: string[]) =>
    api.put<{ revision: number }>(`/api/v1/playlists/${segment(id)}/order`, { revision, entryIds }),
  metadata: (id: string) => api.get<DynamicPlaylistDefinition>(`/api/v1/playlists/${segment(id)}/metadata`),
  definitions: (params: {
    view: "mine" | "shared";
    state?: "active" | "inactive" | "all";
    limit?: number;
    cursor?: string | null;
  }) =>
    api.get<DynamicPlaylistPage>(
      `/api/v1/playlists/definitions${query({ ...params, limit: params.limit ?? 100 })}`,
    ),
  async allDefinitions(params: {
    view: "mine" | "shared";
    state?: "active" | "inactive" | "all";
  }): Promise<DynamicPlaylistDefinition[]> {
    const items: DynamicPlaylistDefinition[] = [];
    let cursor: string | null | undefined;
    for (let page = 0; page < 20; page += 1) {
      const result = await this.definitions({ ...params, cursor, limit: 100 });
      items.push(...result.items);
      if (!result.nextCursor) break;
      cursor = result.nextCursor;
    }
    return items;
  },
  createDynamic: (
    body: {
      title: string;
      description?: string | null;
      visibility?: "private" | "public";
      isActive?: boolean;
      mqlVersion?: "mql/1";
      mqlQuery: string;
      resultPolicy: { order: string; maxTracks: number };
    },
    idempotencyKey = newIdempotencyKey(),
  ) => api.post<DynamicPlaylistCreated>("/api/v1/playlists/definitions", body, idempotencyKey),
  setActive: (id: string, revision: number, isActive: boolean) =>
    api.put<DynamicPlaylistRevision>(`/api/v1/playlists/${segment(id)}/active`, {
      revision,
      isActive,
    }),
  mqlFields: () => api.get<MqlRegistry>("/api/v1/mql/fields"),
  validateMql: (queryText: string) => api.post<MqlValidation>("/api/v1/mql/validate", { query: queryText }),
  createEvaluation: (
    id: string,
    body: { revision: number; mode?: "explicit" | "automatic"; pageSize?: number },
    idempotencyKey = newIdempotencyKey(),
  ) => api.post<PlaylistEvaluationPage>(`/api/v1/playlists/${segment(id)}/evaluations`, body, idempotencyKey),
  async evaluateAll(id: string, revision: number, pageSize = 100) {
    const first = await this.createEvaluation(id, { revision, mode: "explicit", pageSize });
    try {
      try {
        const snapshot = await api.get<PlaylistSnapshot>(
          `/api/v1/playlist-evaluations/${segment(first.evaluationId)}/snapshot`,
        );
        const items = snapshot.entries.map((entry) => ({
          occurrenceId: entry.occurrenceId,
          ordinal: entry.ordinal,
          trackId: entry.track.id,
          title: entry.track.capturedTitle,
          durationMillis: entry.track.capturedDurationMillis ?? null,
          available: entry.available,
          artistName: entry.track.artist ?? null,
          releaseTitle: entry.track.release ?? null,
          releaseYear: entry.track.releaseYear ?? null,
        }));
        return { ...first, items, nextCursor: null };
      } catch {
        // Reading the ordered evaluation pages remains a complete fallback when
        // snapshot export is unavailable for a definition.
        return await loadAllDynamicEvaluation(first, pageSize);
      }
    } finally {
      await cancelDynamicEvaluation(first.evaluationId);
    }
  },
  async legacyEvaluate(id: string) {
    return loadLegacyDynamicEvaluation(id);
  },
  async previewDynamic(body: DynamicPlaylistPreviewRequest) {
    const first = await api.post<PlaylistEvaluationPage>("/api/v1/playlists/preview", body);
    await cancelDynamicEvaluation(first.evaluationId);
    return first;
  },
  count: (id: string, revision: number) =>
    inEvaluationCountSlot(async () => {
      let session: PlaylistEvaluationPage | null = null;
      try {
        session = await api.post<PlaylistEvaluationPage>(
          `/api/v1/playlists/${segment(id)}/evaluations`,
          { revision, mode: "explicit", pageSize: 1 },
          newIdempotencyKey(),
        );
        return {
          count: session.resultCount,
          hasMoreMatches: session.hasMoreMatches,
          maxTracks: session.appliedPolicy.maxTracks,
          legacy: false,
        };
      } catch (error) {
        if (error instanceof ApiError && error.code === "result_policy_required") {
          return await legacyDynamicCount(id);
        }
        throw error;
      } finally {
        if (session) await cancelDynamicEvaluation(session.evaluationId);
      }
    }),
  importEntries: (body: {
    mode: "create" | "append" | "replace";
    idempotencyKey: string;
    playlistId?: string;
    revision?: number;
    playlist?: { title: string; kind: "static"; visibility?: "private" | "public"; description?: string };
    entries: Array<{ trackId: string }>;
  }) => api.post<Record<string, unknown>>("/api/v1/playlists/import", body),
};

export async function setFavorite(kind: FeedbackKind, id: string, value: boolean) {
  const path = `/api/v1/${segment(kind)}s/${segment(id)}/favorite`;
  return value ? api.put(path, {}) : api.delete(path);
}

export async function getListenerState(kind: FeedbackKind, id: string) {
  return api.get<ListenerState>(`/api/v1/${segment(kind)}s/${segment(id)}/listener-state`);
}

export async function setDislike(kind: FeedbackKind, id: string, value: boolean) {
  const path = `/api/v1/${segment(kind)}s/${segment(id)}/dislike`;
  return value ? api.put<null>(path) : api.delete<null>(path);
}

export async function setRating(kind: FeedbackKind, id: string, rating: number | null) {
  const path = `/api/v1/${segment(kind)}s/${segment(id)}/rating`;
  return rating === null ? api.delete<null>(path) : api.put<null>(path, { rating });
}

export function trackToQueue(track: Track): QueueTrack {
  return {
    id: track.id,
    title: track.title,
    artistId: track.artistId ?? null,
    artistName: track.artistName ?? null,
    releaseId: track.releaseId ?? null,
    releaseTitle: track.releaseTitle ?? null,
    releaseYear: track.releaseYear ?? null,
    durationMs: track.durationMs ?? null,
    available: true,
  };
}

export function playlistEntryToQueue(entry: PlaylistEntry): QueueTrack {
  return {
    id: entry.trackId,
    title: entry.title,
    artistId: entry.artistId ?? null,
    artistName: entry.artistName ?? null,
    releaseId: entry.releaseId ?? null,
    releaseTitle: entry.releaseTitle ?? null,
    releaseYear: entry.releaseYear ?? null,
    durationMs: null,
    available: entry.available,
  };
}
