import { Link } from "react-router-dom";
import type { Artist, Release } from "../lib/types";
import { Artwork } from "./Artwork";

export function ArtistCard({ artist }: { artist: Artist }) {
  return (
    <Link to={`/artists/${artist.id}`} className="artist-tile">
      <div className="artist-tile__art-wrap">
        <Artwork kind="artist" id={artist.id} size={384} className="artist-tile__art" />
      </div>
      <strong className="artist-tile__name">{artist.name}</strong>
      <span className="artist-tile__sub">Artist</span>
    </Link>
  );
}

export function ReleaseCard({ release }: { release: Release }) {
  return (
    <Link to={`/releases/${release.id}`} className="release-tile">
      <div className="release-tile__art-wrap">
        <Artwork kind="release" id={release.id} size={384} className="release-tile__art" />
      </div>
      <strong className="release-tile__name">{release.title}</strong>
      <span className="release-tile__sub">
        {release.mainArtist.name} · {release.originalYear}
      </span>
    </Link>
  );
}
