import { describe, expect, it } from "vitest";
import { releaseBackTarget } from "./navigation";

describe("release back target", () => {
  it("falls back to the library releases list without an origin", () => {
    expect(releaseBackTarget(null)).toEqual({
      to: "/library/releases",
      label: "Releases",
      errorLabel: "Back to releases",
    });
    expect(releaseBackTarget({})).toEqual({
      to: "/library/releases",
      label: "Releases",
      errorLabel: "Back to releases",
    });
  });

  it("returns to the artist a release was opened from", () => {
    expect(
      releaseBackTarget({
        back: { to: "/artists/artist-1", label: " 18 Figures " },
      }),
    ).toEqual({
      to: "/artists/artist-1",
      label: "18 Figures",
      errorLabel: "Back to 18 Figures",
    });
  });

  it("rejects a non-local or unlabeled origin", () => {
    expect(
      releaseBackTarget({ back: { to: "https://example.com", label: "Other" } }),
    ).toEqual({
      to: "/library/releases",
      label: "Releases",
      errorLabel: "Back to releases",
    });
    expect(
      releaseBackTarget({ back: { to: "/artists/artist-1", label: "   " } }),
    ).toEqual({
      to: "/library/releases",
      label: "Releases",
      errorLabel: "Back to releases",
    });
  });
});
