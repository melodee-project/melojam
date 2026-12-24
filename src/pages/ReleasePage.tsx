import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Disc3, LoaderCircle, Play, Shuffle } from "lucide-react";
import { useMemo } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import { Artwork } from "../components/Artwork";
import { FeedbackControls } from "../components/FeedbackControls";
import { InlineError } from "../components/PageBits";
import { TrackMenu } from "../components/TrackMenu";
import { catalogApi, errorMessage } from "../lib/api";
import { formatLongDuration } from "../lib/format";
import { releaseBackTarget } from "../lib/navigation";
import { usePlayerStore } from "../lib/playerStore";
import type { QueueTrack } from "../lib/types";

export function ReleasePage() {
  const { releaseId } = useParams<{ releaseId: string }>();
  const location = useLocation();
  const back = releaseBackTarget(location.state);
  const release = useQuery({
    queryKey: ["release", releaseId],
    queryFn: () => {
      if (!releaseId) throw new Error("Release id is missing.");
      return catalogApi.release(releaseId);
    },
    enabled: Boolean(releaseId),
  });
  const playTracks = usePlayerStore((state) => state.playTracks);

  const queueTracks = useMemo<QueueTrack[]>(() => {
    if (!release.data) return [];
    const data = release.data;
    return data.tracks.map((membership) => ({
      id: membership.track.id,
      title: membership.displayTitle || membership.track.title,
      artistId: data.mainArtist.id,
      artistName: data.mainArtist.name,
      releaseArtistId: data.mainArtist.id,
      releaseArtistName: data.mainArtist.name,
      releaseId: data.id,
      releaseTitle: data.title,
      releaseYear: data.originalYear,
      durationMs: null,
      available: true,
    }));
  }, [release.data]);

  if (release.isLoading) {
    return (
      <div className="page detail-loading">
        <LoaderCircle size={22} className="spin" /> Opening the sleeve…
      </div>
    );
  }
  if (release.isError || !release.data) {
    return (
      <div className="page">
        <Link to={back.to} className="back-link">
          <ArrowLeft size={16} /> {back.errorLabel}
        </Link>
        <InlineError
          message={release.isError ? errorMessage(release.error) : "This release could not be found."}
          onRetry={() => void release.refetch()}
        />
      </div>
    );
  }

  const data = release.data;
  function play(start = 0) {
    if (queueTracks.length > 0) void playTracks(queueTracks, start);
  }

  function shufflePlay() {
    if (queueTracks.length === 0) return;
    void playTracks(queueTracks, 0, true);
  }

  return (
    <div className="page release-page">
      <Link to={back.to} className="back-link">
        <ArrowLeft size={16} /> {back.label}
      </Link>

      <header className="release-hero">
        <div className="release-hero__wash" aria-hidden="true">
          <Artwork kind="release" id={data.id} size={256} className="release-hero__wash-art" />
        </div>
        <div className="release-hero__art-wrap">
          <Artwork
            kind="release"
            id={data.id}
            size={640}
            className="release-hero__art"
            priority
            alt={`Cover for ${data.title}`}
          />
        </div>
        <div className="release-hero__copy">
          <span className="eyebrow">
            Release · {data.kind} · {data.classification}
          </span>
          <h1>{data.title}</h1>
          <Link to={`/artists/${data.mainArtist.id}`} className="release-hero__artist">
            {data.mainArtist.name}
          </Link>
          <div className="release-hero__meta">
            <span>{data.originalYear}</span>
            <span className="dot-separator">·</span>
            <span>
              {data.trackCount} {data.trackCount === 1 ? "track" : "tracks"}
            </span>
            {data.runtimeMs ? (
              <>
                <span className="dot-separator">·</span>
                <span>{formatLongDuration(data.runtimeMs)}</span>
              </>
            ) : null}
          </div>
          <div className="detail-actions">
            <button
              type="button"
              className="button button--primary"
              onClick={() => play(0)}
              disabled={queueTracks.length === 0}
            >
              <Play size={18} fill="currentColor" /> Play
            </button>
            <button
              type="button"
              className="button button--quiet"
              onClick={() => void shufflePlay()}
              disabled={queueTracks.length === 0}
            >
              <Shuffle size={17} /> Shuffle
            </button>
          </div>
          <FeedbackControls
            kind="release"
            id={data.id}
            name={data.title}
            initial={data.listenerState}
            className="detail-feedback"
          />
        </div>
      </header>

      <section className="release-tracklist" aria-label="Tracklist">
        <div className="release-tracklist__head">
          <span>#</span>
          <span>Title</span>
          <span>Time</span>
          <span />
        </div>
        {data.tracks.map((membership, index) => {
          const queueTrack = queueTracks[index];
          return (
            <div className="release-track-row" key={membership.id}>
              <button
                type="button"
                className="release-track-row__index"
                onClick={() => play(index)}
                aria-label={`Play ${queueTrack?.title ?? membership.track.title}`}
              >
                <span>{membership.position ?? index + 1}</span>
                <Play size={14} fill="currentColor" />
              </button>
              <div className="release-track-row__copy">
                <button type="button" className="release-track-row__title" onClick={() => play(index)}>
                  {membership.displayTitle || membership.track.title}
                </button>
                <span className="release-track-row__sub">
                  {membership.discNumber > 1 ? `Disc ${membership.discNumber} · ` : ""}
                  {membership.isAddition ? "Bonus track" : data.mainArtist.name}
                </span>
              </div>
              <span className="release-track-row__time">{queueTrack ? "—" : null}</span>
              {queueTrack ? <TrackMenu track={queueTrack} /> : <span />}
            </div>
          );
        })}
        {data.tracks.length === 0 ? (
          <div className="empty-state empty-state--compact">
            <div className="empty-state__icon">
              <Disc3 size={25} />
            </div>
            <h3>This release is empty</h3>
            <p>There are no tracks attached to this release yet.</p>
          </div>
        ) : null}
      </section>
    </div>
  );
}
