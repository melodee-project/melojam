import {
  AppWindow,
  ListMusic,
  Maximize2,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Volume1,
  Volume2,
  VolumeX,
} from "lucide-react";
import { type CSSProperties, useEffect, useState } from "react";
import { errorMessage, playerCommands } from "../lib/api";
import { formatDuration } from "../lib/format";
import { mediaKeyAction } from "../lib/mediaKeys";
import { usePlayerStore } from "../lib/playerStore";
import { notify } from "../lib/toast";
import { trackArtist, trackArtwork } from "../lib/trackDisplay";
import type { RepeatMode } from "../lib/types";
import { Artwork } from "./Artwork";
import { NowPlayingOverlay } from "./NowPlayingOverlay";
import { QueueDrawer } from "./QueueDrawer";

const repeatOrder: RepeatMode[] = ["off", "all", "one"];

export function PlayerBar() {
  const snapshot = usePlayerStore((state) => state.snapshot);
  const toggle = usePlayerStore((state) => state.toggle);
  const next = usePlayerStore((state) => state.next);
  const previous = usePlayerStore((state) => state.previous);
  const seek = usePlayerStore((state) => state.seek);
  const setVolume = usePlayerStore((state) => state.setVolume);
  const setShuffle = usePlayerStore((state) => state.setShuffle);
  const setRepeat = usePlayerStore((state) => state.setRepeat);
  const [nowPlayingOpen, setNowPlayingOpen] = useState(false);
  const [queueOpen, setQueueOpen] = useState(false);
  const [showError, setShowError] = useState(false);
  const track = snapshot?.currentTrack;
  const artist = track ? trackArtist(track) : null;
  const artwork = track ? trackArtwork(track) : null;
  const loading = snapshot?.status === "loading";
  const duration = snapshot?.durationMs ?? 0;

  useEffect(() => {
    if (!snapshot?.error) return;
    setShowError(true);
    const timer = window.setTimeout(() => setShowError(false), 8000);
    return () => window.clearTimeout(timer);
  }, [snapshot?.error]);

  useEffect(() => {
    if (!track) {
      setNowPlayingOpen(false);
      setQueueOpen(false);
    }
  }, [track]);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const interactive =
        target &&
        (["INPUT", "TEXTAREA", "SELECT", "BUTTON", "A"].includes(target.tagName) || target.isContentEditable);
      if (event.code === "Space" && !interactive && !event.metaKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault();
        if (usePlayerStore.getState().snapshot?.currentTrack) void toggle();
      }
      if (!interactive) {
        const action = mediaKeyAction(event.key);
        if (action) {
          event.preventDefault();
          if (action === "toggle") void toggle();
          else if (action === "next") void next();
          else if (action === "previous") void previous();
          else if (action === "stop" && usePlayerStore.getState().snapshot?.isPlaying) {
            void toggle();
          }
        }
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [next, previous, toggle]);

  const repeatMode = snapshot?.repeatMode ?? "off";
  const cycleRepeat = () => {
    const nextMode = repeatOrder[(repeatOrder.indexOf(repeatMode) + 1) % repeatOrder.length];
    void setRepeat(nextMode);
  };
  const openQueue = () => {
    setNowPlayingOpen(false);
    setQueueOpen(true);
  };
  const toggleNowPlaying = () => {
    if (nowPlayingOpen) {
      setNowPlayingOpen(false);
      return;
    }
    setQueueOpen(false);
    setNowPlayingOpen(true);
  };

  return (
    <>
      {showError && snapshot?.error ? (
        <div className="player-error" role="alert">
          <span>{snapshot.error}</span>
        </div>
      ) : null}

      <footer className={`playerbar ${track ? "" : "playerbar--empty"}`}>
        <div className="playerbar__track">
          {track ? (
            <>
              <button
                type="button"
                className="playerbar__art-button"
                onClick={() => setNowPlayingOpen(true)}
                aria-label="Open now playing"
              >
                {artwork ? <Artwork {...artwork} size={192} className="playerbar__art" priority /> : null}
              </button>
              <div className="playerbar__meta">
                <button
                  type="button"
                  className="playerbar__title"
                  onClick={() => setNowPlayingOpen(true)}
                  title={track.title}
                >
                  {track.title}
                </button>
                <button
                  type="button"
                  className="playerbar__artist"
                  onClick={() => setNowPlayingOpen(true)}
                  title={artist?.name ?? "Unknown artist"}
                >
                  {artist?.name ?? "Unknown artist"}
                </button>
              </div>
            </>
          ) : (
            <div className="playerbar__idle">
              <span className="playerbar__idle-mark">
                <img src="/logo.png" alt="" />
              </span>
              <div>
                <strong>Nothing playing</strong>
                <span>Pick a record, a playlist, or a song from your library.</span>
              </div>
            </div>
          )}
        </div>

        <div className="playerbar__center">
          <div className="playerbar__transport">
            <button
              type="button"
              className={`transport-button ${snapshot?.shuffle ? "is-active" : ""}`}
              aria-label="Shuffle"
              aria-pressed={snapshot?.shuffle ?? false}
              title={snapshot?.shuffle ? "Shuffle on" : "Shuffle off"}
              disabled={!track}
              onClick={() => void setShuffle(!snapshot?.shuffle)}
            >
              <Shuffle size={17} />
            </button>
            <button
              type="button"
              className="transport-button"
              aria-label="Previous"
              onClick={() => void previous()}
              disabled={!snapshot?.canGoPrevious}
            >
              <SkipBack size={19} fill="currentColor" />
            </button>
            <button
              type="button"
              className="play-button"
              aria-label={snapshot?.isPlaying ? "Pause" : "Play"}
              onClick={() => void toggle()}
              disabled={!track}
            >
              {loading ? (
                <span className="spinner spinner--light" />
              ) : snapshot?.isPlaying ? (
                <Pause size={21} fill="currentColor" />
              ) : (
                <Play size={21} fill="currentColor" />
              )}
            </button>
            <button
              type="button"
              className="transport-button"
              aria-label="Next"
              onClick={() => void next()}
              disabled={!snapshot?.canGoNext}
            >
              <SkipForward size={19} fill="currentColor" />
            </button>
            <button
              type="button"
              className={`transport-button ${repeatMode !== "off" ? "is-active" : ""}`}
              aria-label={`Repeat ${repeatMode}`}
              title={`Repeat ${repeatMode}`}
              disabled={!track}
              onClick={cycleRepeat}
            >
              {repeatMode === "one" ? <Repeat1 size={17} /> : <Repeat size={17} />}
            </button>
          </div>
          <div className="playerbar__scrubber">
            <span>{formatDuration(snapshot?.positionMs ?? 0)}</span>
            <SeekBar
              positionMs={snapshot?.positionMs ?? 0}
              durationMs={duration}
              disabled={!track || duration <= 0 || loading}
              onSeek={(value) => void seek(value)}
            />
            <span>{formatDuration(duration || null)}</span>
          </div>
        </div>

        <div className="playerbar__tools">
          <button
            type="button"
            className="transport-button playerbar__mini"
            aria-label="Open mini player"
            title="Mini player"
            onClick={() => {
              void playerCommands.showMiniPlayer().catch((error) => {
                notify("Mini player", errorMessage(error), "error");
              });
            }}
          >
            <AppWindow size={16} />
          </button>
          <button
            type="button"
            className="transport-button playerbar__expand"
            aria-label={nowPlayingOpen ? "Close now playing" : "Now playing"}
            aria-expanded={nowPlayingOpen}
            title={nowPlayingOpen ? "Close now playing" : "Now playing"}
            onClick={toggleNowPlaying}
            disabled={!track}
          >
            <Maximize2 size={16} />
          </button>
          <button
            type="button"
            className="transport-button playerbar__queue-button"
            aria-label="Queue"
            title="Queue"
            onClick={openQueue}
          >
            <ListMusic size={18} />
            {snapshot?.queueLength ? <span className="queue-count">{snapshot.queueLength}</span> : null}
          </button>
          <VolumeControl volume={snapshot?.volume ?? 0.8} onVolume={(value) => void setVolume(value)} />
        </div>
      </footer>

      {nowPlayingOpen && track ? (
        <NowPlayingOverlay onClose={() => setNowPlayingOpen(false)} onOpenQueue={openQueue} />
      ) : null}
      {queueOpen ? <QueueDrawer onClose={() => setQueueOpen(false)} /> : null}
    </>
  );
}

function SeekBar({
  positionMs,
  durationMs,
  disabled,
  onSeek,
}: {
  positionMs: number;
  durationMs: number;
  disabled: boolean;
  onSeek: (value: number) => void;
}) {
  const [dragValue, setDragValue] = useState<number | null>(null);
  const value = Math.min(dragValue ?? positionMs, durationMs);
  const percentage = durationMs > 0 ? Math.max(0, Math.min(100, (value / durationMs) * 100)) : 0;

  useEffect(() => {
    if (dragValue === null) return;
    const finish = () => {
      onSeek(dragValue);
      setDragValue(null);
    };
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
    return () => {
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
    };
  }, [dragValue, onSeek]);

  return (
    <input
      type="range"
      className="range range--progress"
      min={0}
      max={Math.max(1000, durationMs)}
      step={1000}
      value={value}
      disabled={disabled}
      aria-label="Seek"
      style={{ "--pct": `${percentage}%` } as CSSProperties}
      onChange={(event) => setDragValue(Number(event.target.value))}
      onKeyUp={(event) => {
        if (event.key !== "Tab") {
          onSeek(Number((event.target as HTMLInputElement).value));
          setDragValue(null);
        }
      }}
    />
  );
}

function VolumeControl({ volume, onVolume }: { volume: number; onVolume: (value: number) => void }) {
  const [draft, setDraft] = useState<number | null>(null);
  const value = draft ?? volume;
  const [lastAudible, setLastAudible] = useState(0.8);
  const percentage = Math.round(value * 100);

  useEffect(() => {
    if (draft === null) return;
    const finish = () => {
      onVolume(draft);
      setDraft(null);
    };
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
    return () => {
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
    };
  }, [draft, onVolume]);

  const Icon = value <= 0.001 ? VolumeX : value < 0.5 ? Volume1 : Volume2;

  return (
    <div className="volume-control">
      <button
        type="button"
        className="transport-button"
        aria-label={value <= 0.001 ? "Unmute" : "Mute"}
        title={value <= 0.001 ? "Unmute" : "Mute"}
        onClick={() => {
          if (value <= 0.001) {
            onVolume(lastAudible || 0.8);
          } else {
            setLastAudible(value);
            onVolume(0);
          }
        }}
      >
        <Icon size={17} />
      </button>
      <input
        type="range"
        className="range range--volume"
        min={0}
        max={1}
        step={0.01}
        value={value}
        aria-label="Volume"
        style={{ "--pct": `${percentage}%` } as CSSProperties}
        onChange={(event) => setDraft(Number(event.target.value))}
        onKeyUp={(event) => {
          const nextValue = Number((event.target as HTMLInputElement).value);
          onVolume(nextValue);
          setDraft(null);
        }}
      />
    </div>
  );
}
