import { Play } from "lucide-react";
import { trackArtwork } from "../lib/trackDisplay";
import type { Track } from "../lib/types";
import { Artwork } from "./Artwork";
import { FavoriteButton } from "./FavoriteButton";

type Props = {
  track: Track;
  onPlay: (track: Track) => void;
  showFavorite?: boolean;
};

export function TrackCard({ track, onPlay, showFavorite = true }: Props) {
  return (
    <article className="track-card">
      <button
        type="button"
        className="track-card__art-button"
        onClick={() => onPlay(track)}
        aria-label={`Play ${track.title}`}
      >
        <Artwork {...trackArtwork(track)} size={384} className="track-card__art" />
        <span className="track-card__play">
          <Play size={20} fill="currentColor" />
        </span>
      </button>
      <div className="track-card__copy">
        <button type="button" className="track-card__title" onClick={() => onPlay(track)} title={track.title}>
          {track.title}
        </button>
        <span className="track-card__artist" title={track.artistName ?? undefined}>
          {track.artistName ?? "Unknown artist"}
        </span>
      </div>
      {showFavorite ? (
        <FavoriteButton
          kind="track"
          id={track.id}
          initial={track.favorite}
          label={track.title}
          size={16}
          className="track-card__favorite"
        />
      ) : null}
    </article>
  );
}
