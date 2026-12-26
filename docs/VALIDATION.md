# Verification record

Date: 2026-12-18 (America/Chicago)
Application: MeloJam 0.2.0 (development build through Vite for the detailed pass; release binary for the production smoke)
Server: local Melodee development stack, `https://melodee.localhost:8443`, Native API **1.13.0**
Account: non-admin `Player Test` (`player-test@melodee.localhost`)
Display: 1440 × 940 window on Linux/X11

## Current baseline (2026-12-24)

Measured after the review implementation. The 2026-12-18 detailed pass and
its addenda below remain the historical record.

Application: MeloJam 2026.12.3

| Check | Result |
| --- | --- |
| `pnpm typecheck` | Passed |
| `pnpm lint` (Biome 2.6.12) | Passed |
| `pnpm test:web` (Vitest) | **75 passed** across 22 files |
| `pnpm build` | Passed; production web bundle written to `dist/` |
| `cargo fmt --check` | Passed |
| `cargo clippy --all-targets -- -D warnings` | Passed |
| `cargo test` (Rust core) | **77 passed, 2 ignored** |
| `python3 scripts/do-prechecks.py` | All 10 gates passed |
| `python3 scripts/do-prechecks.py --audit` | Not rerun after adding DecentDB; the earlier review pass found no pnpm or Cargo vulnerabilities and three unmaintained-crate warnings (RUSTSEC-2026-0370, -0371 and -0372) |
| `actionlint .github/workflows/*.yml` | Passed |
| `cargo check --target x86_64-pc-windows-gnu` | Not run for this change set; the Windows CI job installs LLVM for DecentDB |
| Live HMR under the development CSP | Not rerun for this change set |
| Audio-device-loss and signed-in packaged CSP smoke | Not run; the local Melodee stack did not answer |

> **API 1.20.2, playback presence and playlist-list counts addendum (2026-12-26):** The repository now targets and pins the Melodee Native API **1.20.2** contract while retaining **1.17+** support in the 1.x line. Native playback presence is capability-gated for servers advertising `nativePlaybackPresence`; playlist counts use the 1.18 list fields when `playlistListCounts` is advertised; WebP avatar choice is limited to API 1.20+. Automated checks passed: `pnpm typecheck`, `pnpm lint`, `pnpm test:web` (**80 passed** across 23 files, including the new list-count and WebP editor tests), `pnpm build`, `cargo fmt --check`, `cargo check --locked`, `cargo test --locked` (**85 passed, 2 ignored**), and `cargo clippy --locked --all-targets -- -D warnings`. The host lacks the GTK/WebKit/ALSA development packages, so the Rust commands were run in a Debian bookworm container using the same Rust 1.100.1 toolchain and checked-in lockfile. No live Melodee server run was performed for this change set: presence state transitions, cumulative listening time, replacement/clear ordering and capability gating are unit-tested, but actual server-side now-playing updates, list-count response handling, and WebP avatar upload were not exercised end to end. The WebP upload path remains subject to Melodee's recent-interactive-authentication restriction for profile mutations.
>
> **Build-date display addendum (2026-12-26):** Settings → About now appends the build date to the app version. Vite embeds the build-host calendar date at build time; the production bundle was checked to contain the current date. `pnpm typecheck`, `pnpm lint`, `pnpm test:web` (**80 passed**) and `pnpm build` passed. No Rust or playback behaviour changed.
>
> **DecentDB, autoplay and tray/mini-player addendum (2026-12-24):** Local state now uses DecentDB, with a one-time snapshot-based import of the legacy SQLite file. The new storage tests cover persistent reopen, account scoping, outbox retry/prune behavior, read-only preservation of the legacy file, pre-scoping outbox rows, import rollback, duplicate import prevention and an uncheckpointed SQLite WAL. New Rust tests cover autoplay eligibility, natural-end-only appending, candidate filtering and shuffle; frontend tests cover the queue-drawer toggle/status and the mini-player component. `pnpm typecheck`, `pnpm lint`, `pnpm test:web` (**75 passed** across 22 files), `pnpm build` (including `mini.html`), Rust formatting, clippy, `cargo test` (**77 passed, 2 ignored**), actionlint and all ten pre-push gates passed. The new tray controls, mini-player window and autoplay requests were not exercised against a live desktop session or the local Melodee stack; macOS and Windows runtime behavior, packaging with the DecentDB native toolchain, and the audit gates were also not rerun.

> **Media controls addendum:** native media-key support is implemented through `souvlaki` 0.9: MPRIS on Linux, MediaPlayer/Now Playing on macOS and SMTC on Windows. Player snapshots publish title, artist, album, duration, playback state/position, volume/shuffle where supported and cached cover artwork; OS Play/Pause, Next, Previous, Stop and Seek commands route back into `PlayerService`. On **Fedora Linux 45 Cinnamon 6.8.7**, the ignored integration test `media_session::tests::exposes_mpris_service_and_receives_media_commands` ran successfully against the live session bus: it registered `org.mpris.MediaPlayer2.melojam-test-<pid>`, served `PlayPause` and `Next`, and returned metadata through `org.freedesktop.DBus.Properties.Get`. Automated checks passed: `pnpm typecheck`, `pnpm test:web` (**65 passed**, including media-key mapping), `pnpm build`, `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test` (**36 passed, 2 ignored** — including media snapshot/command mapping), `cargo check --target x86_64-pc-windows-gnu`, and `python3 scripts/do-prechecks.py`. Live hardware-key testing on the Cinnamon desktop, macOS Now Playing/Control Center and Windows SMTC was not performed in this automated environment.

> **Desktop notifications addendum:** native track-start notifications are implemented across Linux, macOS and Windows with persisted opt-in Settings (off by default; background-only or always) and a test-notification action. Linux uses freedesktop D-Bus notifications with `app_icon` and distinct `image-path` artwork hints; local artwork is cached from the authenticated Melodee artwork pipeline. On **Fedora Linux 45 Cinnamon 6.8.7**, the ignored integration test `sends_notification_against_live_session_bus` sent a notification through the live `org.freedesktop.Notifications` service with artwork and app-icon hints successfully; Cinnamon's daemon implements `image-path`/`image-data` even though `GetCapabilities()` does not advertise `body-images`. Automated checks passed: `pnpm typecheck`, `pnpm test:web` (**64 passed**, including notification settings UI and notification API command wiring), `pnpm build`, `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test` (**33 passed, 1 ignored** — including notification policy, payload fallbacks, settings persistence, occurrence deduplication and Linux hint/file-URI tests), `cargo check --target x86_64-pc-windows-gnu`, and `python3 scripts/do-prechecks.py`. Live visual confirmation of the rendered Cinnamon notification and live macOS/Windows delivery were not performed in this environment.

> **API 1.17 and capability addendum:** the repository now pins the Melodee Native API **1.17.0** contract (tag `v1.17.0`) and requires API 1.17+ in the 1.x line (previously 1.16.0). Automated checks after this update passed: `pnpm typecheck`, `pnpm test:web` (**59 passed**, including profile validation/PATCH payloads, server-advertised avatar limits, avatar commands, avatar cache clearing and ProfileEditor rendering/forbidden-state checks), `pnpm build`, `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test` (**28 passed**, including capability parsing/fallback, avatar upload validation and the 1.17 version gate), and `python3 scripts/do-prechecks.py`. Sessions now read `/api/v1/capabilities` and use `maxArtworkBytes` (ADR-0101) for avatar upload/fetch validation and editor copy, and Settings reports the server and API versions from that response.
>
> **Profile-editing live verification is not claimed.** MeloJam implements the Settings profile editor, device-scoped profile settings reads/PATCH, avatar upload/removal commands and cache/principal refresh against the 1.15/1.17 contract. However, Melodee 1.17 denies device credentials on `GET/PATCH /api/v1/profile/settings` and requires recent interactive authentication for `POST/DELETE /api/v1/profile/avatar` (the server's API tests assert `403` for automation credentials). Against the current local server the app therefore renders the read-only restriction notice and the "Manage account on Melodee" link. Full live editing remains blocked on a Melodee server change; see `docs/DEVELOPMENT.md` and ADR-0095.

> **Rebrand addendum:** This verification record was captured before the app was renamed to MeloJam. App-name and identifier references were updated for consistency, but the end-to-end window checks were not repeated after the rename. Post-rename verification re-ran `pnpm typecheck`, `pnpm test:web` (25 passed), `pnpm build`, `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test` (21 passed) and a debug build; the rebuilt app was launched to confirm the new window title and onboarding lockup. The screenshots listed below still show the previous sidebar lockup.

> **Review implementation addendum (2026-12-24):** Automated checks passed with **71** frontend tests and **66** Rust tests passed plus **2 ignored**, `pnpm lint` (Biome 2.6.12), the production web build, Rust formatting, clippy, actionlint, the Windows target compile check and all ten pre-push gates. The opt-in audit also passed; it reported no pnpm vulnerabilities and three unmaintained Rust crates (RUSTSEC-2026-0370, -0371 and -0372) with no fixed upgrade. Unit and loopback tests cover typed session errors and the 401 envelope, outbox backoff/retention and migration, account attribution, queue command transitions, multi-position moves, the audio-stall predicate, digest-only cache names, bounded image reads and decoding, artwork-prune gating, the production CSP configuration and percent-encoded API paths. HMR under the development CSP was observed on 2026-12-24: the onboarding view loaded under `pnpm tauri dev`, a temporary text edit appeared in the running window without a refresh, and the edit was reverted. The local Melodee stack at `https://melodee.localhost:8443` did not answer, so the audio-device-loss recipe, the signed-in packaged CSP smoke and the grouped-control smoke were not run; a screen-reader audit was also not run. The release workflow was statically validated with actionlint and was not dispatched or tagged. Build-provenance attestations are not code signing; the release bundles remain unsigned.

This record describes what was actually exercised during implementation. It is not a security audit or a release qualification. Items that were only code-reviewed are marked as such.

## Automated checks

| Check | Result |
| --- | --- |
| `pnpm typecheck` | Passed |
| `pnpm test:web` (Vitest) | **25 passed** across formatting, media cache, themes, API helpers, scoped cache invalidation, dynamic count formatting, MQL diagnostics, evaluation snapshot enrichment and legacy fallback |
| `pnpm build` | Passed; production web bundle written to `dist/` |
| `cargo fmt --check` | Passed |
| `cargo clippy --all-targets -- -D warnings` | Passed |
| `cargo test` (Rust core) | **21 passed**; server origin/path/version/media-origin validation, queue ordering, repeat/shuffle selection, shuffled start selection, previous-track history, history cap, artwork aspect ratio, shuffle permutation integrity, per-account SQLite queue round-trip/isolation, outbox idempotency/retry pruning and embedded tray icon validity |
| `cargo build` (debug) | Passed |
| `cargo check` | Passed |
| `pnpm tauri build` | Passed without manual environment overrides; produced the `.deb` (8.92 MiB), `.rpm` (8.92 MiB), AppImage (107.21 MiB) and Pacman (8.92 MiB) bundles |
| Visual/screenshot review | Light and dark themes, onboarding, home, library, release detail, playlist, smart-playlist editor/detail/counts, queue drawer, now playing, search, history, favorites, settings |

The CI workflow at `.github/workflows/ci.yml` runs type-checking, frontend unit tests, the web build, Rust formatting, clippy and Rust tests on Ubuntu, Windows and macOS. It has not been executed on GitHub as part of this local verification.

> **CI update (2026-12-24):** The workflow has since run successfully on GitHub for the `v2026.12.2` commit (run `51377561099`), and the release workflow completed successfully for that tag (run `51380631504`).

## End-to-end checks through the running Tauri window

The Tauri app was launched through `tauri-driver` + `WebKitWebDriver` against the Vite dev server. Reads, typing, clicks, screenshots and direct `window.__TAURI_INTERNALS__.invoke(...)` calls for specific verification scenarios were used.

### Sign-in and session lifecycle

- **Device sign-in worked.** The onboarding screen accepted `https://melodee.localhost:8443`, the custom development CA path and client ID `melojam`. The app requested a device code, showed the user code, and opened the server's approval URL. After a fresh magic-link session for the test account approved the code, the app received a 30-day credential with exactly the five listener scopes and entered Home.
- **Avatar identity was verified.** The principal endpoint returned `avatarRevision: 1` after the custom avatar upload, and the app displayed the sunset illustration in the sidebar account card and Home greeting. After a full reload, the avatar and action-toast treatment updated correctly.
- **Session restore worked.** After signing out the WebDriver session and starting a new process, the app restored the account from the OS credential store and opened Home without another browser approval.
- **Sign-out worked.** Clicking the sidebar Sign out control returned to onboarding. Relaunching the process still showed onboarding, confirming that the keyring credential had been removed. The account was signed in again for further checks.
- **Scope gap surfaced and fixed.** During the first sign-in attempt the app called `/api/v1/profile` with the device credential and correctly received `403: this credential type is not permitted for the requested route`. The implementation was changed to use `/api/v1/auth/principal`, which device credentials can read, and the flow then completed. This is documented in the development notes.
- **Failure path:** an incorrectly scoped/forbidden call was surfaced to the user as a readable error rather than a blank screen.

### Catalog and discovery

- Home loaded a real hero track from `/tracks/random`, fetched **60 release cards** on the Library releases tab, and fetched the Recently played rail from the server.
- Search for `love` returned a mixed result set (artists, releases and tracks), displayed initially as **19 results**. The initial render crashed due to a query-key collision between the all-results query and the typed infinite query. The keys were separated and the search page then rendered results normally.
- Artist/release metadata and authenticated artwork loaded for release cards, artist cards, track rows and playlist covers.
- Release detail loaded `Rez Bina.` by 18 Figures with its tracklist and play controls.
- Recently played, favorites and listening statistics populated from the test account after playback events.

### Playback and queue

- Playback from a release started successfully in the native engine and the position advanced (for example, 0.0 → 7.9 s → 187 s while the track was left playing).
- The seek path was exercised; audio state and UI updated.
- A completed track advanced to the next track automatically, and the server accepted the playback report: **Waxing Crescent** appeared in `/api/v1/history/recent` with a qualified play count.
- A fresh 500-song playlist started playing from its first track. `player_state` reported **queueLength: 500**, and `player_queue` returned all 500 entries.
- **12 consecutive natural transitions** through the 500-song queue completed with no errors or stuck state. Only the current-track audio and the next-track prefetch were held in disk cache; decoded audio was never materialized for the whole queue.
- Process resident memory was **260,408 KB** after queueing and starting the 500-song list, and **260,020 KB** after the 12 transitions — flat within measurement noise.
- The queue drawer showed current and upcoming entries. Moving the first queue entry down reordered both the backend queue and the rendered drawer.
- The queue survived a process restart at position 12 of 500 and could be resumed by pressing play.
- The automatic next-track transition is implemented by prefetching the next audio file and replacing the sink when the current source ends. It is not advertised as sample-accurate gapless.

### Favorites, playlists and personal state

- A track was favorited from Home through the UI. The toast read **Added to favorites / Humility is now in your favorites.**, included the user's custom avatar, and `/api/v1/favorites` confirmed the favorite.
- Creating **Late Night Test** through the UI succeeded and navigated to its playlist page.
- Four duplicate track occurrences were added through the in-page track search add flow. The playlist was then reordered through the move controls and an entry was removed; the UI reflected the resulting three rows and the server revision changed. Duplicate occurrences that lacked artist metadata in the playlist response were filled from the sibling occurrence in the UI.
- The **Add to playlist** action on a track menu opened the picker, listed the owned static playlists, appended the selected track through the idempotent import endpoint and reported success. The playlist went from 3 to 4 entries and revision 4 to 5.
- The **Marathon Test · 500** playlist was created with the bulk import endpoint from **500 unique track IDs** fetched across five catalog pages. The playlist page loaded all 500 rows, and the queue contained all 500 after pressing Play.
- Playlist detail, creation, entry append, entry removal, entry reorder, metadata rendering and bulk import were exercised. Playlist metadata editing and deletion were implemented and type-checked but were not individually clicked through in this verification session.

### Rating, liking and disliking

This pass was run in an isolated application data directory against the local Melodee stack so the production instance and its saved session were not touched.

- **Release feedback works from the release page.** For *903 Bedford* by FVRGER, clicking Like, Dislike and the 4-star control changed `/api/v1/releases/{id}/listener-state` to `favorite: true`, `disliked: true`, `rating: 4`. The three states were displayed independently on the hero; clearing the rating did not change like or dislike.
- **Artist feedback works from the artist page.** For FVRGER, Like and Dislike were both applied and verified through `/api/v1/artists/{id}/listener-state`. No star-rating control is shown for artists, as intended.
- **Track feedback is available from the action menu.** Opening the menu for a track in the release tracklist, a library track table and a playlist row fetched `/api/v1/tracks/{id}/listener-state` on demand and showed the existing like, dislike and rating. Like, a new star rating, clearing the rating and removing a dislike all updated the server and the open menu.
- **Track feedback is available from Now Playing.** The expanded Now Playing view fetched the current track's listener state and set a 5-star rating, cleared it, set a dislike and removed it; each was confirmed through the track listener-state endpoint.
- **States are independent facts**, matching the server contract: liking, disliking and rating do not erase one another. Clearing a rating leaves the like and dislike values alone.
- **Existing lists synchronise.** Feedback changes invalidate the active catalog queries, so quick-heart controls and detail pages re-read the updated listener state.
- The feedback popover flips above the row when there is not enough room below, rendered above the release hero and neighbouring rows, and confirmed closing on outside pointer press and Escape (focus returned to the menu trigger). The same layering was confirmed in the library track table and the playlist track list. This required temporarily removing `content-visibility: auto` from the owning row while its menu is open.
- All three forms of feedback were exercised through the Tauri command bridge and visible controls, not only by direct API calls.

### Appearance and artwork

- Graphite dark was verified as the default, and Paper light was verified through the actual theme controls. `data-theme`, `data-mode`, `data-mode-preference` and the computed body background changed correctly.
- Theme cards displayed light palettes when Light mode was selected.
- The connected app used the custom avatar and artwork everywhere it was expected: onboarding (after auth), sidebar, Home, Now Playing, queue drawer, release hero, playlist hero and toasts.
- Images are served as locally resized JPEG data URLs from the Rust media cache; no image request carries a token in its URL.

## Production build smoke

The final **0.2.0 release** was launched through WebDriver from the bundled `tauri://localhost` origin (no Vite server, embedded web assets, production CSP), using a separate application-data directory so the production instance's session was not disturbed. It restored the local test session from the credential store, hydrated the persisted 28-track queue and `0.37` volume, loaded Home, and advanced the player bar from `0:03` to `0:05` via `player:state` events. Settings reported **MeloJam 0.2.0** from the dynamic version lookup.

An earlier build of this same 0.2.0 source line also passed a production smoke of the feedback controls: it opened the *903 Bedford* release page, applied and cleared Like, Dislike and a 5-star rating, confirmed each through `/api/v1/releases/{id}/listener-state`, and opened a track feedback menu. The 0.1.0 production smoke verified search results, custom avatar and artwork data URLs, native playback from a random 28-track queue, pause, and queue clearing. The onboarding theme bootstrap is an external file (`public/theme-init.js`) rather than an inline script, so the production CSP can stay strict.

The standard `pnpm tauri build` command was also run from a shell without `PKG_CONFIG_PATH`. It completed and produced the `.deb`, `.rpm`, AppImage and Pacman bundles from the same source tree; the package scripts now pick up the host-local dependency tree automatically.

## Follow-up checks and fixes after the first pass

- **Self-revocation used by Sign out was verified at the API level.** A dedicated device credential returned `200` on `/api/v1/capabilities`, was revoked with `DELETE /api/v1/auth/automation-tokens/self` returning `204`, and then returned `401` on the same endpoint.
- **No-op shuffle and pause calls exposed real lock bugs.** Automated verification invoked `player_set_shuffle` with the value already stored and the command hung while holding the player-state lock. The shuffle handler now releases the lock before reading the snapshot. A follow-up audit found the same pattern in `player_pause` when the player was not already playing; it was fixed as well. The same no-op calls, shuffle toggles in both directions and repeat off/all/one all return promptly.
- A second-lock review was done over the other player commands for the same pattern. The remaining methods drop the state guard before taking a snapshot.
- After the fixes, the Rust suite was expanded and run again; the current tree passes **21** tests.

## Hardening pass: events, accounts, caches and tooling

This pass was verified against the local Melodee stack using an isolated XDG data directory so the saved production session and application data were not touched.

- **Event-driven playback:** after subscribing, the player bar advanced from `0:03` to `0:06` while playing with no timer poll in the frontend. Pausing left the backend position unchanged for more than two seconds.
- **Account-scoped queue restoration:** a 28-track queue survived a desktop-process restart, including the current track and shuffle state. Signing out emptied the in-memory player (`queueLength: 0`, no current track, `idle`), and signing back in through a fresh device grant restored the same 28-track queue.
- **Volume restoration:** setting volume to `0.37`, restarting, and playing from the restored queue reported `volume: 0.37` with playback advancing. The volume command is enqueued during player construction before any playback path can enqueue `Play`.
- **Player controls:** with `canGoPrevious` false, the Now Playing Previous button was disabled. The Settings About section displayed `MeloJam 0.2.0` from the dynamic version lookup.
- **Menu and feedback behavior** from the previous section remained intact after the event and caching changes.
- **Rust tests added:** 9 new tests cover the history cap, shuffled starting selection, aspect-ratio-preserving image resize, hardened API-path validation (valid, traversal, origin, admin and method cases), two-account SQLite queue isolation, outbox retry/pruning behavior and the embedded tray icon asset.
- **Frontend tests added:** 25 Vitest tests now cover formatting helpers, LRU media-cache behavior and in-flight deduplication, theme parsing/mode resolution, API error/queue mapping, targeted feedback invalidation, dynamic count formatting, MQL diagnostics, evaluation snapshot enrichment and legacy evaluation fallback.

## System tray mark

The tray-enabled app registered with the desktop status-notifier watcher. D-Bus reported the tray item `tray_icon_tray_app_melojam_tray`, the generated 64px icon (visually verified as the new badge), and the menu layout: **Show MeloJam**, a separator, and **Quit MeloJam**. Activating **Quit MeloJam** through that menu stopped the process. The rebuilt 0.2.0 release was then launched through WebDriver without Vite; it registered the same tray item and menu. The icon asset is validated by the Rust test suite and the tray setup falls back to a logged warning if the Linux indicator runtime is unavailable.

The same badge is now the in-app brand mark. `public/logo.png` is a 256px transparent render of the source mark; the sidebar, connect screen, splash screen and idle-player slot crop it to a circle. The packaged sidebar was checked through WebDriver and rendered the circular badge at 39px while the layout and the 256px natural asset remained correct.

## Dynamic playlists

The local `Player Test` account was exercised through WebDriver using three disposable fixtures: `Dynamic Test · Favorites` (title-ascending, cap 100), `Smart Test · Many` (title-ascending, cap 25) and `Legacy Test · Active` (no result policy). A fourth transient fixture was created, edited, deactivated, reactivated and deleted through the UI.

- **Counts no longer use the stored entry count.** The API returned `entryCount: 0` for every dynamic summary. The playlist cards and sidebar displayed the evaluated counts **1 song**, **25 songs** and **1 song** (legacy fallback), and no card showed the zero stored value as its live count.
- **Evaluation and playback:** `Smart Test · Many` opened with **25 songs**, the title-ascending policy, **Up to 25 songs** and a **More matches beyond cap** indicator. All 25 rows showed title, artist, release and duration; the ordered snapshot supplied the artist/release context. Pressing Play built a **25-entry** queue and started the first track.
- **Authoring:** the new-smart-playlist modal applied the “My favorite tracks” template, validated `preference.favorite = true`, previewed **1 matching song**, and created the playlist. The list and detail refreshed to show **1 song**.
- **Editing:** the created playlist was changed to `preference.disliked = false`, `title_desc`, maximum 5. The detail refreshed to **5 songs**, **Title Z–A**, **Up to 5 songs** and the cap indicator; the sidebar updated to **5 songs** as well.
- **Lifecycle:** deactivation removed the playlist from the active list and showed it as **Inactive**; reactivation restored evaluation and the 5-song count. Deletion removed it from the list and returned to the playlist library.
- **Legacy definitions:** the active legacy fixture displayed **1 song** through the fallback, loaded its track with artist/release metadata, and showed the legacy-order note. Its edit form is ready to save an explicit result policy.
- **Idempotency:** personal dynamic creation succeeded through the Tauri API proxy with the generated `Idempotency-Key`; evaluation starts also carry a key.
- **Packaged release:** the rebuilt 0.2.0 release was opened through WebDriver from `tauri://localhost`. The Playlists page showed the same **1 / 25 / 1** dynamic counts and the packaged `Smart Test · Many` detail showed **25 songs**, the title-ascending policy and the cap indicator.

## Not verified here

- Windows and macOS runtime behaviour, packaging and signing. The code path uses cross-platform Rust crates and the CI job is expected to compile all three desktop platforms, but there are no build results from those runners in this record.
- The built RPM was not installed or launched through the package manager. Other installer formats (deb, AppImage, dmg, NSIS, MSI) and code signing were not produced on this host.
- Extended real-time playback of all 500 tracks (the 12-transition run used accelerated seeks near track end to trigger transitions).
- Shuffle/repeat behaviour under a long real listening session (the scheduling rules have unit tests; the UI controls were not exhaustively driven through the live app).
- Network interruption, disk-full, audio-device loss and server revocation during playback.
- Accessibility audit with a screen reader and formal color-contrast tooling.
- Equalizer, crossfade, offline downloads, OS media-session integration, pin controls, artist star ratings and mobile builds, which are not implemented in 0.2.0.
- Admin catalog-template management, portable dynamic-definition import/export and community rating-sharing consent are outside the player UI; public active catalog templates remain readable and playable where the server exposes them.
- Live profile editing and avatar replacement through the Tauri UI against the running server, because Melodee 1.17 refuses device credentials on the profile settings routes. The frontend API/validation/component paths and Rust upload validation are covered by unit tests only.

## Screenshots

- `docs/images/home.png` — Home, custom avatar, recently played and playlists.
- `docs/images/smart-playlists.png` — smart-playlist cards and sidebar counts evaluated for the test account.
- `docs/images/smart-playlist.png` — ordered smart-playlist results with artist/release context.
- `docs/images/now-playing.png` — expanded Now Playing view.
- `docs/images/playlist.png` — the 500-entry playlist.
- `docs/images/themes.png` — theme selection in light mode.
- `docs/images/feedback.png` — release rating, like and dislike controls.

The onboarding screen was visually reviewed in both dark and light themes during the sign-in runs.
