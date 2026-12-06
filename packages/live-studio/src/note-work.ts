export interface NoteWork {
  startedAt: string;
  elapsedMs: number;
}

export function noteWorkElapsedMs(startedAt?: string, now = Date.now()): number | undefined {
  if (!startedAt) return undefined;
  const elapsed = now - Date.parse(startedAt);
  return Number.isFinite(elapsed) ? Math.max(0, elapsed) : undefined;
}

export function formatNoteWorkTime(elapsedMs: number): string {
  const totalSeconds = Math.floor(elapsedMs / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor(totalSeconds / 60) % 60;
  const seconds = String(totalSeconds % 60).padStart(2, "0");
  if (hours > 0) return `${hours}:${String(minutes).padStart(2, "0")}:${seconds}`;
  return `${minutes}:${seconds}`;
}
