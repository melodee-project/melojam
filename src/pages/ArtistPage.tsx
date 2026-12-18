import { Link, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Disc3, LoaderCircle, UsersRound } from "lucide-react";
import { catalogApi, errorMessage } from "../lib/api";
import { Artwork } from "../components/Artwork";
import { ArtistCard } from "../components/EntityCards";
import { FeedbackControls } from "../components/FeedbackControls";
import { EmptyState, InlineError } from "../components/PageBits";

export function ArtistPage() {
  const { artistId } = useParams<{ artistId: string }>();
  const artist = useQuery({
    queryKey: ["artist", artistId],
    queryFn: () => catalogApi.artist(artistId!),
    enabled: Boolean(artistId),
  });

  if (artist.isLoading) {
    return <div className="page detail-loading"><LoaderCircle size={22} className="spin" /> Finding the artist…</div>;
  }
  if (artist.isError || !artist.data) {
    return (
      <div className="page">
        <Link to="/library/artists" className="back-link"><ArrowLeft size={16} /> Back to artists</Link>
        <InlineError message={artist.isError ? errorMessage(artist.error) : "This artist could not be found."} onRetry={() => void artist.refetch()} />
      </div>
    );
  }

  const data = artist.data;
  const releases = data.releases.items;

  return (
    <div className="page artist-page">
      <Link to="/library/artists" className="back-link"><ArrowLeft size={16} /> Artists</Link>

      <header className="artist-hero">
        <div className="artist-hero__wash" aria-hidden="true">
          <Artwork kind="artist" id={data.id} size={256} className="artist-hero__wash-art" />
        </div>
        <div className="artist-hero__portrait">
          <Artwork kind="artist" id={data.id} size={640} className="artist-hero__art" priority alt={`Portrait of ${data.name}`} />
        </div>
        <div className="artist-hero__copy">
          <span className="eyebrow">Artist · {data.kind}</span>
          <h1>{data.name}</h1>
          <div className="artist-hero__meta">
            <span><Disc3 size={15} /> {data.releaseCount} {data.releaseCount === 1 ? "release" : "releases"}</span>
            <span><span className="dot-separator">·</span> {data.trackCreditCount} credits</span>
          </div>
          {data.aliases.length > 0 ? (
            <div className="alias-row">
              {data.aliases.slice(0, 5).map((alias) => <span className="soft-badge" key={`${alias.name}-${alias.scope}`}>{alias.name}</span>)}
            </div>
          ) : null}
          <FeedbackControls
            kind="artist"
            id={data.id}
            name={data.name}
            initial={data.listenerState}
            allowRating={false}
            className="detail-feedback"
          />
        </div>
      </header>

      <section className="section">
        <div className="section-head">
          <div>
            <span className="eyebrow eyebrow--muted">The records</span>
            <h2 className="section-title">Releases</h2>
          </div>
          <Link to={`/search`} className="section-link">Find more <UsersRound size={15} /></Link>
        </div>
        {releases.length === 0 ? (
          <EmptyState icon={<Disc3 size={26} />} title="No releases here yet" message="This artist does not have any releases on your server yet." />
        ) : (
          <div className="entity-grid">
            {releases.map((release) => (
              <Link to={`/releases/${release.id}`} key={release.id} className="release-tile">
                <div className="release-tile__art-wrap">
                  <Artwork kind="release" id={release.id} size={384} className="release-tile__art" />
                </div>
                <strong className="release-tile__name">{release.title}</strong>
                <span className="release-tile__sub">{release.originalYear} · {release.kind}</span>
              </Link>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
