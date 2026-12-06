import { useSyncExternalStore } from "react";

import { formatNoteWorkTime, type NoteWork, noteWorkElapsedMs } from "../../src/note-work";

const listeners = new Set<() => void>();
let now = Date.now();
let tick: ReturnType<typeof setInterval> | undefined;

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (tick === undefined) {
    now = Date.now();
    tick = setInterval(() => {
      now = Date.now();
      for (const notify of listeners) notify();
    }, 1000);
  }
  return () => {
    listeners.delete(listener);
    if (!listeners.size) {
      clearInterval(tick);
      tick = undefined;
    }
  };
}

const getNow = () => now;

export function NoteFixingTimer({ startedAt }: { startedAt?: string }) {
  const now = useSyncExternalStore(subscribe, getNow, getNow);
  const elapsed = noteWorkElapsedMs(startedAt, now);
  if (elapsed === undefined) return null;
  return (
    <span
      role="timer"
      aria-label="Time fixing"
      className="text-note-fixing shrink-0 font-mono text-xs tabular-nums"
    >
      {formatNoteWorkTime(elapsed)}
    </span>
  );
}

export function NoteWorkDuration({ work }: { work?: NoteWork }) {
  if (!work || !Number.isFinite(work.elapsedMs) || work.elapsedMs < 0) return null;
  return (
    <span className="text-label ms-1 inline-flex items-center gap-1 text-xs whitespace-nowrap tabular-nums">
      Took{" "}
      <time dateTime={`PT${work.elapsedMs / 1000}S`} className="font-mono">
        {formatNoteWorkTime(work.elapsedMs)}
      </time>
    </span>
  );
}
