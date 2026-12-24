import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Play, Search, Shuffle, Sparkles, WandSparkles } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { Artwork } from "../components/Artwork";
import { Avatar } from "../components/Avatar";
import { EmptyState, InlineError } from "../components/PageBits";
import { TrackCard } from "../components/TrackCard";
import { catalogApi, trackToQueue } from "../lib/api";
import { greeting } from "../lib/format";
import { usePlayerStore } from "../lib/playerStore";
import { trackArtwork } from "../lib/trackDisplay";
import type { RecentTrack, Track } from "../lib/types";

const RANDOM_SKELETON_KEYS = [
  "random-1",
  "random-2",
  "random-3",
  "random-4",
  "random-5",
  "random-6",
  "random-7",
];
const RELEASE_SKELETON_KEYS = ["release-1", "release-2", "release-3", "release-4"];
const ARTIST_SKELETON_KEYS = ["artist-1", "artist-2", "artist-3", "artist-4", "artist-5"];

type Props = {
  displayName: string;
  avatarRevision: number | null;
};

function recentToTrack(recent: RecentTrack): Track {
  return {
    id: recent.trackId,
    title: recent.title,
    favorite: false,
    artistId: recent.artistId ?? null,
    artistName: recent.artistName ?? null,
    releaseId: recent.releaseId ?? null,
    releaseTitle: recent.releaseTitle ?? null,
    releaseYear: recent.releaseYear ?? null,
    durationMs: null,
  };
}

export function HomePage({ displayName, avatarRevision }: Props) {
  const navigate = useNavigate();
  const random = useQuery({
    queryKey: ["home", "random"],
    queryFn: () => catalogApi.randomTracks(28),
    refetchOnWindowFocus: false,
  });
  const recent = useQuery({
    queryKey: ["home", "recent"],
    queryFn: () => catalogApi.recentTracks(12),
  });
  const favoriteReleases = useQuery({
    queryKey: ["home", "favorite-releases"],
    queryFn: () => catalogApi.favoritesReleases(null, 12),
  });
  const favoriteArtists = useQuery({
    queryKey: ["home", "favorite-artists"],
    queryFn: () => catalogApi.favoritesArtists(null, 12),
  });

  const randomTracks = random.data?.items ?? [];
  const recentItems = recent.data?.items ?? [];
  const favoriteReleaseItems = favoriteReleases.data?.items ?? [];
  const favoriteArtistItems = favoriteArtists.data?.items ?? [];
  const featured = randomTracks[0] ?? null;
  const firstName = displayName.split(/\s+/)[0] || displayName;
  const playTracks = usePlayerStore((state) => state.playTracks);

  function playOne(track: Track) {
    void playTracks([trackToQueue(track)], 0);
  }

  function playSurprises() {
    if (randomTracks.length === 0) return;
    void playTracks(randomTracks.map(trackToQueue), 0, true);
  }

  async function playRecent(recentTrack: RecentTrack) {
    void playTracks([trackToQueue(recentToTrack(recentTrack))], 0);
  }

  return (
    <div className="page home-page">
      <section className="home-hero">
        <div className="home-hero__ambient" aria-hidden="true">
          {featured ? (
            <Artwork {...trackArtwork(featured)} size={256} className="home-hero__ambient-art" />
          ) : null}
        </div>
        <div className="home-hero__copy">
          <div className="home-hero__hello">
            <Avatar
              revision={avatarRevision}
              displayName={displayName}
              size={72}
              priority
              className="home-hero__avatar"
            />
            <span>
              {greeting()}, {firstName}.
            </span>
          </div>
          <h1 className="home-hero__title">
            Press play.
            <br />
            <em>Stay a while.</em>
          </h1>
          <p className="home-hero__lead">
            {randomTracks.length > 0
              ? "Your server has good taste. Start with a handful of tracks pulled fresh from the library, or disappear into a favorite record."
              : "Your server is ready. When music arrives in the library, it will be waiting for you here."}
          </p>
          <div className="home-hero__actions">
            <button
              type="button"
              className="button button--primary"
              onClick={playSurprises}
              disabled={randomTracks.length === 0}
            >
              <Shuffle size={17} />
              Play something
            </button>
            <button type="button" className="button button--quiet" onClick={() => navigate("/search")}>
              <Search size={17} />
              Search the library
            </button>
          </div>
        </div>
        <div className="home-hero__feature">
          {featured ? (
            <>
              <button
                type="button"
                className="home-hero__art-button"
                onClick={() => playOne(featured)}
                aria-label={`Play ${featured.title}`}
              >
                <Artwork
                  {...trackArtwork(featured)}
                  size={640}
                  className="home-hero__art"
                  priority
                  alt={`Cover for ${featured.title}`}
                />
                <span className="home-hero__art-play">
                  <Play size={25} fill="currentColor" />
                </span>
              </button>
              <div className="home-hero__feature-copy">
                <span className="eyebrow eyebrow--muted">From the library</span>
                <strong>{featured.title}</strong>
                <span>
                  {featured.artistName ?? "Unknown artist"}
                  {featured.releaseYear ? ` · ${featured.releaseYear}` : ""}
                </span>
              </div>
            </>
          ) : (
            <div className="home-hero__empty-art" aria-hidden="true">
              <Sparkles size={44} />
            </div>
          )}
        </div>
      </section>

      {random.isError ? (
        <InlineError
          message={random.error instanceof Error ? random.error.message : "Please try again."}
          onRetry={() => void random.refetch()}
        />
      ) : null}

      {recentItems.length > 0 ? (
        <section className="section">
          <div className="section-head">
            <div>
              <span className="eyebrow eyebrow--muted">Pick up the thread</span>
              <h2 className="section-title">Recently played</h2>
            </div>
            <Link to="/history" className="section-link">
              History &amp; stats <ArrowRight size={15} />
            </Link>
          </div>
          <div className="card-rail">
            {recentItems.map((item) => {
              const track = recentToTrack(item);
              return (
                <article className="track-card" key={`${item.trackId}-${item.lastPlayedAtMillis}`}>
                  <button
                    type="button"
                    className="track-card__art-button"
                    onClick={() => void playRecent(item)}
                    aria-label={`Play ${item.title}`}
                  >
                    <Artwork
                      {...trackArtwork({ id: item.trackId, releaseId: item.releaseId })}
                      size={384}
                      className="track-card__art"
                    />
                    <span className="track-card__play">
                      <Play size={20} fill="currentColor" />
                    </span>
                  </button>
                  <div className="track-card__copy">
                    <button type="button" className="track-card__title" onClick={() => void playRecent(item)}>
                      {track.title}
                    </button>
                    <span className="track-card__artist">{track.artistName ?? "Unknown artist"}</span>
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      ) : null}

      <section className="section">
        <div className="section-head">
          <div>
            <span className="eyebrow eyebrow--muted">A little serendipity</span>
            <h2 className="section-title">Pulled from the shelves</h2>
          </div>
          {randomTracks.length > 0 ? (
            <button type="button" className="section-link" onClick={playSurprises}>
              <WandSparkles size={15} /> Play all, shuffled
            </button>
          ) : null}
        </div>
        {random.isLoading ? (
          <div className="card-rail" aria-hidden="true">
            {RANDOM_SKELETON_KEYS.map((key) => (
              <div className="track-card track-card--skeleton" key={key} />
            ))}
          </div>
        ) : randomTracks.length > 0 ? (
          <div className="card-rail">
            {randomTracks.slice(1, 17).map((track) => (
              <TrackCard key={track.id} track={track} onPlay={playOne} />
            ))}
          </div>
        ) : (
          <EmptyState
            icon={<Sparkles size={26} />}
            title="No music found yet"
            message="Once your Melodee library has a few releases, this is where they will surface."
          />
        )}
      </section>

      <div className="home-split">
        <section className="section">
          <div className="section-head">
            <div>
              <span className="eyebrow eyebrow--muted">On repeat</span>
              <h2 className="section-title">Favorite albums</h2>
            </div>
            <Link to="/favorites" className="section-link">
              All favorites <ArrowRight size={15} />
            </Link>
          </div>
          {favoriteReleases.isLoading ? (
            <div className="mini-grid" aria-hidden="true">
              {RELEASE_SKELETON_KEYS.map((key) => (
                <div className="release-card release-card--skeleton" key={key} />
              ))}
            </div>
          ) : favoriteReleaseItems.length > 0 ? (
            <div className="mini-grid">
              {favoriteReleaseItems.map((release) => (
                <Link to={`/releases/${release.id}`} className="release-card" key={release.id}>
                  <Artwork kind="release" id={release.id} size={384} className="release-card__art" />
                  <strong>{release.title}</strong>
                  <span>
                    {release.mainArtist.name} · {release.originalYear}
                  </span>
                </Link>
              ))}
            </div>
          ) : (
            <div className="home-empty-card">
              <div className="home-empty-card__icon">
                <Sparkles size={20} />
              </div>
              <div>
                <strong>Your favorite records will settle here.</strong>
                <span>Tap the heart on an album and it will stay close at hand.</span>
              </div>
              <Link to="/library/releases" className="text-button">
                Browse albums
              </Link>
            </div>
          )}
        </section>

        <section className="section">
          <div className="section-head">
            <div>
              <span className="eyebrow eyebrow--muted">Close by</span>
              <h2 className="section-title">Favorite artists</h2>
            </div>
            <Link to="/favorites" className="section-link">
              All favorites <ArrowRight size={15} />
            </Link>
          </div>
          {favoriteArtists.isLoading ? (
            <div className="artist-strip" aria-hidden="true">
              {ARTIST_SKELETON_KEYS.map((key) => (
                <div className="artist-bubble artist-bubble--skeleton" key={key} />
              ))}
            </div>
          ) : favoriteArtistItems.length > 0 ? (
            <div className="artist-strip">
              {favoriteArtistItems.map((artist) => (
                <Link to={`/artists/${artist.id}`} className="artist-bubble" key={artist.id}>
                  <Artwork kind="artist" id={artist.id} size={256} round className="artist-bubble__art" />
                  <span>{artist.name}</span>
                </Link>
              ))}
            </div>
          ) : (
            <div className="home-empty-card">
              <div className="home-empty-card__icon">
                <Sparkles size={20} />
              </div>
              <div>
                <strong>Keep the artists you return to.</strong>
                <span>Favorite an artist and they will live right here.</span>
              </div>
              <Link to="/library/artists" className="text-button">
                Browse artists
              </Link>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
