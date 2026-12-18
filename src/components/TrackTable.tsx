import { Play } from "lucide-react";
import { trackToQueue } from "../lib/api";
import { formatDuration } from "../lib/format";
import { usePlayerStore } from "../lib/playerStore";
import type { Track } from "../lib/types";
import { Artwork } from "./Artwork";
import { FavoriteButton } from "./FavoriteButton";
import { TrackMenu } from "./TrackMenu";

type Props = {
  tracks: Track[];
  showHeader?: boolean;
  showFavorite?: boolean;
  showRelease?: boolean;
  label?: string;
};

export function TrackTable({ tracks, showHeader = true, showFavorite = true, showRelease = true, label }: Props) {
  const queue = tracks.map(trackToQueue);

  function playAt(index: number) {
    void usePlayerStore.getState().playTracks(queue, index);
  }

  if (tracks.length === 0) return null;

  return (
    <div className="track-table" role="table" aria-label={label ?? "Tracks"}>
      {showHeader ? (
        <div className="track-table__head" role="row">
          <span>#</span>
          <span />
          <span>Title</span>
          {showRelease ? <span>Release</span> : null}
          <span>Time</span>
          <span />
          <span />
        </div>
      ) : null}
      <div className="track-table__body" role="rowgroup">
        {tracks.map((track, index) => (
          <div className="track-row" role="row" key={`${track.id}-${index}`}>
            <button type="button" className="track-row__index" onClick={() => playAt(index)} aria-label={`Play ${track.title}`}>
              <span>{index + 1}</span>
              <Play size={15} fill="currentColor" />
            </button>
            <Artwork kind="track" id={track.id} size={112} className="track-row__art" />
            <div className="track-row__main">
              <button type="button" className="track-row__title" onClick={() => playAt(index)} title={track.title}>
                {track.title}
              </button>
              <span className="track-row__sub">{track.artistName ?? "Unknown artist"}</span>
            </div>
            {showRelease ? (
              <span className="track-row__release" title={track.releaseTitle ?? undefined}>
                {track.releaseTitle ?? "—"}
              </span>
            ) : null}
            <span className="track-row__duration">{formatDuration(track.durationMs)}</span>
            {showFavorite ? (
              <FavoriteButton
                kind="track"
                id={track.id}
                initial={track.favorite}
                label={track.title}
                size={17}
                className="track-row__favorite"
              />
            ) : <span />}
            <TrackMenu track={queue[index]} />
          </div>
        ))}
      </div>
    </div>
  );
}
