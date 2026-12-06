import { type CSSProperties, type ReactNode, useEffect, useState } from "react";

import type { NoteCompareSource } from "../../src/compare-video-meta";
import { stamp } from "../core/time";
import { filmToVideoTime } from "../picture/compare-video-model";

const durationRequests = new Map<string, Promise<number | undefined>>();

const validDuration = (value?: number) =>
  typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;

function probeDuration(path: string) {
  const cached = durationRequests.get(path);
  if (cached) return cached;
  const request = fetch(`/api/compare-videos/probe?path=${encodeURIComponent(path)}`)
    .then((response) => (response.ok ? response.json() : null))
    .then((meta) => validDuration(meta?.duration))
    .catch(() => undefined);
  if (durationRequests.size >= 64) {
    const oldest = durationRequests.keys().next().value;
    if (oldest !== undefined) durationRequests.delete(oldest);
  }
  durationRequests.set(path, request);
  void request.then((duration) => {
    if (duration === undefined && durationRequests.get(path) === request) durationRequests.delete(path);
  });
  return request;
}

export function NoteTimelinePosition({
  note,
  filmTime,
  filmDuration,
  videoDuration,
  children,
}: {
  note: { t: number; compareVideo?: NoteCompareSource };
  filmTime: number;
  filmDuration: number;
  videoDuration?: number;
  children: ReactNode;
}) {
  const source = note.compareVideo;
  const path = source?.path;
  const known = validDuration(source?.duration) ?? validDuration(videoDuration);
  const [probed, setProbed] = useState<{ path: string; duration: number }>();
  useEffect(() => {
    if (!path || known !== undefined) return;
    let current = true;
    void probeDuration(path).then((duration) => {
      if (current && duration !== undefined) setProbed({ path, duration });
    });
    return () => {
      current = false;
    };
  }, [path, known]);

  const duration = source
    ? (known ?? (probed?.path === path ? probed?.duration : undefined))
    : validDuration(filmDuration);
  const second = source ? filmToVideoTime(note.t, source.startSec ?? 0, duration ?? 0).t : filmTime;
  const time =
    duration !== undefined && Number.isFinite(second)
      ? Math.min(duration, Math.max(0, second))
      : undefined;
  const position = time !== undefined && duration !== undefined ? time / duration : undefined;
  const label =
    time === undefined || duration === undefined
      ? "Video duration unavailable"
      : `Video position ${stamp(time)} of ${stamp(duration)}`;

  return (
    <span className="inline-flex min-w-20 shrink-0 flex-col items-start gap-0.5">
      {children}
      <span
        data-note-timeline-position
        role="img"
        aria-label={label}
        title={label}
        className="relative block h-2.5 w-full cursor-default"
      >
        <span
          aria-hidden
          className="bg-muted-foreground/45 absolute inset-x-0 top-1/2 h-0.5 -translate-y-1/2 rounded-full"
        />
        {position !== undefined && (
          <span
            aria-hidden
            className="bg-primary-text ring-background absolute top-1/2 left-(--pos) size-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full ring-1"
            style={
              { "--pos": `clamp(3px, ${position * 100}%, calc(100% - 3px))` } as CSSProperties
            }
          />
        )}
      </span>
    </span>
  );
}
