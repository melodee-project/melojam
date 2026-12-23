# MeloJam engineering instructions

MeloJam is the desktop application repository for the Melodee ecosystem. This
file applies to the whole repository; product and development documentation
lives in `README.md`, `docs/` and the component source. Do not modify the
Melodee server or other client repositories from this repository.

## Versions and tags

MeloJam uses [Calendar Versioning](https://calver.org/) as `YYYY.MM.MICRO`
(a two-digit month and a micro sequence for each release in that month, for
example `2026.12.1`), matching the Melodee Android application. The actual
release date determines the version; do not assign a future date or a
precomputed version. Git tags use `v<version>` (for example `v2026.12.1`).

The current version must be written identically in `package.json`,
`src-tauri/Cargo.toml`, `src-tauri/tauri.conf.json` and the `melojam` package
entry in `src-tauri/Cargo.lock`. `python3 scripts/do-prechecks.py` rejects a
mismatch or a non-CalVer value, and checks that `CHANGELOG.md` keeps an
`[Unreleased]` section plus a section for the current version.

Version bumps and changelog section dating are release-process work. Do not tag
or publish a release without the owner's approval; release tags run
`.github/workflows/release.yml` to build and attach Linux, Windows and macOS
bundles to a GitHub release.

## Changelogs

Changelog entries are part of the change, not a release follow-up. A change that
is not reflected in the changelog is incomplete, whatever the gates say.

| Changelog | Covers |
| --- | --- |
| `CHANGELOG.md` (root) | All user-visible changes in the desktop application: features, behaviour, supported Melodee server/API compatibility, packaging and operational notes |

- Any change that alters user-visible behaviour, supported Melodee server/API
  compatibility, a documented limitation, the build or packaging output, or an
  operational workflow must add an entry under the `Unreleased` heading
  (`## [Unreleased]`) **in the same change**. This includes bug fixes and small
  behavioural tweaks, not only features.
- Write entries for users and operators, Keep a Changelog style
  (`Added`/`Changed`/`Fixed`/`Removed`/`Security`), and cite the governing ADR
  or decision ID where the change implements one.
- Never invent version numbers, never move `Unreleased` entries into a dated
  section and never edit a released section. Version bumps and section dating
  belong to the release process only.
- A purely internal change (refactor, tests, CI, tooling, documentation
  correction with no behavioural effect) may skip changelog entries, but the work
  report must then state explicitly: "No changelog impact: <reason>".
- Every work report must list the changelog files updated and summarise the
  entries added. A completion claim without this is incomplete.

## Commands

```sh
python3 scripts/do-prechecks.py          # local pre-push gates mirroring CI
python3 scripts/do-prechecks.py --fast   # skip tests and the web build
python3 scripts/do-prechecks.py --list   # show the gate sequence
```

The CI workflow is `.github/workflows/ci.yml` (Linux, Windows and macOS).
Formatting is checked, never fixed. Do not suppress warnings, vulnerabilities,
skipped checks or failures to make a gate green.
