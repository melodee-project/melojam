import { create } from "zustand";
import type { QueueTrack } from "./types";

type PlaylistPickerStore = {
  tracks: QueueTrack[] | null;
  open: (tracks: QueueTrack[]) => void;
  close: () => void;
};

export const usePlaylistPickerStore = create<PlaylistPickerStore>((set) => ({
  tracks: null,
  open: (tracks) => set({ tracks }),
  close: () => set({ tracks: null }),
}));

export function openPlaylistPicker(tracks: QueueTrack[]): void {
  usePlaylistPickerStore.getState().open(tracks);
}
