import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useState } from "react";
import { Route, Routes } from "react-router-dom";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { PlayerBar } from "./components/PlayerBar";
import { PlaylistPicker } from "./components/PlaylistPicker";
import { Sidebar } from "./components/Sidebar";
import { Toaster } from "./components/Toaster";
import { useAccountStore } from "./lib/account";
import { auth, catalogApi, errorMessage, SESSION_EXPIRED_EVENT } from "./lib/api";
import { resetPlayerStore, startPlayerSync } from "./lib/playerStore";
import { applyAppearance, useAppearanceStore } from "./lib/theme";
import { notify } from "./lib/toast";
import type { SessionInfo } from "./lib/types";
import { ArtistPage } from "./pages/ArtistPage";
import { ConnectPage } from "./pages/ConnectPage";
import { FavoritesPage } from "./pages/FavoritesPage";
import { FullPageNotice } from "./pages/FullPageNotice";
import { HistoryPage } from "./pages/HistoryPage";
import { HomePage } from "./pages/HomePage";
import { LibraryPage } from "./pages/LibraryPage";
import { PlaylistPage } from "./pages/PlaylistPage";
import { PlaylistsPage } from "./pages/PlaylistsPage";
import { ReleasePage } from "./pages/ReleasePage";
import { SearchPage } from "./pages/SearchPage";
import { SettingsPage } from "./pages/SettingsPage";

export function App() {
  const [session, setSession] = useState<SessionInfo | null>(null);
  const [booting, setBooting] = useState(true);
  const queryClient = useQueryClient();
  const appearance = useAppearanceStore((state) => state.appearance);

  useEffect(() => {
    let active = true;
    auth
      .restore()
      .then((restored) => {
        if (!active) return;
        if (restored) {
          setSession(restored);
          useAccountStore.getState().setAccount(restored.account);
        }
      })
      .catch((error) => {
        if (active) notify("Could not restore your session", errorMessage(error), "error");
      })
      .finally(() => {
        if (active) setBooting(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    applyAppearance(appearance);
    if (appearance.mode !== "system") return;
    const media = window.matchMedia("(prefers-color-scheme: light)");
    const onChange = () => applyAppearance(useAppearanceStore.getState().appearance);
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, [appearance]);

  const handleConnected = useCallback(
    (next: SessionInfo) => {
      useAccountStore.getState().setAccount(next.account);
      queryClient.clear();
      resetPlayerStore();
      setSession(next);
    },
    [queryClient],
  );

  const handleSignOut = useCallback(async () => {
    try {
      await auth.logout();
    } finally {
      queryClient.clear();
      useAccountStore.getState().setAccount(null);
      resetPlayerStore();
      setSession(null);
    }
  }, [queryClient]);

  useEffect(() => {
    const onExpired = () => {
      notify(
        "Your Melodee session expired",
        "Sign in again to keep listening. Your queue has been paused.",
        "error",
      );
      void handleSignOut();
    };
    window.addEventListener(SESSION_EXPIRED_EVENT, onExpired);
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, onExpired);
  }, [handleSignOut]);

  if (booting) return <Splash />;
  if (!session) {
    return (
      <ErrorBoundary key="connect">
        <ConnectPage onConnected={handleConnected} />
        <Toaster />
      </ErrorBoundary>
    );
  }
  return (
    <ErrorBoundary key="main">
      <MainApp session={session} onSignOut={() => void handleSignOut()} />
    </ErrorBoundary>
  );
}

function Splash() {
  return (
    <div className="splash">
      <div className="splash__halo" aria-hidden="true" />
      <img src="/logo.png" alt="" className="splash__mark" />
      <div className="splash__wordmark">MeloJam</div>
      <div className="splash__label">Opening your listening room…</div>
    </div>
  );
}

function MainApp({ session, onSignOut }: { session: SessionInfo; onSignOut: () => void }) {
  const principal = useQuery({
    queryKey: ["principal"],
    queryFn: catalogApi.principal,
    staleTime: 15_000,
    refetchInterval: 60_000,
  });

  useEffect(() => {
    return startPlayerSync();
  }, []);

  useEffect(() => {
    if (principal.data) {
      useAccountStore.getState().setAccount({
        id: principal.data.accountId,
        displayName: principal.data.displayName,
        avatarRevision: principal.data.avatarRevision ?? null,
      });
    }
  }, [principal.data]);

  const displayName = principal.data?.displayName ?? session.account.displayName;
  const avatarRevision = principal.data
    ? (principal.data.avatarRevision ?? null)
    : session.account.avatarRevision;

  return (
    <>
      <div className="app-shell">
        <Sidebar
          session={session}
          displayName={displayName}
          avatarRevision={avatarRevision}
          onSignOut={onSignOut}
        />
        <main className="main" id="main-content">
          <Routes>
            <Route
              path="/"
              element={<HomePage displayName={displayName} avatarRevision={avatarRevision} />}
            />
            <Route path="/search" element={<SearchPage />} />
            <Route path="/library" element={<LibraryPage />} />
            <Route path="/library/:tab" element={<LibraryPage />} />
            <Route path="/artists/:artistId" element={<ArtistPage />} />
            <Route path="/releases/:releaseId" element={<ReleasePage />} />
            <Route path="/playlists" element={<PlaylistsPage session={session} />} />
            <Route path="/playlists/:playlistId" element={<PlaylistPage />} />
            <Route path="/favorites" element={<FavoritesPage />} />
            <Route path="/history" element={<HistoryPage />} />
            <Route path="/settings" element={<SettingsPage session={session} onSignOut={onSignOut} />} />
            <Route
              path="*"
              element={
                <FullPageNotice
                  title="This page does not exist"
                  message="The link may be old, or the page may have moved."
                />
              }
            />
          </Routes>
        </main>
        <PlayerBar />
      </div>
      <PlaylistPicker />
      <Toaster />
    </>
  );
}
