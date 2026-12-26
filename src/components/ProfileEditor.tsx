import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, ExternalLink, Globe2, LoaderCircle, Save, Trash2, Upload, UserRound } from "lucide-react";
import { type ChangeEvent, useEffect, useState } from "react";
import { useAccountStore } from "../lib/account";
import { ApiError, auth, errorMessage, profileApi } from "../lib/api";
import { copyText } from "../lib/clipboard";
import { clearAvatarMemoryCache } from "../lib/mediaCache";
import {
  buildProfileUpdate,
  formatByteLimit,
  PROFILE_LIMITS,
  type ProfileDraft,
  profileDraft,
  resolveAvatarMaxBytes,
  supportsWebpAvatars,
  validateAvatarSize,
  validateProfileDraft,
} from "../lib/profile";
import { notify } from "../lib/toast";
import type { ProfileSettings, ProfileSettingsUpdate, SessionInfo } from "../lib/types";

function profileErrorMessage(error: unknown): string {
  if (error instanceof ApiError && error.code === "reauthentication_required") {
    return "Melodee requires a recent interactive browser sign-in to change profile settings. Sign in again in Melodee, then retry.";
  }
  return errorMessage(error);
}

type Props = {
  session: SessionInfo;
};

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      const comma = result.indexOf(",");
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error("Could not read the selected image."));
    reader.readAsDataURL(file);
  });
}

function serverProfileUrl(serverUrl: string, path: string): string {
  return `${serverUrl.replace(/\/+$/, "")}${path}`;
}

export function ProfileEditor({ session }: Props) {
  const queryClient = useQueryClient();
  const webpAvatars = supportsWebpAvatars(session.capabilities?.apiVersion);
  const avatarFormats = webpAvatars ? "JPEG, PNG or WebP" : "JPEG or PNG";
  const avatarMediaTypes = webpAvatars
    ? ["image/jpeg", "image/png", "image/webp"]
    : ["image/jpeg", "image/png"];
  const [draft, setDraft] = useState<ProfileDraft | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [removingAvatar, setRemovingAvatar] = useState(false);
  const [copied, setCopied] = useState(false);

  const settingsQuery = useQuery({
    queryKey: ["profile-settings"],
    queryFn: profileApi.settings,
    staleTime: 15_000,
    retry: (failureCount, error) => {
      if (error instanceof ApiError && [401, 403, 404].includes(error.status)) return false;
      return failureCount < 1;
    },
  });

  const settings = settingsQuery.data;

  useEffect(() => {
    if (settings) setDraft(profileDraft(settings));
  }, [settings]);

  function updateDraft<K extends keyof ProfileDraft>(key: K, value: ProfileDraft[K]) {
    setDraft((current) => (current ? { ...current, [key]: value } : current));
  }

  function syncAccount(updated: ProfileSettings) {
    const account = useAccountStore.getState().account;
    if (account) {
      useAccountStore.getState().setAccount({
        ...account,
        displayName: updated.displayName,
        avatarRevision: updated.avatarRevision,
      });
    }
  }

  function openAccount() {
    void auth.openExternal(`${session.serverUrl}/auth/account`).catch((error) => {
      notify("Could not open the browser", errorMessage(error), "error");
    });
  }

  async function saveProfile() {
    if (!settings || !draft) return;
    const validation = validateProfileDraft(draft);
    if (validation) {
      setFormError(validation);
      return;
    }
    let update: ProfileSettingsUpdate;
    try {
      update = buildProfileUpdate(settings, draft);
    } catch (error) {
      setFormError(errorMessage(error));
      return;
    }
    if (Object.keys(update).length === 0) {
      notify("Nothing to save", "Your profile already matches these settings.", "success");
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      const updated = await profileApi.updateSettings(update);
      queryClient.setQueryData(["profile-settings"], updated);
      syncAccount(updated);
      await queryClient.invalidateQueries({ queryKey: ["principal"] });
      notify(
        "Profile updated",
        updated.isPublic
          ? "Your public profile is live with the new details."
          : "Your profile details were saved.",
        "success",
      );
    } catch (error) {
      const message = profileErrorMessage(error);
      setFormError(message);
      notify("Could not save your profile", message, "error");
    } finally {
      setSaving(false);
    }
  }

  async function uploadAvatar(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!avatarMediaTypes.includes(file.type)) {
      const message = `Avatars must be ${avatarFormats} images.`;
      setFormError(message);
      notify("Could not upload avatar", message, "error");
      return;
    }
    const sizeError = validateAvatarSize(file.size, session.capabilities?.maxArtworkBytes);
    if (sizeError) {
      setFormError(sizeError);
      notify("Could not upload avatar", sizeError, "error");
      return;
    }
    setAvatarBusy(true);
    setFormError(null);
    try {
      const encoded = await fileToBase64(file);
      const avatar = await profileApi.uploadAvatar(encoded, file.type);
      clearAvatarMemoryCache();
      const account = useAccountStore.getState().account;
      if (account) {
        useAccountStore.getState().setAccount({ ...account, avatarRevision: avatar.revision });
      }
      queryClient.setQueryData<ProfileSettings>(["profile-settings"], (current) =>
        current ? { ...current, avatarRevision: avatar.revision } : current,
      );
      await queryClient.invalidateQueries({ queryKey: ["principal"] });
      notify("Avatar updated", "Your new picture will appear across MeloJam.", "success");
    } catch (error) {
      const message = profileErrorMessage(error);
      setFormError(message);
      notify("Could not upload avatar", message, "error");
    } finally {
      setAvatarBusy(false);
    }
  }

  async function removeAvatar() {
    if (!window.confirm("Remove your custom avatar? Your initials will be shown instead.")) return;
    setRemovingAvatar(true);
    setFormError(null);
    try {
      await profileApi.deleteAvatar();
      clearAvatarMemoryCache();
      const account = useAccountStore.getState().account;
      if (account) {
        useAccountStore.getState().setAccount({ ...account, avatarRevision: null });
      }
      queryClient.setQueryData<ProfileSettings>(["profile-settings"], (current) =>
        current ? { ...current, avatarRevision: null } : current,
      );
      await queryClient.invalidateQueries({ queryKey: ["principal"] });
      notify("Avatar removed", "Your initials will be shown until you add another picture.", "success");
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) {
        clearAvatarMemoryCache();
        notify("Avatar removed", "This account has no custom avatar.", "success");
        return;
      }
      const message = profileErrorMessage(error);
      setFormError(message);
      notify("Could not remove avatar", message, "error");
    } finally {
      setRemovingAvatar(false);
    }
  }

  async function copyProfileUrl() {
    if (!settings) return;
    const url = serverProfileUrl(session.serverUrl, settings.profilePath);
    const ok = await copyText(url);
    setCopied(ok);
    if (!ok) {
      notify("Copy failed", "Select and copy the profile link manually.", "error");
    }
    window.setTimeout(() => setCopied(false), 1800);
  }

  function openPublicProfile() {
    if (!settings) return;
    void auth
      .openExternal(serverProfileUrl(session.serverUrl, settings.profilePath))
      .catch((error) => notify("Could not open the browser", errorMessage(error), "error"));
  }

  if (settingsQuery.isLoading) {
    return (
      <div className="profile-loading">
        <LoaderCircle size={18} className="spin" /> Loading your profile settings…
      </div>
    );
  }

  if (settingsQuery.isError || !settings || !draft) {
    const error = settingsQuery.error;
    const forbidden = error instanceof ApiError && (error.status === 403 || error.status === 404);
    return (
      <div className="profile-unavailable">
        <p>
          {forbidden
            ? "This Melodee server does not allow profile changes from a device session yet. Manage your profile in Melodee, or try again after the server permits device credential profile edits."
            : `Could not load your profile settings. ${settingsQuery.isError ? errorMessage(error) : ""}`}
        </p>
        <div className="profile-actions">
          {!forbidden ? (
            <button
              type="button"
              className="button button--quiet"
              onClick={() => void settingsQuery.refetch()}
            >
              Try again
            </button>
          ) : null}
          <button type="button" className="button button--quiet" onClick={openAccount}>
            <ExternalLink size={16} /> Manage account on Melodee
          </button>
        </div>
      </div>
    );
  }

  const publicUrl = serverProfileUrl(session.serverUrl, settings.profilePath);
  const avatarRevision = settings.avatarRevision;
  const avatarLimit = formatByteLimit(resolveAvatarMaxBytes(session.capabilities?.maxArtworkBytes));

  return (
    <div className="profile-editor">
      <form
        className="profile-form"
        onSubmit={(event) => {
          event.preventDefault();
          void saveProfile();
        }}
      >
        <div className="profile-section-head">
          <span className="eyebrow eyebrow--muted">Profile</span>
          <h3>
            <UserRound size={18} /> Your details
          </h3>
        </div>

        <label className="profile-field">
          <span>Display name</span>
          <input
            type="text"
            value={draft.displayName}
            maxLength={PROFILE_LIMITS.displayName}
            onChange={(event) => updateDraft("displayName", event.target.value)}
            autoComplete="name"
          />
          <small>Shown across MeloJam and on your public profile.</small>
        </label>

        <div className="setting-row">
          <div>
            <strong>Public profile</strong>
            <span>Let others view your listener profile when it is enabled.</span>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={draft.isPublic}
            aria-label="Toggle public profile"
            className={`switch ${draft.isPublic ? "is-on" : ""}`}
            onClick={() => updateDraft("isPublic", !draft.isPublic)}
          >
            <span />
          </button>
        </div>

        <label className="profile-field">
          <span>Tagline</span>
          <input
            type="text"
            value={draft.tagline}
            maxLength={PROFILE_LIMITS.tagline}
            placeholder="Warm synths and quiet B-sides."
            onChange={(event) => updateDraft("tagline", event.target.value)}
          />
          <small>Optional. Up to {PROFILE_LIMITS.tagline} characters. Clear it to remove it.</small>
        </label>

        <label className="profile-field">
          <span>Verified email</span>
          <input
            type="email"
            value={draft.email}
            maxLength={PROFILE_LIMITS.email}
            placeholder="you@example.com"
            onChange={(event) => updateDraft("email", event.target.value)}
            autoComplete="email"
          />
          <small>Use an email address already verified on your Melodee account. Leave empty to clear.</small>
        </label>

        <div className="setting-row">
          <div>
            <strong>Show email on public profile</strong>
            <span>Display the selected verified email when your profile is public.</span>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={draft.showEmail}
            aria-label="Toggle showing email on public profile"
            className={`switch ${draft.showEmail ? "is-on" : ""}`}
            onClick={() => updateDraft("showEmail", !draft.showEmail)}
          >
            <span />
          </button>
        </div>

        <label className="profile-field">
          <span>Website</span>
          <input
            type="url"
            value={draft.websiteUrl}
            maxLength={PROFILE_LIMITS.websiteUrl}
            placeholder="https://example.com"
            onChange={(event) => updateDraft("websiteUrl", event.target.value)}
            autoComplete="url"
          />
          <small>Optional. Absolute http:// or https:// address without credentials.</small>
        </label>

        <div className="setting-row">
          <div>
            <strong>Show website on public profile</strong>
            <span>Link your website when your profile is public.</span>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={draft.showWebsiteUrl}
            aria-label="Toggle showing website on public profile"
            className={`switch ${draft.showWebsiteUrl ? "is-on" : ""}`}
            onClick={() => updateDraft("showWebsiteUrl", !draft.showWebsiteUrl)}
          >
            <span />
          </button>
        </div>

        {formError ? (
          <p className="profile-error" role="alert">
            {formError}
          </p>
        ) : null}

        <div className="profile-actions">
          <button type="submit" className="button button--primary" disabled={saving}>
            {saving ? <LoaderCircle size={16} className="spin" /> : <Save size={16} />}
            Save profile
          </button>
        </div>
      </form>

      <div className="profile-side">
        <div className="profile-section-head">
          <span className="eyebrow eyebrow--muted">Public link</span>
          <h3>
            <Globe2 size={18} /> {draft.isPublic ? "Your profile is public" : "Your profile is private"}
          </h3>
        </div>
        <p className="settings-card__note">
          {draft.isPublic
            ? "Anyone with this link can view your public listener profile."
            : "Enable the public profile to make this link reachable. Private and unknown profiles look the same."}
        </p>
        <div className="profile-url-row">
          <code>{publicUrl}</code>
          <div className="profile-url-actions">
            <button
              type="button"
              className="button button--quiet"
              onClick={() => void copyProfileUrl()}
              disabled={!draft.isPublic}
            >
              <Copy size={15} /> {copied ? "Copied" : "Copy link"}
            </button>
            <button
              type="button"
              className="button button--quiet"
              onClick={openPublicProfile}
              disabled={!draft.isPublic}
            >
              <ExternalLink size={15} /> Open
            </button>
          </div>
        </div>

        <div className="profile-avatar">
          <div>
            <strong>Profile picture</strong>
            <span>
              {avatarRevision
                ? `${avatarFormats}, up to ${avatarLimit}. Replacing it refreshes your avatar everywhere.`
                : `Add a ${avatarFormats} up to ${avatarLimit}. Without one, your initials are shown.`}
            </span>
          </div>
          <div className="profile-avatar-actions">
            <label className={`button button--quiet ${avatarBusy ? "is-disabled" : ""}`}>
              {avatarBusy ? <LoaderCircle size={15} className="spin" /> : <Upload size={15} />}
              {avatarBusy ? "Uploading…" : "Upload avatar"}
              <input
                type="file"
                accept={avatarMediaTypes.join(",")}
                onChange={(event) => void uploadAvatar(event)}
                disabled={avatarBusy}
                hidden
              />
            </label>
            <button
              type="button"
              className="button button--quiet button--danger-quiet"
              onClick={() => void removeAvatar()}
              disabled={removingAvatar || avatarBusy || !avatarRevision}
            >
              {removingAvatar ? <LoaderCircle size={15} className="spin" /> : <Trash2 size={15} />}
              Remove
            </button>
          </div>
        </div>

        <button type="button" className="button button--quiet" onClick={openAccount}>
          <ExternalLink size={16} /> Manage account on Melodee
        </button>
      </div>
    </div>
  );
}
