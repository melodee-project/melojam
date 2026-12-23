export type MediaKeyAction = "toggle" | "next" | "previous" | "stop";

export function mediaKeyAction(key: string): MediaKeyAction | null {
  switch (key) {
    case "MediaPlayPause":
      return "toggle";
    case "MediaTrackNext":
      return "next";
    case "MediaTrackPrevious":
    case "MediaPreviousTrack":
      return "previous";
    case "MediaStop":
      return "stop";
    default:
      return null;
  }
}
