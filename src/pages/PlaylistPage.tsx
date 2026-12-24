import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  GripVertical,
  ListMusic,
  LoaderCircle,
  Pencil,
  Play,
  Plus,
  Search,
  Shuffle,
  Trash2,
  X,
} from "lucide-react";
import { type DragEvent, type FormEvent, useDeferredValue, useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Artwork } from "../components/Artwork";
import { EmptyState, InlineError } from "../components/PageBits";
import { ReleaseYear } from "../components/ReleaseYear";
import { TrackMenu } from "../components/TrackMenu";
import { catalogApi, errorMessage, playlistApi, playlistEntryToQueue } from "../lib/api";
import { formatDate } from "../lib/format";
import { usePlayerStore } from "../lib/playerStore";
import { notify } from "../lib/toast";
import { trackArtwork } from "../lib/trackDisplay";
import type { PlaylistDetail, PlaylistEntry, Track } from "../lib/types";
import { DynamicPlaylistPage } from "./DynamicPlaylistPage";

function reorder<T>(list: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return list;
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

export function PlaylistPage() {
  const { playlistId } = useParams<{ playlistId: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const playTracks = usePlayerStore((state) => state.playTracks);
  const detail = useQuery({
    queryKey: ["playlist", playlistId],
    queryFn: () => {
      if (!playlistId) throw new Error("Playlist id is missing.");
      return playlistApi.detail(playlistId);
    },
    enabled: Boolean(playlistId),
  });

  const [entries, setEntries] = useState<PlaylistEntry[]>([]);
  const [revision, setRevision] = useState(1);
  const [busy, setBusy] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [dragIndex, setDragIndex] = useState<number | null>(null);

  useEffect(() => {
    if (!detail.data) return;
    setEntries(detail.data.entries ?? []);
    setRevision(detail.data.revision);
  }, [detail.data]);

  const data = detail.data;
  const canEdit = Boolean(data?.owned && data.kind === "static");
  const playable = useMemo(() => entries.filter((entry) => entry.available), [entries]);
  const trackMeta = useMemo(() => {
    type Meta = Partial<
      Pick<PlaylistEntry, "artistId" | "artistName" | "releaseId" | "releaseTitle" | "releaseYear">
    >;
    const map = new Map<string, Meta>();
    for (const entry of entries) {
      const previous = map.get(entry.trackId) ?? {};
      map.set(entry.trackId, {
        artistId: previous.artistId ?? entry.artistId,
        artistName: previous.artistName ?? entry.artistName,
        releaseId: previous.releaseId ?? entry.releaseId,
        releaseTitle: previous.releaseTitle ?? entry.releaseTitle,
        releaseYear: previous.releaseYear ?? entry.releaseYear,
      });
    }
    return map;
  }, [entries]);
  const enrichEntry = (entry: PlaylistEntry): PlaylistEntry => {
    const meta = trackMeta.get(entry.trackId);
    return meta ? { ...entry, ...meta } : entry;
  };

  useEffect(() => {
    if (!addOpen && !editOpen && !deleteOpen) return;
    const handler = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setAddOpen(false);
        setEditOpen(false);
        setDeleteOpen(false);
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [addOpen, editOpen, deleteOpen]);

  if (detail.isLoading) {
    return (
      <div className="page detail-loading">
        <LoaderCircle size={22} className="spin" /> Finding the playlist…
      </div>
    );
  }
  if (detail.isError || !data) {
    return (
      <div className="page">
        <Link to="/playlists" className="back-link">
          <ArrowLeft size={16} /> Playlists
        </Link>
        <InlineError
          message={detail.isError ? errorMessage(detail.error) : "This playlist could not be found."}
          onRetry={() => void detail.refetch()}
        />
      </div>
    );
  }

  if (data.kind === "dynamic") {
    return <DynamicPlaylistPage detail={data} />;
  }

  const playlistTitle = data.title;

  function play(startOccurrenceId?: string) {
    if (playable.length === 0) {
      notify("Nothing to play", "Every song in this playlist is currently unavailable.", "error");
      return;
    }
    const queue = playable.map((entry) => playlistEntryToQueue(enrichEntry(entry)));
    const start = startOccurrenceId
      ? Math.max(
          0,
          playable.findIndex((entry) => entry.id === startOccurrenceId),
        )
      : 0;
    void playTracks(queue, start);
  }

  function shufflePlay() {
    if (playable.length === 0) return;
    void playTracks(
      playable.map((entry) => playlistEntryToQueue(enrichEntry(entry))),
      0,
      true,
    );
  }

  async function refresh() {
    if (!playlistId) return;
    await queryClient.invalidateQueries({ queryKey: ["playlist", playlistId] });
    await queryClient.invalidateQueries({ queryKey: ["playlists"] });
  }

  async function move(from: number, to: number) {
    if (!canEdit || !playlistId || busy || from === to) return;
    const previous = entries;
    const next = reorder(entries, from, to);
    setEntries(next);
    setBusy(true);
    try {
      const result = await playlistApi.reorder(
        playlistId,
        revision,
        next.map((entry) => entry.id),
      );
      setRevision(result.revision);
      void refresh();
    } catch (error) {
      setEntries(previous);
      notify("Could not reorder this playlist", errorMessage(error), "error");
      void refresh();
    } finally {
      setBusy(false);
      setDragIndex(null);
    }
  }

  async function remove(entry: PlaylistEntry) {
    if (!canEdit || !playlistId || busy) return;
    setBusy(true);
    try {
      const result = await playlistApi.removeEntry(playlistId, entry.id, revision);
      setEntries((current) => current.filter((item) => item.id !== entry.id));
      setRevision(result.revision);
      void refresh();
    } catch (error) {
      notify("Could not remove that song", errorMessage(error), "error");
      void refresh();
    } finally {
      setBusy(false);
    }
  }

  async function deletePlaylist() {
    if (!playlistId || busy) return;
    setBusy(true);
    try {
      await playlistApi.remove(playlistId, revision);
      await queryClient.invalidateQueries({ queryKey: ["playlists"] });
      notify("Playlist deleted", `${playlistTitle} is no longer with us.`, "success");
      navigate("/playlists");
    } catch (error) {
      notify("Could not delete this playlist", errorMessage(error), "error");
      setDeleteOpen(false);
    } finally {
      setBusy(false);
    }
  }

  const onDrop = (event: DragEvent, index: number) => {
    event.preventDefault();
    if (dragIndex === null) return;
    void move(dragIndex, index);
  };

  return (
    <div className="page playlist-page">
      <Link to="/playlists" className="back-link">
        <ArrowLeft size={16} /> Playlists
      </Link>

      <header className="playlist-hero">
        <div className="playlist-hero__wash" aria-hidden="true">
          <Artwork kind="playlist" id={data.id} size={256} className="playlist-hero__wash-art" />
        </div>
        <div className="playlist-hero__art-wrap">
          <Artwork
            kind="playlist"
            id={data.id}
            size={640}
            className="playlist-hero__art"
            priority
            alt={`Cover for ${data.title}`}
          />
        </div>
        <div className="playlist-hero__copy">
          <span className="eyebrow">Playlist · {data.visibility === "private" ? "Private" : "Public"}</span>
          <h1>{data.title}</h1>
          {data.description ? <p className="playlist-hero__description">{data.description}</p> : null}
          <div className="playlist-hero__meta">
            <span>
              {data.entryCount} {data.entryCount === 1 ? "song" : "songs"}
            </span>
            {!data.owned ? (
              <>
                <span className="dot-separator">·</span>
                <span>Shared with you</span>
              </>
            ) : null}
            <span className="dot-separator">·</span>
            <span>Updated {formatDate(data.updatedAtMillis)}</span>
          </div>
          <div className="detail-actions">
            <button
              type="button"
              className="button button--primary"
              onClick={() => play()}
              disabled={playable.length === 0}
            >
              <Play size={18} fill="currentColor" /> Play
            </button>
            <button
              type="button"
              className="button button--quiet"
              onClick={() => void shufflePlay()}
              disabled={playable.length === 0}
            >
              <Shuffle size={17} /> Shuffle
            </button>
            {canEdit ? (
              <>
                <button type="button" className="button button--quiet" onClick={() => setAddOpen(true)}>
                  <Plus size={17} /> Add tracks
                </button>
                <button type="button" className="button button--quiet" onClick={() => setEditOpen(true)}>
                  <Pencil size={16} /> Edit details
                </button>
              </>
            ) : null}
          </div>
        </div>
      </header>

      {entries.length === 0 ? (
        <EmptyState
          icon={<ListMusic size={28} />}
          title={canEdit ? "This playlist is waiting for its first song" : "This playlist is empty"}
          message={
            canEdit
              ? "Add tracks from your library, or use “Add to playlist” anywhere a song appears."
              : "There are no songs in this playlist right now."
          }
        >
          {canEdit ? (
            <button type="button" className="button button--primary" onClick={() => setAddOpen(true)}>
              <Plus size={18} /> Add tracks
            </button>
          ) : null}
        </EmptyState>
      ) : (
        <section className="playlist-tracklist" aria-label="Playlist tracks">
          <div className="playlist-tracklist__head">
            <span />
            <span>#</span>
            <span />
            <span>Title</span>
            <span>Artist</span>
            <span />
          </div>
          {entries.map((entry, index) => {
            const displayEntry = enrichEntry(entry);
            const queueTrack = playlistEntryToQueue(displayEntry);
            return (
              <div
                className={`playlist-row ${entry.available ? "" : "is-unavailable"} ${dragIndex === index ? "is-dragging" : ""}`}
                key={entry.id}
                onDragOver={(event) => {
                  if (canEdit && dragIndex !== null) event.preventDefault();
                }}
                onDrop={(event) => {
                  if (canEdit) onDrop(event, index);
                }}
              >
                {canEdit ? (
                  <span
                    className="playlist-row__drag"
                    draggable={!busy}
                    onDragStart={(event) => {
                      setDragIndex(index);
                      event.dataTransfer.effectAllowed = "move";
                      event.dataTransfer.setData("text/plain", String(index));
                    }}
                    onDragEnd={() => setDragIndex(null)}
                    title="Drag to reorder"
                    aria-hidden="true"
                  >
                    <GripVertical size={16} />
                  </span>
                ) : (
                  <span />
                )}
                <button
                  type="button"
                  className="playlist-row__index"
                  onClick={() => entry.available && play(entry.id)}
                  disabled={!entry.available}
                  aria-label={entry.available ? `Play ${entry.title}` : `${entry.title} is unavailable`}
                >
                  <span>{index + 1}</span>
                  {entry.available ? <Play size={14} fill="currentColor" /> : null}
                </button>
                <Artwork
                  {...trackArtwork({ id: entry.trackId, releaseId: displayEntry.releaseId })}
                  size={96}
                  className="playlist-row__art"
                />
                <div className="playlist-row__main">
                  <button
                    type="button"
                    className="playlist-row__title"
                    onClick={() => entry.available && play(entry.id)}
                    disabled={!entry.available}
                    title={entry.title}
                  >
                    {entry.title}
                  </button>
                  <span className="playlist-row__sub release-line">
                    <span className="release-line__title">
                      {entry.available
                        ? (displayEntry.artistName ?? "Unknown artist")
                        : "Unavailable on this server"}
                      {entry.note ? ` · ${entry.note}` : ""}
                    </span>
                  </span>
                </div>
                <span className="playlist-row__artist">{displayEntry.artistName ?? "—"}</span>
                <div className="playlist-row__actions">
                  {canEdit ? (
                    <>
                      <button
                        type="button"
                        className="icon-button icon-button--tiny"
                        aria-label={`Move ${entry.title} up`}
                        disabled={busy || index === 0}
                        onClick={() => void move(index, index - 1)}
                      >
                        <ChevronUp size={16} />
                      </button>
                      <button
                        type="button"
                        className="icon-button icon-button--tiny"
                        aria-label={`Move ${entry.title} down`}
                        disabled={busy || index === entries.length - 1}
                        onClick={() => void move(index, index + 1)}
                      >
                        <ChevronDown size={16} />
                      </button>
                      <button
                        type="button"
                        className="icon-button icon-button--tiny icon-button--danger"
                        aria-label={`Remove ${entry.title} from playlist`}
                        disabled={busy}
                        onClick={() => void remove(entry)}
                      >
                        <Trash2 size={15} />
                      </button>
                    </>
                  ) : null}
                  <TrackMenu track={queueTrack} />
                </div>
              </div>
            );
          })}
        </section>
      )}

      {canEdit ? (
        <div className="playlist-footnote">
          <button
            type="button"
            className="text-button text-button--danger"
            onClick={() => setDeleteOpen(true)}
          >
            <Trash2 size={14} /> Delete this playlist
          </button>
        </div>
      ) : null}

      {addOpen && playlistId ? (
        <AddTracksModal
          playlistId={playlistId}
          revision={revision}
          onRevision={setRevision}
          onClose={() => setAddOpen(false)}
          onChanged={() => void refresh()}
        />
      ) : null}

      {editOpen ? (
        <EditPlaylistModal
          playlist={data}
          revision={revision}
          onClose={() => setEditOpen(false)}
          onSaved={(nextRevision) => {
            setRevision(nextRevision);
            void refresh();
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
            aria-label="Delete playlist"
          >
            <header className="modal__header">
              <div>
                <span className="eyebrow eyebrow--muted">A difficult decision</span>
                <h2>Delete “{data.title}”?</h2>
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
              The playlist will be removed. Its songs remain safely in your library, and the listening history
              is kept.
            </p>
            <div className="modal__actions">
              <button type="button" className="button button--quiet" onClick={() => setDeleteOpen(false)}>
                Keep it
              </button>
              <button
                type="button"
                className="button button--danger"
                disabled={busy}
                onClick={() => void deletePlaylist()}
              >
                {busy ? <LoaderCircle size={17} className="spin" /> : <Trash2 size={16} />} Delete playlist
              </button>
            </div>
          </section>
        </div>
      ) : null}
    </div>
  );
}

function AddTracksModal({
  playlistId,
  revision,
  onRevision,
  onClose,
  onChanged,
}: {
  playlistId: string;
  revision: number;
  onRevision: (revision: number) => void;
  onClose: () => void;
  onChanged: () => void;
}) {
  const [query, setQuery] = useState("");
  const deferred = useDeferredValue(query.trim());
  const [adding, setAdding] = useState<string | null>(null);
  const search = useQuery({
    queryKey: ["playlist-add-search", deferred],
    queryFn: () => catalogApi.search(deferred, null, "tracks", 30),
    enabled: deferred.length > 0,
  });
  const searchTracks = search.data?.tracks ?? [];

  async function add(track: Track) {
    if (adding) return;
    setAdding(track.id);
    try {
      const result = await playlistApi.addEntry(playlistId, revision, track.id);
      onRevision(result.revision);
      onChanged();
      notify("Added to playlist", `${track.title} is now in this playlist.`, "success");
    } catch (error) {
      notify("Could not add that track", errorMessage(error), "error");
      onChanged();
    } finally {
      setAdding(null);
    }
  }

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <section
        className="modal add-tracks-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Add tracks to playlist"
      >
        <header className="modal__header">
          <div>
            <span className="eyebrow eyebrow--muted">Grow the collection</span>
            <h2>
              <Plus size={22} /> Add tracks
            </h2>
          </div>
          <button
            type="button"
            className="icon-button icon-button--soft"
            aria-label="Close"
            onClick={onClose}
          >
            <X size={18} />
          </button>
        </header>

        <div className="search-field search-field--modal">
          <Search size={19} />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search tracks by title…"
            aria-label="Search tracks to add"
            autoFocus
            spellCheck={false}
          />
        </div>

        <div className="add-track-results">
          {!deferred ? (
            <p className="muted-copy">Type part of a song title to find it in the catalog.</p>
          ) : search.isLoading ? (
            <div className="modal__loading">
              <LoaderCircle size={18} className="spin" /> Searching tracks…
            </div>
          ) : search.isError ? (
            <InlineError message={errorMessage(search.error)} onRetry={() => void search.refetch()} />
          ) : searchTracks.length === 0 ? (
            <p className="muted-copy">No tracks matched “{deferred}”.</p>
          ) : (
            searchTracks.map((track) => (
              <div className="add-track-row" key={track.id}>
                <Artwork {...trackArtwork(track)} size={96} className="add-track-row__art" />
                <div className="add-track-row__copy">
                  <strong>{track.title}</strong>
                  <span className="add-track-row__sub release-line">
                    <span className="release-line__title">
                      {track.artistName ?? "Unknown artist"}
                      {track.releaseTitle ? ` · ${track.releaseTitle}` : ""}
                    </span>
                    {track.releaseTitle ? <ReleaseYear year={track.releaseYear} /> : null}
                  </span>
                </div>
                <button
                  type="button"
                  className="button button--quiet button--small"
                  disabled={adding !== null}
                  onClick={() => void add(track)}
                >
                  {adding === track.id ? <LoaderCircle size={15} className="spin" /> : <Plus size={15} />}
                  Add
                </button>
              </div>
            ))
          )}
        </div>

        <div className="modal__actions">
          <button type="button" className="button button--quiet" onClick={onClose}>
            Done
          </button>
        </div>
      </section>
    </div>
  );
}

function EditPlaylistModal({
  playlist,
  revision,
  onClose,
  onSaved,
}: {
  playlist: PlaylistDetail;
  revision: number;
  onClose: () => void;
  onSaved: (revision: number) => void;
}) {
  const [title, setTitle] = useState(playlist.title);
  const [description, setDescription] = useState(playlist.description ?? "");
  const [visibility, setVisibility] = useState(playlist.visibility);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!title.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await playlistApi.update(playlist.id, {
        revision,
        title: title.trim(),
        description: description.trim() || null,
        visibility,
      });
      notify("Playlist updated", "Your changes are saved.", "success");
      onSaved(result.revision);
      onClose();
    } catch (saveError) {
      setError(errorMessage(saveError));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <section className="modal" role="dialog" aria-modal="true" aria-label="Edit playlist details">
        <header className="modal__header">
          <div>
            <span className="eyebrow eyebrow--muted">Change the room</span>
            <h2>
              <Pencil size={21} /> Edit details
            </h2>
          </div>
          <button
            type="button"
            className="icon-button icon-button--soft"
            aria-label="Close"
            onClick={onClose}
          >
            <X size={18} />
          </button>
        </header>
        <form className="modal-form" onSubmit={(event) => void submit(event)}>
          <label className="field">
            <span className="field__label">Name</span>
            <input
              className="input"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              maxLength={200}
              autoFocus
            />
          </label>
          <label className="field">
            <span className="field__label">Description</span>
            <textarea
              className="input textarea"
              rows={3}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              maxLength={2000}
            />
          </label>
          <div className="field">
            <span className="field__label">Visibility</span>
            <div className="choice-row">
              <button
                type="button"
                className={`choice-card ${visibility === "private" ? "is-active" : ""}`}
                onClick={() => setVisibility("private")}
              >
                <span>
                  <strong>Private</strong>
                  <small>Only you</small>
                </span>
              </button>
              <button
                type="button"
                className={`choice-card ${visibility === "public" ? "is-active" : ""}`}
                onClick={() => setVisibility("public")}
              >
                <span>
                  <strong>Public</strong>
                  <small>Anyone on this server</small>
                </span>
              </button>
            </div>
          </div>
          {error ? (
            <div className="form-notice form-notice--error" role="alert">
              {error}
            </div>
          ) : null}
          <div className="modal__actions">
            <button type="button" className="button button--quiet" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="button button--primary" disabled={!title.trim() || busy}>
              {busy ? <LoaderCircle size={17} className="spin" /> : null} Save changes
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
