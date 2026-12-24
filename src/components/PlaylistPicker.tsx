import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, ListPlus, LoaderCircle, Plus, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { errorMessage, playlistApi } from "../lib/api";
import { usePlaylistPickerStore } from "../lib/playlistPicker";
import { notify } from "../lib/toast";

export function PlaylistPicker() {
  const tracks = usePlaylistPickerStore((state) => state.tracks);
  const close = usePlaylistPickerStore((state) => state.close);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [doneId, setDoneId] = useState<string | null>(null);

  const playlists = useQuery({
    queryKey: ["playlists", "owned", "picker"],
    queryFn: () => playlistApi.allOwned(),
    enabled: tracks !== null,
  });

  useEffect(() => {
    if (tracks === null) return;
    setDoneId(null);
    setBusyId(null);
  }, [tracks]);

  useEffect(() => {
    if (!tracks) return;
    const handler = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [tracks, close]);

  if (!tracks || tracks.length === 0) return null;

  async function addTo(playlistId: string) {
    if (!tracks || busyId) return;
    setBusyId(playlistId);
    try {
      const detail = await playlistApi.detail(playlistId);
      const available = tracks.filter((track) => track.available !== false);
      if (available.length === 0) {
        notify("Nothing to add", "Those tracks are not currently available.", "error");
        return;
      }
      await playlistApi.importEntries({
        mode: "append",
        idempotencyKey: crypto.randomUUID(),
        playlistId,
        revision: detail.revision,
        entries: available.map((track) => ({ trackId: track.id })),
      });
      setDoneId(playlistId);
      void queryClient.invalidateQueries({ queryKey: ["playlists"] });
      void queryClient.invalidateQueries({ queryKey: ["playlist", playlistId] });
      notify(
        "Added to playlist",
        `${available.length === 1 ? available[0].title : `${available.length} tracks`} added to ${detail.title}.`,
        "success",
      );
      window.setTimeout(() => close(), 420);
    } catch (error) {
      notify("Could not update playlist", errorMessage(error), "error");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onMouseDown={(event) => event.target === event.currentTarget && close()}
    >
      <section className="modal playlist-picker" role="dialog" aria-modal="true" aria-label="Add to playlist">
        <header className="modal__header">
          <div>
            <span className="eyebrow eyebrow--muted">Save for later</span>
            <h2>
              <ListPlus size={22} /> Add to playlist
            </h2>
          </div>
          <button type="button" className="icon-button icon-button--soft" onClick={close} aria-label="Close">
            <X size={18} />
          </button>
        </header>

        <p className="modal__lead">
          Adding{" "}
          {tracks.length === 1 ? <strong>{tracks[0].title}</strong> : <strong>{tracks.length} tracks</strong>}{" "}
          to one of your static playlists.
        </p>

        <div className="playlist-picker__list">
          {playlists.isLoading ? (
            <div className="modal__loading">
              <LoaderCircle size={19} className="spin" /> Looking for your playlists…
            </div>
          ) : null}
          {!playlists.isLoading &&
          (playlists.data ?? []).filter((playlist) => playlist.kind === "static").length === 0 ? (
            <div className="empty-state empty-state--compact">
              <div className="empty-state__icon">
                <ListPlus size={23} />
              </div>
              <h3>No static playlists yet</h3>
              <p>Create a playlist first, then come back here to fill it.</p>
              <button
                type="button"
                className="button button--primary"
                onClick={() => {
                  close();
                  navigate("/playlists?new=1");
                }}
              >
                <Plus size={17} /> New playlist
              </button>
            </div>
          ) : null}
          {(playlists.data ?? [])
            .filter((playlist) => playlist.kind === "static")
            .map((playlist) => (
              <button
                key={playlist.id}
                type="button"
                className="playlist-pick-row"
                disabled={busyId !== null}
                onClick={() => void addTo(playlist.id)}
              >
                <span className="playlist-pick-row__badge">{playlist.title.slice(0, 1).toUpperCase()}</span>
                <span className="playlist-pick-row__copy">
                  <strong>{playlist.title}</strong>
                  <small>
                    {playlist.entryCount} {playlist.entryCount === 1 ? "song" : "songs"} ·{" "}
                    {playlist.visibility}
                  </small>
                </span>
                {busyId === playlist.id ? (
                  <LoaderCircle size={19} className="spin" />
                ) : doneId === playlist.id ? (
                  <Check size={19} />
                ) : (
                  <Plus size={19} />
                )}
              </button>
            ))}
        </div>
      </section>
    </div>
  );
}
