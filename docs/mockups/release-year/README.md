# Release year in release-title surfaces

A static design mockup for adding a release year wherever a release title is shown.
Status: **design approved**. Implemented in MeloJam for the shared track tables, Now
Playing and the Add Tracks modal. Smart playlist rows and History → Most played are
wired to the optional `releaseYear` fields below and will show the year once the
Melodee API publishes them.

Open [index.html](index.html) for the interactive-size page. [desktop.png](desktop.png)
is the full-page 1600 px rendering. All controls in the mockup are inert.

The mock rows and cover thumbnails use the existing MeloJam test library and the
existing product screenshots; this is not new product data.

## Proposed treatment

Append the release’s canonical original year to its title, on the same line, after the
existing metadata dot:

```text
Rumours · 1977
Fleetwood Mac · Rumours · 1977
903 Bedford · 2026
```

The rules behind that sample:

- **Title first, year after.** Never `1977 · Rumours`.
- **Same line, same voice.** The year uses the surrounding muted metadata style. It is
  not a chip, badge, parenthetical, or a separate “Released” field.
- **Use the canonical original year.** That is the API’s `releaseYear` (the release’s
  `originalYear`), not an edition or reissue year.
- **Pin the year.** The release title is the part that truncates. The `· YYYY` suffix is
  a non-shrinking sibling so long titles cannot push the year out of a narrow column.
- **Omit when absent.** If the year is null, show the title alone. Do not show
  “Year unknown” in a dense row. If the release title is missing, keep the current
  empty treatment and do not show an orphaned year.
- **No duplicate year.** Release cards, release detail headers, Artist release tiles and
  the Home feature already show a year. Those keep their existing treatment.

In Now Playing the release title remains the link to the release. The year sits next to
that link as unlinked metadata, so the link’s underline and target stay focused on the
title. In tables and playlist rows the release title is already plain metadata.

## Surfaces

| Surface | Today | Proposed | Data readiness |
| --- | --- | --- | --- |
| Shared track tables: Library, Search, Favorites, History recently played | `Release` column shows the release title | Append `· YYYY` in the same column | Ready: `Track.releaseYear` and `RecentTrack.releaseYear` already exist and are mapped |
| Now Playing | Artist and release links | Release link, then muted `· YYYY` | Ready: `QueueTrack` and the Rust `TrackDetail` model carry the year |
| Smart playlist rows | `Artist · Release` subtitle | `Artist · Release · YYYY` | Needs an API field: evaluation rows and the snapshot payload do not publish a release year |
| Add tracks modal | `Artist · Release` search-result subtitle | `Artist · Release · YYYY` | Ready: search results are `Track` objects and already include `releaseYear` |
| History → Most played → Releases | Release title and play count | Release title followed by `· YYYY` | Needs an API field: `ReleaseChartRow` currently has no year |

Already showing a release year and therefore unchanged: release detail hero, release
cards and tiles, Artist release tiles, and the Home feature.

No release title is shown on the player bar, queue rows, recently played cards or static
playlist rows, so those do not gain a year.

## Implementation notes

### Truncation

The release column and metadata subtitles were a single ellipsized text node. Appending
a year string to that node would let the year disappear when the title is long. The
implementation uses a flex line with the title in the shrinking child and the year
outside it:

```tsx
<span className="release-line">
  <span className="release-title">{releaseTitle}</span>
  {releaseYear ? <span className="release-year">· {releaseYear}</span> : null}
</span>
```

```css
.release-line {
  display: flex;
  align-items: baseline;
  gap: 4px;
  min-width: 0;
  white-space: nowrap;
}

.release-title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

.release-year {
  flex: 0 0 auto;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
```

The same structure applies to Now Playing, playlist subtitles and the History release
ranking. The surrounding metadata colour and type scale should be inherited from each
surface rather than introducing a new `.release-year` colour. Now Playing may use
`--text-muted` for the unlinked year because its release link sits in the softer
`--text-soft` layer.

### Data path

- **Track tables** already receive the field. `Track` and `RecentTrack` both expose
  `releaseYear`, and `TrackTable` is shared by Library, Search, Favorites and History.
  Its release-cell tooltip now includes the year when present.
- **Now Playing** reads `QueueTrack`. The track-detail response is a `Track` with
  `releaseYear`; the Rust `TrackDetail` model now reads it, the queue loader refreshes
  the current entry, and the frontend queue conversions carry the year as well. Legacy
  persisted queue entries can omit it and resolve the year when the track loads; the
  UI uses the normal omit-when-absent rule until then.
- **Smart playlists** need a server change. `PlaylistEvaluationItem` has no release year
  in the OpenAPI contract, and `PlaylistSnapshotTrack` has no year either. Add
  `releaseYear` to the evaluation and snapshot payloads (alongside the enrichment the
  client already expects) before rendering it in `DynamicPlaylistPage`.
- **Add tracks** is ready. The modal searches `Track` objects with `releaseYear`, and
  its subtitle currently only concatenates artist and release.
- **History top releases** needs a server change. `ReleaseChartRow` has
  `releaseId`, `title`, `plays` and `playedMillis`, but no year. Add the year to the
  stats payload rather than issuing one release request per row.

Do not add a year on dense views by requesting each release separately. The shared
track tables and Add tracks modal already have the value; the two remaining surfaces
should wait for the authoritative field rather than build an N+1 request path.

### Interaction and accessibility

- The year is metadata, not a control. In Now Playing, keep the anchor on the release
  title; the adjacent year must not add an extra tab stop.
- The extra text should be exposed to assistive technology as part of the metadata
  line. With the flex structure above it reads as “Rumours · 1977”.
- If a release title is truncated, the cell/link tooltip should expose the full title
  and year where the surface already uses tooltips.
- Use the existing theme tokens for the year. It should follow the six theme families
  and their light/dark palettes without a hard-coded colour.
