import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { onWake, S } from "./state";

const MIN_INTERVAL_MS = 120;
const SCRUB_INTERVAL_MS = 1000;

const checks = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | 0 = 0;
let last = 0;
let unsubscribes: (() => void)[] | null = null;

const flush = () => {
  if (timer) {
    clearTimeout(timer);
    timer = 0;
  }
  last = performance.now();
  for (const check of checks) check();
};

const schedule = () => {
  const interval = S.scrubbing ? SCRUB_INTERVAL_MS : MIN_INTERVAL_MS;
  const now = performance.now();
  const elapsed = now - last;
  if (elapsed >= interval) {
    flush();
  } else if (!timer) {
    timer = setTimeout(() => {
      timer = 0;
      flush();
    }, interval - elapsed);
  }
};

const onFrame = () => {
  if (S.playing || S.scrubbing) schedule();
  else flush();
};

const ensureSubscribed = () => {
  if (unsubscribes) return;
  unsubscribes = [
    onWake("time", schedule),
    onWake("render", onFrame),
    onWake("rendered", onFrame),
  ];
};

const maybeUnsubscribe = () => {
  if (checks.size > 0 || !unsubscribes) return;
  for (const off of unsubscribes) off();
  unsubscribes = null;
  if (timer) {
    clearTimeout(timer);
    timer = 0;
  }
};

export function useFrameKey(readKey: () => string | number): void {
  const [, setTick] = useState(0);
  const readRef = useRef(readKey);
  const prevRef = useRef<string | number>(0);

  useLayoutEffect(() => {
    readRef.current = readKey;
    prevRef.current = readKey();
  });

  useEffect(() => {
    const check = () => {
      const next = readRef.current();
      if (next !== prevRef.current) {
        prevRef.current = next;
        setTick((n) => n + 1);
      }
    };
    checks.add(check);
    ensureSubscribed();
    return () => {
      checks.delete(check);
      maybeUnsubscribe();
    };
  }, []);
}
