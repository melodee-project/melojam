# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Calendar Versioning (CalVer)](https://calver.org/)
using `YYYY.MM.MICRO` (for example `2026.12.1`). Development builds before
adopting CalVer used Semantic Versioning numbers (`0.1.0`, `0.2.0`); those
versions were not tagged or published.

## [Unreleased]

## [2026.12.4] - 2026-12-26

### Added
- Settings → About now shows the date the running app bundle was built alongside its version, so a stale build can be identified.
- Added native Melodee now-playing presence on servers advertising `nativePlaybackPresence` (API 1.18+). Presence follows actual playback—including cached tracks—with a five-second heartbeat, pause/resume and seek updates, and clearing when playback stops or is replaced. Downloading or prefetching a track no longer creates presence, and streaming requests opt out of server-side presence inference. Presence remains separate from play history. Servers without the capability keep the previous stream-inferred behaviour.
- Added WebP avatar selection and upload on Melodee API 1.20+ servers. JPEG and PNG remain the only upload choices on 1.17–1.19, and Melodee still requires a recent interactive session for avatar mutations.

### Changed
- Updated the pinned Melodee Native API contract from **1.17.0** to **1.20.2** while retaining support for **1.17+** servers in the 1.x line. Listener-facing additions are capability- or version-gated; administrative, MusicBrainz, curation and reporting additions remain outside the player. The player treats API 1.18 page cursors as opaque strings.
- Dynamic playlist counts now come from the playlist list when the server advertises `playlistListCounts`, avoiding per-playlist evaluation sessions. Servers without the capability, and entries the list cannot count, keep the evaluation fallback.

## [2026.12.3] - 2026-12-24

### Added
- Added **Keep playing** autoplay, off by default. When the final queue entry starts, MeloJam asks Melodee for up to 20 similar tracks and appends them only if that track ends naturally. Explicit skips, cleared queues and repeat modes do not trigger it; failures show a recoverable message and leave playback stopped at the queue end. The toggle lives in the queue drawer and Settings.
- Added tray playback controls (current track, Play/Pause, Previous, Next) and a compact Mini Player window with cover, title/artist, seek and transport controls, opened from the tray or the player bar. Closing the mini player hides it.
- Added Dependabot version updates for Cargo, npm/pnpm and GitHub Actions, and a scheduled dependency-audit workflow that runs `pnpm audit` and `cargo audit`; the opt-in local audit gate now runs both audits as well.

### Changed
- Local settings, queues and the play-report outbox now use the embedded DecentDB rather than SQLite. Existing `melojam.sqlite3` data is imported once on first launch; the old file is left untouched and is no longer written. Settings → About identifies the DecentDB store, shows the DecentDB crate version in use, and explains that one-time import. The build now requires Rust 1.100.1 and a C/C++/libclang toolchain, and the Linux, macOS and Windows prerequisites and CI/release installations were updated accordingly.
- Grouped controls in Settings, playlist tools, ratings, feedback and notifications now use native grouping elements, and icon-only status indicators expose accessible roles.
- Artwork cache pruning now runs after every 64 cached images and at most once every ten minutes, instead of scanning the cache after every cached image.
- Release builds now verify the tag against the manifest version and changelog, run the full pre-push gates before bundling, pin GitHub Actions to commit SHAs except the Rust toolchain, and record build-provenance attestations for the unsigned bundles.
- Refreshed direct dependencies to their latest releases: `lucide-react` 1.96, `zustand` 5.1.1, `@vitejs/plugin-react` 6.4, and `zbus` 6.8 on Linux (migrated from the removed blocking API to `zbus::block_on`), plus lockfile updates for `thiserror`, `siphasher`, `cargo-platform`, `pxfm`, `zune-core` and `zune-jpeg`.

### Fixed
- Session restore now treats only an actual HTTP 401 as an expired sign-in; a server error whose message merely contains "401" no longer deletes the stored credential, and the frontend signs out from the response status instead of matching message text.
- Play reports queued while offline are retried with exponential backoff and kept for seven days instead of being discarded after twenty failed attempts.
- Listening events queued while signing out are attributed to the account that played them even if its session has already ended.
- Moving a queue entry by more than one position now shifts the intervening entries instead of swapping just the two rows.
- Playback reopens the default audio output when the device disappears and resumes from the last position; if no output is available it reports a recoverable error and retries when the user presses play.

### Security
- Cached audio file names are now derived from a SHA-256 digest of the track and asset rather than including the server-supplied track id.
- Artwork and avatar responses are size-checked while streaming and decoded under explicit dimension and allocation limits, so oversized or hostile images are rejected before being fully buffered or decoded.
- The production Content Security Policy no longer permits connections to the local Vite development server; those origins are limited to development builds through `devCsp`.

## [2026.12.2] - 2026-12-23

### Added
- Added a tag-triggered release workflow (`.github/workflows/release.yml`) that builds Linux deb/rpm/AppImage, Windows NSIS installer and universal macOS DMG bundles on GitHub Actions and attaches them with checksums to a GitHub release created from each `v*` tag.
- Native media-key and desktop media-control support through `souvlaki` 0.9: MPRIS on Linux (Cinnamon, GNOME, KDE, Xfce, MATE and other freedesktop desktops), Now Playing/Control Center on macOS and System Media Transport Controls on Windows. Publishes title, artist, album, duration, playback state/position, volume/shuffle where supported and cached cover artwork; Play/Pause, Next, Previous, Stop and Seek commands drive the player queue. Focused-window keyboard fallbacks handle `MediaPlayPause`, `MediaTrackNext`, `MediaTrackPrevious`/`MediaPreviousTrack` and `MediaStop`.
- Native operating-system notifications when playback actually starts a new track, configurable in **Settings → Notifications** (off by default; **Background only** or **Always**) with a test-notification action. Notifications include track title and artist/release plus cover artwork: Linux uses freedesktop D-Bus `image-path` hints with a distinct app icon (validated against Fedora 45 Cinnamon), macOS and Windows use native image support. Pause/resume, seeks, prefetches, restores and repeat-one replays of the same occurrence do not notify, and notification failures never interrupt playback.
- **Settings → Your account** now edits your listener profile through Melodee's profile settings API: display name, public-profile visibility, tagline, verified email display, website URL display, public profile link copy/open, and JPEG/PNG avatar upload or removal with local validation and cache/principal refresh (Melodee ADR-0095). Avatar validation and editor copy follow the server-advertised `maxArtworkBytes` capability (50 MiB fallback; Melodee ADR-0101). When the server refuses profile changes for a device credential, the editor explains the restriction and keeps the Melodee account link available.
- Sessions fetch `/api/v1/capabilities` after sign-in/restore, expose the server and API versions in Settings, and use the advertised artwork/avatar size limit; the player also reports the server version alongside the native API version.
- Search tabs show server-provided result counts when the server includes them, and the client types cover the 1.16 `ReleaseDetail.aliases` and `Release.hasPrimaryArtwork` additions.

### Changed
- Refreshed direct Rust and frontend dependencies to their latest releases, including Tauri 2.13, reqwest 0.13 (rustls), rodio 0.23, rusqlite 0.44, sha2 0.11, base64 0.23, tokio 1.55, uuid 1.30, TypeScript 7.1, Vite 8.4, React Query 5.108 and lucide-react 1.94, plus pnpm 12.30 and current GitHub Actions majors. The documented Rust minimum is now 1.92+.
- Updated the pinned Melodee Native API contract from **1.13.0** to **1.17.0** (tag `v1.17.0`) and raised the minimum supported server to **API 1.17+** in the 1.x line (Melodee ADR-0016). Documentation, the pinned contract badge and the verification notes now reflect 1.17; administrative artwork-management additions in 1.17 remain outside the player gateway.
- **Library** → **Releases** now shows the most recently updated Releases first and **Library** → **Artists** shows the newest Artists added to the catalog first. The lists use the server's catalog `sort`/`direction` parameters and sorted cursors (Melodee ADR-0016); servers without those additive parameters keep their previous order.

### Fixed
- Avatar uploads and removals clear only cached avatar entries and invalidate the principal/settings queries so the new picture or initials appear across the app immediately.

## [2026.12.1] - 2026-12-18

### Added
- Native Tauri 2 desktop player for the Melodee Native API **1.13+**, with device-authorization sign-in, OS credential-store sessions, per-server private CA support and account-scoped session and queue restoration.
- **Home** with a live library hero, recently played, randomized picks, and favorite releases and artists; cursor-paged **Search** and **Library**; **Artist** and **Release** detail pages; **Favorites**; and **History & stats** with listening totals, top artists/releases and a 30-day rhythm chart.
- Listener state for tracks, releases and artists: favorites, likes/dislikes, and 1–5 ratings on tracks and releases, with optimistic toggles that roll back when the server refuses a change.
- Native Rust audio playback (CPAL + Symphonia through Rodio) with play/pause, previous/next, seek, volume and mute, off/all/one shuffle and repeat, a spacebar shortcut and automatic transitions from a prefetched next track.
- Bounded, authenticated playback and artwork caches; just-in-time track resolution so large playlists start immediately; the queue lives in Rust and persists per account, including duplicate track occurrences.
- Durable, account-scoped play outbox and `POST /api/v1/plays` reporting for completed and skipped listening events.
- Static playlists: create, rename, describe, change visibility, add tracks from search or any track row, reorder, remove and delete, with revision-guarded writes and idempotent imports.
- Smart playlists: MQL/1 templates, a server-backed field picker, validation, live match preview, explicit result order and a 1–1000-song cap, evaluated song counts, evaluation sessions with playback and shuffle, editing, deactivation/reactivation, deletion and legacy-definition fallback.
- Authenticated artwork fetching with local resizing, bounded memory and disk caches, lazy loading, designed placeholders and custom account avatars.
- Six themes (**Graphite, Tide, Ember, Iris, Moss, Paper**) each with light and dark palettes plus System mode, comfortable/compact density and an optional ambient artwork wash.
- Tray icon with **Show** and **Quit** actions, and the MeloJam play-wave brand mark.
- Local pre-push checks mirroring CI, and CI verification on Linux, Windows and macOS.

### Changed
- Adopted Calendar Versioning (`YYYY.MM.MICRO`) and this Keep a Changelog file; the current application version is `2026.12.1`.

### Fixed
- No-op shuffle and pause commands no longer hold the player-state lock while reading a snapshot.
- Search's all-results and typed-result queries use distinct cache keys, fixing the initial mixed-search render crash.
- Artwork resizing preserves aspect ratio, and the embedded tray icon asset is validated by the Rust test suite.

[Unreleased]: https://github.com/melodee-project/melojam/compare/v2026.12.4...HEAD
[2026.12.4]: https://github.com/melodee-project/melojam/releases/tag/v2026.12.4
[2026.12.3]: https://github.com/melodee-project/melojam/releases/tag/v2026.12.3
[2026.12.2]: https://github.com/melodee-project/melojam/releases/tag/v2026.12.2
[2026.12.1]: https://github.com/melodee-project/melojam/releases/tag/v2026.12.1
