import { ChevronDown, ListMusic, Pause, Play, SkipBack, SkipForward } from "lucide-react";
import { useEffect } from "react";
import { Link } from "react-router-dom";
import { useAccountStore } from "../lib/account";
import { usePlayerStore } from "../lib/playerStore";
import { trackArtist, trackArtwork } from "../lib/trackDisplay";
import { Artwork } from "./Artwork";
import { Avatar } from "./Avatar";
import { FeedbackControls } from "./FeedbackControls";
import { ReleaseYear } from "./ReleaseYear";

type Props = {
  onClose: () => void;
  onOpenQueue: () => void;
};

export function NowPlayingOverlay({ onClose, onOpenQueue }: Props) {
  const snapshot = usePlayerStore((state) => state.snapshot);
  const toggle = usePlayerStore((state) => state.toggle);
  const next = usePlayerStore((state) => state.next);
  const previous = usePlayerStore((state) => state.previous);
  const track = snapshot?.currentTrack;
  const account = useAccountStore((state) => state.account);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [onClose]);

  if (!track) return null;
  const loading = snapshot?.status === "loading";
  const artist = trackArtist(track);
  const artwork = trackArtwork(track);

  return (
    <div className="now-playing" role="dialog" aria-modal="true" aria-label="Now playing">
      <div className="now-playing__wash" aria-hidden="true">
        <Artwork {...artwork} size={256} className="now-playing__wash-art" />
      </div>
      <div className="now-playing__grain" aria-hidden="true" />

      <header className="now-playing__header">
        <div>
          <span className="eyebrow eyebrow--muted">Now playing</span>
          <strong>From your Melodee library</strong>
        </div>
        <div className="now-playing__header-actions">
          <button type="button" className="button button--quiet" onClick={onOpenQueue}>
            <ListMusic size={17} />
            Queue {snapshot?.queueLength ? <span className="count-chip">{snapshot.queueLength}</span> : null}
          </button>
          <button
            type="button"
            className="icon-button icon-button--soft"
            aria-label="Close now playing"
            onClick={onClose}
          >
            <ChevronDown size={20} />
          </button>
        </div>
      </header>

      <div className="now-playing__body">
        <div className="now-playing__art-wrap">
          <div className="now-playing__art-glow" aria-hidden="true" />
          <Artwork
            {...artwork}
            size={768}
            className="now-playing__art"
            priority
            alt={`Cover for ${track.title}`}
          />
        </div>

        <div className="now-playing__info">
          <div className="now-playing__eyebrow">
            <span className="status-dot" />
            {loading ? "Warming up the audio" : snapshot?.isPlaying ? "Playing" : "Paused"}
          </div>
          <h1>{track.title}</h1>
          <div className="now-playing__meta">
            {artist.id && artist.name ? (
              <Link to={`/artists/${artist.id}`} onClick={onClose} className="text-link">
                {artist.name}
              </Link>
            ) : (
              <span>{artist.name ?? "Unknown artist"}</span>
            )}
            {track.releaseId && track.releaseTitle ? (
              <>
                <span className="dot-separator">·</span>
                <Link
                  to={`/releases/${track.releaseId}`}
                  onClick={onClose}
                  className="text-link text-link--muted"
                >
                  {track.releaseTitle}
                </Link>
                <ReleaseYear year={track.releaseYear} />
              </>
            ) : null}
          </div>

          <FeedbackControls
            key={track.id}
            kind="track"
            id={track.id}
            name={track.title}
            fetchState
            allowRating
            className="now-playing__feedback"
          />

          <div className="now-playing__transport">
            <button
              type="button"
              className="circle-button circle-button--large circle-button--ghost"
              aria-label="Previous track"
              onClick={() => void previous()}
              disabled={!snapshot?.canGoPrevious}
            >
              <SkipBack size={25} fill="currentColor" />
            </button>
            <button
              type="button"
              className="circle-button circle-button--hero"
              aria-label={snapshot?.isPlaying ? "Pause" : "Play"}
              onClick={() => void toggle()}
            >
              {loading ? (
                <span className="spinner spinner--light" />
              ) : snapshot?.isPlaying ? (
                <Pause size={28} fill="currentColor" />
              ) : (
                <Play size={28} fill="currentColor" />
              )}
            </button>
            <button
              type="button"
              className="circle-button circle-button--large circle-button--ghost"
              aria-label="Next track"
              onClick={() => void next()}
              disabled={!snapshot?.canGoNext}
            >
              <SkipForward size={25} fill="currentColor" />
            </button>
          </div>

          <div className="now-playing__aside">
            {account ? (
              <div className="now-playing__listener">
                <Avatar
                  revision={account.avatarRevision}
                  displayName={account.displayName}
                  size={48}
                  className="now-playing__listener-avatar"
                  priority
                />
                <div>
                  <span className="eyebrow eyebrow--muted">Listening as</span>
                  <strong>{account.displayName}</strong>
                </div>
              </div>
            ) : null}
            <div className="now-playing__aside-rule" />
            <p>
              {snapshot?.shuffle ? "Shuffle is on." : "Queue is playing in order."}{" "}
              {snapshot?.queueLength
                ? `${snapshot.queueLength} ${snapshot.queueLength === 1 ? "song" : "songs"} in this queue.`
                : ""}
            </p>
            <button type="button" className="text-button" onClick={onOpenQueue}>
              Open the queue
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
