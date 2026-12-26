import { useQuery } from "@tanstack/react-query";
import {
  Clock3,
  Heart,
  Home,
  LibraryBig,
  ListMusic,
  LogOut,
  Plus,
  Search,
  Settings,
  Sparkles,
} from "lucide-react";
import { NavLink, useLocation } from "react-router-dom";
import { playlistApi } from "../lib/api";
import { formatPlaylistCount } from "../lib/dynamicPlaylists";
import type { SessionInfo } from "../lib/types";
import { useDynamicPlaylistCounts } from "../lib/useDynamicPlaylistCounts";
import { Artwork } from "./Artwork";
import { Avatar } from "./Avatar";

type Props = {
  session: SessionInfo;
  displayName: string;
  avatarRevision: number | null;
  onSignOut: () => void;
};

const primary = [
  { to: "/", label: "Home", icon: Home, end: true },
  { to: "/search", label: "Search", icon: Search, end: false },
  { to: "/library", label: "Library", icon: LibraryBig, end: false },
  { to: "/history", label: "History & stats", icon: Clock3, end: false },
  { to: "/favorites", label: "Favorites", icon: Heart, end: false },
];

export function Sidebar({ session, displayName, avatarRevision, onSignOut }: Props) {
  const location = useLocation();
  const includeDynamicCounts = session.capabilities?.playlistListCounts === true;
  const playlists = useQuery({
    queryKey: ["playlists", "owned", { includeDynamicCounts }],
    queryFn: () => playlistApi.allOwned(includeDynamicCounts),
    staleTime: 20_000,
  });
  const counts = useDynamicPlaylistCounts(playlists.data ?? []);
  const onPlaylist = location.pathname.startsWith("/playlists");

  let serverLabel = session.serverUrl;
  try {
    serverLabel = new URL(session.serverUrl).host;
  } catch {
    // Keep the raw value if an older server profile is malformed.
  }

  return (
    <aside className="sidebar">
      <div className="sidebar__top">
        <NavLink to="/" className="brand" aria-label="MeloJam home">
          <img src="/logo.png" alt="" className="brand__mark" />
          <div>
            <div className="brand__name">MeloJam</div>
            <div className="brand__sub">Listening Room</div>
          </div>
        </NavLink>
      </div>

      <nav className="sidebar__nav" aria-label="Primary navigation">
        {primary.map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) => `nav-link ${isActive ? "is-active" : ""}`}
            >
              <Icon size={19} strokeWidth={1.7} />
              <span>{item.label}</span>
            </NavLink>
          );
        })}
      </nav>

      <div className="sidebar__divider" />

      <section className="sidebar__playlists" aria-label="Your playlists">
        <div className="sidebar__section-head">
          <NavLink to="/playlists" className={`sidebar__section-title ${onPlaylist ? "is-active" : ""}`}>
            <ListMusic size={16} />
            <span>Your playlists</span>
          </NavLink>
          <NavLink to="/playlists?new=1" className="icon-button icon-button--tiny" aria-label="New playlist">
            <Plus size={16} />
          </NavLink>
        </div>
        <div className="sidebar__playlist-list">
          {(playlists.data ?? []).slice(0, 7).map((playlist) => {
            const count = counts.get(playlist.id);
            const label =
              playlist.kind === "dynamic"
                ? count?.isLoading
                  ? "Counting songs…"
                  : count?.isError
                    ? "Count unavailable"
                    : count?.data
                      ? formatPlaylistCount(count.data)
                      : "Smart playlist"
                : `${playlist.entryCount} ${playlist.entryCount === 1 ? "song" : "songs"}`;
            return (
              <NavLink
                key={playlist.id}
                to={`/playlists/${playlist.id}`}
                className={({ isActive }) => `playlist-mini ${isActive ? "is-active" : ""}`}
              >
                <Artwork kind="playlist" id={playlist.id} size={112} className="playlist-mini__art" />
                <span className="playlist-mini__copy">
                  <strong>{playlist.title}</strong>
                  <small>{label}</small>
                </span>
              </NavLink>
            );
          })}
          {playlists.isLoading ? (
            <>
              <div className="playlist-mini playlist-mini--skeleton" />
              <div className="playlist-mini playlist-mini--skeleton" />
            </>
          ) : null}
          {!playlists.isLoading && (playlists.data?.length ?? 0) === 0 ? (
            <NavLink to="/playlists?new=1" className="sidebar__empty">
              <Sparkles size={15} />
              <span>Start a playlist for this evening.</span>
            </NavLink>
          ) : null}
        </div>
        {(playlists.data?.length ?? 0) > 7 ? (
          <NavLink to="/playlists" className="sidebar__more">
            View all playlists
          </NavLink>
        ) : null}
      </section>

      <div className="sidebar__spacer" />

      <div className="account-card">
        <div className="account-card__identity">
          <Avatar
            revision={avatarRevision}
            displayName={displayName}
            size={88}
            className="account-card__avatar"
            priority
          />
          <div className="account-card__copy">
            <strong title={displayName}>{displayName}</strong>
            <span title={session.serverUrl}>
              <span className="status-dot status-dot--small" />
              {serverLabel}
            </span>
          </div>
        </div>
        <div className="account-card__actions">
          <NavLink
            to="/settings"
            className={({ isActive }) => `icon-button icon-button--soft ${isActive ? "is-active" : ""}`}
            aria-label="Settings"
            title="Settings"
          >
            <Settings size={17} />
          </NavLink>
          <button
            type="button"
            className="icon-button icon-button--soft"
            aria-label="Sign out"
            title="Sign out"
            onClick={onSignOut}
          >
            <LogOut size={17} />
          </button>
        </div>
      </div>
    </aside>
  );
}
