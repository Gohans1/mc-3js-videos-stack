import { useEffect, useRef, useSyncExternalStore } from "react";

import type {
  PlaygroundTemplate,
  PlaygroundUsage,
  PlaygroundVoiceOption,
  VoicePlaygroundItem,
} from "../../src/voice-playground.mjs";
import type * as VoicePlaygroundClient from "./voice-playground-client";

type VoicePlaygroundSseHandler = (raw?: string) => void;
type VoicePlaygroundOpenHandler = (open: boolean) => void;
type VoicePlaygroundClientModule = typeof VoicePlaygroundClient;
type VoicePlaygroundState = VoicePlaygroundClient.VoicePlaygroundClientState;

export interface VoicePlaygroundSummary {
  inlineOpen: boolean;
  favoriteVoices: PlaygroundVoiceOption[];
  usage: PlaygroundUsage[];
  items: VoicePlaygroundItem[];
  templates: PlaygroundTemplate[];
  starredTakeUids: string[];
}

const EMPTY_SUMMARY: VoicePlaygroundSummary = {
  inlineOpen: false,
  favoriteVoices: [],
  usage: [],
  items: [],
  templates: [],
  starredTakeUids: [],
};

let playgroundOpen = false;
let regionOpen = false;
let summary: VoicePlaygroundSummary = EMPTY_SUMMARY;
let sseHandler: VoicePlaygroundSseHandler | null = null;
let inlineOpenHandler: VoicePlaygroundOpenHandler | null = null;
let workbenchOpenHandler: VoicePlaygroundOpenHandler | null = null;
let loadedClient: VoicePlaygroundClientModule | null = null;
let clientPromise: Promise<VoicePlaygroundClientModule> | null = null;
let latestClientState: VoicePlaygroundState | null = null;

const subs = new Set<() => void>();
const summarySubs = new Set<() => void>();
const clientSubs = new Set<() => void>();
const notify = () => {
  for (const fn of subs) fn();
};
const notifySummary = () => {
  for (const fn of summarySubs) fn();
};
const notifyClient = () => {
  for (const fn of clientSubs) fn();
};
const subscribe = (fn: () => void) => {
  subs.add(fn);
  return () => {
    subs.delete(fn);
  };
};
const subscribeSummary = (fn: () => void) => {
  summarySubs.add(fn);
  return () => {
    summarySubs.delete(fn);
  };
};
const subscribeClient = (fn: () => void) => {
  clientSubs.add(fn);
  return () => {
    clientSubs.delete(fn);
  };
};
const loadPlaygroundClient = (): Promise<VoicePlaygroundClientModule> => {
  if (loadedClient) return Promise.resolve(loadedClient);
  clientPromise ??= import("./voice-playground-client").then(
    (m) => {
      loadedClient = m;
      if (!latestClientState) {
        latestClientState = m.getPlaygroundSnapshot();
        notifyClient();
      }
      return m;
    },
    (err: unknown) => {
      clientPromise = null;
      throw err;
    },
  );
  return clientPromise;
};
const runClientAction = (fn: (m: VoicePlaygroundClientModule) => void): void => {
  if (loadedClient) {
    fn(loadedClient);
    return;
  }
  void loadPlaygroundClient().then(fn);
};
const getPlaygroundOpen = () => playgroundOpen;
const getRegionOpen = () => regionOpen;
const getSummary = () => summary;
const getInlineOpen = () => summary.inlineOpen;
const getServerClosed = () => false;
const getServerSummary = () => EMPTY_SUMMARY;

export const useVoicePlaygroundOpen = (): boolean =>
  useSyncExternalStore(subscribe, getPlaygroundOpen, getServerClosed);

export const useVoiceRegionOpen = (): boolean =>
  useSyncExternalStore(subscribe, getRegionOpen, getServerClosed);

export const useVoicePlaygroundInlineOpen = (): boolean =>
  useSyncExternalStore(subscribeSummary, getInlineOpen, getServerClosed);

export const useVoicePlaygroundSummary = (): VoicePlaygroundSummary =>
  useSyncExternalStore(subscribeSummary, getSummary, getServerSummary);

export const useVoicePlaygroundLazySelector = <T>(
  selector: (s: VoicePlaygroundState) => T,
  fallback: T,
  enabled = false,
): T => {
  const cacheRef = useRef<{
    hasValue: boolean;
    state: VoicePlaygroundState | null;
    selector: (s: VoicePlaygroundState) => T;
    value: T;
  } | null>(null);
  useEffect(() => {
    if (!enabled) return;
    void loadPlaygroundClient().then((m) => {
      const snap = m.getPlaygroundSnapshot();
      if (!m.isPlaygroundLoaded(snap) && snap.loadState.status !== "loading") {
        void m.loadPlaygroundAll();
      }
    });
  }, [enabled]);
  return useSyncExternalStore(
    subscribeClient,
    () => {
      const current = latestClientState;
      if (!current) return fallback;
      const cached = cacheRef.current;
      if (cached && cached.hasValue && cached.state === current && cached.selector === selector) {
        return cached.value;
      }
      const nextVal = selector(current);
      if (cached && cached.hasValue && Object.is(nextVal, cached.value)) {
        cacheRef.current = {
          hasValue: true,
          state: current,
          selector,
          value: cached.value,
        };
        return cached.value;
      }
      cacheRef.current = {
        hasValue: true,
        state: current,
        selector,
        value: nextVal,
      };
      return nextVal;
    },
    () => (latestClientState ? selector(latestClientState) : fallback),
  );
};

export const setVoicePlaygroundOpenState = (open: boolean): void => {
  if (playgroundOpen === open) return;
  playgroundOpen = open;
  notify();
};

export const setVoiceRegionOpenState = (open: boolean): void => {
  if (regionOpen === open) return;
  regionOpen = open;
  notify();
};

export const syncVoicePlaygroundSummary = (next: VoicePlaygroundSummary): void => {
  if ("loadState" in next) {
    const clientState = next as VoicePlaygroundState;
    if (latestClientState !== clientState) {
      latestClientState = clientState;
      notifyClient();
    }
  }
  if (
    summary.inlineOpen === next.inlineOpen &&
    summary.favoriteVoices === next.favoriteVoices &&
    summary.usage === next.usage &&
    summary.items === next.items &&
    summary.templates === next.templates &&
    summary.starredTakeUids === next.starredTakeUids
  ) {
    return;
  }
  summary = {
    inlineOpen: next.inlineOpen,
    favoriteVoices: next.favoriteVoices,
    usage: next.usage,
    items: next.items,
    templates: next.templates,
    starredTakeUids: next.starredTakeUids,
  };
  notifySummary();
};

export const registerVoicePlaygroundOpenHandlers = (
  inlineFn: VoicePlaygroundOpenHandler,
  workbenchFn: VoicePlaygroundOpenHandler,
): void => {
  inlineOpenHandler = inlineFn;
  workbenchOpenHandler = workbenchFn;
};

export const setVoicePlaygroundInlineOpen = (open: boolean): void => {
  if (inlineOpenHandler) {
    inlineOpenHandler(open);
    return;
  }
  if (summary.inlineOpen !== open) {
    summary = { ...summary, inlineOpen: open };
    notifySummary();
  }
  runClientAction((m) => {
    m.setPlaygroundInlineOpen(summary.inlineOpen);
  });
};

export const setVoicePlaygroundWorkbenchOpen = (open: boolean): void => {
  if (workbenchOpenHandler) {
    workbenchOpenHandler(open);
    return;
  }
  if (open) setVoicePlaygroundOpenState(true);
  runClientAction((m) => {
    m.setPlaygroundWorkbenchOpen(open);
  });
};

export const openPlaygroundCastingVoice = (
  ...args: Parameters<VoicePlaygroundClientModule["openCastingVoice"]>
): void => {
  setVoicePlaygroundOpenState(true);
  runClientAction((m) => {
    m.openCastingVoice(...args);
  });
};

export const openPlaygroundFilmTakeRemix = async (
  ...args: Parameters<VoicePlaygroundClientModule["openFilmTakeRemix"]>
): Promise<void> => {
  setVoicePlaygroundOpenState(true);
  const m = await loadPlaygroundClient();
  await m.openFilmTakeRemix(...args);
};

export const openPlaygroundFilmRecordingEditor = (
  ...args: Parameters<VoicePlaygroundClientModule["openFilmRecordingEditor"]>
): void => {
  setVoiceRegionOpenState(true);
  runClientAction((m) => {
    m.openFilmRecordingEditor(...args);
  });
};

export const openVoicePlaygroundWithPreset = (
  ...args: Parameters<VoicePlaygroundClientModule["openVoicePlaygroundWith"]>
): void => {
  if (args[0]?.openWorkbench !== false) setVoicePlaygroundOpenState(true);
  runClientAction((m) => {
    m.openVoicePlaygroundWith(...args);
  });
};

export const selectVoicePlaygroundUid = (
  ...args: Parameters<VoicePlaygroundClientModule["selectPlaygroundUid"]>
): void => {
  runClientAction((m) => {
    m.selectPlaygroundUid(...args);
  });
};

export const setVoicePlaygroundSubTab = (
  ...args: Parameters<VoicePlaygroundClientModule["setPlaygroundSubTab"]>
): void => {
  runClientAction((m) => {
    m.setPlaygroundSubTab(...args);
  });
};

export const patchVoicePlaygroundItem = async (
  ...args: Parameters<VoicePlaygroundClientModule["patchPlaygroundItem"]>
): ReturnType<VoicePlaygroundClientModule["patchPlaygroundItem"]> => {
  const m = await loadPlaygroundClient();
  return m.patchPlaygroundItem(...args);
};

export const toggleVoicePlaygroundFavorite = async (
  ...args: Parameters<VoicePlaygroundClientModule["togglePlaygroundVoiceFavorite"]>
): ReturnType<VoicePlaygroundClientModule["togglePlaygroundVoiceFavorite"]> => {
  const m = await loadPlaygroundClient();
  return m.togglePlaygroundVoiceFavorite(...args);
};

export const importVoicePlaygroundRemoteHistoryTask = async (
  ...args: Parameters<VoicePlaygroundClientModule["importRemoteHistoryTask"]>
): ReturnType<VoicePlaygroundClientModule["importRemoteHistoryTask"]> => {
  const m = await loadPlaygroundClient();
  return m.importRemoteHistoryTask(...args);
};

export const loadVoicePlaygroundRecordingWaveform = async (
  ...args: Parameters<VoicePlaygroundClientModule["loadRecordingWaveform"]>
): ReturnType<VoicePlaygroundClientModule["loadRecordingWaveform"]> => {
  const m = await loadPlaygroundClient();
  return m.loadRecordingWaveform(...args);
};

export const registerVoicePlaygroundSseHandler = (fn: VoicePlaygroundSseHandler): void => {
  sseHandler = fn;
};

export const dispatchVoicePlaygroundSse = (raw?: string): void => {
  if (sseHandler) {
    sseHandler(raw);
    return;
  }
  if (!raw) return;
  runClientAction((m) => {
    m.handleVoicePlaygroundEvent(raw);
  });
};
