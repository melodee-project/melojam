<p align="center">
  <img src="icon-source.png" width="108" alt="MeloJam icon" />
</p>

<h1 align="center">MeloJam</h1>

<p align="center">
  A native, art-first desktop listening room for a self-hosted <a href="https://github.com/melodee-project/melodee">Melodee</a> music server.
</p>

<p align="center">
  <img src="docs/images/home.png" alt="MeloJam home screen" width="900" />
</p>

MeloJam is a from-scratch Tauri 2 client for the Melodee Native API. It brings the catalog, the artwork, your playlists, your favorites and your listening history into a focused desktop app with persistent playback, a serious queue, six theme families in light and dark, and your own avatar in the room.

This is version **0.2.0**. It is a working Linux-tested implementation of the player, not a finished clone of every feature in Spotify or MusicBee. The [implemented / deferred](#status-of-this-release) sections below are deliberately explicit about the line.

## Screenshots

> The screenshots below predate the MeloJam rename and still show the previous sidebar lockup.

| Now playing with track feedback | Release feedback |
| --- | --- |
| ![Expanded Now Playing with like, dislike and rating controls](docs/images/now-playing.png) | ![Release with like, dislike and rating controls](docs/images/feedback.png) |
| **Theme room** | **A 500-song playlist** |
| ![Theme selection in light mode](docs/images/themes.png) | ![A 500-track playlist with the player bar visible](docs/images/playlist.png) |
| **Smart-playlist counts** | **Smart-playlist results** |
| ![Playlists page showing evaluated counts for dynamic playlists](docs/images/smart-playlists.png) | ![Evaluated smart-playlist tracks with artist and release context](docs/images/smart-playlist.png) |

## What is here

### Your server, without the browser

- Connect to any Melodee 1.13+ server.
- Sign in with Melodee's browser-approved device authorization flow. The app opens the real Auth UI, you approve a short code, and the player receives a scoped credential.
- Requests exactly the listener scopes it needs: `catalog.read`, `catalog.favorite.write`, `playback.report`, `listener.read`, `listener.write`.
- The session credential lives in the operating system credential store and never enters the webview, a URL or a log.
- Sessions are restored automatically after relaunch. Signing out revokes the credential and clears the active player from memory; saved queues are scoped to the account that created them.
- Private CA files are supported per server profile. Certificate verification is never disabled.

### Browse and find

- **Home** with a live library hero, recently played, randomized picks and favorite records/artists.
- **Search** across artists, releases and tracks with type tabs and cursor-paged results.
- **Library** for artists, releases and tracks, with cursor-paged loading and sortable track lists.
- **Artist** and **Release** detail pages with large artwork, metadata and playable track lists.
- **Favorites** for tracks, albums and artists, with optimistic heart toggles that roll back if the server refuses the change.
- **Like, dislike and rate** tracks, releases and artists. Like uses the existing favorites state; tracks and releases can also be rated from one to five stars. These are independent account-scoped facts, so marking a dislike does not silently erase a rating or a like, and clearing a rating leaves both untouched.
- **History & stats** with qualified play totals, listening time, active days, top artists/releases and a 30-day rhythm chart.
- Custom artwork for artists, releases, tracks and playlists is fetched with your authenticated session, resized locally, cached on disk and displayed lazily.
- Missing images fall back to a deliberately designed placeholder rather than a broken image.

### Actually play music

- Native Rust audio playback (CPAL + Symphonia via Rodio), not an `<audio>` tag.
- Current track is downloaded through the authenticated API into a bounded disk cache; only the current and next tracks are fetched ahead. A manifest for a 500-song playlist never becomes 500 downloads.
- Track details and media are resolved just in time, so a large playlist starts immediately.
- Play/pause, previous/next, seek, volume and mute.
- Queue as occurrences, with duplicate tracks allowed.
- Shuffle and repeat off / all / one.
- Space toggles playback when focus is not in a form control.
- Automatic next-track transition with the next track already prefetched.
- Playback failures (unavailable media, no audio device, network loss) become visible, recoverable errors instead of a silent dead player.
- Completed and skipped listening events go through a durable, account-scoped outbox to `POST /api/v1/plays`; Melodee's qualification policy decides what enters history.
- Rate, like or dislike the current track without leaving the expanded Now Playing view. Track rows expose the same controls in their actions menu, wherever the row appears.

### Keep and shape a collection

- Create, rename, describe and change the visibility of static playlists.
- Add tracks by searching from a playlist, or from **Add to playlist** on any track.
- Reorder playlist entries by drag handle or accessible up/down buttons; remove entries; delete playlists with confirmation.
- Bulk writes use Melodee's idempotent import endpoint.
- Revision-guarded writes; a stale revision becomes a visible conflict and the playlist view refreshes instead of overwriting another change.
- Unavailable entries stay visible and clearly marked.
- Playlist metadata follows the server's revision model.
- Create **smart playlists** with MQL/1 starter templates, a field picker backed by the server's registry, server-side validation and a live match preview. Each definition has an explicit result order and a 1–1000-song cap.
- Smart-playlist cards, the sidebar and detail pages show the real evaluated item count for the current listener. Counts come from short-lived server evaluations, not the always-zero stored entry count.
- Open a smart playlist to evaluate and play or shuffle its ordered results, start a new shuffle or refresh membership, edit its rule, deactivate and reactivate it, or delete it. Inactive definitions remain visible so they can be reactivated.
- Results include artist and release names from the ordered evaluation snapshot. Legacy dynamic definitions remain readable in title order and can be upgraded by saving an explicit policy.

### Make it yours

- Six authored themes: **Graphite, Tide, Ember, Iris, Moss, Paper**.
- Each theme has a light and a dark palette, with System / Light / Dark mode selection.
- Comfortable or compact density.
- Optional ambient artwork wash in Now Playing and page heroes.
- A dedicated theme preview grid in Settings.
- The current user's custom avatar appears in the sidebar account card, on Home as a greeting portrait, on the expanded Now Playing view, in Settings, and on action-feedback toasts such as "Added to favorites".
- Avatar revision refreshes from `/api/v1/auth/principal`; the avatar cache is keyed by revision.

### In the system tray

<p><img src="assets/logo/melojam-logo.png" width="116" alt="MeloJam tray logo" /></p>

The MeloJam play-wave badge is the tray icon and the in-app brand mark. It keeps the Melodee reference's dark disc, rainbow rim, diagonal mesh and seven neon bars, then turns the bars into a play triangle. The sidebar, connect screen, splash screen and idle player use the same mark in a circular container. The tray menu can bring the window back or quit the player. The vector source is at [assets/logo/melojam-logo.svg](assets/logo/melojam-logo.svg).

### Built to stay responsive

- The queue lives in Rust, not in React state. The frontend hydrates once and then listens for lightweight `player:state` events from the Rust core, fetching the 500-entry queue only when its revision changes.
- Lists use `content-visibility` and lazy artwork loading; the 500-row playlist page does not fire 500 image requests.
- Audio is decoded from disk, never held as a decoded PCM array for the whole queue.
- The playback cache is pruned to 2 GiB.
- The image cache is bounded in memory and on disk (256 MiB) and can be cleared from Settings. Local resizing avoids re-fetching artwork between sessions.
- Smart-playlist counts are cached, evaluation sessions are serialized and canceled after reading, and legacy definitions are bounded to ten result pages while counting.

## Status of this release

**Validated on Linux** against a local Melodee 1.13.0 stack, using the dedicated `Player Test` account and a 500-entry playlist created from 500 unique catalog tracks. The evidence is in [docs/VALIDATION.md](docs/VALIDATION.md).

**Not yet implemented or not yet qualified**

- Equalizer, crossfade, sample-accurate gapless playback and a real audio visualizer. Track transitions are prefetched and automatic, but are not claimed as bit-accurate gapless.
- Pin controls and artist star ratings. The API supports both; the UI exposes no pin controls and deliberately omits artist ratings.
- Concert-specific metadata authoring; concert playlists with existing tracks are displayed and played read-only.
- Offline downloads beyond the transparent playback cache.
- OS-level media-session integration, playback controls in the tray and a mini-player window. The tray currently offers Show and Quit.
- Windows and macOS are target platforms and the repository includes the Tauri configuration and platform icons, but this release has not been run on those operating systems. The CI workflow provides cross-platform build checks once run on GitHub.

## Requirements

### Melodee server

- Melodee API **1.13 or newer in the 1.x line**.
- The browser Auth UI with the device approval page (`/auth/device`).
- MeloJam's public client ID, `melojam`, must be allowed by the server's device authorization configuration. This is an operator setting, not a server code change. For example, set:

  ```sh
  MELODEE_DEVICE_CLIENT_IDS=melodee-cli,meloamp,melodee-android,melodee-player,melojam
  ```

  The allowlist must include the existing clients you want to keep, since setting the variable replaces the default extras. The player shows the server's rejection clearly if the client ID is not allowed.
- A Melodee account with access to that server. Authentication itself (magic link, passkey, recovery, Google linking) happens in the browser Auth UI; the player does not collect passwords.
- If the server uses a private CA, keep its certificate file somewhere the app can read and paste the path into **Advanced connection options**. The app adds it as a trusted root for that server only.

### Desktop build host

- Node.js 24+ and pnpm 12+.
- Rust 1.88+ with Cargo.
- Tauri 2 prerequisites for your platform.
  - Fedora: `sudo dnf install webkit2gtk4.1-devel gtk3-devel libsoup3-devel javascriptcoregtk4.1-devel alsa-lib-devel libsecret-devel openssl-devel librsvg2-devel libappindicator-gtk3-devel`
  - Debian/Ubuntu: `sudo apt install libwebkit2gtk-4.1-dev libgtk-3-dev libasound2-dev libsecret-1-dev libssl-dev librsvg2-dev libayatana-appindicator3-dev patchelf`
  - macOS: Xcode Command Line Tools.
  - Windows: Microsoft C++ Build Tools and WebView2 (present on Windows 11).
  - Linux tray icon: the player uses the AppIndicator runtime. The Fedora/Debian packages above include it. Without it, the app still starts and logs a warning in place of the tray icon.
- Audio output through the host OS. Tests do not require an audio device.

## Run it

```sh
pnpm install
pnpm tauri dev
```

On first launch:

1. Enter your server origin, for example `https://music.example.com`.
2. If needed, open **Advanced connection options** and paste the path to your server's CA certificate.
3. Select **Connect & sign in**. MeloJam opens the server's `/auth/device` page in your browser.
4. Sign in there and approve the displayed code.
5. The app switches to Home and the session is stored in your OS credential store.

### Production build

```sh
pnpm build
pnpm tauri build
```

This produces the platform bundles under `src-tauri/target/release/bundle/`. Building installers requires the normal platform toolchains. Code signing and notarization are not configured in this repository; signed distribution requires your own certificates.

### Useful commands

| Command | What it does |
| --- | --- |
| `pnpm dev` | Vite dev server on port 1420 |
| `pnpm typecheck` | TypeScript checking |
| `pnpm build` | Type-check and build the web bundle |
| `pnpm tauri dev` | Run the desktop app against Vite |
| `pnpm tauri build` | Build release bundles |
| `pnpm test:web` | Run frontend unit tests with Vitest |
| `pnpm test` | Run frontend and Rust tests |
| `pnpm test:rust` | Run Rust unit tests in `src-tauri` |

## Local development

Local Melodee setup, the disposable test listener, the custom development CA and this host's build environment are documented in [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).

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
  │    └─ audio thread (Rodio + CPAL): decoder, sink, seek, volume
  └─ SQLite        settings, queue snapshot, per-account play outbox
        │
        └──────────── HTTPS + bearer token ───────────► Melodee Native API
```

- **All network access is in Rust.** The webview never holds a bearer token, and images and audio are fetched through the core.
- **The server is the source of truth** for catalog, favorites, playlist content, listener history and statistics. Local storage exists for queue continuity, caches and retryable outbox entries.
- **The queue is independent of pages.** Navigating from a 500-track playlist to Search does not disturb playback or load 500 track details.
- **Themes are semantic tokens.** Components read `--bg`, `--surface`, `--accent`, etc.; each theme + mode combination supplies a complete palette, so a new theme does not require component changes.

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
  store.rs                   SQLite settings, queue, outbox
  models.rs                  shared wire types
contracts/                   pinned OpenAPI 1.13.0 artifact
docs/                        validation and development notes
assets/logo/                 MeloJam tray mark (SVG and PNG)
assets/                      development fixtures
```

## Privacy and security

- The app has no telemetry, analytics, ads or remote fonts. Fonts and icons ship in the bundle.
- Only the Melodee native API is reachable through the API gateway; administrative endpoints are refused there as well.
- The session token is stored with the platform credential store through the `keyring` crate. It is never written to SQLite, localStorage or the DOM.
- Outbox entries are scoped to the account that produced them, so signing in as another listener on the same machine cannot replay another account's listening events.
- TLS verification is always on. Local HTTP is accepted only for loopback hostnames.
- The webview runs under a restrictive CSP and cannot fetch the server directly.
- No listening data is sent anywhere except the Melodee server you configured. Local files are limited to settings, queue/cache state and the retryable play outbox.

## Development notes

- The build on this machine runs with user-local extracted development headers because root was not available for system package installation. The exact environment is recorded in [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).
- Rust unit tests cover server-origin/TLS and API-path validation, API version gates, queue scheduling, repeat/shuffle rules, shuffled starts, the history cap, account-scoped SQLite queues, outbox retry limits, aspect-ratio-preserving artwork resizing and the embedded tray icon asset. Frontend Vitest tests cover formatting, the media cache, theme parsing, API helpers, dynamic count formatting, MQL diagnostics, evaluation snapshot enrichment and legacy evaluation fallback.
- Live verification was performed through WebDriver against the actual Tauri window; the checks and measured 500-track results are in [docs/VALIDATION.md](docs/VALIDATION.md).

## License

MeloJam is released under the [MIT License](LICENSE).
