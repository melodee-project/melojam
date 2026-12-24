import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  ListMusic,
  LoaderCircle,
  Pencil,
  Play,
  Power,
  RefreshCw,
  Shuffle,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Artwork } from "../components/Artwork";
import { EmptyState, InlineError } from "../components/PageBits";
import { ReleaseYear } from "../components/ReleaseYear";
import { SmartPlaylistModal } from "../components/SmartPlaylistModal";
import { TrackMenu } from "../components/TrackMenu";
import { errorMessage, playlistApi } from "../lib/api";
import { formatResultOrder, pluralizeSongs } from "../lib/dynamicPlaylists";
import { formatDate, formatDuration } from "../lib/format";
import { usePlayerStore } from "../lib/playerStore";
import { notify } from "../lib/toast";
import { trackArtwork } from "../lib/trackDisplay";
import type { PlaylistDetail, PlaylistEvaluationItem, QueueTrack, Track } from "../lib/types";

type DynamicRow = {
  key: string;
  trackId: string;
  title: string;
  ordinal: number;
  durationMs: number | null;
  available: boolean;
  artistId?: string | null;
  artistName?: string | null;
  releaseId?: string | null;
  releaseTitle?: string | null;
  releaseYear?: number | null;
};

function rowsFromEvaluation(items: PlaylistEvaluationItem[]): DynamicRow[] {
  return items.map((item) => ({
    key: item.occurrenceId,
    trackId: item.trackId,
    title: item.title,
    ordinal: item.ordinal,
    durationMs: item.durationMillis ?? null,
    available: item.available,
    artistName: item.artistName ?? null,
    releaseTitle: item.releaseTitle ?? null,
    releaseYear: item.releaseYear ?? null,
  }));
}

function rowsFromLegacy(items: Track[]): DynamicRow[] {
  return items.map((track, index) => ({
    key: `legacy-${track.id}-${index}`,
    trackId: track.id,
    title: track.title,
    ordinal: index + 1,
    durationMs: track.durationMs ?? null,
    available: true,
    artistId: track.artistId ?? null,
    artistName: track.artistName ?? null,
    releaseId: track.releaseId ?? null,
    releaseTitle: track.releaseTitle ?? null,
    releaseYear: track.releaseYear ?? null,
  }));
}

function rowToQueue(row: DynamicRow): QueueTrack {
  return {
    id: row.trackId,
    title: row.title,
    artistId: row.artistId ?? null,
    artistName: row.artistName ?? null,
    releaseId: row.releaseId ?? null,
    releaseTitle: row.releaseTitle ?? null,
    releaseYear: row.releaseYear ?? null,
    durationMs: row.durationMs,
    available: row.available,
  };
}

export function DynamicPlaylistPage({ detail }: { detail: PlaylistDetail }) {
  const playlistId = detail.id;
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const playTracks = usePlayerStore((state) => state.playTracks);
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const metadata = useQuery({
    queryKey: ["playlist-definition", playlistId, detail.revision],
    queryFn: () => playlistApi.metadata(playlistId),
    staleTime: 30_000,
  });
  const definition = metadata.data;
  const policy = definition?.resultPolicy ?? null;

  const evaluation = useQuery({
    queryKey: ["playlist-evaluation", playlistId, definition?.revision],
    queryFn: () => {
      if (!definition) throw new Error("Playlist definition is missing.");
      return playlistApi.evaluateAll(playlistId, definition.revision, 100);
    },
    enabled: Boolean(definition?.isActive && policy && definition.permissions.canEvaluate),
    staleTime: Infinity,
    gcTime: 10 * 60_000,
    refetchOnWindowFocus: false,
    retry: false,
  });

  const legacy = useQuery({
    queryKey: ["playlist-legacy-evaluation", playlistId, definition?.revision],
    queryFn: () => playlistApi.legacyEvaluate(playlistId),
    enabled: Boolean(definition?.isActive && !policy),
    staleTime: Infinity,
    gcTime: 10 * 60_000,
    refetchOnWindowFocus: false,
    retry: false,
  });

  const rows = useMemo(() => {
    if (evaluation.data) return rowsFromEvaluation(evaluation.data.items);
    if (legacy.data) return rowsFromLegacy(legacy.data.items);
    return [];
  }, [evaluation.data, legacy.data]);
  const playableRows = useMemo(() => rows.filter((row) => row.available), [rows]);

  useEffect(() => {
    if (!editOpen && !deleteOpen) return;
    const handler = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (deleteOpen) setDeleteOpen(false);
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [deleteOpen, editOpen]);

  const active = definition?.isActive ?? true;
  const countLabel = (() => {
    if (metadata.isError) return "Count unavailable";
    if (metadata.isLoading) return "Counting songs…";
    if (!definition) return "Counting songs…";
    if (!definition.isActive) return "Inactive";
    if (policy && definition.permissions.canEvaluate) {
      if (evaluation.isLoading) return "Counting songs…";
      if (evaluation.isError) return "Count unavailable";
      if (evaluation.data) return pluralizeSongs(evaluation.data.resultCount);
      return "Counting songs…";
    }
    if (!policy) {
      if (legacy.isLoading) return "Counting songs…";
      if (legacy.isError) return "Count unavailable";
      if (legacy.data) return `${pluralizeSongs(legacy.data.items.length)}${legacy.data.capped ? "+" : ""}`;
      return "Counting songs…";
    }
    return "Evaluation unavailable";
  })();

  const canEdit = Boolean(definition?.permissions.canEdit);
  const canDelete = Boolean(definition?.permissions.canDelete);
  const canActivate = Boolean(definition?.permissions.canActivate);
  const refreshLabel = policy?.order === "random" ? "New shuffle" : "Refresh results";

  function play(startKey?: string) {
    if (playableRows.length === 0) {
      notify("Nothing to play", "No songs in this smart playlist are currently available.", "error");
      return;
    }
    const queue = playableRows.map(rowToQueue);
    const start = startKey
      ? Math.max(
          0,
          playableRows.findIndex((row) => row.key === startKey),
        )
      : 0;
    void playTracks(queue, start);
  }

  function shufflePlay() {
    if (playableRows.length === 0) return;
    void playTracks(playableRows.map(rowToQueue), 0, true);
  }

  async function refreshResults() {
    if (!definition) return;
    await queryClient.invalidateQueries({ queryKey: ["playlist-definition", playlistId] });
    if (policy) {
      await queryClient.invalidateQueries({ queryKey: ["playlist-evaluation", playlistId] });
    } else {
      await queryClient.invalidateQueries({ queryKey: ["playlist-legacy-evaluation", playlistId] });
    }
    await queryClient.invalidateQueries({ queryKey: ["playlist-count", playlistId] });
  }

  async function toggleActive() {
    if (!definition || busy) return;
    setBusy(true);
    try {
      await playlistApi.setActive(playlistId, definition.revision, !definition.isActive);
      notify(
        definition.isActive ? "Smart playlist deactivated" : "Smart playlist activated",
        definition.isActive
          ? "It will no longer be evaluated until you activate it again."
          : "It is active and ready to evaluate again.",
        "success",
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["playlist-definition", playlistId] }),
        queryClient.invalidateQueries({ queryKey: ["playlist", playlistId] }),
        queryClient.invalidateQueries({ queryKey: ["playlists"] }),
        queryClient.invalidateQueries({ queryKey: ["playlist-definitions"] }),
        queryClient.invalidateQueries({ queryKey: ["playlist-count", playlistId] }),
      ]);
    } catch (error) {
      notify("Could not change this smart playlist", errorMessage(error), "error");
    } finally {
      setBusy(false);
    }
  }

  async function deleteSmartPlaylist() {
    if (!definition || busy) return;
    setBusy(true);
    try {
      await playlistApi.remove(playlistId, definition.revision);
      await queryClient.invalidateQueries({ queryKey: ["playlists"] });
      await queryClient.invalidateQueries({ queryKey: ["playlist-definitions"] });
      await queryClient.invalidateQueries({ queryKey: ["playlist-count"] });
      notify("Smart playlist deleted", `${detail.title} is no longer with us.`, "success");
      navigate("/playlists");
    } catch (error) {
      notify("Could not delete this smart playlist", errorMessage(error), "error");
      setDeleteOpen(false);
    } finally {
      setBusy(false);
    }
  }

  const evaluationError =
    definition?.isActive && policy && definition.permissions.canEvaluate ? evaluation.error : legacy.error;
  const loadingResults =
    metadata.isLoading ||
    (definition?.isActive && policy && evaluation.isLoading) ||
    (definition?.isActive && !policy && legacy.isLoading);

  return (
    <div className="page playlist-page smart-playlist-page">
      <Link to="/playlists" className="back-link">
        <ArrowLeft size={16} /> Playlists
      </Link>

      <header className="playlist-hero">
        <div className="playlist-hero__wash" aria-hidden="true">
          <Artwork kind="playlist" id={detail.id} size={256} className="playlist-hero__wash-art" />
        </div>
        <div className="playlist-hero__art-wrap">
          <Artwork
            kind="playlist"
            id={detail.id}
            size={640}
            className="playlist-hero__art"
            priority
            alt={`Cover for ${detail.title}`}
          />
        </div>
        <div className="playlist-hero__copy">
          <span className="eyebrow">
            Smart playlist · {detail.visibility === "private" ? "Private" : "Public"}
            {!active ? " · Inactive" : ""}
          </span>
          <h1>{detail.title}</h1>
          {detail.description ? <p className="playlist-hero__description">{detail.description}</p> : null}
          <div className="playlist-hero__meta">
            <span
              title={
                policy
                  ? `Result policy: ${formatResultOrder(policy.order)}, maximum ${policy.maxTracks} songs.`
                  : undefined
              }
            >
              {countLabel}
            </span>
            {!detail.owned ? (
              <>
                <span className="dot-separator">·</span>
                <span>Shared with you</span>
              </>
            ) : null}
            <span className="dot-separator">·</span>
            <span>Updated {formatDate(detail.updatedAtMillis)}</span>
          </div>

          {definition ? (
            <div className="smart-playlist-summary">
              <div className="smart-playlist-summary__query">
                <span className="smart-playlist-summary__label">Query</span>
                <code>{definition.mqlQuery ?? detail.mqlQuery ?? "—"}</code>
              </div>
              <div className="smart-playlist-summary__meta">
                <span className="soft-badge">
                  {policy ? formatResultOrder(policy.order) : "Legacy title order"}
                </span>
                <span className="soft-badge">
                  {policy ? `Up to ${policy.maxTracks} songs` : "No result cap"}
                </span>
                {evaluation.data?.hasMoreMatches ? (
                  <span className="soft-badge">More matches beyond cap</span>
                ) : null}
                {legacy.data?.capped ? <span className="soft-badge">First 1000 results shown</span> : null}
                {policy && definition.isActive && !definition.permissions.canEvaluate ? (
                  <span className="soft-badge">Evaluation unavailable</span>
                ) : null}
              </div>
            </div>
          ) : null}

          <div className="detail-actions">
            {active ? (
              <>
                <button
                  type="button"
                  className="button button--primary"
                  onClick={() => play()}
                  disabled={playableRows.length === 0}
                >
                  <Play size={18} fill="currentColor" /> Play
                </button>
                <button
                  type="button"
                  className="button button--quiet"
                  onClick={() => void shufflePlay()}
                  disabled={playableRows.length === 0}
                >
                  <Shuffle size={17} /> Shuffle
                </button>
                {definition ? (
                  <button
                    type="button"
                    className="button button--quiet"
                    onClick={() => void refreshResults()}
                    disabled={loadingResults}
                    title={
                      policy?.order === "random"
                        ? "Stable order for one evaluation; starts a new shuffle."
                        : "Evaluate the current definition again."
                    }
                  >
                    <RefreshCw size={16} /> {refreshLabel}
                  </button>
                ) : null}
              </>
            ) : canActivate ? (
              <button
                type="button"
                className="button button--primary"
                onClick={() => void toggleActive()}
                disabled={busy}
              >
                {busy ? <LoaderCircle size={17} className="spin" /> : <Power size={17} />} Activate smart
                playlist
              </button>
            ) : null}
            {canEdit ? (
              <button type="button" className="button button--quiet" onClick={() => setEditOpen(true)}>
                <Pencil size={16} /> Edit smart playlist
              </button>
            ) : null}
          </div>
        </div>
      </header>

      {metadata.isError ? (
        <InlineError message={errorMessage(metadata.error)} onRetry={() => void metadata.refetch()} />
      ) : metadata.isLoading ? (
        <div className="page-loading">
          <LoaderCircle size={20} className="spin" /> Preparing the smart playlist…
        </div>
      ) : definition && !definition.isActive ? (
        <EmptyState
          icon={<Power size={28} />}
          title="This smart playlist is inactive"
          message="Use Activate above when you want to evaluate and play its songs again."
        />
      ) : definition && policy && !definition.permissions.canEvaluate ? (
        <EmptyState
          icon={<ListMusic size={28} />}
          title="Evaluation is not available"
          message="The server has not granted permission to evaluate this smart playlist."
        />
      ) : loadingResults ? (
        <div className="page-loading">
          <LoaderCircle size={20} className="spin" /> Evaluating the smart playlist…
        </div>
      ) : evaluationError ? (
        <InlineError message={errorMessage(evaluationError)} onRetry={() => void refreshResults()} />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={<ListMusic size={28} />}
          title="No songs match this smart playlist"
          message={
            definition?.resultPolicy
              ? "Nothing currently matches this query for your account. Adjust the rule or try again later."
              : "This legacy smart playlist uses title order. Add a result policy to give it a bounded order and size."
          }
        >
          {canEdit ? (
            <button type="button" className="button button--primary" onClick={() => setEditOpen(true)}>
              <Pencil size={16} /> Edit smart playlist
            </button>
          ) : null}
        </EmptyState>
      ) : (
        <>
          {!policy ? (
            <p className="smart-playlist-legacy-note">
              This definition has no explicit result policy, so it is shown in legacy title order. Edit it to
              choose an order and maximum size.
            </p>
          ) : null}
          <section className="playlist-tracklist" aria-label="Smart playlist tracks">
            <div className="playlist-tracklist__head">
              <span />
              <span>#</span>
              <span />
              <span>Title</span>
              <span>Length</span>
              <span />
            </div>
            {rows.map((row) => {
              const queueTrack = rowToQueue(row);
              const sublabel = row.artistName
                ? `${row.artistName}${row.releaseTitle ? ` · ${row.releaseTitle}` : ""}`
                : policy
                  ? "Evaluated for your account"
                  : "Smart playlist result";
              return (
                <div className={`playlist-row ${row.available ? "" : "is-unavailable"}`} key={row.key}>
                  <span />
                  <button
                    type="button"
                    className="playlist-row__index"
                    onClick={() => row.available && play(row.key)}
                    disabled={!row.available}
                    aria-label={row.available ? `Play ${row.title}` : `${row.title} is unavailable`}
                  >
                    <span>{row.ordinal}</span>
                    {row.available ? <Play size={14} fill="currentColor" /> : null}
                  </button>
                  <Artwork
                    {...trackArtwork({ id: row.trackId, releaseId: row.releaseId })}
                    size={96}
                    className="playlist-row__art"
                  />
                  <div className="playlist-row__main">
                    <button
                      type="button"
                      className="playlist-row__title"
                      onClick={() => row.available && play(row.key)}
                      disabled={!row.available}
                      title={row.title}
                    >
                      {row.title}
                    </button>
                    <span className="playlist-row__sub release-line">
                      {row.available ? (
                        <>
                          <span className="release-line__title">{sublabel}</span>
                          {row.artistName && row.releaseTitle ? <ReleaseYear year={row.releaseYear} /> : null}
                        </>
                      ) : (
                        <span className="release-line__title">Unavailable on this server</span>
                      )}
                    </span>
                  </div>
                  <span className="playlist-row__artist">{formatDuration(row.durationMs)}</span>
                  <div className="playlist-row__actions">
                    <TrackMenu track={queueTrack} />
                  </div>
                </div>
              );
            })}
          </section>
        </>
      )}

      {definition && ((canActivate && definition.isActive) || canDelete) ? (
        <div className="playlist-footnote smart-playlist-footnote">
          {canActivate && definition.isActive ? (
            <button type="button" className="text-button" onClick={() => void toggleActive()} disabled={busy}>
              <Power size={14} /> Deactivate this smart playlist
            </button>
          ) : null}
          {canDelete ? (
            <button
              type="button"
              className="text-button text-button--danger"
              onClick={() => setDeleteOpen(true)}
            >
              <Trash2 size={14} /> Delete this smart playlist
            </button>
          ) : null}
        </div>
      ) : null}

      {editOpen && definition ? (
        <SmartPlaylistModal
          mode="edit"
          definition={definition}
          onClose={() => setEditOpen(false)}
          onSaved={() => {
            setEditOpen(false);
            void queryClient.invalidateQueries({ queryKey: ["playlist-definition", playlistId] });
            void queryClient.invalidateQueries({ queryKey: ["playlist", playlistId] });
            void queryClient.invalidateQueries({ queryKey: ["playlist-evaluation", playlistId] });
            void queryClient.invalidateQueries({ queryKey: ["playlist-legacy-evaluation", playlistId] });
            void queryClient.invalidateQueries({ queryKey: ["playlist-count", playlistId] });
            void queryClient.invalidateQueries({ queryKey: ["playlists"] });
            void queryClient.invalidateQueries({ queryKey: ["playlist-definitions"] });
          }}
        />
      ) : null}

      {deleteOpen ? (
        <div
          className="modal-backdrop"
          role="presentation"
          onMouseDown={(event) => event.target === event.currentTarget && setDeleteOpen(false)}
        >
          <section
            className="modal modal--small"
            role="dialog"
            aria-modal="true"
            aria-label="Delete smart playlist"
          >
            <header className="modal__header">
              <div>
                <span className="eyebrow eyebrow--muted">A difficult decision</span>
                <h2>Delete “{detail.title}”?</h2>
              </div>
              <button
                type="button"
                className="icon-button icon-button--soft"
                aria-label="Close"
                onClick={() => setDeleteOpen(false)}
              >
                <X size={18} />
              </button>
            </header>
            <p className="modal__lead">
              The smart playlist will be removed. Its rule is discarded; your music and listening history are
              kept.
            </p>
            <div className="modal__actions">
              <button type="button" className="button button--quiet" onClick={() => setDeleteOpen(false)}>
                Keep it
              </button>
              <button
                type="button"
                className="button button--danger"
                disabled={busy}
                onClick={() => void deleteSmartPlaylist()}
              >
                {busy ? <LoaderCircle size={17} className="spin" /> : <Trash2 size={16} />} Delete smart
                playlist
              </button>
            </div>
          </section>
        </div>
      ) : null}
    </div>
  );
}
