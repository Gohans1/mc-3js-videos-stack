import { useEffect, useState, useSyncExternalStore } from "react";

import type { VoiceLibraryState } from "../../src/voice-library.mjs";
import { scheduleIdleBatch } from "../core/search";
import { say } from "../core/store";
import {
  createVoiceLibraryClient,
  type VoiceLibraryClientState,
} from "./voice-library-client-core";
import { warmVoiceSearchTokens } from "./voice-library-view";
import { registerVoiceNames } from "./voice-view";

export type { VoiceLibraryClientState };

const client = createVoiceLibraryClient({
  fetch: (input, init) => fetch(input, init),
  say,
  registerVoiceNames,
  scheduleIdleBatch,
  warmVoiceSearchTokens,
});

export const loadVoiceLibrary = client.loadVoiceLibrary;
export const handleVoiceLibraryEvent = client.handleVoiceLibraryEvent;
export const syncVoiceLibraryNow = client.syncVoiceLibraryNow;

export const useVoiceLibrary = (enabled = true): VoiceLibraryClientState => {
  const state = useSyncExternalStore(client.subscribe, client.getSnapshot, client.getSnapshot);
  useEffect(() => {
    if (!enabled) return;
    return client.acquireConsumer();
  }, [enabled]);
  return state;
};

export const useCachedV4VoiceCount = (enabled: boolean) => {
  const [count, setCount] = useState<number | null>(null);
  useEffect(() => {
    if (!enabled || count !== null) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch("/api/voice/library?meta=1", {
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(5_000)]),
        });
        if (!response.ok) return;
        const meta = (await response.json()) as VoiceLibraryState;
        if (!controller.signal.aborted && Number.isFinite(meta.totalEnglishV4))
          setCount(meta.totalEnglishV4);
      } catch {}
    })();
    return () => controller.abort();
  }, [enabled, count]);
  return count;
};
