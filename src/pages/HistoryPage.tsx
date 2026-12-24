import { useQuery } from "@tanstack/react-query";
import { BarChart3, Clock3, Disc3, LoaderCircle, UsersRound } from "lucide-react";
import { useMemo } from "react";
import { Link } from "react-router-dom";
import { EmptyState, InlineError } from "../components/PageBits";
import { ReleaseYear } from "../components/ReleaseYear";
import { TrackTable } from "../components/TrackTable";
import { catalogApi } from "../lib/api";
import { formatLongDuration, formatNumber, formatReleaseTitle } from "../lib/format";
import type { RecentTrack, Track } from "../lib/types";

function recentToTrack(recent: RecentTrack): Track {
  return {
    id: recent.trackId,
    title: recent.title,
    favorite: false,
    durationMs: null,
    artistId: recent.artistId ?? null,
    artistName: recent.artistName ?? null,
    releaseId: recent.releaseId ?? null,
    releaseTitle: recent.releaseTitle ?? null,
    releaseYear: recent.releaseYear ?? null,
  };
}

export function HistoryPage() {
  const now = useMemo(() => Date.now(), []);
  const from = useMemo(() => now - 30 * 24 * 60 * 60 * 1000, [now]);
  const timezone = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC", []);

  const recent = useQuery({
    queryKey: ["history", "recent"],
    queryFn: () => catalogApi.recentTracks(50),
  });
  const stats = useQuery({
    queryKey: ["history", "stats", from, now],
    queryFn: () => catalogApi.listeningStats(from, now, timezone, 6),
  });

  const recentTracks = recent.data?.items ?? [];
  const data = stats.data;
  const maxDay = Math.max(1, ...(data?.days ?? []).map((day) => day.plays));

  return (
    <div className="page history-page">
      <header className="page-hero">
        <div>
          <span className="eyebrow">The listening year</span>
          <h1>
            What has been
            <br />
            <em>on your mind.</em>
          </h1>
          <p>A gentle record of what you have been returning to, kept by your own Melodee server.</p>
        </div>
        <div className="history-hero-mark" aria-hidden="true">
          <Clock3 size={58} strokeWidth={1.1} />
        </div>
      </header>

      {stats.isLoading ? (
        <div className="page-loading">
          <LoaderCircle size={20} className="spin" /> Counting the hours…
        </div>
      ) : stats.isError ? (
        <InlineError
          message={stats.error instanceof Error ? stats.error.message : "Please try again."}
          onRetry={() => void stats.refetch()}
        />
      ) : data ? (
        <>
          <section className="stat-grid" aria-label="Listening overview">
            <div className="stat-card stat-card--accent">
              <span className="stat-card__label">Qualified plays</span>
              <strong>{formatNumber(data.totals.plays)}</strong>
              <span>in the last 30 days</span>
            </div>
            <div className="stat-card">
              <span className="stat-card__label">Listening time</span>
              <strong>{formatLongDuration(data.totals.playedMillis)}</strong>
              <span>{formatNumber(Math.round(data.totals.playedMillis / 60000))} minutes</span>
            </div>
            <div className="stat-card">
              <span className="stat-card__label">Different tracks</span>
              <strong>{formatNumber(data.totals.distinctTracks)}</strong>
              <span>
                {formatNumber(data.totals.distinctArtists)} artists ·{" "}
                {formatNumber(data.totals.distinctReleases)} releases
              </span>
            </div>
            <div className="stat-card">
              <span className="stat-card__label">This month, in local time</span>
              <strong>
                {data.days.filter((day) => day.plays > 0).length} <small>active days</small>
              </strong>
              <span>{timezone}</span>
            </div>
          </section>

          <div className="history-grid">
            <section className="section history-chart">
              <div className="section-head">
                <div>
                  <span className="eyebrow eyebrow--muted">Day by day</span>
                  <h2 className="section-title">Listening rhythm</h2>
                </div>
                <BarChart3 size={19} />
              </div>
              {data.totals.plays === 0 ? (
                <div className="home-empty-card">
                  <div className="home-empty-card__icon">
                    <BarChart3 size={20} />
                  </div>
                  <div>
                    <strong>No qualified plays yet.</strong>
                    <span>Play a full track or two and your rhythm will start to appear here.</span>
                  </div>
                </div>
              ) : (
                <div className="day-chart" role="img" aria-label="Plays per day over the last 30 days">
                  {data.days.map((day) => (
                    <div
                      className="day-bar"
                      key={day.date}
                      title={`${day.date}: ${day.plays} ${day.plays === 1 ? "play" : "plays"}`}
                    >
                      <span
                        className="day-bar__fill"
                        style={{ height: `${Math.max(day.plays > 0 ? 8 : 0, (day.plays / maxDay) * 100)}%` }}
                      />
                      <span className="day-bar__label">{day.date.slice(8)}</span>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="section history-top">
              <div className="section-head">
                <div>
                  <span className="eyebrow eyebrow--muted">On repeat</span>
                  <h2 className="section-title">Most played</h2>
                </div>
              </div>
              {data.topArtists.length === 0 && data.topReleases.length === 0 ? (
                <p className="muted-copy">Your most-played artists and records will show up here.</p>
              ) : (
                <div className="top-lists">
                  {data.topArtists.length > 0 ? (
                    <div className="top-list">
                      <span className="top-list__title">
                        <UsersRound size={15} /> Artists
                      </span>
                      {data.topArtists.map((artist, index) => (
                        <div className="top-list__row" key={artist.artistId}>
                          <span className="top-list__rank">{index + 1}</span>
                          {artist.artistId ? (
                            <Link to={`/artists/${artist.artistId}`} className="top-list__name">
                              {artist.name}
                            </Link>
                          ) : (
                            <span className="top-list__name">{artist.name}</span>
                          )}
                          <span className="top-list__value">
                            {artist.plays} {artist.plays === 1 ? "play" : "plays"}
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : null}
                  {data.topReleases.length > 0 ? (
                    <div className="top-list">
                      <span className="top-list__title">
                        <Disc3 size={15} /> Releases
                      </span>
                      {data.topReleases.map((release, index) => (
                        <div className="top-list__row" key={release.releaseId}>
                          <span className="top-list__rank">{index + 1}</span>
                          <span className="top-list__name-group release-line">
                            {release.releaseId ? (
                              <Link
                                to={`/releases/${release.releaseId}`}
                                className="top-list__name"
                                title={formatReleaseTitle(release.title, release.releaseYear)}
                              >
                                {release.title}
                              </Link>
                            ) : (
                              <span
                                className="top-list__name"
                                title={formatReleaseTitle(release.title, release.releaseYear)}
                              >
                                {release.title}
                              </span>
                            )}
                            <ReleaseYear year={release.releaseYear} />
                          </span>
                          <span className="top-list__value">
                            {release.plays} {release.plays === 1 ? "play" : "plays"}
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>
              )}
            </section>
          </div>
        </>
      ) : null}

      <section className="section">
        <div className="section-head">
          <div>
            <span className="eyebrow eyebrow--muted">Back through the door</span>
            <h2 className="section-title">Recently played</h2>
          </div>
        </div>
        {recent.isLoading ? (
          <div className="page-loading">
            <LoaderCircle size={18} className="spin" /> Looking back…
          </div>
        ) : recent.isError ? (
          <InlineError
            message={recent.error instanceof Error ? recent.error.message : "Please try again."}
            onRetry={() => void recent.refetch()}
          />
        ) : recentTracks.length === 0 ? (
          <EmptyState
            icon={<Clock3 size={26} />}
            title="The story starts with a play"
            message="Qualified listening appears here once a track has been played. The music will do the rest."
          />
        ) : (
          <>
            <TrackTable
              tracks={recentTracks.map(recentToTrack)}
              showFavorite={false}
              label="Recently played tracks"
            />
          </>
        )}
      </section>
    </div>
  );
}
