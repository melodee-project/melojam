import { listen } from "@tauri-apps/api/event";
import { create } from "zustand";
import { errorMessage, playerCommands } from "./api";
import { notify } from "./toast";
import type { PlayerQueue, PlayerSnapshot, QueueTrack, RepeatMode } from "./types";

type PlayerStore = {
  snapshot: PlayerSnapshot | null;
  queue: PlayerQueue | null;
  ready: boolean;
  playTracks: (tracks: QueueTrack[], startIndex?: number, shuffle?: boolean) => Promise<void>;
  enqueue: (tracks: QueueTrack[], mode?: "next" | "end") => Promise<void>;
  toggle: () => Promise<void>;
  next: () => Promise<void>;
  previous: () => Promise<void>;
  seek: (positionMs: number) => Promise<void>;
  setVolume: (volume: number) => Promise<void>;
  setShuffle: (shuffle: boolean) => Promise<void>;
  setRepeat: (mode: RepeatMode) => Promise<void>;
  setAutoplay: (enabled: boolean) => Promise<void>;
  playIndex: (index: number) => Promise<void>;
  removeEntry: (occurrenceId: string) => Promise<void>;
  moveEntry: (occurrenceId: string, offset: number) => Promise<void>;
  clear: () => Promise<void>;
  refresh: (forceQueue?: boolean) => Promise<void>;
};

let syncActive = false;
let updateSequence = 0;
let commandDepth = 0;
let refreshInFlight = false;

async function fetchQueueFor(snapshot: PlayerSnapshot): Promise<PlayerQueue | null> {
  const current = usePlayerStore.getState().queue;
  if (current && current.revision === snapshot.queueRevision) return current;
  try {
    return await playerCommands.queue();
  } catch {
    return current;
  }
}

async function runCommand(action: () => Promise<PlayerSnapshot>, errorTitle = "Playback"): Promise<void> {
  commandDepth += 1;
  // Invalidate any queue lookup that was started before this command.
  updateSequence += 1;
  try {
    const snapshot = await action();
    const queue = await fetchQueueFor(snapshot);
    usePlayerStore.setState({ snapshot, queue, ready: true });
  } catch (error) {
    notify(errorTitle, errorMessage(error), "error");
  } finally {
    commandDepth -= 1;
  }
}

export const usePlayerStore = create<PlayerStore>((set) => ({
  snapshot: null,
  queue: null,
  ready: false,

  refresh: async (forceQueue = false) => {
    if (refreshInFlight || commandDepth > 0) return;
    refreshInFlight = true;
    const sequence = ++updateSequence;
    try {
      const snapshot = await playerCommands.state();
      if (sequence !== updateSequence) return;
      const queue = forceQueue ? await playerCommands.queue() : await fetchQueueFor(snapshot);
      if (sequence !== updateSequence) return;
      set({ snapshot, queue, ready: true });
    } catch {
      if (sequence === updateSequence) set({ ready: true });
    } finally {
      refreshInFlight = false;
    }
  },

  playTracks: (tracks, startIndex = 0, shuffle = false) =>
    runCommand(() => playerCommands.playTracks(tracks, startIndex, shuffle)),

  enqueue: async (tracks, mode = "end") => {
    await runCommand(() => playerCommands.enqueue(tracks, mode));
  },

  toggle: () => runCommand(() => playerCommands.toggle()),
  next: () => runCommand(() => playerCommands.next()),
  previous: () => runCommand(() => playerCommands.previous()),
  seek: (positionMs) => runCommand(() => playerCommands.seek(positionMs)),
  setVolume: (volume) => runCommand(() => playerCommands.setVolume(volume)),
  setShuffle: (shuffle) => runCommand(() => playerCommands.setShuffle(shuffle)),
  setRepeat: (mode) => runCommand(() => playerCommands.setRepeat(mode)),
  setAutoplay: (enabled) => runCommand(() => playerCommands.setAutoplay(enabled), "Autoplay"),
  playIndex: (index) => runCommand(() => playerCommands.playIndex(index)),

  removeEntry: async (occurrenceId) => {
    await runCommand(() => playerCommands.removeEntry(occurrenceId), "Queue");
  },

  moveEntry: async (occurrenceId, offset) => {
    await runCommand(() => playerCommands.moveEntry(occurrenceId, offset), "Queue");
  },

  clear: () => runCommand(() => playerCommands.clear(), "Queue"),
}));

export function startPlayerSync(): () => void {
  if (syncActive) {
    return () => undefined;
  }
  syncActive = true;
  let stopped = false;
  let unlisten: (() => void) | null = null;

  void listen<PlayerSnapshot>("player:state", (event) => {
    if (stopped || commandDepth > 0) return;
    const snapshot = event.payload;
    const sequence = ++updateSequence;
    void (async () => {
      const queue = await fetchQueueFor(snapshot);
      if (stopped || sequence !== updateSequence || commandDepth > 0) return;
      usePlayerStore.setState({ snapshot, queue, ready: true });
    })();
  })
    .then((stop) => {
      if (stopped) stop();
      else unlisten = stop;
    })
    .catch(() => undefined);

  // Hydrate once, then rely on player:state events. Focus and visibility are a
  // safety net in case an event was missed while the webview was suspended.
  void usePlayerStore.getState().refresh(true);
  const onFocus = () => {
    void usePlayerStore.getState().refresh();
  };
  window.addEventListener("focus", onFocus);
  document.addEventListener("visibilitychange", onFocus);

  return () => {
    if (!syncActive) return;
    syncActive = false;
    stopped = true;
    if (unlisten) {
      unlisten();
      unlisten = null;
    }
    window.removeEventListener("focus", onFocus);
    document.removeEventListener("visibilitychange", onFocus);
  };
}

export function resetPlayerStore(): void {
  updateSequence += 1;
  usePlayerStore.setState({ snapshot: null, queue: null, ready: false });
}
