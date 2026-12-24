import { Pause, Play, SkipBack, SkipForward } from "lucide-react";
import { useState } from "react";
import { formatDuration } from "../lib/format";
import { usePlayerStore } from "../lib/playerStore";
import { trackArtist, trackArtwork } from "../lib/trackDisplay";
import { Artwork } from "./Artwork";

export function MiniPlayer() {
  const snapshot = usePlayerStore((state) => state.snapshot);
  const toggle = usePlayerStore((state) => state.toggle);
  const next = usePlayerStore((state) => state.next);
  const previous = usePlayerStore((state) => state.previous);
  const seek = usePlayerStore((state) => state.seek);
  const [pendingSeek, setPendingSeek] = useState<{ occurrenceId: string; value: number } | null>(null);
  const track = snapshot?.currentTrack;
  const currentOccurrenceId = snapshot?.currentOccurrenceId ?? null;
  const artist = track ? trackArtist(track) : null;
  const artwork = track ? trackArtwork(track) : null;
  const duration = snapshot?.durationMs ?? 0;
  const position = Math.min(snapshot?.positionMs ?? 0, duration || 0);
  const pendingValue =
    currentOccurrenceId && pendingSeek?.occurrenceId === currentOccurrenceId ? pendingSeek.value : null;
  const displayPosition = pendingValue ?? position;
  const loading = snapshot?.status === "loading";

  const commitSeek = () => {
    if (!currentOccurrenceId || pendingSeek?.occurrenceId !== currentOccurrenceId) return;
    const value = pendingSeek.value;
    setPendingSeek(null);
    void seek(value);
  };

  return (
    <div className="mini-player">
      <div className="mini-player__art">
        {artwork ? (
          <Artwork {...artwork} size={256} className="mini-player__artwork" priority />
        ) : (
          <img src="/logo.png" alt="" className="mini-player__mark" />
        )}
      </div>
      <div className="mini-player__body">
        <div className="mini-player__meta">
          <strong title={track?.title}>{track?.title ?? "Nothing playing"}</strong>
          <span title={artist?.name ?? undefined}>
            {artist?.name ?? (track ? "Unknown artist" : "Choose a track in MeloJam")}
          </span>
        </div>
        <div className="mini-player__transport">
          <button
            type="button"
            className="transport-button"
            aria-label="Previous"
            disabled={!snapshot?.canGoPrevious}
            onClick={() => void previous()}
          >
            <SkipBack size={17} fill="currentColor" />
          </button>
          <button
            type="button"
            className="play-button play-button--small"
            aria-label={snapshot?.isPlaying ? "Pause" : "Play"}
            disabled={!track}
            onClick={() => void toggle()}
          >
            {loading ? (
              <span className="spinner spinner--light" />
            ) : snapshot?.isPlaying ? (
              <Pause size={18} fill="currentColor" />
            ) : (
              <Play size={18} fill="currentColor" />
            )}
          </button>
          <button
            type="button"
            className="transport-button"
            aria-label="Next"
            disabled={!snapshot?.canGoNext}
            onClick={() => void next()}
          >
            <SkipForward size={17} fill="currentColor" />
          </button>
        </div>
        <div className="mini-player__seek">
          <span>{formatDuration(displayPosition)}</span>
          <input
            type="range"
            min={0}
            max={duration || 1}
            step={1000}
            value={duration > 0 ? displayPosition : 0}
            aria-label="Seek"
            disabled={!track || duration <= 0 || loading}
            onChange={(event) => {
              if (currentOccurrenceId) {
                setPendingSeek({
                  occurrenceId: currentOccurrenceId,
                  value: Number(event.target.value),
                });
              }
            }}
            onMouseUp={commitSeek}
            onTouchEnd={commitSeek}
            onKeyUp={(event) => {
              if (["ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown"].includes(event.key)) {
                commitSeek();
              }
            }}
            onBlur={commitSeek}
          />
          <span>{formatDuration(duration || null)}</span>
        </div>
      </div>
    </div>
  );
}
