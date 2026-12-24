import { useQueries, useQuery } from "@tanstack/react-query";
import { ArrowDown, ArrowLeft, ArrowUp, Disc3, LoaderCircle, UsersRound } from "lucide-react";
import { useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Artwork } from "../components/Artwork";
import { FeedbackControls } from "../components/FeedbackControls";
import { EmptyState, InlineError } from "../components/PageBits";
import { catalogApi, errorMessage } from "../lib/api";
import {
  DEFAULT_RELEASE_SORT_DIRECTION,
  DEFAULT_RELEASE_SORT_FIELD,
  embeddedReleaseTrackTitles,
  type ReleaseSortDirection,
  type ReleaseSortField,
  sortArtistReleases,
} from "../lib/artistReleases";
import type { ArtistDetail } from "../lib/types";

const releaseSortOptions: Array<{
  field: ReleaseSortField;
  label: string;
  title: string;
}> = [
  { field: "title", label: "Release title", title: "Sort releases by release title" },
  { field: "year", label: "Release year", title: "Sort releases by release year" },
  { field: "trackTitle", label: "Release track title", title: "Sort releases by release track title" },
];

async function loadArtistWithReleases(artistId: string): Promise<ArtistDetail> {
  const first = await catalogApi.artist(artistId, { limit: 100 });
  let cursor = first.releases.nextCursor ?? null;
  if (!cursor) return first;

  const items = [...first.releases.items];
  const seen = new Set<string>();
  while (cursor && !seen.has(cursor)) {
    seen.add(cursor);
    const page = await catalogApi.artist(artistId, { cursor, limit: 100 });
    items.push(...page.releases.items);
    cursor = page.releases.nextCursor ?? null;
  }
  return { ...first, releases: { ...first.releases, items, nextCursor: null } };
}

export function ArtistPage() {
  const { artistId } = useParams<{ artistId: string }>();
  const [sortField, setSortField] = useState<ReleaseSortField>(DEFAULT_RELEASE_SORT_FIELD);
  const [sortDirection, setSortDirection] = useState<ReleaseSortDirection>(DEFAULT_RELEASE_SORT_DIRECTION);
  const artist = useQuery({
    queryKey: ["artist", artistId],
    queryFn: () => {
      if (!artistId) throw new Error("Artist id is missing.");
      return loadArtistWithReleases(artistId);
    },
    enabled: Boolean(artistId),
  });

  const releases = artist.data?.releases.items ?? [];

  // A release summary does not carry its tracklist. Fetch release details only
  // when someone asks to sort by track title, and reuse the cached detail from
  // any release page that has already been opened.
  const wantsTrackTitles = sortField === "trackTitle";
  const releaseDetails = useQueries({
    queries: releases.map((release) => ({
      queryKey: ["release", release.id],
      queryFn: () => catalogApi.release(release.id),
      enabled: wantsTrackTitles && embeddedReleaseTrackTitles(release).length === 0,
      staleTime: 5 * 60_000,
    })),
  });
  const trackTitlesByRelease = useMemo(() => {
    const titles = new Map<string, readonly string[]>();
    releases.forEach((release, index) => {
      const embedded = embeddedReleaseTrackTitles(release);
      if (embedded.length > 0) {
        titles.set(release.id, embedded);
        return;
      }
      const detail = releaseDetails[index]?.data;
      if (!detail) return;
      const detailTitles = embeddedReleaseTrackTitles(detail);
      if (detailTitles.length > 0) titles.set(release.id, detailTitles);
    });
    return titles;
  }, [releases, releaseDetails]);
  const sortedReleases = useMemo(
    () => sortArtistReleases(releases, sortField, sortDirection, trackTitlesByRelease),
    [releases, sortField, sortDirection, trackTitlesByRelease],
  );
  const loadingTrackTitles = wantsTrackTitles && releaseDetails.some((detail) => detail.isLoading);

  function changeReleaseSort(field: ReleaseSortField) {
    if (field === sortField) {
      setSortDirection((current) => (current === "asc" ? "desc" : "asc"));
      return;
    }
    setSortField(field);
    setSortDirection(field === "year" ? "desc" : "asc");
  }

  if (artist.isLoading) {
    return (
      <div className="page detail-loading">
        <LoaderCircle size={22} className="spin" /> Finding the artist…
      </div>
    );
  }
  if (artist.isError || !artist.data) {
    return (
      <div className="page">
        <Link to="/library/artists" className="back-link">
          <ArrowLeft size={16} /> Back to artists
        </Link>
        <InlineError
          message={artist.isError ? errorMessage(artist.error) : "This artist could not be found."}
          onRetry={() => void artist.refetch()}
        />
      </div>
    );
  }

  const data = artist.data;

  return (
    <div className="page artist-page">
      <Link to="/library/artists" className="back-link">
        <ArrowLeft size={16} /> Artists
      </Link>

      <header className="artist-hero">
        <div className="artist-hero__wash" aria-hidden="true">
          <Artwork kind="artist" id={data.id} size={256} className="artist-hero__wash-art" />
        </div>
        <div className="artist-hero__portrait">
          <Artwork
            kind="artist"
            id={data.id}
            size={640}
            className="artist-hero__art"
            priority
            alt={`Portrait of ${data.name}`}
          />
        </div>
        <div className="artist-hero__copy">
          <span className="eyebrow">Artist · {data.kind}</span>
          <h1>{data.name}</h1>
          <div className="artist-hero__meta">
            <span>
              <Disc3 size={15} /> {data.releaseCount} {data.releaseCount === 1 ? "release" : "releases"}
            </span>
            <span>
              <span className="dot-separator">·</span> {data.trackCreditCount} credits
            </span>
          </div>
          {data.aliases.length > 0 ? (
            <div className="alias-row">
              {data.aliases.slice(0, 5).map((alias) => (
                <span className="soft-badge" key={`${alias.name}-${alias.scope}`}>
                  {alias.name}
                </span>
              ))}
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
          <div className="section-actions">
            {releases.length > 0 ? (
              <fieldset className="sort-control" aria-label="Sort releases">
                {releaseSortOptions.map((option) => {
                  const active = sortField === option.field;
                  return (
                    <button
                      type="button"
                      key={option.field}
                      className={`sort-chip ${active ? "is-active" : ""}`}
                      onClick={() => changeReleaseSort(option.field)}
                      title={option.title}
                      aria-pressed={active}
                      aria-busy={active && option.field === "trackTitle" ? loadingTrackTitles : undefined}
                    >
                      {option.label}
                      {active ? (
                        option.field === "trackTitle" && loadingTrackTitles ? (
                          <LoaderCircle size={12} className="spin" />
                        ) : sortDirection === "asc" ? (
                          <ArrowUp size={13} />
                        ) : (
                          <ArrowDown size={13} />
                        )
                      ) : null}
                    </button>
                  );
                })}
              </fieldset>
            ) : null}
            <Link to={`/search`} className="section-link">
              Find more <UsersRound size={15} />
            </Link>
          </div>
        </div>
        {releases.length === 0 ? (
          <EmptyState
            icon={<Disc3 size={26} />}
            title="No releases here yet"
            message="This artist does not have any releases on your server yet."
          />
        ) : (
          <div className="entity-grid">
            {sortedReleases.map((release) => (
              <Link
                to={`/releases/${release.id}`}
                key={release.id}
                state={{ back: { to: `/artists/${data.id}`, label: data.name } }}
                className="release-tile"
              >
                <div className="release-tile__art-wrap">
                  <Artwork kind="release" id={release.id} size={384} className="release-tile__art" />
                </div>
                <strong className="release-tile__name">{release.title}</strong>
                <span className="release-tile__sub">
                  {release.originalYear} · {release.kind}
                </span>
              </Link>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
