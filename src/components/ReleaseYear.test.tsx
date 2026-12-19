import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ReleaseYear } from "./ReleaseYear";

describe("ReleaseYear", () => {
  it("renders a muted metadata suffix with a decorative separator", () => {
    const markup = renderToStaticMarkup(<ReleaseYear year={1977} />);
    expect(markup).toContain('class="release-year"');
    expect(markup).toContain('class="release-year__separator" aria-hidden="true"');
    expect(markup).toContain("1977");
    expect(markup).not.toContain("Year unknown");
  });

  it("renders nothing when the release year is missing", () => {
    expect(renderToStaticMarkup(<ReleaseYear />)).toBe("");
    expect(renderToStaticMarkup(<ReleaseYear year={null} />)).toBe("");
  });
});
