import { useSyncExternalStore } from "react";

import { Slider } from "@/components/Slider";
import { cn } from "@/lib/utils";

import { AuditionWaveform } from "./AuditionWaveform";
import { formatAuditionTime, type SoundKind } from "./library-view";
import {
  auditionProgress,
  auditionSnapshot,
  auditionTarget,
  seekAudition,
  subscribeAudition,
} from "./sound";

export function AuditionScrubber({
  id,
  label,
  fallbackSeconds,
  kind,
  flush = false,
  className,
  waveform,
  cachedPeaks,
}: {
  id: string;
  label: string;
  fallbackSeconds: number;
  kind: SoundKind;
  flush?: boolean;
  className?: string;
  waveform?: () => Promise<{ peaks: number[] } | null | undefined>;
  cachedPeaks?: { peaks: number[] } | null;
}) {
  useSyncExternalStore(subscribeAudition, auditionSnapshot, auditionSnapshot);
  const isCurrent = auditionTarget() === id;
  const { at, duration, known } = isCurrent
    ? auditionProgress(fallbackSeconds)
    : { at: 0, duration: Math.max(0.01, fallbackSeconds), known: fallbackSeconds > 0 };
  const seek = (seconds: number) => seekAudition(id, seconds, fallbackSeconds);
  const hasSyncPeaks = Boolean(isCurrent && waveform && known && cachedPeaks?.peaks.length);
  return (
    <div
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      className={cn(
        "flex items-center gap-2 pt-0.5 pb-0.5",
        flush ? "px-0.5" : "ps-11 pe-1",
        className,
      )}
    >
      <div className="group/audition grid min-w-0 flex-1">
        {isCurrent && waveform && known && (
          <AuditionWaveform
            key={id}
            waveform={waveform}
            initialPeaks={cachedPeaks}
            at={at}
            duration={duration}
            seek={seek}
          />
        )}
        {hasSyncPeaks ? (
          <input
            type="range"
            min={0}
            max={duration}
            step={0.01}
            value={at}
            aria-label={`Seek ${label}`}
            className="sr-only"
            onChange={(e) => seek(Number(e.target.value))}
          />
        ) : (
          <Slider
            appearance="scrub"
            className="peer-[:not([hidden])]:sr-only"
            min={0}
            max={duration}
            step={0.01}
            value={at}
            disabled={!known}
            aria-label={`Seek ${label}`}
            onValueChange={(v: number | readonly number[]) => seek(typeof v === "number" ? v : v[0])}
          />
        )}
      </div>
      <span className="text-foreground/75 flex-none text-xs tabular-nums">
        {formatAuditionTime(at, duration, kind, known)}
      </span>
    </div>
  );
}
