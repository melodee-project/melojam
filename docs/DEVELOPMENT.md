# Development notes

## Local Melodee stack

The player was developed and verified against the local Melodee development installation in `/home/steven/src/melodee-project/melodee`.

- Origin: `https://melodee.localhost:8443`
- API contract: `1.20.2` target (pinned at `contracts/melodee-openapi-1.20.2.json`); supported minimum remains `1.17.0` in the 1.x line
- Auth UI: `https://melodee.localhost:8443/auth/login`
- Approval page: `https://melodee.localhost:8443/auth/device`
- Mailpit: <http://127.0.0.1:8025>
- Development CA: `/home/steven/src/melodee-project/melodee/dev/secrets/ca/dev-ca.crt`

The running API and Auth UI containers were rebuilt from the current checkout with `./scripts/dev rebuild api` and `./scripts/dev rebuild auth-ui` so the API matches the pinned contract and the Auth UI knows all device-grant scopes.

`compose.dev.yaml` in the Melodee checkout was changed only in its environment block so the API accepts the app's public client ID:

```yaml
MELODEE_DEVICE_CLIENT_IDS: melodee-cli,meloamp,melodee-android,melodee-player,melojam
```

This is an operator allowlist setting, not an API source change. A production server must allowlist `melojam` in the same way.

### Test account

A dedicated non-admin listener is used for development so the operator's listening state is never touched:

- Display name: **Player Test**
- Email: `player-test@melodee.localhost`
- Sign-in: magic link, delivered to Mailpit
- Custom avatar: `assets/player-test-avatar.png`
- Account public ID: `11111111-2222-4333-8444-555555555555`

The account and its verified email contact were created directly in the local development database (the same mechanism the Melodee developer scripts use for disposable accounts), not through production APIs. Its device grants request only the five listener scopes used by the app. The historical custom avatar was uploaded with a temporary `admin_accounts` capability that was revoked immediately afterwards; the app now uses the self-service `POST/DELETE /api/v1/profile/avatar` commands when the server permits the device credential.

The development stack also contains disposable test data created during verification:

- Static playlists `Late Night Test` and `Marathon Test · 500`.
- Smart playlist `Dynamic Test · Favorites` — title-ascending, cap 100, one favorite result.
- Smart playlist `Smart Test · Many` — title-ascending, cap 25, 25 results with further matches beyond the cap.
- Legacy smart playlist `Legacy Test · Active` — no result policy, one favorite result.
- Favorite tracks and listening events.

They belong to the test account. Dynamic fixtures are safe to deactivate, reactivate and delete; they do not touch the operator's library.

## Brand assets

- `assets/logo/melojam-logo.svg` — editable vector source.
- `assets/logo/melojam-logo.png` — 1024px transparent render.
- `public/logo.png` — 256px transparent render used by the in-app brand mark (sidebar, connect screen, splash and idle player).
- `src-tauri/icons/tray-icon.png` — 64px tray icon.
- `icon-source.png` and the platform icon set under `src-tauri/icons/` still generate the window/taskbar application icon.

## Local build environment on this host

The host is Fedora 45. The usual Tauri development packages (`webkit2gtk4.1-devel`, `alsa-lib-devel`, `libsecret-devel`, `libsoup3-devel`, `javascriptcoregtk4.1-devel`) plus the tray dependency (`libappindicator-gtk3-devel`) were not installed, and root package installation was unavailable to the development session.

To keep the build reproducible without changing the system, the development headers were downloaded with `dnf download --resolve` and extracted with `rpm2cpio`/`cpio` into:

```text
/home/steven/.local/share/melodee-player-deps/
  sysroot/    extracted RPM contents, including appindicator3-0.1 and dbusmenu-glib-0.4 pkg-config metadata for tray bundling
  pkgconfig/  prefix-corrected .pc files for webkit2gtk-4.1, javascriptcoregtk-4.1, libsoup-3.0, libsecret-1 and alsa
```

Builds on this host use:

```sh
export PKG_CONFIG_PATH="/home/steven/.local/share/melodee-player-deps/pkgconfig:/home/steven/.local/share/melodee-player-deps/sysroot/usr/lib64/pkgconfig"
cargo build --manifest-path src-tauri/Cargo.toml
```

The binary links against the distribution's runtime libraries, which were already installed. DecentDB also compiles its PostgreSQL parser with a C/C++ compiler and Clang's libclang; Clang 23 was already available on this host, and the README lists the packages for other machines. This workaround is specific to this machine. On a normal development machine, install the platform prerequisites listed in the README and use the standard commands without the override.

The `tauri` and `test:rust` package scripts use `scripts/tauri.mjs` and `scripts/cargo.mjs`; both prepend the local dependency tree to `PKG_CONFIG_PATH` when it exists. That is why the documented `pnpm tauri dev`, `pnpm tauri build` and `pnpm test:rust` commands work in this environment without exporting the variable by hand. Direct Cargo commands still need the export above.

## Driving the app for verification

The Linux host has `WebKitWebDriver` and the Tauri WebDriver bridge was installed with:

```sh
cargo install tauri-driver --locked
```

The dev loop used for manual and scripted validation was:

```sh
pnpm dev                                   # port 1420
tauri-driver --port 4477 --native-port 4478
```

A WebDriver session with `"tauri:options": {"application": ".../src-tauri/target/debug/melojam"}` then launches the debug binary, which loads the Vite dev server. Element clicks that did not trigger in WebKit through the WebDriver click endpoint were dispatched with `element.click()` from `execute/sync`; text entry and screenshots used the standard endpoints.

Device approval during automated checks was done with Melodee's public HTTP flow: request a magic link for the test account, read it from Mailpit, confirm it with no browser headers to obtain an interactive session, then approve the player's pending user code. The actual browser path was also opened by the app via the system browser; the approval page is served by the same Auth UI at `/auth/device`.

## Pre-push checks

Run the local gates from the repository root before pushing:

```sh
python3 scripts/do-prechecks.py          # everything
python3 scripts/do-prechecks.py --fast   # skip frontend tests, web build and Rust tests
python3 scripts/do-prechecks.py --list   # show the gate sequence
python3 scripts/do-prechecks.py --audit  # also run pnpm and cargo audit (network)
```

The script requires Python 3.9+, Git, Node 24+, pnpm 12+ and Rust 1.100.1+. It
checks that `node_modules` is installed, then runs whitespace and repository
hygiene checks, the frontend type-check, Biome lint, Vitest suite and web
production build, and Rust formatting, clippy and tests. Checks stop at the
first failure; formatting is checked, not fixed. The opt-in audit additionally runs
`pnpm audit --audit-level low` and `cargo audit --file src-tauri/Cargo.lock`;
`cargo-audit` must be installed separately and is never silently skipped.

## Frontend lint policy

`pnpm lint` runs Biome 2.6.12 over the TypeScript and project configuration
files. The formatter uses two spaces and a line width of 110; width 100
changed substantially more of the existing tree in the baseline measurement.
The checked-in `biome.json` limits the formatter/linter to the files listed
there and keeps CSS, HTML and generated output out of scope.

The following exceptions are deliberate and narrowly scoped:

- `a11y/useSemanticElements` and `a11y/useFocusableInteractive` are off for
  `src/components/TrackTable.tsx`. It is a custom ARIA table whose rows are not
  interactive; the focusable controls are the buttons inside the rows.
  Converting it to a native table is a follow-up accessibility task.
- `a11y/noStaticElementInteractions` is off for `PlaylistPage.tsx`,
  `PlaylistsPage.tsx`, `DynamicPlaylistPage.tsx`, `PlaylistPicker.tsx` and
  `SmartPlaylistModal.tsx`. The flagged handlers are pointer-only backdrop
  dismissal and HTML5 drag/drop; keyboard close and reorder controls remain.
- `a11y/noAutofocus` is off for `PlaylistPage.tsx`, `PlaylistsPage.tsx` and
  `SmartPlaylistModal.tsx`. Focus intentionally moves into the first field of a
  user-opened modal.

These are documented exceptions, not inline suppressions. Do not add
`biome-ignore` comments; adjust the policy here and in `biome.json` if a
pattern genuinely changes.

## Development and production CSP

The packaged app uses `app.security.csp`, which allows only the app origin,
Tauri IPC and the bundled data/blob resources. `app.security.devCsp` adds the
Vite dev server and HMR origins (`http://localhost:1420` and
`ws://localhost:1420`) for development only. Remote development through
`TAURI_DEV_HOST` is not covered by that CSP and is outside the current scope;
do not add its origins to the production policy.

## API notes discovered during implementation

- The IPC API proxy returns every HTTP status, including `401`, as an `ApiResponse` envelope. The webview dispatches `melojam:session-expired` only from `unwrapEnvelope` when that envelope is a 401; no message text is matched. Account and capability reads use the typed `ApiError` internally, and session restore treats only `Unauthorized` as a dead credential. The player's non-IPC track-detail request maps a 401 to the existing sign-in message.
- Device-grant credentials can read `/api/v1/auth/principal` but are refused by `/api/v1/profile`, `/api/v1/auth/preferences` and other interactive-only routes. The app therefore uses `/auth/principal` for display name and avatar revision and the native listener endpoints for everything else.
- The artwork and `GET /api/v1/profile/avatar` endpoints accept the device credential. Playlist artwork is owner-authorized when the playlist is private.
- Contract 1.15 added self-service profile settings (`GET/PATCH /api/v1/profile/settings`) and avatar upload/removal (`POST/DELETE /api/v1/profile/avatar`). Contract 1.16 marks the settings surface as interactive-only and requires recent interactive authentication (five minutes) for mutations; the 1.20 contract retains that restriction. The server's API tests explicitly return `403` for automation/device credentials on both `GET` and `PATCH /api/v1/profile/settings`. MeloJam implements the editor, validation, raw avatar upload and cache refresh commands against this contract, and Settings shows a read-only explanation plus the Melodee account link when the server refuses the device credential. Live editing requires a server change allowing account-scoped device credentials (or a new step-up flow).
- The editor sends only changed fields. Clearing tagline, selected email or website sends an explicit JSON `null`; omitted fields are left unchanged. The selected email must be an active verified contact on the Melodee account; the client validates the address format but the server remains the authority. Avatar uploads are base64-decoded in Rust, limited to the server-advertised `maxArtworkBytes` from `/api/v1/capabilities` (50 MiB fallback, matching Melodee's default; ADR-0101), sent as a raw body with `Content-Type`, and clear the account-scoped avatar cache and principal/settings queries on success. The same capability is serialized on the session so the editor displays and validates the same limit. Contract 1.20 adds WebP avatar bytes; the UI and upload gate offer WebP only when the session reports API 1.20 or newer, while JPEG/PNG remain available on 1.17–1.19.
- The contract additions used by the player include sorted catalog cursors (`sort`/`direction`), `Search.counts`, `ReleaseDetail.aliases`, `Release.hasPrimaryArtwork`, 1.17 `Capabilities.maxArtworkBytes`/`accountAvatar`/`defaultPageSize`, and the 1.18 `nativePlaybackPresence`, `playlistListCounts`, seeded random-paging and track-context capabilities. The player treats page cursors as opaque strings. Administrative, MusicBrainz, curation and reporting operations added in 1.18–1.20 remain unavailable through the player gateway.
- A playlist entry occurrence can have missing representative artist metadata when the same track is repeated; the playlist UI fills those fields from a sibling occurrence of the same track and playback refreshes them from the track detail.
- Playlist summary `entryCount` is the stored entry count and is always `0` for a dynamic definition. Servers advertising `playlistListCounts` receive `includeDynamicCounts=true` on list requests and supply bounded `resultCount`/`hasMoreMatches` for policy-backed dynamic playlists without creating an evaluation session. Entries with no supplied count, and servers without the capability, use the existing evaluation fallback: active policy-backed definitions create, read and cancel a session; legacy definitions page the detail `evaluated` field up to ten 100-item pages. Count jobs are serialized and cached.
- Dynamic detail creates an evaluation, reads the ordered snapshot for titles, durations, availability and artist/release names, and cancels the session. It falls back to ordered evaluation pages when snapshot export is unavailable. Legacy definitions use the legacy detail evaluation in title order.
- Personal dynamic creation uses `POST /api/v1/playlists/definitions` and requires an `Idempotency-Key` header. The Tauri API proxy forwards a generated key for that request and for evaluation starts. Updates, metadata, active-state changes and deletion use the revisioned playlist routes. Inactive owned definitions are listed through `/api/v1/playlists/definitions?view=mine&state=inactive` so they can be reactivated.
- Static playlist detail returns the complete entry list, which is fine for the 500-song target. Dynamic detail's empty `entries` array is not an empty playlist; its order and membership come from the evaluation policy.
- Favorite (like), dislike, rating and pin are independent account facts in the Native API. The app surfaces like/dislike for tracks, releases and artists and rating for tracks and releases; it intentionally does not expose artist ratings or pins. Clearing a rating never clears a favorite or dislike.
- Rating, dislike and listener-state reads and writes use the device credential's `listener.write` and `listener.read` scopes. Track rows fetch `/api/v1/tracks/{id}/listener-state` lazily when their actions menu opens or when the track is shown in Now Playing; release and artist details receive the same state in their detail payloads.
- The action menu asks the owning catalog row to drop `content-visibility` while it is open (via a transient `data-menu-open` attribute). Without that, the absolutely positioned popover is painted behind neighbouring rows and heroes. The popover also flips above the trigger when there is less than 340 CSS pixels below it.
- Device credentials are valid for 30 days and are not refreshable. The app does not call `/auth/refresh`.
- On servers advertising `nativePlaybackPresence` (1.18+), the player owns Melodee's now-playing presence: a capability-gated monitor reports the actual occurrence with position, cumulative listening time and playing/paused state, heartbeats every five seconds while playing, and clears or replaces it when playback stops or moves on. Stream requests carry `X-Melodee-Presence: explicit` so downloading or prefetching does not create inferred presence. Presence is best effort and separate from the durable play outbox; it never creates history. On 1.17 servers, or when the capability is absent, streaming retains the older inference behaviour, including the possible early presence from a prefetch; the player uses its own queue state as the source of truth.

## Playback and report queue notes

- Play reports are retried with exponential backoff (one minute doubling to a
  six-hour cap) and kept for seven days. Rows older than that are pruned across
  all accounts. Retries are triggered when another report is queued; there is
  no timed idle retry.
- The audio worker treats a five-second stall in a non-empty, non-paused
  output as device loss, reopens the default output, seeks to the last
  position and retries a bounded number of times. Rodio has no device-change
  notification; a device that keeps delivering silence is not detected.

## Autoplay

- **Setting.** `player.autoplay` in the DecentDB settings table stores `true` or `false`; it defaults to off and is changed with the `player_set_autoplay` command. The snapshot exposes `autoplay`, `autoplayPending` and `autoplayError` for the queue and Settings UI.
- **Trigger.** `schedule_autoplay` runs when a track starts loading (and after queue or repeat changes) and asks `GET /api/v1/playback/autoplay?limit=20&seed=<trackId>` only when autoplay is on, repeat is off, and `select_next_preview` finds no next entry. A request is identified by the current generation and occurrence. Candidates are held in `PlayerState`, filtered against every track already in the queue, and never appended before the final entry ends.
- **Commit.** `handle_natural_end` appends candidates only after `select_next` finds no next entry for a natural finish. Explicit `Next`, cleared queues, repeat-one/repeat-all and turning autoplay off never append. Appended entries are ordinary `QueueEntry` occurrences; shuffle receives them through `shuffle_remaining`, and queue persistence, history and play reports work unchanged. A failed or empty request records a message and leaves the queue stopped; it is not retried in a loop.

## Desktop notifications

- **Settings and commands.** `notifications.settings` in the DecentDB settings table stores `{ enabled, mode }` (defaults: disabled, `backgroundOnly`). Tauri commands are `notification_settings_get`, `notification_settings_set` and `notification_send_test` (accepts the current `QueueTrack` so the test notification includes its cached artwork).
- **Playback trigger.** `AudioWorker` emits `AudioEvent::Started { generation }` only after a new track is accepted and playing; `PlayerService` forwards it to `NotificationService::notify_track_started`. Pause/resume/seek do not emit `Started`; prefetch does not play; session restore does not start playback; repeat-one replays the same occurrence and is deduplicated by occurrence id.
- **Artwork.** `ArtService::notification_artwork_path` resolves the release cover first, then track artwork, caching a 512 px JPEG in the account artwork cache. The notification service waits up to 1.5 s for artwork, falling back to the app icon so playback and notifications are never blocked. Next-track prefetch warms the artwork cache.
- **Linux.** `notifications.rs` uses a persistent `zbus` 6 session connection driven with `zbus::block_on` and calls freedesktop `org.freedesktop.Notifications.Notify` directly. The body carries the staged `notifications/melojam-notification.png` app icon (a `file://` URI) plus a distinct `image-path` hint pointing at the cached cover file URI when artwork exists. Cinnamon 6.8.7 on Fedora 45 supports `image-path`/`image-data` and displays the large image alongside the app icon even though its `GetCapabilities()` response omits `body-images`; do not gate artwork on capabilities. If a daemon rejects the image hint the sender retries without it; connection loss reconnects once.
- **macOS and Windows.** The non-Linux backend uses `notify-rust` directly with `image_path` for artwork. macOS sets the application identifier (or Terminal in development); Windows sets the app id only for installed builds because development builds display a development identity. Both platforms rely on OS notification permission/Do Not Disturb settings. These paths are compile-checked on this host (Windows cross-check passes) but live delivery/artwork still needs validation on macOS and Windows.
- **Sandboxed Linux.** AppImage uses the session notification service directly. Future Flatpak/Snap packaging may hide host artwork paths and will need an `image-data` or portal fallback.

## Media controls and media keys

- **Integration.** `media_session.rs` wraps `souvlaki` 0.9 on a dedicated thread. Linux uses MPRIS over D-Bus (`use_zbus`); macOS uses MediaPlayer/Now Playing; Windows uses System Media Transport Controls and needs the main window `HWND` (obtained through `raw-window-handle` during setup).
- **State flow.** `PlayerInner::emit` publishes every `PlayerSnapshot` through a `tokio::sync::watch` channel. A single async task maps the latest snapshot into metadata, playback status and position (quantized to seconds), volume and shuffle, resolving the cached 512 px artwork asynchronously with a 1.5 s timeout. A dedicated thread compares updates and calls the `souvlaki` controls only when something changed.
- **Command flow.** OS events (`Play`, `Pause`, `Toggle`, `Next`, `Previous`, `Stop`, `SeekBy`, `SetPosition`, `SetVolume`, `SetShuffle`, `Raise`) are translated into `MediaCommand` values and dispatched asynchronously onto `PlayerService`; errors are logged and never crash playback. `Raise` shows/focuses the main window.
- **Linux verification.** The MPRIS service is `org.mpris.MediaPlayer2.melojam` at `/org/mpris/MediaPlayer2`. Cinnamon 6.8.7's MPRIS player manager and media-keys daemon route the hardware keys to it. The ignored integration test `media_session::tests::exposes_mpris_service_and_receives_media_commands` starts the service on the live session bus, invokes `PlayPause` and `Next` over D-Bus and checks the translated commands.
- **Caveats.** Souvlaki's Linux MPRIS implementation advertises `CanGoNext`/`CanGoPrevious` as true and does not expose `LoopStatus`; dynamic enablement and repeat-mode reporting would require a direct zbus MPRIS interface if needed later. macOS requires verifying `souvlaki`'s MediaPlayer handlers against Tauri's application delegate/event loop on a real Mac, and Windows media keys/overlay need validation with an installed build. Media-session startup failure is logged and non-fatal.
- **Keyboard fallback.** `src/lib/mediaKeys.ts` maps `MediaPlayPause`, `MediaTrackNext`, `MediaTrackPrevious`/`MediaPreviousTrack` and `MediaStop` for focused-window keyboard events in `PlayerBar.tsx`.

## Tray and mini-player

- **Tray.** `TrayController` owns the dynamic menu items and deduplicates labels before updating them on the main thread from the player state listener. Play/Pause, Previous and Next call the same `PlayerService` methods as the app; Show, Mini Player and Quit remain available. If the tray cannot be created, the app keeps running and logs a warning.
- **Mini Player window.** `show_mini_player` creates a single `mini-player` Tauri window at `mini.html` (a separate Vite entry) and focuses it when it already exists. The window uses the same `player:state` subscription, player commands and theme tokens as the main window. Its Close button hides it; quitting from the tray exits the app. The `mini-player` label is included in the default Tauri capability so it can listen for events and invoke app commands.

## Where local state lives

The Tauri app stores state under the platform application data directory (on Linux normally below `~/.local/share/dev.melojam.player/`):

- `melojam.ddb` – server profile reference, queue snapshot, per-account play outbox, scoped cache/account identifiers. The pre-DecentDB `melojam.sqlite3` is read once and imported on the first launch, then left untouched as a backup.
- `playback-cache/audio/` – downloaded tracks, pruned to 2 GiB.
- `artwork-cache/<account-hash>/` – resized artwork and avatars, also clearable from Settings.
- `notifications/melojam-notification.png` – local app mark passed to freedesktop notifications as `app_icon`.

The DecentDB store keeps `meta` (schema version and import marker), `settings` (including the per-account queue JSON and autoplay setting) and `outbox`. On first use, when the `legacy_sqlite_import` marker is absent and `melojam.sqlite3` exists, the old file and its WAL/SHM sidecars are copied to a private temporary snapshot, read there, copied into DecentDB in one transaction, and verified by row count before the marker is committed. The original SQLite file is never opened for writing or deleted. After the marker is set it is not read again. The `rusqlite` dependency is retained only for this read-only legacy reader. DecentDB and its PostgreSQL parser need Rust 1.100.1 and a C/C++/libclang toolchain to build; the generated bundles do not require those tools at runtime.

Credentials are not in these files. The bearer token is in the OS credential store under service `dev.melojam.player`.
