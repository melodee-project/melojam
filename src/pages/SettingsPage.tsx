import { getVersion } from "@tauri-apps/api/app";
import {
  Bell,
  Check,
  HardDrive,
  Info,
  ListMusic,
  LoaderCircle,
  LogOut,
  Monitor,
  Moon,
  Palette,
  ShieldCheck,
  Sun,
  UserRound,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Avatar } from "../components/Avatar";
import { NotificationSettings } from "../components/NotificationSettings";
import { ProfileEditor } from "../components/ProfileEditor";
import { useAccountStore } from "../lib/account";
import { appInfo, errorMessage, media } from "../lib/api";
import { clearMediaMemoryCache } from "../lib/mediaCache";
import { usePlayerStore } from "../lib/playerStore";
import { resolveMode, THEMES, useAppearanceStore } from "../lib/theme";
import { notify } from "../lib/toast";
import type { ModePreference, SessionInfo } from "../lib/types";

type Props = {
  session: SessionInfo;
  onSignOut: () => void;
};

const modes: Array<{ id: ModePreference; label: string; icon: typeof Sun }> = [
  { id: "system", label: "System", icon: Monitor },
  { id: "light", label: "Light", icon: Sun },
  { id: "dark", label: "Dark", icon: Moon },
];

export function SettingsPage({ session, onSignOut }: Props) {
  const appearance = useAppearanceStore((state) => state.appearance);
  const update = useAppearanceStore((state) => state.update);
  const account = useAccountStore((state) => state.account);
  const [clearing, setClearing] = useState(false);
  const [appVersion, setAppVersion] = useState(__APP_VERSION__);
  const [decentDbVersion, setDecentDbVersion] = useState<string | null>(null);
  const resolvedMode = resolveMode(appearance.mode);
  const snapshot = usePlayerStore((state) => state.snapshot);
  const setAutoplay = usePlayerStore((state) => state.setAutoplay);

  useEffect(() => {
    let active = true;
    getVersion()
      .then((version) => {
        if (active && version) setAppVersion(version);
      })
      .catch(() => undefined);
    appInfo
      .decentDbVersion()
      .then((version) => {
        if (active && version) setDecentDbVersion(version);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  async function clearImageCache() {
    setClearing(true);
    try {
      await media.clearImageCache();
      clearMediaMemoryCache();
      notify("Image cache cleared", "New artwork will be fetched next time it is needed.", "success");
    } catch (error) {
      notify("Could not clear the image cache", errorMessage(error), "error");
    } finally {
      setClearing(false);
    }
  }

  const displayName = account?.displayName ?? session.account.displayName;
  const avatarRevision = account ? account.avatarRevision : session.account.avatarRevision;

  return (
    <div className="page settings-page">
      <header className="page-hero page-hero--settings">
        <div>
          <span className="eyebrow">Make it yours</span>
          <h1>
            Your room,
            <br />
            <em>your light.</em>
          </h1>
          <p>Choose how MeloJam looks and sounds, and manage the server it calls home.</p>
        </div>
        <div className="settings-mark" aria-hidden="true">
          <Palette size={58} strokeWidth={1.1} />
        </div>
      </header>

      <div className="settings-layout">
        <section className="settings-card settings-card--wide">
          <header className="settings-card__header">
            <div>
              <span className="eyebrow eyebrow--muted">Appearance</span>
              <h2>
                <Palette size={21} /> Themes
              </h2>
            </div>
            <fieldset className="segmented" aria-label="Color mode">
              {modes.map((mode) => {
                const Icon = mode.icon;
                return (
                  <button
                    key={mode.id}
                    type="button"
                    className={appearance.mode === mode.id ? "is-active" : ""}
                    onClick={() => update({ mode: mode.id })}
                    aria-pressed={appearance.mode === mode.id}
                  >
                    <Icon size={15} /> {mode.label}
                  </button>
                );
              })}
            </fieldset>
          </header>

          <p className="settings-card__lead">
            Each theme is a full palette, with its own light and dark character. Choose one that fits the room
            you are listening in.
          </p>

          <fieldset className="theme-grid" aria-label="Theme family">
            {THEMES.map((theme) => {
              const preview = resolvedMode === "light" ? theme.light : theme.dark;
              const active = appearance.theme === theme.id;
              return (
                <button
                  key={theme.id}
                  type="button"
                  className={`theme-card ${active ? "is-active" : ""}`}
                  onClick={() => update({ theme: theme.id })}
                  aria-pressed={active}
                >
                  <span
                    className="theme-card__preview"
                    style={{ background: preview.bg, color: preview.text }}
                  >
                    <span className="theme-card__orb" style={{ background: preview.accent }} />
                    <span className="theme-card__surface" style={{ background: preview.surface }}>
                      <i style={{ background: preview.accent }} />
                      <i style={{ background: preview.text, opacity: 0.75 }} />
                      <i style={{ background: preview.text, opacity: 0.34 }} />
                    </span>
                  </span>
                  <span className="theme-card__copy">
                    <strong>
                      {theme.name}
                      {active ? <Check size={14} /> : null}
                    </strong>
                    <small>{theme.description}</small>
                  </span>
                </button>
              );
            })}
          </fieldset>

          <div className="settings-options">
            <div className="setting-row">
              <div>
                <strong>Density</strong>
                <span>Comfortable room or more songs in view.</span>
              </div>
              <fieldset className="segmented segmented--small" aria-label="Interface density">
                <button
                  type="button"
                  className={appearance.density === "comfortable" ? "is-active" : ""}
                  onClick={() => update({ density: "comfortable" })}
                >
                  Comfortable
                </button>
                <button
                  type="button"
                  className={appearance.density === "compact" ? "is-active" : ""}
                  onClick={() => update({ density: "compact" })}
                >
                  Compact
                </button>
              </fieldset>
            </div>
            <div className="setting-row">
              <div>
                <strong>Ambient artwork</strong>
                <span>Let the current cover wash the edges of the room in colour.</span>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={appearance.ambientArtwork}
                className={`switch ${appearance.ambientArtwork ? "is-on" : ""}`}
                onClick={() => update({ ambientArtwork: !appearance.ambientArtwork })}
                aria-label="Toggle ambient artwork"
              >
                <span />
              </button>
            </div>
          </div>
        </section>

        <section className="settings-card settings-card--wide">
          <header className="settings-card__header">
            <div>
              <span className="eyebrow eyebrow--muted">Playback</span>
              <h2>
                <ListMusic size={21} /> Autoplay
              </h2>
            </div>
          </header>
          <p className="settings-card__lead">
            When the queue finishes, let Melodee suggest similar tracks to keep the music going. Autoplay only
            requests new tracks as the last song starts, and never interrupts an explicit skip or a cleared
            queue.
          </p>
          <div className="setting-row">
            <div>
              <strong>Keep playing</strong>
              <span>Continue with similar tracks when the queue ends.</span>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={snapshot?.autoplay ?? false}
              aria-label="Keep playing similar tracks after the queue"
              className={`switch ${snapshot?.autoplay ? "is-on" : ""}`}
              disabled={!snapshot}
              onClick={() => void setAutoplay(!snapshot?.autoplay)}
            >
              <span />
            </button>
          </div>
          {snapshot?.autoplay && snapshot.autoplayError ? (
            <p className="settings-card__note" role="status">
              {snapshot.autoplayError}
            </p>
          ) : null}
        </section>

        <section className="settings-card settings-card--wide">
          <header className="settings-card__header">
            <div>
              <span className="eyebrow eyebrow--muted">Desktop</span>
              <h2>
                <Bell size={21} /> Notifications
              </h2>
            </div>
          </header>
          <p className="settings-card__lead">
            Let MeloJam announce a new track with a native operating-system notification, including cover
            artwork where your desktop supports it.
          </p>
          <NotificationSettings />
        </section>

        <section className="settings-card settings-card--wide">
          <header className="settings-card__header">
            <div>
              <span className="eyebrow eyebrow--muted">Signed in</span>
              <h2>
                <UserRound size={21} /> Your account
              </h2>
            </div>
          </header>
          <div className="account-spotlight">
            <Avatar
              revision={avatarRevision}
              displayName={displayName}
              size={128}
              className="account-spotlight__avatar"
              priority
            />
            <div>
              <strong>{displayName}</strong>
              <span>{new URL(session.serverUrl).host}</span>
            </div>
          </div>
          <p className="settings-card__lead">
            Your display name and avatar come from Melodee. Edit them here when your server permits
            device-credential profile changes.
          </p>
          <ProfileEditor session={session} />
          <div className="scope-list">
            <span className="settings-card__sublabel">
              <ShieldCheck size={14} /> This device can
            </span>
            <div className="scope-chips">
              {session.scopes.map((scope) => (
                <code key={scope}>{scope}</code>
              ))}
            </div>
          </div>
          <p className="settings-card__note">
            The session is held in your system credential store for up to 30 days. MeloJam never receives your
            password and does not refresh in the background.
          </p>
        </section>

        <section className="settings-card">
          <header className="settings-card__header">
            <div>
              <span className="eyebrow eyebrow--muted">Room service</span>
              <h2>
                <HardDrive size={21} /> Cache &amp; storage
              </h2>
            </div>
          </header>
          <p className="settings-card__lead">
            Artwork is resized and kept in a bounded local cache so the library feels immediate. Playback
            keeps a rolling cache of the current and next songs.
          </p>
          <button
            type="button"
            className="button button--quiet"
            onClick={() => void clearImageCache()}
            disabled={clearing}
          >
            {clearing ? <LoaderCircle size={16} className="spin" /> : null} Clear image cache
          </button>
          <p className="settings-card__note">
            Playback cache is managed automatically and limited to 2 GB; the artwork cache is capped at 256
            MB. Playlist data, favorites and listening history always come from your server.
          </p>
        </section>

        <section className="settings-card">
          <header className="settings-card__header">
            <div>
              <span className="eyebrow eyebrow--muted">The fine print</span>
              <h2>
                <Info size={21} /> About
              </h2>
            </div>
          </header>
          <dl className="about-list">
            <div>
              <dt>App</dt>
              <dd>
                MeloJam {appVersion} · built <time dateTime={__BUILD_DATE__}>{__BUILD_DATE__}</time>
              </dd>
            </div>
            <div>
              <dt>Local database</dt>
              <dd>{decentDbVersion ? `DecentDB ${decentDbVersion}` : "DecentDB"}</dd>
            </div>
            <div>
              <dt>Server</dt>
              <dd>{session.serverUrl}</dd>
            </div>
            {session.capabilities?.serverVersion ? (
              <div>
                <dt>Melodee</dt>
                <dd>{session.capabilities.serverVersion}</dd>
              </div>
            ) : null}
            <div>
              <dt>Client ID</dt>
              <dd>{session.clientId}</dd>
            </div>
            <div>
              <dt>Native API</dt>
              <dd>
                {session.capabilities?.apiVersion
                  ? `Melodee ${session.capabilities.apiVersion}`
                  : "Melodee 1.17+"}
              </dd>
            </div>
          </dl>
          <p className="settings-card__note">
            MeloJam stores its settings, playback queue and retryable play-report outbox locally in DecentDB,
            an embedded relational database written in Rust. On the first launch after upgrading from SQLite,
            the old melojam.sqlite3 data is imported once and the original file is kept as a backup.
          </p>
          <button type="button" className="button button--quiet button--danger-quiet" onClick={onSignOut}>
            <LogOut size={16} /> Sign out of Melodee
          </button>
        </section>
      </div>
    </div>
  );
}
