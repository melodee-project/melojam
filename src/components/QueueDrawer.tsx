import { ChevronDown, ChevronUp, ListMusic, Trash2, X } from "lucide-react";
import { useEffect } from "react";
import { formatDuration } from "../lib/format";
import { usePlayerStore } from "../lib/playerStore";
import { trackArtist, trackArtwork } from "../lib/trackDisplay";
import { Artwork } from "./Artwork";

type Props = {
  onClose: () => void;
};

export function QueueDrawer({ onClose }: Props) {
  const snapshot = usePlayerStore((state) => state.snapshot);
  const queue = usePlayerStore((state) => state.queue);
  const playIndex = usePlayerStore((state) => state.playIndex);
  const removeEntry = usePlayerStore((state) => state.removeEntry);
  const moveEntry = usePlayerStore((state) => state.moveEntry);
  const clear = usePlayerStore((state) => state.clear);
  const setAutoplay = usePlayerStore((state) => state.setAutoplay);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [onClose]);

  const entries = queue?.entries ?? [];

  return (
    <>
      <button type="button" className="drawer-scrim" aria-label="Close queue" onClick={onClose} />
      <aside className="queue-drawer" role="dialog" aria-modal="true" aria-label="Playback queue">
        <header className="queue-drawer__header">
          <div>
            <span className="eyebrow eyebrow--muted">Up next</span>
            <h2>
              <ListMusic size={21} /> Queue
            </h2>
          </div>
          <div className="queue-drawer__header-actions">
            {entries.length > 0 ? (
              <button
                type="button"
                className="button button--quiet button--small"
                onClick={() => void clear()}
              >
                Clear
              </button>
            ) : null}
            <button
              type="button"
              className="icon-button icon-button--soft"
              aria-label="Close queue"
              onClick={onClose}
            >
              <X size={18} />
            </button>
          </div>
        </header>

        <div className="queue-autoplay">
          <div className="queue-autoplay__copy">
            <strong>Keep playing</strong>
            <span>Continue with similar tracks when the queue ends.</span>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={snapshot?.autoplay ?? false}
            aria-label="Keep playing similar tracks after the queue"
            className={`switch ${snapshot?.autoplay ? "is-on" : ""}`}
            disabled={!snapshot}
            onClick={() => void setAutoplay(!snapshot?.autoplay)}
          >
            <span />
          </button>
        </div>
        {snapshot?.autoplay && (snapshot.autoplayPending || snapshot.autoplayError) ? (
          <p
            className={`queue-autoplay__status ${snapshot.autoplayError ? "is-error" : ""}`}
            role={snapshot.autoplayError ? "alert" : "status"}
          >
            {snapshot.autoplayError ?? "Looking for more tracks…"}
          </p>
        ) : null}

        {entries.length === 0 ? (
          <div className="empty-state empty-state--compact">
            <div className="empty-state__icon">
              <ListMusic size={24} />
            </div>
            <h3>Your queue is quiet</h3>
            <p>Play an album, artist or playlist and the songs will appear here.</p>
          </div>
        ) : (
          <div className="queue-list">
            {snapshot?.shuffle ? (
              <div className="queue-note">Shuffle is on. Next picks a random song from what remains.</div>
            ) : null}
            {entries.map((entry, index) => {
              const current = entry.occurrenceId === snapshot?.currentOccurrenceId;
              return (
                <div key={entry.occurrenceId} className={`queue-row ${current ? "is-current" : ""}`}>
                  <button
                    type="button"
                    className="queue-row__play"
                    aria-label={current ? "Current track" : `Play ${entry.track.title}`}
                    onClick={() => void playIndex(index)}
                    disabled={current}
                  >
                    <Artwork {...trackArtwork(entry.track)} size={96} className="queue-row__art" />
                    <span className="queue-row__index">
                      {current ? (
                        <span className="equalizer" role="img" aria-label="Now playing">
                          <i />
                          <i />
                          <i />
                        </span>
                      ) : (
                        index + 1
                      )}
                    </span>
                  </button>
                  <button
                    type="button"
                    className="queue-row__copy"
                    onClick={() => void playIndex(index)}
                    disabled={current}
                  >
                    <strong>{entry.track.title}</strong>
                    <span>{trackArtist(entry.track).name ?? "Unknown artist"}</span>
                  </button>
                  <span className="queue-row__duration">{formatDuration(entry.track.durationMs)}</span>
                  <button
                    type="button"
                    className="icon-button icon-button--tiny queue-row__move"
                    aria-label={`Move ${entry.track.title} up in the queue`}
                    disabled={index === 0}
                    onClick={() => void moveEntry(entry.occurrenceId, -1)}
                    title="Move up"
                  >
                    <ChevronUp size={15} />
                  </button>
                  <button
                    type="button"
                    className="icon-button icon-button--tiny queue-row__move"
                    aria-label={`Move ${entry.track.title} down in the queue`}
                    disabled={index === entries.length - 1}
                    onClick={() => void moveEntry(entry.occurrenceId, 1)}
                    title="Move down"
                  >
                    <ChevronDown size={15} />
                  </button>
                  <button
                    type="button"
                    className="icon-button icon-button--tiny queue-row__remove"
                    aria-label={`Remove ${entry.track.title} from queue`}
                    disabled={current}
                    onClick={() => void removeEntry(entry.occurrenceId)}
                    title={current ? "Skip to another track before removing this one" : "Remove from queue"}
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </aside>
    </>
  );
}
