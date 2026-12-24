type Props = {
  year?: number | null;
};

/**
 * The release year as muted metadata beside a release title. The separator is
 * decorative; the year itself remains part of the text read by assistive tech.
 */
export function ReleaseYear({ year }: Props) {
  if (year === undefined || year === null) return null;
  return (
    <span className="release-year">
      <span className="release-year__separator" aria-hidden="true">
        ·
      </span>
      {year}
    </span>
  );
}
