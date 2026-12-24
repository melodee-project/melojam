import { LoaderCircle, Send } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { errorMessage, notificationApi } from "../lib/api";
import { usePlayerStore } from "../lib/playerStore";
import { notify } from "../lib/toast";
import type { NotificationSettings as NotificationSettingsValue } from "../lib/types";

export function NotificationSettings() {
  const [settings, setSettings] = useState<NotificationSettingsValue | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const currentTrack = usePlayerStore((state) => state.snapshot?.currentTrack ?? null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setSettings(await notificationApi.settings());
    } catch (loadError) {
      setError(errorMessage(loadError));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function persist(next: NotificationSettingsValue) {
    setSaving(true);
    setError(null);
    try {
      const saved = await notificationApi.updateSettings(next);
      setSettings(saved);
    } catch (saveError) {
      const message = errorMessage(saveError);
      setError(message);
      notify("Could not save notification settings", message, "error");
    } finally {
      setSaving(false);
    }
  }

  async function sendTest() {
    setTesting(true);
    setError(null);
    try {
      await notificationApi.sendTest(currentTrack);
      notify(
        "Test notification sent",
        currentTrack
          ? "Your desktop should show the current track and its cover artwork when available."
          : "Your desktop should show a MeloJam notification.",
        "success",
      );
    } catch (testError) {
      const message = errorMessage(testError);
      setError(message);
      notify("Could not send test notification", message, "error");
    } finally {
      setTesting(false);
    }
  }

  if (loading) {
    return (
      <div className="profile-loading">
        <LoaderCircle size={18} className="spin" /> Loading notification settings…
      </div>
    );
  }

  if (!settings) {
    return (
      <div className="profile-unavailable">
        <p>Could not load notification settings. {error}</p>
        <div className="profile-actions">
          <button type="button" className="button button--quiet" onClick={() => void load()}>
            Try again
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="notification-settings">
      <div className="settings-options">
        <div className="setting-row">
          <div>
            <strong>New track notifications</strong>
            <span>
              Show a native desktop notification when a new track starts playing. Off until you enable it.
            </span>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={settings.enabled}
            aria-label="Toggle new track notifications"
            className={`switch ${settings.enabled ? "is-on" : ""}`}
            disabled={saving}
            onClick={() => void persist({ ...settings, enabled: !settings.enabled })}
          >
            <span />
          </button>
        </div>
        <div className="setting-row">
          <div>
            <strong>When to notify</strong>
            <span>
              Background only suppresses notifications while MeloJam is focused. Choose Always to see them
              while looking at MeloJam.
            </span>
          </div>
          <div className="segmented segmented--small" role="group" aria-label="Notification timing">
            <button
              type="button"
              className={settings.mode === "backgroundOnly" ? "is-active" : ""}
              aria-pressed={settings.mode === "backgroundOnly"}
              disabled={!settings.enabled || saving}
              onClick={() => void persist({ ...settings, mode: "backgroundOnly" })}
            >
              Background only
            </button>
            <button
              type="button"
              className={settings.mode === "always" ? "is-active" : ""}
              aria-pressed={settings.mode === "always"}
              disabled={!settings.enabled || saving}
              onClick={() => void persist({ ...settings, mode: "always" })}
            >
              Always
            </button>
          </div>
        </div>
      </div>

      {error ? (
        <p className="profile-error" role="alert">
          {error}
        </p>
      ) : null}

      <div className="profile-actions">
        <button
          type="button"
          className="button button--quiet"
          onClick={() => void sendTest()}
          disabled={testing}
        >
          {testing ? <LoaderCircle size={15} className="spin" /> : <Send size={15} />}
          {testing ? "Sending…" : "Send test notification"}
        </button>
      </div>

      <p className="settings-card__note">
        Notifications are delivered by your desktop. On Linux, MeloJam includes the current cover artwork when
        the notification daemon supports freedesktop image hints; macOS and Windows use their native
        notification centres, where system settings control permissions and Do Not Disturb.
      </p>
    </div>
  );
}
