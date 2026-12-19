export type BackTarget = {
  to: string;
  label: string;
  errorLabel: string;
};

const releasesBack: BackTarget = {
  to: "/library/releases",
  label: "Releases",
  errorLabel: "Back to releases",
};

/**
 * The Release page's back link follows the context it was opened from.
 * A route state `{ back: { to, label } }` is honoured only when it names a
 * local path and a visible label; otherwise the Library releases list wins.
 */
export function releaseBackTarget(state: unknown): BackTarget {
  if (!state || typeof state !== "object") return releasesBack;
  const back = (state as { back?: unknown }).back;
  if (!back || typeof back !== "object") return releasesBack;
  const { to, label } = back as { to?: unknown; label?: unknown };
  if (typeof to !== "string" || !to.startsWith("/") || typeof label !== "string") {
    return releasesBack;
  }
  const trimmed = label.trim();
  return trimmed
    ? { to, label: trimmed, errorLabel: `Back to ${trimmed}` }
    : releasesBack;
}
