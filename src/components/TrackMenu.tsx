import { Disc3, ListPlus, MoreHorizontal, Play, Plus, UserRound } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { usePlayerStore } from "../lib/playerStore";
import { openPlaylistPicker } from "../lib/playlistPicker";
import type { QueueTrack } from "../lib/types";
import { FeedbackControls } from "./FeedbackControls";

type Props = {
  track: QueueTrack;
  compact?: boolean;
};

export function TrackMenu({ track, compact = false }: Props) {
  const navigate = useNavigate();
  const detailsRef = useRef<HTMLDetailsElement>(null);
  const [open, setOpen] = useState(false);
  const [flip, setFlip] = useState(false);
  const enqueue = usePlayerStore((state) => state.enqueue);

  const close = useCallback(() => {
    const details = detailsRef.current;
    if (!details) return;
    details.open = false;
    setOpen(false);
    setFlip(false);
    details
      .closest<HTMLElement>(".track-row, .playlist-row, .release-track-row")
      ?.removeAttribute("data-menu-open");
  }, []);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (detailsRef.current && !detailsRef.current.contains(event.target as Node)) {
        close();
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        close();
        detailsRef.current?.querySelector<HTMLElement>("summary")?.focus();
      }
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open, close]);

  return (
    <details
      className={`track-menu ${compact ? "track-menu--compact" : ""} ${flip ? "track-menu--up" : ""}`}
      ref={detailsRef}
      onToggle={(event) => {
        const nextOpen = event.currentTarget.open;
        setOpen(nextOpen);
        const row = event.currentTarget.closest<HTMLElement>(".track-row, .playlist-row, .release-track-row");
        if (nextOpen) {
          const rect = event.currentTarget.getBoundingClientRect();
          setFlip(window.innerHeight - rect.bottom < 340);
          row?.setAttribute("data-menu-open", "true");
        } else {
          setFlip(false);
          row?.removeAttribute("data-menu-open");
        }
      }}
    >
      <summary aria-label={`More actions for ${track.title}`} title="More actions">
        <MoreHorizontal size={18} />
      </summary>
      <div className="track-menu__panel">
        {open ? (
          <div className="track-menu__feedback">
            <span className="track-menu__section-label">Your feedback</span>
            <FeedbackControls
              kind="track"
              id={track.id}
              name={track.title}
              fetchState
              allowRating
              variant="menu"
            />
          </div>
        ) : null}
        <div className="track-menu__divider" />
        <div className="track-menu__actions">
          <button
            type="button"
            onClick={() => {
              close();
              void enqueue([track], "next");
            }}
          >
            <Play size={15} />
            Play next
          </button>
          <button
            type="button"
            onClick={() => {
              close();
              void enqueue([track], "end");
            }}
          >
            <Plus size={15} />
            Add to queue
          </button>
          <button
            type="button"
            onClick={() => {
              close();
              openPlaylistPicker([track]);
            }}
          >
            <ListPlus size={15} />
            Add to playlist
          </button>
          {track.artistId ? (
            <button
              type="button"
              onClick={() => {
                close();
                navigate(`/artists/${track.artistId}`);
              }}
            >
              <UserRound size={15} />
              Go to artist
            </button>
          ) : null}
          {track.releaseId ? (
            <button
              type="button"
              onClick={() => {
                close();
                navigate(`/releases/${track.releaseId}`);
              }}
            >
              <Disc3 size={15} />
              Go to release
            </button>
          ) : null}
        </div>
      </div>
    </details>
  );
}
