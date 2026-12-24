import { useInfiniteQuery } from "@tanstack/react-query";
import { Disc3, Heart, LoaderCircle, Music2, UsersRound } from "lucide-react";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ArtistCard, ReleaseCard } from "../components/EntityCards";
import { EmptyState, InlineError } from "../components/PageBits";
import { TrackTable } from "../components/TrackTable";
import { catalogApi } from "../lib/api";

type Tab = "tracks" | "releases" | "artists";

const tabs: Array<{ id: Tab; label: string; icon: typeof Heart }> = [
  { id: "tracks", label: "Tracks", icon: Music2 },
  { id: "releases", label: "Albums", icon: Disc3 },
  { id: "artists", label: "Artists", icon: UsersRound },
];

export function FavoritesPage() {
  const [tab, setTab] = useState<Tab>("tracks");
  const tracksQuery = useInfiniteQuery({
    queryKey: ["favorites", "tracks"],
    queryFn: ({ pageParam }) => catalogApi.favoritesTracks(pageParam, 100),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: tab === "tracks",
  });
  const releasesQuery = useInfiniteQuery({
    queryKey: ["favorites", "releases"],
    queryFn: ({ pageParam }) => catalogApi.favoritesReleases(pageParam, 100),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: tab === "releases",
  });
  const artistsQuery = useInfiniteQuery({
    queryKey: ["favorites", "artists"],
    queryFn: ({ pageParam }) => catalogApi.favoritesArtists(pageParam, 100),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: tab === "artists",
  });

  const trackItems = useMemo(
    () => tracksQuery.data?.pages.flatMap((page) => page.items) ?? [],
    [tracksQuery.data],
  );
  const releaseItems = useMemo(
    () => releasesQuery.data?.pages.flatMap((page) => page.items) ?? [],
    [releasesQuery.data],
  );
  const artistItems = useMemo(
    () => artistsQuery.data?.pages.flatMap((page) => page.items) ?? [],
    [artistsQuery.data],
  );

  const loading =
    tab === "tracks"
      ? tracksQuery.isLoading
      : tab === "releases"
        ? releasesQuery.isLoading
        : artistsQuery.isLoading;
  const isError =
    tab === "tracks"
      ? tracksQuery.isError
      : tab === "releases"
        ? releasesQuery.isError
        : artistsQuery.isError;
  const error =
    tab === "tracks" ? tracksQuery.error : tab === "releases" ? releasesQuery.error : artistsQuery.error;
  const hasNextPage =
    tab === "tracks"
      ? tracksQuery.hasNextPage
      : tab === "releases"
        ? releasesQuery.hasNextPage
        : artistsQuery.hasNextPage;
  const fetchingMore =
    tab === "tracks"
      ? tracksQuery.isFetchingNextPage
      : tab === "releases"
        ? releasesQuery.isFetchingNextPage
        : artistsQuery.isFetchingNextPage;
  const itemCount =
    tab === "tracks" ? trackItems.length : tab === "releases" ? releaseItems.length : artistItems.length;
  const loadMore = () => {
    if (tab === "tracks") void tracksQuery.fetchNextPage();
    else if (tab === "releases") void releasesQuery.fetchNextPage();
    else void artistsQuery.fetchNextPage();
  };
  const retry = () => {
    if (tab === "tracks") void tracksQuery.refetch();
    else if (tab === "releases") void releasesQuery.refetch();
    else void artistsQuery.refetch();
  };

  return (
    <div className="page favorites-page">
      <header className="page-hero">
        <div>
          <span className="eyebrow">The ones you keep close</span>
          <h1>
            Songs and records
            <br />
            <em>with staying power.</em>
          </h1>
          <p>A quiet shelf for the things that made you stop and press repeat.</p>
        </div>
        <div className="favorites-hero-mark" aria-hidden="true">
          <Heart size={58} strokeWidth={1.1} />
        </div>
      </header>

      <div className="library-tabs" role="tablist" aria-label="Favorite categories">
        {tabs.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={tab === item.id}
              className={`library-tab ${tab === item.id ? "is-active" : ""}`}
              onClick={() => setTab(item.id)}
            >
              <Icon size={17} />
              {item.label}
            </button>
          );
        })}
      </div>

      {loading ? (
        <div className="page-loading">
          <LoaderCircle size={20} className="spin" /> Sorting your favorites…
        </div>
      ) : isError ? (
        <InlineError message={error instanceof Error ? error.message : "Please try again."} onRetry={retry} />
      ) : itemCount === 0 ? (
        <EmptyState
          icon={<Heart size={28} />}
          title={`No favorite ${tab === "releases" ? "albums" : tab} yet`}
          message="Tap the heart on anything you want to keep close. It will show up here."
        >
          <Link to="/library" className="button button--primary">
            Browse the library
          </Link>
        </EmptyState>
      ) : tab === "tracks" ? (
        <TrackTable tracks={trackItems} label="Favorite tracks" />
      ) : tab === "releases" ? (
        <div className="entity-grid">
          {releaseItems.map((release) => (
            <ReleaseCard key={release.id} release={release} />
          ))}
        </div>
      ) : (
        <div className="entity-grid entity-grid--artists">
          {artistItems.map((artist) => (
            <ArtistCard key={artist.id} artist={artist} />
          ))}
        </div>
      )}

      {!loading && !isError && hasNextPage ? (
        <div className="load-more-row">
          <button type="button" className="button button--quiet" disabled={fetchingMore} onClick={loadMore}>
            {fetchingMore ? <LoaderCircle size={17} className="spin" /> : null}
            Load more
          </button>
        </div>
      ) : null}
    </div>
  );
}
