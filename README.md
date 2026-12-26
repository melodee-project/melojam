<p align="center">
  <img src="assets/logo/melojam-logo.svg" alt="MeloJam play-wave logo" width="132">
</p>

<h1 align="center">MeloJam</h1>

<p align="center">
  A native, art-first desktop listening room for a self-hosted <a href="https://github.com/melodee-project/melodee">Melodee</a> music server.
</p>

<p align="center">
  <a href="https://github.com/melodee-project/melojam/actions/workflows/ci.yml"><img src="https://github.com/melodee-project/melojam/actions/workflows/ci.yml/badge.svg?branch=main" alt="Desktop checks CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg?style=flat-square" alt="MIT license"></a>
  <a href="https://tauri.app/"><img src="https://img.shields.io/badge/Tauri-2-24C8DB.svg?style=flat-square" alt="Tauri 2"></a>
  <a href="https://react.dev/"><img src="https://img.shields.io/badge/React-19-61DAFB.svg?style=flat-square" alt="React"></a>
  <a href="https://www.rust-lang.org/"><img src="https://img.shields.io/badge/Rust-1.100.1%2B-DEA584.svg?style=flat-square" alt="Rust 1.100.1+"></a>
  <a href="https://www.typescriptlang.org/"><img src="https://img.shields.io/badge/TypeScript-7-3178C6.svg?style=flat-square" alt="TypeScript"></a>
  <a href="contracts/melodee-openapi-1.20.2.json"><img src="https://img.shields.io/badge/Melodee_API-1.17%2B-6B4FBB.svg?style=flat-square" alt="Melodee Native API 1.17+"></a>
</p>

<p align="center">
  <a href="#features">Features</a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="#screenshots">Screenshots</a> ·
  <a href="#architecture">Architecture</a> ·
  <a href="#development">Development</a> ·
  <a href="#documentation">Documentation</a>
</p>

<p align="center">
  <img src="docs/assets/readme/home.webp" alt="MeloJam home screen showing the library hero, recently played row, sidebar playlists and the persistent player bar" width="1000">
</p>

MeloJam is a from-scratch Tauri 2 client for the Melodee Native API. It brings the catalog, artwork, playlists, favorites and listening history into a focused desktop app with native playback, a persistent queue, six theme families in light and dark, and a listener profile and avatar editor (subject to Melodee's interactive-session restriction).

The current package version is **2026.12.4**; changes are recorded in [CHANGELOG.md](CHANGELOG.md), including Melodee API 1.20.2 alignment, native playback presence, playlist list counts, WebP avatars, session capability discovery, the profile/avatar editor, notifications, media-key controls, opt-in autoplay, tray and mini-player controls, a build date in Settings, and a move from SQLite to DecentDB with a one-time import. The checkout targets the pinned Melodee Native API **1.20.2** contract while retaining **1.17+** compatibility in the 1.x line. These are verified by automated checks, with live verification status tracked in [docs/VALIDATION.md](docs/VALIDATION.md). It is a working, Linux-tested implementation of the player, not a finished clone of every music-player feature. The [Status and limitations](#status-and-limitations) section spells out what is in place and what is not.

## Features

### Your server, without the browser

- Connect to any Melodee **1.17+** server in the 1.x line, target the **1.20.2** contract, and read advertised `/api/v1/capabilities` (including the effective artwork/avatar size limit and the presence and playlist-count flags).
- Sign in with Melodee's browser-approved device authorization flow. The app opens the server's Auth UI, you approve a short code, and the player receives a scoped credential.
- Request only the listener scopes it needs: `catalog.read`, `catalog.favorite.write`, `playback.report`, `listener.read`, `listener.write`.
- Store the session credential in the OS credential store. It never enters the webview, a URL or a log.
- Restore sessions after relaunch. Signing out revokes the credential and clears the active player; saved queues stay scoped to the account that created them.
- Support private CA files per server profile while keeping certificate verification on.

### Browse and find

- **Home** with a live library hero, recently played, randomized picks, and favorite releases and artists.
- **Search** across artists, releases and tracks with type tabs, server-provided result counts where available, and cursor-paged results.
- **Library** for artists, releases and tracks, with cursor-paged loading, newest-first artists and releases, and sortable track lists.
- **Artist** and **Release** detail pages with large artwork, metadata and playable track lists.
- **Favorites** for tracks, releases and artists, with optimistic heart toggles that roll back when the server refuses a change.
- **Like and dislike** tracks, releases and artists, and **rate** tracks and releases from one to five stars. Likes use the favorites state. These are independent, account-scoped facts, so a dislike does not erase a rating or a like, and clearing a rating leaves both untouched.
- **History & stats** with qualified play totals, listening time, active days, top artists/releases and a 30-day rhythm chart.
- Custom artwork for artists, releases, tracks and playlists is fetched with your authenticated session, resized locally, cached on disk and displayed lazily. Missing images fall back to a designed placeholder rather than a broken image.

### Play and control the queue

- Native Rust audio playback (CPAL + Symphonia via Rodio), not an `<audio>` tag.
- The current track is downloaded through the authenticated API into a bounded disk cache; only the current and next tracks are fetched ahead. A 500-song playlist never becomes 500 downloads.
- Track details and media resolve just in time, so a large playlist starts immediately.
- Play/pause, previous/next, seek, volume and mute.
- Queue entries are occurrences, so duplicate tracks are allowed. Shuffle and repeat support off, all and one.
- Space toggles playback when focus is not in a form control.
- Automatic next-track transitions use a prefetched next track. This is not advertised as sample-accurate gapless playback.
- Playback failures (unavailable media, no audio device, network loss) surface as visible, recoverable errors instead of a silent dead player. If the default output device disappears, the player reopens it and resumes from the last position when possible.
- Completed and skipped listening events go through a durable, account-scoped outbox to `POST /api/v1/plays`, retried with exponential backoff and kept for seven days; retries are triggered when further reports are queued. Melodee's qualification policy decides what enters history. On servers advertising native playback presence, actual playback separately maintains Melodee's now-playing presence, so downloading or prefetching a track no longer makes it appear as the current track.
- Rate, like or dislike the current track from the expanded Now Playing view. Track rows expose the same controls in their actions menu, wherever the row appears.

### Media keys and desktop controls

- Native OS media-session integration exposes MeloJam to hardware Play/Pause, Next and Previous keys and desktop media controls: **MPRIS** on Linux (Cinnamon, GNOME, KDE, Xfce, MATE and other freedesktop desktops), **Now Playing** / Control Center on macOS, and **System Media Transport Controls** on Windows.
- Publishes track title, artist, album, duration, playback state and position, plus volume/shuffle where the platform supports them and cached cover artwork. OS media commands drive the same queue and UI state as the in-app controls.
- Keyboard events for `MediaPlayPause`, `MediaTrackNext`, `MediaTrackPrevious`/`MediaPreviousTrack` and `MediaStop` are also handled while the app is focused as a fallback.

### Playlists

- Create, rename, describe and change the visibility of static playlists.
- Add tracks from search inside a playlist or from **Add to playlist** on any track.
- Reorder entries by drag handle or accessible up/down buttons, remove entries, and delete playlists with confirmation.
- Bulk writes use Melodee's idempotent import endpoint.
- Revision-guarded writes turn a stale revision into a visible conflict and refresh the playlist instead of overwriting another change.
- Unavailable entries stay visible and clearly marked. Playlist metadata follows the server's revision model.

### Smart playlists

- Create smart playlists with MQL/1 starter templates, a field picker backed by the server's registry, server-side validation and a live match preview. Each definition has an explicit result order and a 1–1000-song cap.
- Playlist cards, the sidebar and detail pages show the real item count for the current listener. Servers that advertise bounded playlist list counts supply the count with the list; older servers fall back to short-lived evaluations rather than the always-zero stored entry count.
- Open a smart playlist to evaluate and play or shuffle its ordered results, start a new shuffle or refresh membership, edit its rule, deactivate and reactivate it, or delete it. Inactive definitions remain visible so they can be reactivated.
- Results include artist and release names from the ordered evaluation snapshot. Legacy dynamic definitions remain readable in title order and can be upgraded by saving an explicit policy.

### Make it yours

- Six authored themes: **Graphite, Tide, Ember, Iris, Moss, Paper**, each with a light and a dark palette. Mode selection supports System, Light and Dark.
- Comfortable or compact density, an optional ambient artwork wash in Now Playing and page heroes, and a dedicated theme preview grid in Settings.
- The current user's custom avatar appears in the sidebar account card, on Home as a greeting portrait, on the expanded Now Playing view, in Settings, and on action-feedback toasts such as "Added to favorites". Avatar state refreshes from `/api/v1/auth/principal`, and the avatar cache is keyed by revision.
- Edit your listener profile from Settings when the server permits device-credential profile writes: display name, public-profile visibility, tagline, verified email display, website URL display, public profile link copy/open, and custom avatar upload or removal. The editor reads and updates the Melodee profile settings endpoints, validates fields and avatar type, and follows the server-advertised `maxArtworkBytes` limit (50 MiB by default) before sending. Servers on API 1.20 or newer additionally accept WebP avatars.
- The MeloJam play-wave badge is the tray icon and the in-app brand mark. The tray menu shows the current track and offers Play/Pause, Previous, Next, Show, Mini Player and Quit. The vector source is at [assets/logo/melojam-logo.svg](assets/logo/melojam-logo.svg).

### Autoplay and desktop controls

- **Keep playing** (off by default) asks Melodee for similar tracks when the final queue entry starts and appends a bounded batch only if that track finishes naturally. Explicit skips, cleared queues and repeat modes never trigger it, and failures stop playback at the queue end with a visible message.
- Tray controls show the current track and offer Play/Pause, Previous and Next, alongside Show, Mini Player and Quit. A small **Mini Player** window opens from the tray or the player bar and provides cover, title/artist, seek and transport controls without the main window; closing it hides it.

### Desktop notifications

- Optional native operating-system notifications when a new track actually starts playing. Settings offers **Background only** (default when enabled) or **Always**, plus a **Send test notification** action; notifications are off until enabled.
- Notifications include track title and artist/release, with the cover artwork where the desktop supports it: freedesktop `image-path` hints on Linux (including Cinnamon, GNOME, KDE and other Notification-spec daemons), and native image support on macOS and Windows. Missing or slow artwork falls back to the MeloJam app icon without blocking playback.
- Auto-advance, Next, Previous, shuffle and queue selection notify; pause/resume, seeks, prefetches, session restores and repeat-one replays of the same occurrence do not. Notification failures never interrupt playback.

### Built to stay responsive

- The queue lives in Rust, not in React state. The frontend hydrates once and then listens for lightweight `player:state` events from the Rust core, fetching the 500-entry queue only when its revision changes.
- Lists use `content-visibility` and lazy artwork loading; the 500-row playlist page does not fire 500 image requests.
- Audio is decoded from disk, never held as a decoded PCM array for the whole queue.
- The playback cache is pruned to 2 GiB. The image cache is bounded in memory and on disk (256 MiB) and can be cleared from Settings.
- Smart-playlist count jobs are serialized and cached, evaluation sessions are canceled after reading, and legacy definitions are bounded to ten result pages while counting.

## Status and limitations

**Validated on Linux** against a local Melodee stack, using a dedicated non-admin `Player Test` account and a 500-entry playlist built from 500 unique catalog tracks. The original end-to-end run was captured against Native API 1.13.0 during the 0.2.0 development pass. The checkout now targets and pins the **1.20.2** contract while requiring Melodee **1.17+** in the 1.x line; changes including capability-gated playback presence, playlist list counts, WebP avatar input, the profile/avatar editor, desktop notifications, media-key controls, autoplay, tray and mini-player controls, the DecentDB store and the dependency refresh are covered by automated checks, while live UI paths were not re-run end-to-end. Native track notifications have a Linux freedesktop backend with cover-art hints verified against the Fedora 45 Cinnamon notification service, and the Linux MPRIS media-control service was verified against the live session bus; macOS and Windows backends are compile-checked but not live-validated on this host. See [docs/VALIDATION.md](docs/VALIDATION.md) for the verification record.

| Platform | Status |
| --- | --- |
| Linux | Live-validated in the 0.2.0 development pass; later source changes automated-checked only |
| macOS | Tauri target and CI checks configured; runtime not live-validated |
| Windows | Tauri target and CI checks configured; runtime not live-validated |

The [CI workflow](.github/workflows/ci.yml) runs type-checking, Biome lint, frontend tests, the web build, Rust formatting, clippy and Rust tests on Ubuntu, Windows and macOS. Pushing a `v*` tag runs [the release workflow](.github/workflows/release.yml), which verifies the tag against the manifest and changelog, runs the pre-push gates, builds Linux (deb/rpm/AppImage), Windows (NSIS installer) and universal macOS (DMG) bundles, records build-provenance attestations, and attaches the bundles with `SHA256SUMS.txt` to the GitHub release created from that tag. The bundles remain unsigned.

**Not yet implemented or not yet qualified**

- Equalizer, crossfade, sample-accurate gapless playback and a real audio visualizer. Track transitions are prefetched and automatic, but are not claimed as bit-accurate gapless.
- Pin controls and artist star ratings. The API supports both; the UI exposes no pin controls and deliberately omits artist ratings.
- Concert-specific metadata authoring; concert playlists with existing tracks are displayed and played read-only.
- Live profile/avatar editing from the app against Melodee. The editor and API commands exist for the profile API, but Melodee restricts `/profile/settings` to interactive browser sessions and requires recent interactive authentication for profile-settings and avatar mutations. A device-grant session shows a read-only notice and the "Manage account on Melodee" link until the server permits device credentials for those routes. WebP avatar support follows the API 1.20 contract; it does not lift that server restriction.
- Offline downloads beyond the transparent playback cache.
- Native notification click/action handling and updating an already-shown notification when artwork arrives late; Linux sandboxed `image-data` fallback for future Flatpak/Snap builds; live macOS and Windows notification and media-control validation; dynamic MPRIS `CanGoNext`/`CanGoPrevious` and `LoopStatus` reporting (hardware keys and metadata are handled through `souvlaki`).
- Signed installers, and packaged builds validated on Windows and macOS. The repository contains the target configuration and platform icons, but this release was only exercised on Linux. See the verification record for what was and was not exercised.

## Requirements

### Melodee server

- Melodee API **1.17 or newer in the 1.x line**.
- The browser Auth UI with the device approval page (`/auth/device`).
- MeloJam's default device client ID, `melojam`, must be allowed by the server's device authorization configuration. This is an operator setting, not a server code change. For example, set:

  ```sh
  MELODEE_DEVICE_CLIENT_IDS=melodee-cli,meloamp,melodee-android,melodee-player,melojam
  ```

  Setting the variable replaces the default extras, so include the existing clients you want to keep. The player shows the server's rejection clearly if the client ID is not allowed.
- A Melodee account with access to that server. Authentication itself (magic link, passkey, recovery, Google linking) happens in the browser Auth UI; the player does not collect passwords.
- If the server uses a private CA, keep its certificate file somewhere the app can read and paste the path into **Advanced connection options**. The app adds it as a trusted root for that server only.

### Build host

- Node.js 24+ and pnpm 12+.
- Rust 1.100.1+ with Cargo.
- Tauri 2 prerequisites for your platform:

  | Platform | Prerequisites |
  | --- | --- |
  | Fedora | `sudo dnf install webkit2gtk4.1-devel gtk3-devel libsoup3-devel javascriptcoregtk4.1-devel alsa-lib-devel libsecret-devel openssl-devel librsvg2-devel libappindicator-gtk3-devel clang libclang-devel` |
  | Debian / Ubuntu | `sudo apt install libwebkit2gtk-4.1-dev libgtk-3-dev libasound2-dev libsecret-1-dev libssl-dev librsvg2-dev libayatana-appindicator3-dev patchelf clang libclang-dev` |
  | macOS | Xcode Command Line Tools (including the bundled Clang and libclang) |
  | Windows | Microsoft C++ Build Tools, LLVM (libclang), and WebView2 (present on Windows 11) |

- DecentDB builds a bundled PostgreSQL parser at compile time, so a C/C++ compiler and Clang's libclang must be available; the packages above include them. The generated bundles do not need these tools at runtime.

- Linux tray icon: the player uses the AppIndicator runtime. The Fedora and Debian packages above include it; without it, the app still starts and logs a warning in place of the tray icon.
- Audio output through the host OS. Tests do not require an audio device.

## Quick start

Prebuilt bundles for Linux, Windows and macOS are attached to [GitHub releases](https://github.com/melodee-project/melojam/releases). To build from source:

```sh
pnpm install
pnpm tauri dev
```

On first launch:

1. Enter your server origin, for example `https://music.example.com`.
2. If needed, open **Advanced connection options** and paste the path to your server's CA certificate.
3. Select **Connect & sign in**. MeloJam opens the server's `/auth/device` page in your browser.
4. Sign in there and approve the displayed code.
5. The app switches to Home and stores the session in your OS credential store.

### Production build

```sh
pnpm tauri build
```

Tauri runs `pnpm build` before bundling; run `pnpm build` alone when you only want to check or produce the web bundle. The desktop build produces platform bundles under `src-tauri/target/release/bundle/`. Building installers requires the normal platform toolchains. Bundles remain unsigned: code signing and notarization are not configured in this repository, and signed distribution requires your own certificates. The release workflow's build-provenance attestations record how an artifact was built; they are not code signing.

### Local data and caches

MeloJam stores state under the Tauri application-data directory (on Linux normally `~/.local/share/dev.melojam.player/`): `melojam.ddb` for the server profile, notification settings, queue snapshot and retryable play outbox; `playback-cache/audio/` for the 2 GiB audio cache; `artwork-cache/<account-hash>/` for the 256 MiB artwork and avatar cache; and `notifications/melojam-notification.png` for the local app mark used by Linux freedesktop notifications. On the first launch after upgrading from a SQLite build, the old `melojam.sqlite3` is read once and its state is imported into DecentDB; the old file is left untouched as a backup and is never written to again. The bearer token stays in the OS credential store under service `dev.melojam.player` rather than in these files. See [Development notes](docs/DEVELOPMENT.md#where-local-state-lives).

## Screenshots

These images were captured from a running MeloJam Tauri window on Linux during the 0.2.0 development pass, connected to the local Melodee development stack with a disposable test account. Later Settings, notification, profile-editor, autoplay, DecentDB and Melodee API 1.20.2 changes are not shown.

<p align="center">
  <img src="docs/assets/readme/tour.gif" alt="Animated tour of MeloJam: Home, Now Playing, a 500-song playlist and a smart playlist" width="1000">
</p>

<p align="center"><em>Home → Now Playing → a 500-song playlist → a smart playlist.</em></p>

| Now playing | Release feedback |
| --- | --- |
| ![Expanded Now Playing view with track artwork, playback controls, queue and track feedback](docs/assets/readme/now-playing.webp) | ![Release page with like, dislike and 4-of-5 star rating controls](docs/assets/readme/release-feedback.webp) |
| **The theme room** | **A 500-song playlist** |
| ![Theme room in light mode with all six palette families and mode selection](docs/assets/readme/themes.webp) | ![Marathon Test 500 playlist with 500 songs and persistent player bar](docs/assets/readme/playlist-500.webp) |
| **Smart-playlist counts** | **Smart-playlist results** |
| ![Playlists page with evaluated song counts for smart playlists and the sidebar](docs/assets/readme/smart-playlists.webp) | ![Smart playlist detail showing the query policy, song cap, and evaluated tracks with artist and release context](docs/assets/readme/smart-playlist.webp) |

## Architecture

```text
React 19 + TypeScript + Vite
  views, theme tokens, TanStack Query cache, tiny Zustand stores
  │  typed invoke commands
  ▼
Tauri 2 Rust core
  ├─ SessionStore  device grant, principal, per-server CA, OS keyring
  ├─ API gateway   the only path from the webview to Melodee
  ├─ ArtService    authenticated fetch, resize, disk/memory cache
  ├─ PlayerService occurrence queue, scheduler, reports, persistence
  │    └─ audio thread (Rodio + CPAL): decoder, output player, seek, volume
  └─ DecentDB      settings, queue snapshot, per-account play outbox
        │
        └──────────── HTTPS + bearer token ───────────► Melodee Native API
```

- **All network access is in Rust.** The webview never holds a bearer token, and images and audio are fetched through the core.
- **The server is the source of truth** for catalog, favorites, playlist content, listener history and statistics. Local storage exists for queue continuity, caches and retryable outbox entries.
- **The queue is independent of pages.** Navigating from a 500-track playlist to Search does not disturb playback or load 500 track details.
- **Themes are semantic tokens.** Components read `--bg`, `--surface`, `--accent`, etc.; each theme and mode combination supplies a complete palette, so a new theme does not require component changes.

### Technology stack

- **Desktop shell:** Tauri 2, Rust 1.100.1+, WebKit/WebView2
- **Frontend:** React, TypeScript, Vite, TanStack Query, Zustand, React Router
- **Audio and storage:** Rodio 0.23 (CPAL + Symphonia), `reqwest` 0.13 with rustls, DecentDB 3.2, platform keyring
- **Desktop notifications:** `zbus` freedesktop notifications on Linux; `notify-rust` native notifications with image support on macOS and Windows
- **Media controls:** `souvlaki` 0.9 for MPRIS on Linux, Now Playing/MediaPlayer on macOS and SMTC on Windows
- **Tests:** Vitest for the frontend; Rust's built-in test runner for the core

### Repository layout

```text
src/                         React UI
  components/                artwork, avatars, player bar, overlays, cards, pickers
  pages/                     connect, home, search, library, details, playlists, history, settings
  lib/                       API bridge, player store, theme tokens, caches, formatting
  styles/themes.css          six authored themes × light/dark
  styles/app.css             layout and component styling
scripts/                     Tauri CLI and Cargo wrappers that detect the local dependency tree
src-tauri/src/               Rust core
  api.rs                     server auth, principal, gateway, TLS, device flow
  art.rs                     artwork/avatar pipeline and caching
  player.rs                  queue scheduler, audio worker, cache, reports
  presence.rs                native now-playing presence state machine
  notifications.rs           track notifications, settings, artwork payloads and OS backends
  media_session.rs           MPRIS / macOS Now Playing / Windows SMTC bridge and artwork updates
  store.rs                   DecentDB settings, queue, outbox and the one-time SQLite import
  models.rs                  shared wire types
contracts/                   pinned OpenAPI 1.20.2 artifact
docs/
  DEVELOPMENT.md             local stack, test account, build environment, WebDriver loop, API notes
  VALIDATION.md              verification record and unverified areas
  assets/readme/             screenshots and demo GIF used by this README
  images/                    earlier verification screenshots
assets/logo/                 MeloJam tray mark (SVG and PNG)
assets/                      development fixtures
```

## Privacy and security

- The app has no telemetry, analytics, ads or remote fonts. Fonts and icons ship in the bundle.
- Only the Melodee native API is reachable through the API gateway; administrative endpoints are refused there as well.
- The session token is stored with the platform credential store through the `keyring` crate. It is never written to the local database, localStorage or the DOM.
- Outbox entries are scoped to the account that produced them, so signing in as another listener on the same machine cannot replay another account's listening events.
- TLS verification is always on. Local HTTP is accepted only for loopback hostnames.
- The webview runs under a restrictive CSP and cannot fetch the server directly.
- No listening data is sent anywhere except the Melodee server you configured. Local files are limited to settings, queue/cache state and the retryable play outbox.

## Development

Local Melodee setup, the disposable test listener, the custom development CA, the build-host environment and the WebDriver verification loop are documented in [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md). The [package scripts](scripts/) wrap the Tauri CLI and Cargo so a host-local dependency tree is picked up automatically.

| Command | What it does |
| --- | --- |
| `pnpm dev` | Vite dev server on port 1420 |
| `pnpm typecheck` | TypeScript checking |
| `pnpm lint` | Frontend lint and formatting check with Biome |
| `pnpm build` | Type-check and build the web bundle |
| `pnpm tauri dev` | Run the desktop app against Vite |
| `pnpm tauri build` | Build release bundles |
| `pnpm test:web` | Run frontend unit tests with Vitest |
| `pnpm test` | Run frontend and Rust tests |
| `pnpm test:rust` | Run Rust unit tests in `src-tauri` |

Run all local pre-push gates with:

```sh
python3 scripts/do-prechecks.py          # everything
python3 scripts/do-prechecks.py --fast   # skip tests and the web build
python3 scripts/do-prechecks.py --list   # show the gate sequence
python3 scripts/do-prechecks.py --audit  # include pnpm and cargo audit (network)
```

The gates run whitespace and repository hygiene checks, then the same frontend type-check, lint, tests and build plus Rust formatting, clippy and tests as CI. Formatting is checked, not fixed.

The [CI workflow](.github/workflows/ci.yml) runs type-checking, Biome lint, frontend tests, the web build, Rust formatting, clippy and Rust tests on Ubuntu, Windows and macOS. It does not build packaged installers or sign artifacts. The release workflow runs the same pre-push gates before bundling and records build provenance; the bundles remain unsigned.

Rust tests cover server-origin/TLS and API-path validation, API version gates, typed session errors, capability-driven avatar limits and avatar upload validation, notification policy/payload/settings/occurrence deduplication and Linux artwork hints, media-session snapshot/command mapping, queue scheduling and command state, repeat/shuffle rules, shuffled starts, the history cap, account-scoped DecentDB queues, the one-time SQLite import, outbox backoff/retention and account attribution, audio stall detection, digest-only cache names, bounded image downloads and decoding, artwork pruning gates, the production CSP configuration, aspect-ratio-preserving artwork resizing and the embedded tray icon asset. Frontend Vitest tests cover formatting, the media cache, theme parsing, API helpers and path encoding, session-expiry events, media-key mapping, profile update validation and PATCH payloads, server-advertised avatar limits, avatar API commands, notification settings/API wiring and the notification settings UI, the profile editor form and device-credential refusal state, dynamic count formatting, MQL diagnostics, evaluation snapshot enrichment and legacy evaluation fallback. The live WebDriver checks and measured 500-track results are in [docs/VALIDATION.md](docs/VALIDATION.md).

## Documentation

- [Development notes](docs/DEVELOPMENT.md): local Melodee stack, test account, build-host workaround, WebDriver loop and API notes.
- [Verification record](docs/VALIDATION.md): automated checks, end-to-end checks, production smoke and unverified areas.
- [Changelog](CHANGELOG.md): release history in Keep a Changelog format with Calendar Versioning (`YYYY.MM.MICRO`).
- [Agent instructions](AGENTS.md): release versioning and changelog conventions.
- [Pinned Melodee OpenAPI contract](contracts/melodee-openapi-1.20.2.json): the API shape MeloJam targets.
- [Brand vector](assets/logo/melojam-logo.svg): the play-wave mark used by the app and tray icon.

## Contributing and support

There is no formal contribution guide yet. For questions and design conversations, use [GitHub Discussions](https://github.com/melodee-project/melojam/discussions). If you are changing code, run `python3 scripts/do-prechecks.py` and describe the verification in your pull request.

Development is supported through [Ko-fi](https://ko-fi.com/sphildreth) (also listed in [.github/FUNDING.yml](.github/FUNDING.yml)). Please keep server origins, credentials, CA material and library contents out of discussion posts.

## License

MeloJam is released under the [MIT License](LICENSE).
