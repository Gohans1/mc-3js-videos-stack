import { Pause, Play, Volume2, VolumeX } from "lucide-react";
import { memo, type PointerEvent, useEffect, useMemo, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Slider } from "@/components/ui/slider";
import { cn } from "@/lib/utils";

import {
  matchesNoteMetadata,
  matchesOverlayStatus,
  noteMatchesOverlayVideo,
  noteTimelineColor,
} from "../notes/note-filter.ts";
import { clampRatio, clock, noteState, spoken } from "./model.ts";
import { playback, PLAYBACK_RATES } from "./playback.ts";
import {
  lite,
  liteCatalogVideosOf,
  liteVideoMetaOf,
  liteVideoPathOf,
  liteVideoReadyOf,
  liteVideoReloadSeqOf,
  useLite,
} from "./store.ts";

export const ScrubBar = memo(function ScrubBar() {
  const videoReady = useLite(liteVideoReadyOf);
  const videos = useLite(liteCatalogVideosOf);
  const selectedPath = useLite(liteVideoPathOf);
  const reloadSeq = useLite(liteVideoReloadSeqOf);
  const filmDuration = useLite((s) => s.film.duration);
  const videoMeta = useLite(liteVideoMetaOf);
  const muted = useLite((s) => s.muted);
  const volume = useLite((s) => s.volume);
  const rate = useLite((s) => s.rate);
  const volumePercent = muted ? 0 : Math.round(volume * 100);
  const notes = useLite((s) => s.notes);
  const status = useLite((s) => s.noteStatus);
  const filters = useLite((s) => s.noteMetadataFilter);

  const [playing, setPlaying] = useState(false);
  const trackRef = useRef<HTMLDivElement>(null);
  const progressRef = useRef<HTMLDivElement>(null);
  const thumbRef = useRef<HTMLSpanElement>(null);
  const trackRectRef = useRef<{ left: number; width: number } | null>(null);
  const timeRef = useRef<HTMLSpanElement>(null);
  const draggingRef = useRef<{
    pointerId: number;
    path: string | null;
    reloadSeq: number;
    resume: boolean;
  } | null>(null);

  const activeItem = useMemo(
    () => videos.find((v) => v.path === selectedPath) ?? null,
    [videos, selectedPath],
  );
  const startSec = activeItem?.startSec ?? 0;
  const duration =
    videoMeta && activeItem && videoMeta.path === activeItem.path && videoMeta.duration > 0
      ? videoMeta.duration
      : filmDuration;

  const marks = useMemo(() => {
    if (duration <= 0) return [];
    return notes
      .filter(
        (n) =>
          matchesOverlayStatus(n, status) &&
          matchesNoteMetadata(n, filters) &&
          noteMatchesOverlayVideo(n, selectedPath),
      )
      .map((n) => {
        const state = noteState(n);
        return {
          id: n.id,
          localT: n.t - startSec,
          done: state === "done",
          check: state === "check",
          asking: Boolean(n.fixes?.at(-1)?.ask),
          color: noteTimelineColor(n, filters.topics),
        };
      })
      .filter((m) => m.localT >= -0.05 && m.localT <= duration + 0.05);
  }, [notes, status, filters, selectedPath, startSec, duration]);

  useEffect(() => playback.subscribePlay(setPlaying), []);
  useEffect(() => {
    const track = trackRef.current;
    trackRectRef.current = null;
    if (!track || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      trackRectRef.current = null;
    });
    ro.observe(track);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    const track = trackRef.current;
    return () => {
      const drag = draggingRef.current;
      if (!drag) return;
      draggingRef.current = null;
      track?.removeAttribute("data-dragging");
      if (track?.hasPointerCapture(drag.pointerId)) track.releasePointerCapture(drag.pointerId);
    };
  }, [selectedPath, reloadSeq]);

  useEffect(() => {
    let shown = -1;
    let lastSec = -1;
    return playback.subscribeTime((filmT, dur, clipStart) => {
      const localT = Math.max(0, filmT - clipStart);
      const effectiveDur = dur > 0 ? dur : duration;
      if (Math.abs(localT - shown) < 0.0005 && shown >= 0) return;
      shown = localT;
      const ratio = clampRatio(localT, effectiveDur);
      const track = trackRef.current;
      const progress = progressRef.current;
      const thumb = thumbRef.current;
      const timeEl = timeRef.current;
      if (progress) {
        progress.style.transform = `scaleX(${ratio})`;
      }
      if (thumb) {
        thumb.style.transform = `translate3d(${(ratio * 100).toFixed(4)}%,0,0)`;
      }
      if (track) track.setAttribute("aria-valuenow", localT.toFixed(2));
      const sec = Math.floor(localT);
      if (sec !== lastSec) {
        lastSec = sec;
        if (!draggingRef.current && track) {
          track.setAttribute("aria-valuetext", spoken(localT));
        }
        if (timeEl) timeEl.textContent = clock(localT);
      }
    });
  }, [duration]);

  const localAtPointer = (e: PointerEvent<HTMLDivElement>, refreshRect = false) => {
    let r = refreshRect ? null : trackRectRef.current;
    if (!r) {
      const rect = trackRef.current!.getBoundingClientRect();
      r = { left: rect.left, width: rect.width };
      trackRectRef.current = r;
    }
    if (r.width <= 0 || duration <= 0) return 0;
    return (Math.min(Math.max(e.clientX - r.left, 0), r.width) / r.width) * duration;
  };

  const mayScrub = (drag: NonNullable<typeof draggingRef.current>) => {
    const state = lite.store.getState();
    return drag.path === liteVideoPathOf(state) && drag.reloadSeq === liteVideoReloadSeqOf(state);
  };

  const endDrag = (event: PointerEvent<HTMLDivElement>) => {
    const drag = draggingRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    draggingRef.current = null;
    const track = trackRef.current;
    track?.removeAttribute("data-dragging");
    if (mayScrub(drag)) {
      playback.flushPendingSeek();
      const localT = Math.max(0, playback.t - playback.start);
      if (track) {
        track.setAttribute("aria-valuenow", localT.toFixed(2));
        track.setAttribute("aria-valuetext", spoken(localT));
      }
      if (timeRef.current) timeRef.current.textContent = clock(localT);
      if (drag.resume) playback.play();
    }
  };

  return (
    <div className="bg-background flex flex-none items-center gap-1.5 px-2.5 py-0.5">
      <Button
        type="button"
        variant="secondary"
        size="phone-bar"
        className="relative flex-none after:absolute after:-inset-1"
        aria-label={playing ? "Pause" : "Play"}
        title={playing ? "Pause (Space)" : "Play (Space)"}
        disabled={!videoReady}
        onClick={() => playback.togglePlay()}
      >
        {playing ? <Pause aria-hidden /> : <Play aria-hidden />}
      </Button>

      <div
        ref={trackRef}
        data-lite-playhead
        role="slider"
        tabIndex={0}
        aria-label="Playhead"
        aria-valuemin={0}
        aria-valuenow={0}
        aria-valuemax={+(duration || 0).toFixed(2)}
        className="group/scrub focus-visible:ring-ring relative h-8 min-w-0 flex-1 cursor-pointer touch-none rounded-md outline-none select-none [contain:layout_style] after:absolute after:inset-x-0 after:-inset-y-1 focus-visible:ring-2"
        onPointerDown={(e) => {
          if (e.button !== 0 || duration <= 0 || draggingRef.current) return;
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {}
          e.currentTarget.setAttribute("data-dragging", "");
          const wasPlaying = playback.isPlaying;
          draggingRef.current = {
            pointerId: e.pointerId,
            path: selectedPath,
            reloadSeq,
            resume: wasPlaying,
          };
          if (wasPlaying) playback.pause();
          playback.seekLocal(localAtPointer(e, true));
        }}
        onPointerMove={(e) => {
          const drag = draggingRef.current;
          if (!drag || drag.pointerId !== e.pointerId || !mayScrub(drag)) return;
          playback.seekLocal(localAtPointer(e), { scrub: true });
        }}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onLostPointerCapture={endDrag}
        onKeyDown={(e) => {
          const step: Record<string, number> = {
            ArrowRight: 3,
            ArrowUp: 1,
            ArrowLeft: -3,
            ArrowDown: -1,
            PageUp: 10,
            PageDown: -10,
          };
          const by = step[e.key];
          if (by) playback.seek(playback.t + by);
          else if (e.key === "Home") playback.seekLocal(0);
          else if (e.key === "End") playback.seekLocal(duration);
          else return;
          e.preventDefault();
        }}
      >
        <div className="bg-scrubber-track absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 overflow-hidden rounded-full">
          <div
            ref={progressRef}
            className="bg-primary h-full w-full origin-left [transform:scaleX(0)] will-change-transform"
          />
        </div>
        {duration > 0 &&
          marks.map((m) => (
            <span
              key={m.id}
              aria-hidden
              className={cn(
                "pointer-events-none absolute top-1/2 left-(--x) w-0.5 -translate-x-1/2 -translate-y-1/2 rounded-full",
                m.done ? "h-1.5" : "h-3",
                m.color
                  ? "bg-(--mark-color)"
                  : m.done
                    ? "bg-scrubber-tick"
                    : m.asking
                      ? "bg-ai"
                      : m.check
                        ? "bg-warn"
                        : "bg-primary",
              )}
              style={
                m.color
                  ? { "--x": `${clampRatio(m.localT, duration) * 100}%`, "--mark-color": m.color }
                  : { "--x": `${clampRatio(m.localT, duration) * 100}%` }
              }
            />
          ))}
        <span
          ref={thumbRef}
          aria-hidden
          className="pointer-events-none absolute inset-0 will-change-transform"
        >
          <span className="bg-foreground ring-scrim-soft absolute top-1/2 left-0 size-3.5 -translate-1/2 rounded-full shadow-md ring-2 transition-transform duration-150 ease-out group-data-dragging/scrub:scale-125 motion-reduce:transition-none" />
        </span>
      </div>

      <span className="text-muted-foreground flex-none text-xs tabular-nums [contain:layout_style]">
        <span
          ref={timeRef}
          className="text-foreground inline-block h-4 w-[5.5ch] text-right leading-4 [contain:strict]"
        >
          0:00
        </span>
        <span aria-hidden> / {clock(duration)}</span>
      </span>

      <DropdownMenu modal={false}>
        <DropdownMenuTrigger
          render={<Button variant={rate !== 1 ? "lit" : "quiet"} size="phone-xs" />}
          aria-label={`Playback speed ${rate}x`}
          title="Playback speed"
          className="flex-none"
        >
          <span className="font-mono tabular-nums">{rate}×</span>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" align="end" aria-label="Playback speed">
          <DropdownMenuRadioGroup
            value={String(rate)}
            onValueChange={(value) => lite.setRate(Number(value))}
          >
            {PLAYBACK_RATES.map((option) => (
              <DropdownMenuRadioItem key={option} value={String(option)}>
                {option}×
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>

      <Popover>
        <PopoverTrigger
          render={<Button variant="quiet" size="phone-bar" />}
          aria-label={muted ? "Volume, muted" : `Volume, ${volumePercent}%`}
          title="Volume controls"
          className="relative flex-none after:absolute after:-inset-1"
        >
          {muted ? <VolumeX aria-hidden /> : <Volume2 aria-hidden />}
        </PopoverTrigger>
        <PopoverContent side="top" aria-label="Volume controls" className="w-14 items-center">
          <span aria-hidden className="text-muted-foreground text-xs tabular-nums">
            {volumePercent}%
          </span>
          <Slider
            orientation="vertical"
            className="data-vertical:h-40"
            aria-label="Volume"
            appearance="accent"
            value={volumePercent}
            onValueChange={(value) => {
              if (typeof value === "number") lite.setVolume(value / 100);
            }}
          />
          <Button
            type="button"
            variant="quiet"
            size="phone-bar"
            aria-label={muted ? "Unmute" : "Mute"}
            title={muted ? "Unmute" : "Mute"}
            onClick={() => lite.setMuted(!muted)}
          >
            {muted ? <VolumeX aria-hidden /> : <Volume2 aria-hidden />}
          </Button>
        </PopoverContent>
      </Popover>
    </div>
  );
});
