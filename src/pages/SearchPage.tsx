import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { ArrowRight, LoaderCircle, Search, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { ArtistCard, ReleaseCard } from "../components/EntityCards";
import { EmptyState, InlineError } from "../components/PageBits";
import { TrackTable } from "../components/TrackTable";
import { catalogApi } from "../lib/api";

type Tab = "all" | "artists" | "releases" | "tracks";

const tabs: Array<{ id: Tab; label: string }> = [
  { id: "all", label: "Everything" },
  { id: "artists", label: "Artists" },
  { id: "releases", label: "Releases" },
  { id: "tracks", label: "Tracks" },
];

export function SearchPage() {
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  const [tab, setTab] = useState<Tab>("all");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(query.trim()), 260);
    return () => window.clearTimeout(timer);
  }, [query]);

  const allQuery = useQuery({
    queryKey: ["search", debounced, "all"],
    queryFn: () => catalogApi.search(debounced, null, "all", 50),
    enabled: debounced.length > 0 && tab === "all",
  });

  const typedQuery = useInfiniteQuery({
    queryKey: ["search", debounced, "typed", tab],
    queryFn: ({ pageParam }) => catalogApi.search(debounced, pageParam, tab, 50),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => {
      if (tab === "artists") return last.nextCursors.artists ?? undefined;
      if (tab === "releases") return last.nextCursors.releases ?? undefined;
      if (tab === "tracks") return last.nextCursors.tracks ?? undefined;
      return undefined;
    },
    enabled: debounced.length > 0 && tab !== "all",
  });

  const all = allQuery.data;
  const typedPages = typedQuery.data?.pages ?? [];
  const artists = useMemo(() => {
    if (tab === "all") return all?.artists ?? [];
    return typedPages.flatMap((page) => page.artists);
  }, [all, tab, typedPages]);
  const releases = useMemo(() => {
    if (tab === "all") return all?.releases ?? [];
    return typedPages.flatMap((page) => page.releases);
  }, [all, tab, typedPages]);
  const tracks = useMemo(() => {
    if (tab === "all") return all?.tracks ?? [];
    return typedPages.flatMap((page) => page.tracks);
  }, [all, tab, typedPages]);

  const loading = tab === "all" ? allQuery.isLoading : typedQuery.isLoading;
  const error = tab === "all" ? allQuery.error : typedQuery.error;
  const typing = query !== debounced;
  const total = artists.length + releases.length + tracks.length;
  const hasResults = total > 0;
  const counts = tab === "all" ? all?.counts : typedPages[0]?.counts;
  const totalCount = counts ? counts.artists + counts.releases + counts.tracks : null;

  function tabCount(id: Tab): number | null {
    if (!counts) return null;
    if (id === "artists") return counts.artists;
    if (id === "releases") return counts.releases;
    if (id === "tracks") return counts.tracks;
    return totalCount;
  }

  return (
    <div className="page search-page">
      <header className="search-header">
        <span className="eyebrow">Look closer</span>
        <h1>
          Find something worth
          <br />
          <em>keeping.</em>
        </h1>
        <div className="search-field">
          <Search size={21} />
          <input
            ref={inputRef}
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Artists, releases, tracks…"
            aria-label="Search the library"
            autoComplete="off"
            spellCheck={false}
          />
          {query ? (
            <button
              type="button"
              className="icon-button icon-button--tiny"
              aria-label="Clear search"
              onClick={() => {
                setQuery("");
                inputRef.current?.focus();
              }}
            >
              <X size={17} />
            </button>
          ) : null}
        </div>
        <p className="search-hint">One search, across every corner of your Melodee catalog.</p>
      </header>

      {debounced ? (
        <div className="search-tabs" role="tablist" aria-label="Search categories">
          {tabs.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={tab === item.id}
              className={`search-tab ${tab === item.id ? "is-active" : ""}`}
              onClick={() => setTab(item.id)}
            >
              {item.label}
              {tabCount(item.id) !== null ? <span>{tabCount(item.id)}</span> : null}
            </button>
          ))}
        </div>
      ) : null}

      {!debounced ? (
        <div className="search-inspiration">
          <EmptyState
            icon={<Search size={27} />}
            title="What are you in the mood for?"
            message="Try an artist you love, a record you keep meaning to hear, or a single song that has been stuck in your head."
          />
          <div className="search-suggestions">
            <span className="eyebrow eyebrow--muted">A few ways in</span>
            <div className="suggestion-row">
              <span>An artist you have never explored</span>
              <span>A record from this year</span>
              <span>That one song from the opening credits</span>
            </div>
          </div>
        </div>
      ) : loading || typing ? (
        <div className="search-loading">
          <LoaderCircle className="spin" size={20} /> Searching the stacks…
        </div>
      ) : error ? (
        <InlineError
          message={error instanceof Error ? error.message : "Please try again."}
          onRetry={() => (tab === "all" ? void allQuery.refetch() : void typedQuery.refetch())}
        />
      ) : !hasResults ? (
        <EmptyState
          icon={<Search size={27} />}
          title={`No matches for “${debounced}”`}
          message="Check the spelling, try a shorter phrase, or search for the artist or release instead."
        />
      ) : tab === "all" && all ? (
        <div className="search-results">
          {artists.length > 0 ? (
            <section className="section">
              <div className="section-head">
                <h2 className="section-title">
                  Artists <span className="section-count">{artists.length}</span>
                </h2>
                <button type="button" className="section-link" onClick={() => setTab("artists")}>
                  See all artists <ArrowRight size={15} />
                </button>
              </div>
              <div className="entity-grid entity-grid--artists">
                {artists.slice(0, 6).map((artist) => (
                  <ArtistCard key={artist.id} artist={artist} />
                ))}
              </div>
            </section>
          ) : null}

          {releases.length > 0 ? (
            <section className="section">
              <div className="section-head">
                <h2 className="section-title">
                  Releases <span className="section-count">{releases.length}</span>
                </h2>
                <button type="button" className="section-link" onClick={() => setTab("releases")}>
                  See all releases <ArrowRight size={15} />
                </button>
              </div>
              <div className="entity-grid">
                {releases.slice(0, 8).map((release) => (
                  <ReleaseCard key={release.id} release={release} />
                ))}
              </div>
            </section>
          ) : null}

          {tracks.length > 0 ? (
            <section className="section">
              <div className="section-head">
                <h2 className="section-title">
                  Tracks <span className="section-count">{tracks.length}</span>
                </h2>
                <button type="button" className="section-link" onClick={() => setTab("tracks")}>
                  See all tracks <ArrowRight size={15} />
                </button>
              </div>
              <TrackTable tracks={tracks.slice(0, 10)} label="Search result tracks" />
            </section>
          ) : null}
        </div>
      ) : (
        <div className="search-typed">
          <div className="search-summary">
            <span>{tab === "artists" ? "Artists" : tab === "releases" ? "Releases" : "Tracks"}</span>
            <strong>{hasResults ? "Matching your search" : "No matches"}</strong>
          </div>
          {tab === "artists" ? (
            <div className="entity-grid entity-grid--artists">
              {artists.map((artist) => (
                <ArtistCard key={artist.id} artist={artist} />
              ))}
            </div>
          ) : null}
          {tab === "releases" ? (
            <div className="entity-grid">
              {releases.map((release) => (
                <ReleaseCard key={release.id} release={release} />
              ))}
            </div>
          ) : null}
          {tab === "tracks" ? <TrackTable tracks={tracks} label="Search result tracks" /> : null}
          {typedQuery.hasNextPage ? (
            <div className="load-more-row">
              <button
                type="button"
                className="button button--quiet"
                disabled={typedQuery.isFetchingNextPage}
                onClick={() => void typedQuery.fetchNextPage()}
              >
                {typedQuery.isFetchingNextPage ? <LoaderCircle size={17} className="spin" /> : null}
                Load more {tab}
              </button>
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
