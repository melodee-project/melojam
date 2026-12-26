export type Track = {
  id: string;
  title: string;
  durationMs?: number | null;
  favorite: boolean;
  artistId?: string | null;
  artistName?: string | null;
  releaseId?: string | null;
  releaseTitle?: string | null;
  releaseYear?: number | null;
};

export type Artist = {
  id: string;
  name: string;
  /** Epoch milliseconds when the Artist record was added to the catalog. */
  createdAtMillis?: number;
  /** Epoch milliseconds when the Artist record was last updated. */
  updatedAtMillis?: number;
};

export type Release = {
  id: string;
  title: string;
  kind: string;
  classification: string;
  originalYear: number;
  revision: number;
  mainArtist: Artist;
  /** Epoch milliseconds when the Release record was added to the catalog. */
  createdAtMillis?: number;
  /** Epoch milliseconds when the Release record was last updated. */
  updatedAtMillis?: number;
  /** Whether a current primary artwork exists for this release. */
  hasPrimaryArtwork?: boolean;
};

export type Page<T> = {
  items: T[];
  nextCursor?: string | null;
};

export type SearchCursors = {
  artists?: string | null;
  releases?: string | null;
  tracks?: string | null;
};

export type SearchCounts = {
  artists: number;
  releases: number;
  tracks: number;
};

export type SearchResults = {
  artists: Artist[];
  releases: Release[];
  tracks: Track[];
  nextCursors: SearchCursors;
  counts?: SearchCounts;
};

export type ReleaseAlias = {
  id: string;
  name: string;
  scope: string;
};

export type TrackMembershipRef = {
  id: string;
  title: string;
  discNumber?: number;
  position?: number;
};

export type ReleaseDetail = Release & {
  tracks: Array<{
    id: string;
    discNumber: number;
    position: number;
    isAddition: boolean;
    displayTitle?: string;
    track: { id: string; title: string };
  }>;
  trackCount: number;
  runtimeMs?: number | null;
  runtimeKnownTrackCount?: number;
  aliases?: ReleaseAlias[];
  listenerState?: ListenerState;
};

export type ArtistDetail = Artist & {
  kind: string;
  sortName?: string | null;
  revision: number;
  aliases: Array<{ name: string; scope: string }>;
  releases: Page<Release>;
  releaseCount: number;
  trackCreditCount: number;
  listenerState?: ListenerState;
};

export type ListenerState = {
  favorite?: boolean;
  rating?: number | null;
  pinned?: boolean;
  disliked?: boolean;
};

export type FeedbackKind = "track" | "artist" | "release";

export type PlaylistKind = "static" | "dynamic" | "concert";

export type Playlist = {
  id: string;
  ownerId: string;
  title: string;
  description?: string | null;
  kind: PlaylistKind;
  visibility: "private" | "public";
  revision: number;
  entryCount: number;
  updatedAtMillis: number;
  owned: boolean;
  artworkUrl?: string | null;
  mqlQuery?: string | null;
  resultCount?: number;
  hasMoreMatches?: boolean;
};

export type PlaylistEntry = {
  id: string;
  trackId: string;
  title: string;
  position: number;
  section?: string | null;
  note?: string | null;
  available: boolean;
  artistId?: string | null;
  artistName?: string | null;
  releaseId?: string | null;
  releaseTitle?: string | null;
  releaseYear?: number | null;
};

export type LegacyPlaylistEvaluation = {
  items: Track[];
  nextCursor?: string | null;
};

export type PlaylistDetail = Playlist & {
  entries: PlaylistEntry[];
  evaluated?: LegacyPlaylistEvaluation | null;
};

export type DynamicPlaylistOrder =
  "title_asc" | "title_desc" | "random" | "play_count_desc" | "last_played_desc" | "rating_desc";

export type DynamicPlaylistResultPolicy = {
  order: DynamicPlaylistOrder;
  maxTracks: number;
};

export type DynamicPlaylistPermissions = {
  canEdit: boolean;
  canDelete: boolean;
  canActivate: boolean;
  canEvaluate: boolean;
  canPreviewDraft: boolean;
  canExportDefinition: boolean;
  canExportSnapshot: boolean;
  canCopy: boolean;
  canManageArtwork: boolean;
};

export type DynamicPlaylistDefinition = {
  id: string;
  ownerId: string;
  managementScope: "personal" | "catalog";
  title: string;
  description?: string | null;
  kind: "dynamic";
  visibility: "private" | "public";
  isActive: boolean;
  mqlVersion: "mql/1";
  mqlQuery: string | null;
  resultPolicy: DynamicPlaylistResultPolicy | null;
  revision: number;
  updatedAtMillis: number;
  artworkUrl?: string | null;
  permissions: DynamicPlaylistPermissions;
};

export type DynamicPlaylistPage = {
  items: DynamicPlaylistDefinition[];
  nextCursor?: string | null;
};

export type PlaylistEvaluationItem = {
  occurrenceId: string;
  ordinal: number;
  trackId: string;
  title: string;
  durationMillis?: number | null;
  available: boolean;
  /** Present when the server supplies release context for the result. */
  artistName?: string | null;
  releaseTitle?: string | null;
  releaseYear?: number | null;
};

export type PlaylistSnapshot = {
  schema: "melodee-playlist-snapshot/1";
  kind: "static";
  evaluationId: string;
  selectionMode: "explicit" | "automatic";
  resultPolicy: DynamicPlaylistResultPolicy;
  entries: Array<{
    occurrenceId: string;
    ordinal: number;
    available: boolean;
    track: {
      namespace: string;
      instance: string;
      id: string;
      capturedTitle: string;
      capturedDurationMillis?: number | null;
      artist?: string | null;
      release?: string | null;
      releaseYear?: number | null;
    };
  }>;
};

export type PlaylistEvaluationPage = {
  evaluationId: string;
  sourcePlaylistId?: string | null;
  revision?: number | null;
  draftDigest?: string | null;
  evaluatedAtMillis: number;
  expiresAtMillis: number;
  mode: "explicit" | "automatic";
  appliedPolicy: DynamicPlaylistResultPolicy;
  resultCount: number;
  hasMoreMatches: boolean;
  knownDurationMillis: number;
  unknownDurationCount: number;
  items: PlaylistEvaluationItem[];
  nextCursor?: string | null;
};

export type DynamicPlaylistCreated = {
  playlistId: string;
  revision: number;
  replayed: boolean;
};

export type DynamicPlaylistRevision = {
  revision: number;
};

export type PlaylistCount = {
  count: number;
  hasMoreMatches: boolean;
  maxTracks?: number;
  legacy: boolean;
  capped?: boolean;
};

export type MqlField = {
  name: string;
  kind: "string" | "int" | "bool";
  nullable: boolean;
  description: string;
  scope?: "catalog" | "current_listener" | "community";
  cost?: "indexed" | "related" | "aggregate";
  sortable?: boolean;
};

export type MqlRegistry = {
  version: "mql/1";
  fields: MqlField[];
};

export type MqlValidationError = {
  code: string;
  message: string;
  start: number;
  end: number;
};

export type MqlValidation = {
  valid: boolean;
  version: "mql/1";
  nodeCount?: number | null;
  errors: MqlValidationError[];
};

export type DynamicPlaylistPreviewRequest = {
  title: string;
  description?: string | null;
  visibility?: "private" | "public";
  isActive?: boolean;
  mqlVersion?: "mql/1";
  mqlQuery: string;
  resultPolicy: DynamicPlaylistResultPolicy;
  mode?: "explicit" | "automatic";
  pageSize?: number;
};

export type RecentTrack = {
  trackId: string;
  title: string;
  lastPlayedAtMillis: number;
  playCount: number;
  artistId?: string | null;
  artistName?: string | null;
  releaseId?: string | null;
  releaseTitle?: string | null;
  releaseYear?: number | null;
};

export type ListeningStats = {
  fromMillis: number;
  toMillis: number;
  timezone: string;
  totals: {
    plays: number;
    playedMillis: number;
    distinctTracks: number;
    distinctArtists: number;
    distinctReleases: number;
  };
  days: Array<{ date: string; plays: number; playedMillis: number }>;
  topTracks: Array<{ trackId: string; title: string; plays: number; playedMillis: number }>;
  topArtists: Array<{ artistId: string; name: string; plays: number; playedMillis: number }>;
  topReleases: Array<{
    releaseId: string;
    title: string;
    plays: number;
    playedMillis: number;
    releaseYear?: number | null;
  }>;
};

export type ProfileAccount = {
  id: string;
  displayName: string;
  status: string;
  createdAtMillis: number;
  capabilities: string[];
  verifiedContacts: number;
  passkeys: number;
  activeSessions: number;
  avatarRevision: number | null;
  isSelf: boolean;
};

export type Principal = {
  accountId: string;
  displayName: string;
  status: string;
  capabilities: string[];
  automationScopes?: string[] | null;
  authenticatedAtMillis?: number | null;
  avatarRevision?: number | null;
};

export type ProfileSettings = {
  profileKey: string;
  profilePath: string;
  emailPath: string | null;
  isPublic: boolean;
  displayName: string;
  tagline: string | null;
  showEmail: boolean;
  email: string | null;
  websiteUrl: string | null;
  showWebsiteUrl: boolean;
  avatarRevision: number | null;
  updatedAtMillis: number;
};

export type ProfileSettingsUpdate = {
  isPublic?: boolean;
  displayName?: string;
  tagline?: string | null;
  showEmail?: boolean;
  email?: string | null;
  websiteUrl?: string | null;
  showWebsiteUrl?: boolean;
};

export type AccountAvatar = {
  revision: number;
  width: number;
  height: number;
  mediaType: "image/jpeg" | "image/png" | "image/webp";
};

export type Profile = {
  generatedAtMillis: number;
  account: ProfileAccount;
  counts: {
    favoriteTracks: number;
    favoriteArtists: number;
    favoriteReleases: number;
    qualifiedPlays: number;
    playedMillis: number;
    distinctTracks: number;
    distinctArtists: number;
    distinctReleases: number;
    ratedTracks: number;
    pinnedTracks: number;
  };
  stats?: unknown;
  recentActivity?: unknown[];
  devices?: unknown;
  nowPlaying?: unknown[];
};

export type ServerCapabilities = {
  apiVersion: string;
  serverVersion: string;
  authentication?: string[];
  defaultPageSize?: number;
  maxPageSize?: number;
  maxArtworkBytes?: number;
  rangeStreaming?: boolean;
  streamValidator?: string;
  playPolicyRevision?: number;
  playMinimumPlayedMs?: number;
  playMinimumFractionBasisPoints?: number;
  accountAvatar?: boolean;
  trackContext?: boolean;
  mixFilters?: boolean;
  communityRatings?: boolean;
  favoritesReleases?: boolean;
  playlistListCounts?: boolean;
  nativePlaybackPresence?: boolean;
};

export type NotificationMode = "backgroundOnly" | "always";

export type NotificationSettings = {
  enabled: boolean;
  mode: NotificationMode;
};

export type SessionInfo = {
  serverUrl: string;
  clientId: string;
  scopes: string[];
  account: {
    id: string;
    displayName: string;
    avatarRevision: number | null;
  };
  capabilities?: ServerCapabilities | null;
};

export type DevicePrompt = {
  userCode: string;
  verificationUri: string;
  expiresIn: number;
  interval: number;
};

export type DevicePollResult = {
  status: "pending" | "slow_down" | "denied" | "expired" | "authorized" | "error";
  session?: SessionInfo;
  message?: string;
  warning?: string;
};

export type ServerConfig = {
  serverUrl: string;
  caPath?: string | null;
  clientId?: string;
};

export type ServerProbe = {
  serverUrl: string;
  apiVersion: string;
  apiTitle: string;
  supported: boolean;
  message?: string | null;
};

export type QueueTrack = {
  id: string;
  title: string;
  artistId?: string | null;
  artistName?: string | null;
  /** Main artist of the track's representative Release, when known. */
  releaseArtistId?: string | null;
  releaseArtistName?: string | null;
  releaseId?: string | null;
  releaseTitle?: string | null;
  releaseYear?: number | null;
  durationMs?: number | null;
  available?: boolean | null;
};

export type QueueEntry = {
  occurrenceId: string;
  track: QueueTrack;
};

export type RepeatMode = "off" | "all" | "one";

export type PlayerSnapshot = {
  status: "idle" | "loading" | "playing" | "paused" | "stopped" | "ended" | "error" | string;
  isPlaying: boolean;
  currentOccurrenceId: string | null;
  currentTrack: QueueTrack | null;
  queueRevision: number;
  queueLength: number;
  queuePosition: number | null;
  shuffle: boolean;
  repeatMode: RepeatMode;
  volume: number;
  positionMs: number;
  durationMs: number | null;
  error: string | null;
  canGoNext: boolean;
  canGoPrevious: boolean;
  autoplay: boolean;
  autoplayPending: boolean;
  autoplayError: string | null;
};

export type PlayerQueue = {
  revision: number;
  currentOccurrenceId: string | null;
  entries: QueueEntry[];
};

export type ApiEnvelope = {
  status: number;
  data: unknown;
};

export type ThemeId = "graphite" | "tide" | "ember" | "iris" | "moss" | "paper";
export type ModePreference = "light" | "dark" | "system";
export type Density = "comfortable" | "compact";

export type Appearance = {
  theme: ThemeId;
  mode: ModePreference;
  density: Density;
  accent?: string | null;
  ambientArtwork: boolean;
};
