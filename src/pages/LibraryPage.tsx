import { useInfiniteQuery } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, Disc3, LibraryBig, LoaderCircle, Music2, UsersRound } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { NavLink, useNavigate, useParams } from "react-router-dom";
import { ArtistCard, ReleaseCard } from "../components/EntityCards";
import { EmptyState, InlineError } from "../components/PageBits";
import { TrackTable } from "../components/TrackTable";
import { catalogApi } from "../lib/api";

type Tab = "artists" | "releases" | "tracks";
type Sort = "title" | "artist" | "release" | "year";

const tabs: Array<{ id: Tab; label: string; icon: typeof UsersRound }> = [
  { id: "artists", label: "Artists", icon: UsersRound },
  { id: "releases", label: "Releases", icon: Disc3 },
  { id: "tracks", label: "Tracks", icon: Music2 },
];

export function LibraryPage() {
  const params = useParams();
  const navigate = useNavigate();
  const tab = (["artists", "releases", "tracks"] as const).includes(params.tab as Tab)
    ? (params.tab as Tab)
    : "releases";
  const [sort, setSort] = useState<Sort>("title");
  const [direction, setDirection] = useState<"asc" | "desc">("asc");

  useEffect(() => {
    if (params.tab !== tab) navigate(`/library/${tab}`, { replace: true });
  }, [params.tab, tab, navigate]);

  const artists = useInfiniteQuery({
    queryKey: ["library", "artists"],
    queryFn: ({ pageParam }) => catalogApi.artists(pageParam, 60, "created", "desc"),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: tab === "artists",
  });
  const releases = useInfiniteQuery({
    queryKey: ["library", "releases"],
    queryFn: ({ pageParam }) => catalogApi.releases(pageParam, 60, "updated", "desc"),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: tab === "releases",
  });
  const tracks = useInfiniteQuery({
    queryKey: ["library", "tracks", sort, direction],
    queryFn: ({ pageParam }) => catalogApi.tracks({ cursor: pageParam, limit: 60, sort, direction }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: tab === "tracks",
  });

  const artistItems = useMemo(() => artists.data?.pages.flatMap((page) => page.items) ?? [], [artists.data]);
  const releaseItems = useMemo(
    () => releases.data?.pages.flatMap((page) => page.items) ?? [],
    [releases.data],
  );
  const trackItems = useMemo(() => tracks.data?.pages.flatMap((page) => page.items) ?? [], [tracks.data]);

  const active = tab === "artists" ? artists : tab === "releases" ? releases : tracks;
  const count =
    tab === "artists" ? artistItems.length : tab === "releases" ? releaseItems.length : trackItems.length;

  function changeSort(nextSort: Sort) {
    if (nextSort === sort) {
      setDirection((current) => (current === "asc" ? "desc" : "asc"));
    } else {
      setSort(nextSort);
      setDirection("asc");
    }
  }

  return (
    <div className="page library-page">
      <header className="page-hero page-hero--library">
        <div>
          <span className="eyebrow">The whole collection</span>
          <h1>
            Every record,
            <br />
            <em>all in one room.</em>
          </h1>
          <p>
            Wander through the catalog the way you would a record shop — by cover, by name, or by whatever
            catches your eye.
          </p>
        </div>
        <div className="library-mark" aria-hidden="true">
          <LibraryBig size={62} strokeWidth={1.1} />
        </div>
      </header>

      <div className="library-toolbar">
        <nav className="library-tabs" aria-label="Library views">
          {tabs.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.id}
                to={`/library/${item.id}`}
                className={({ isActive }) => `library-tab ${isActive ? "is-active" : ""}`}
              >
                <Icon size={17} />
                {item.label}
              </NavLink>
            );
          })}
        </nav>
        <div className="library-toolbar__right">
          {tab === "tracks" ? (
            <fieldset className="sort-control" aria-label="Sort tracks">
              {(["title", "artist", "release", "year"] as Sort[]).map((key) => (
                <button
                  type="button"
                  key={key}
                  className={`sort-chip ${sort === key ? "is-active" : ""}`}
                  onClick={() => changeSort(key)}
                  title={`Sort by ${key}`}
                >
                  {key[0].toUpperCase() + key.slice(1)}
                  {sort === key ? (
                    direction === "asc" ? (
                      <ArrowUp size={13} />
                    ) : (
                      <ArrowDown size={13} />
                    )
                  ) : null}
                </button>
              ))}
            </fieldset>
          ) : null}
          <span className="library-count">{count} loaded</span>
        </div>
      </div>

      {active.isLoading ? (
        <div className="library-loading">
          <LoaderCircle size={20} className="spin" /> Opening the shelves…
        </div>
      ) : active.isError ? (
        <InlineError
          message={active.error instanceof Error ? active.error.message : "Please try again."}
          onRetry={() => void active.refetch()}
        />
      ) : tab === "artists" ? (
        artistItems.length === 0 ? (
          <EmptyState
            icon={<UsersRound size={26} />}
            title="No artists yet"
            message="When artists are added to your Melodee library, they will appear here."
          />
        ) : (
          <div className="entity-grid entity-grid--artists">
            {artistItems.map((artist) => (
              <ArtistCard key={artist.id} artist={artist} />
            ))}
          </div>
        )
      ) : tab === "releases" ? (
        releaseItems.length === 0 ? (
          <EmptyState
            icon={<Disc3 size={26} />}
            title="No releases yet"
            message="Add records to your Melodee library and they will find a home here."
          />
        ) : (
          <div className="entity-grid">
            {releaseItems.map((release) => (
              <ReleaseCard key={release.id} release={release} />
            ))}
          </div>
        )
      ) : trackItems.length === 0 ? (
        <EmptyState
          icon={<Music2 size={26} />}
          title="No tracks yet"
          message="Your library's songs will be listed here once they are imported."
        />
      ) : (
        <TrackTable tracks={trackItems} label="Library tracks" />
      )}

      {!active.isLoading && !active.isError && active.hasNextPage ? (
        <div className="load-more-row">
          <button
            type="button"
            className="button button--quiet"
            disabled={active.isFetchingNextPage}
            onClick={() => void active.fetchNextPage()}
          >
            {active.isFetchingNextPage ? <LoaderCircle size={17} className="spin" /> : null}
            Load more {tab}
          </button>
        </div>
      ) : null}
    </div>
  );
}
