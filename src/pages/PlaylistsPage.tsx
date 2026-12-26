import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Globe2, ListMusic, LoaderCircle, Lock, Plus, Sparkles, X } from "lucide-react";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Artwork } from "../components/Artwork";
import { EmptyState, InlineError } from "../components/PageBits";
import { SmartPlaylistModal } from "../components/SmartPlaylistModal";
import { errorMessage, playlistApi } from "../lib/api";
import { formatPlaylistCount } from "../lib/dynamicPlaylists";
import { formatDate } from "../lib/format";
import { notify } from "../lib/toast";
import type { DynamicPlaylistDefinition, Playlist, SessionInfo } from "../lib/types";
import { type PlaylistCountQuery, useDynamicPlaylistCounts } from "../lib/useDynamicPlaylistCounts";

export function PlaylistsPage({ session }: { session: SessionInfo }) {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [createOpen, setCreateOpen] = useState(params.get("new") === "1");
  const [smartCreateOpen, setSmartCreateOpen] = useState(params.get("new") === "smart");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [visibility, setVisibility] = useState<"private" | "public">("private");
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const includeDynamicCounts = session.capabilities?.playlistListCounts === true;
  const playlists = useQuery({
    queryKey: ["playlists", "all", { includeDynamicCounts }],
    queryFn: () => playlistApi.all(includeDynamicCounts),
  });
  const inactiveDefinitions = useQuery({
    queryKey: ["playlist-definitions", "mine", "inactive"],
    queryFn: () => playlistApi.allDefinitions({ view: "mine", state: "inactive" }),
    staleTime: 20_000,
  });

  useEffect(() => {
    if (params.get("new") === "1") setCreateOpen(true);
    if (params.get("new") === "smart") setSmartCreateOpen(true);
  }, [params]);

  const closeCreate = useCallback(() => {
    setCreateOpen(false);
    setFormError(null);
    if (params.get("new") === "1") {
      const next = new URLSearchParams(params);
      next.delete("new");
      setParams(next, { replace: true });
    }
  }, [params, setParams]);

  function closeSmartCreate() {
    setSmartCreateOpen(false);
    if (params.get("new") === "smart") {
      const next = new URLSearchParams(params);
      next.delete("new");
      setParams(next, { replace: true });
    }
  }

  async function createPlaylist(event: FormEvent) {
    event.preventDefault();
    if (!title.trim() || busy) return;
    setBusy(true);
    setFormError(null);
    try {
      const created = await playlistApi.create({
        title: title.trim(),
        description: description.trim() || undefined,
        visibility,
      });
      await queryClient.invalidateQueries({ queryKey: ["playlists"] });
      notify("Playlist created", `${created.title} is ready for its first song.`, "success");
      closeCreate();
      navigate(`/playlists/${created.id}`);
    } catch (error) {
      setFormError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (!createOpen) return;
    const handler = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeCreate();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [createOpen, closeCreate]);

  const allPlaylists = playlists.data ?? [];
  const activeOwned = allPlaylists.filter((playlist) => playlist.owned);
  const activeOwnedIds = new Set(activeOwned.map((playlist) => playlist.id));
  const inactiveOwned = (inactiveDefinitions.data ?? [])
    .filter((definition) => definition.managementScope === "personal" && !activeOwnedIds.has(definition.id))
    .map(playlistFromDefinition);
  const inactiveIds = new Set(inactiveOwned.map((playlist) => playlist.id));
  const owned = [...activeOwned, ...inactiveOwned];
  const shared = allPlaylists.filter((playlist) => !playlist.owned && playlist.visibility === "public");
  const loading =
    playlists.isLoading ||
    (!playlists.isError && activeOwned.length === 0 && shared.length === 0 && inactiveDefinitions.isLoading);
  const counts = useDynamicPlaylistCounts(allPlaylists);

  return (
    <div className="page playlists-page">
      <header className="page-hero">
        <div>
          <span className="eyebrow">For the right moment</span>
          <h1>
            Playlists are
            <br />
            <em>little rooms.</em>
          </h1>
          <p>Gather songs for a long drive, a slow Sunday, or let a smart rule find the right ones.</p>
        </div>
        <div className="page-hero__actions">
          <button type="button" className="button button--primary" onClick={() => setCreateOpen(true)}>
            <Plus size={18} /> New playlist
          </button>
          <button type="button" className="button button--quiet" onClick={() => setSmartCreateOpen(true)}>
            <Sparkles size={18} /> New smart playlist
          </button>
        </div>
      </header>

      {loading ? (
        <div className="page-loading">
          <LoaderCircle size={20} className="spin" /> Fetching your playlists…
        </div>
      ) : playlists.isError ? (
        <InlineError message={errorMessage(playlists.error)} onRetry={() => void playlists.refetch()} />
      ) : owned.length === 0 && shared.length === 0 ? (
        <EmptyState
          icon={<ListMusic size={28} />}
          title="No playlists yet"
          message="Start a room of your own. Add tracks by hand, or describe what you want with a smart rule."
        >
          <div className="smart-playlist-empty-actions">
            <button type="button" className="button button--primary" onClick={() => setCreateOpen(true)}>
              <Plus size={18} /> Make your first playlist
            </button>
            <button type="button" className="button button--quiet" onClick={() => setSmartCreateOpen(true)}>
              <Sparkles size={18} /> New smart playlist
            </button>
          </div>
        </EmptyState>
      ) : (
        <>
          {owned.length > 0 ? (
            <section className="section">
              <div className="section-head">
                <div>
                  <span className="eyebrow eyebrow--muted">Yours</span>
                  <h2 className="section-title">Your playlists</h2>
                </div>
                <span className="library-count">{owned.length}</span>
              </div>
              <div className="playlist-grid">
                {owned.map((playlist) => (
                  <PlaylistCard
                    key={playlist.id}
                    playlist={playlist}
                    count={counts.get(playlist.id)}
                    inactive={inactiveIds.has(playlist.id)}
                  />
                ))}
              </div>
            </section>
          ) : null}

          {shared.length > 0 ? (
            <section className="section">
              <div className="section-head">
                <div>
                  <span className="eyebrow eyebrow--muted">Public on this server</span>
                  <h2 className="section-title">Shared playlists</h2>
                </div>
              </div>
              <div className="playlist-grid">
                {shared.map((playlist) => (
                  <PlaylistCard key={playlist.id} playlist={playlist} count={counts.get(playlist.id)} />
                ))}
              </div>
            </section>
          ) : null}
        </>
      )}

      {smartCreateOpen ? (
        <SmartPlaylistModal
          mode="create"
          onClose={closeSmartCreate}
          onSaved={({ playlistId }) => {
            void queryClient.invalidateQueries({ queryKey: ["playlists"] });
            void queryClient.invalidateQueries({ queryKey: ["playlist-definitions"] });
            void queryClient.invalidateQueries({ queryKey: ["playlist-count"] });
            closeSmartCreate();
            navigate(`/playlists/${playlistId}`);
          }}
        />
      ) : null}

      {createOpen ? (
        <div
          className="modal-backdrop"
          role="presentation"
          onMouseDown={(event) => event.target === event.currentTarget && closeCreate()}
        >
          <section className="modal" role="dialog" aria-modal="true" aria-label="New playlist">
            <header className="modal__header">
              <div>
                <span className="eyebrow eyebrow--muted">A new room</span>
                <h2>
                  <Sparkles size={22} /> New playlist
                </h2>
              </div>
              <button
                type="button"
                className="icon-button icon-button--soft"
                aria-label="Close"
                onClick={closeCreate}
              >
                <X size={18} />
              </button>
            </header>
            <form onSubmit={(event) => void createPlaylist(event)} className="modal-form">
              <label className="field">
                <span className="field__label">Name</span>
                <input
                  className="input"
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                  placeholder="Late-night records"
                  maxLength={200}
                  autoFocus
                />
              </label>
              <label className="field">
                <span className="field__label">
                  Description <span className="field__optional">optional</span>
                </span>
                <textarea
                  className="input textarea"
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                  placeholder="What is this playlist for?"
                  rows={3}
                  maxLength={2000}
                />
              </label>
              <div className="field">
                <span className="field__label">Who can see it?</span>
                <div className="choice-row">
                  <button
                    type="button"
                    className={`choice-card ${visibility === "private" ? "is-active" : ""}`}
                    onClick={() => setVisibility("private")}
                  >
                    <Lock size={17} />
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
                    <Globe2 size={17} />
                    <span>
                      <strong>Public</strong>
                      <small>Anyone on this server</small>
                    </span>
                  </button>
                </div>
              </div>
              {formError ? (
                <div className="form-notice form-notice--error" role="alert">
                  {formError}
                </div>
              ) : null}
              <div className="modal__actions">
                <button type="button" className="button button--quiet" onClick={closeCreate}>
                  Cancel
                </button>
                <button type="submit" className="button button--primary" disabled={!title.trim() || busy}>
                  {busy ? <LoaderCircle size={17} className="spin" /> : <Plus size={17} />}
                  Create playlist
                </button>
              </div>
            </form>
          </section>
        </div>
      ) : null}
    </div>
  );
}

function playlistFromDefinition(definition: DynamicPlaylistDefinition): Playlist {
  return {
    id: definition.id,
    ownerId: definition.ownerId,
    title: definition.title,
    description: definition.description ?? null,
    kind: "dynamic",
    visibility: definition.visibility,
    revision: definition.revision,
    entryCount: 0,
    updatedAtMillis: definition.updatedAtMillis,
    owned: true,
    artworkUrl: definition.artworkUrl ?? null,
    mqlQuery: definition.mqlQuery,
  };
}

function PlaylistCard({
  playlist,
  count,
  inactive = false,
}: {
  playlist: Playlist;
  count?: PlaylistCountQuery;
  inactive?: boolean;
}) {
  const countLabel = inactive
    ? "Inactive"
    : playlist.kind === "dynamic"
      ? count?.isLoading
        ? "Counting songs…"
        : count?.isError
          ? "Count unavailable"
          : count?.data
            ? formatPlaylistCount(count.data)
            : "Smart playlist"
      : `${playlist.entryCount} ${playlist.entryCount === 1 ? "song" : "songs"}`;
  const countTitle =
    playlist.kind === "dynamic" && count?.data?.hasMoreMatches
      ? count.data.maxTracks
        ? `This smart playlist contains ${count.data.maxTracks} items, and more tracks match its query beyond the configured cap.`
        : "More tracks match this smart playlist than its result policy displays."
      : undefined;
  return (
    <Link to={`/playlists/${playlist.id}`} className="playlist-card">
      <div className="playlist-card__art-wrap">
        <Artwork kind="playlist" id={playlist.id} size={512} className="playlist-card__art" />
      </div>
      <div className="playlist-card__row">
        <strong>{playlist.title}</strong>
        {playlist.owned ? null : <span className="soft-badge">Public</span>}
      </div>
      <span className="playlist-card__desc">{playlist.description || "No description yet."}</span>
      <span className="playlist-card__meta" title={countTitle}>
        {countLabel} ·{" "}
        {playlist.kind === "static" ? "Playlist" : playlist.kind === "dynamic" ? "Smart playlist" : "Concert"}{" "}
        · Updated {formatDate(playlist.updatedAtMillis)}
      </span>
    </Link>
  );
}
