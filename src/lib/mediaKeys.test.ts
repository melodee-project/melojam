import { describe, expect, it } from "vitest";
import { mediaKeyAction } from "./mediaKeys";

describe("media key mapping", () => {
  it("maps hardware media keys to player actions", () => {
    expect(mediaKeyAction("MediaPlayPause")).toBe("toggle");
    expect(mediaKeyAction("MediaTrackNext")).toBe("next");
    expect(mediaKeyAction("MediaTrackPrevious")).toBe("previous");
    expect(mediaKeyAction("MediaPreviousTrack")).toBe("previous");
    expect(mediaKeyAction("MediaStop")).toBe("stop");
    expect(mediaKeyAction("Space")).toBeNull();
  });
});
