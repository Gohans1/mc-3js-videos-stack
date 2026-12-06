import {
  Brush,
  Columns2,
  Ellipsis,
  Maximize,
  Minimize,
  MoonStar,
  Move3d,
  Pause,
  Pencil,
  Play,
  Save,
  Undo2,
} from "lucide-react";
import {
  lazy,
  memo,
  type PointerEvent as ReactPointerEvent,
  Suspense,
  useEffect,
  useRef,
  useState,
} from "react";

import { Slider } from "@/components/Slider";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";

import { AiPresence } from "../activity/AiPresence";
import { saveView } from "../camera/cam";
import { Tip } from "../components/Tip";
import { engine } from "../core/engine";
import { shotIndex } from "../core/film";
import { DURATION, SHOTS_OUT } from "../core/filmMeta";
import type { LivePreviewMode } from "../core/prefs";
import { S, wake } from "../core/state";
import { set, setPref, useStudio } from "../core/store";
import { FPS, stamp } from "../core/time";
import { setInk } from "../notes/ink";
import { openNote, originOf, returnFromNote } from "../notes/notes";
import { useNoteTimelineMarks } from "../notes/useNoteTimelineMarks";
import { ClipExport } from "../picture/ClipExport";
import { SnapshotButtons } from "../picture/Compare";
import { comparePlaybackEnd, toggleCompareVideoMode } from "../picture/compare-video";
import { handleCompareSeekKey } from "../picture/ComparePlaybackControls";
import { PreviewControls } from "../picture/PreviewControls";
import { playbackEnd, seek, setPlaying, setVolume, togglePlay } from "../playback/transport";
import { skimSound } from "../sound/skim";
import { canFullscreen, toggleFullscreen, useFullscreen } from "./fullscreen";
import { PendingChangesBar } from "./PendingChangesBar";

const Settings = lazy(() => import("./Settings").then((m) => ({ default: m.Settings })));

const square = "pointer-coarse:size-10";

export interface ReviewScrubPoint {
  t: number;
  pct: number;
}

export const createReviewScrubController = (opts: {
  onHover: (point: ReviewScrubPoint | null) => void;
  scheduleFrame?: (cb: FrameRequestCallback) => number;
  cancelFrame?: (id: number) => void;
  onSeek?: (t: number) => void;
  onSkim?: (t: number) => void;
}) => {
  const scheduleFrame = opts.scheduleFrame ?? ((cb) => requestAnimationFrame(cb));
  const cancelFrame = opts.cancelFrame ?? ((id) => cancelAnimationFrame(id));
  const doSeek = opts.onSeek ?? seek;
  const doSkim = opts.onSkim ?? skimSound;
  let scrubbing = false;
  let ownedDrag: { resume: boolean } | null = null;
  let moveRaf = 0;
  let pendingSeek: number | null = null;
  let pendingHover: ReviewScrubPoint | null = null;

  const cancelMoveRaf = () => {
    if (moveRaf) {
      cancelFrame(moveRaf);
      moveRaf = 0;
    }
  };

  const start = (point: ReviewScrubPoint) => {
    const drag = { resume: S.playing };
    ownedDrag = drag;
    S.dragging = drag;
    S.scrubbing = true;
    scrubbing = true;
    if (S.playing) setPlaying(false);
    cancelMoveRaf();
    pendingHover = null;
    pendingSeek = null;
    opts.onHover(point);
    doSeek(point.t);
    doSkim(S.t);
  };

  const move = (point: ReviewScrubPoint) => {
    pendingHover = point;
    if (scrubbing && S.dragging === ownedDrag) pendingSeek = point.t;
    if (moveRaf) return;
    moveRaf = scheduleFrame(() => {
      moveRaf = 0;
      const nextHover = pendingHover;
      pendingHover = null;
      if (nextHover) opts.onHover(nextHover);
      const nextT = pendingSeek;
      pendingSeek = null;
      if (nextT !== null && scrubbing && S.dragging === ownedDrag) {
        doSeek(nextT);
        doSkim(S.t);
      }
    });
  };

  const leave = () => {
    if (!scrubbing) {
      cancelMoveRaf();
      pendingHover = null;
      opts.onHover(null);
    }
  };

  const finish = () => {
    if (!scrubbing) return false;
    cancelMoveRaf();
    const nextHover = pendingHover;
    pendingHover = null;
    if (nextHover) opts.onHover(nextHover);
    const pendingT = pendingSeek;
    pendingSeek = null;
    const drag = ownedDrag;
    ownedDrag = null;
    scrubbing = false;
    if (pendingT !== null && S.dragging === drag) doSeek(pendingT);
    S.scrubbing = false;
    wake("render");
    if (S.dragging !== drag) return false;
    const resume = drag?.resume ?? false;
    S.dragging = null;
    S.dirty = true;
    if (resume) setPlaying(true);
    return true;
  };

  const dispose = () => {
    cancelMoveRaf();
    pendingHover = null;
    pendingSeek = null;
    if (scrubbing) {
      const drag = ownedDrag;
      ownedDrag = null;
      scrubbing = false;
      S.scrubbing = false;
      wake("render");
      if (S.dragging === drag) {
        S.dragging = null;
        S.dirty = true;
      }
    }
  };

  return { start, move, leave, finish, dispose };
};

export const PlaybackScrubBar = memo(function PlaybackScrubBar({ compare }: { compare: boolean }) {
  const noteMarks = useNoteTimelineMarks();
  useStudio((s) => s.metaRev);
  const trackRef = useRef<HTMLDivElement>(null),
    trackRectRef = useRef<{ left: number; width: number } | null>(null),
    progressRef = useRef<HTMLDivElement>(null),
    thumbRef = useRef<HTMLSpanElement>(null),
    timeRef = useRef<HTMLSpanElement>(null),
    shotRef = useRef<HTMLSpanElement>(null);
  const [hover, setHover] = useState<ReviewScrubPoint | null>(null);
  const [scrub] = useState(() => createReviewScrubController({ onHover: setHover }));

  const total = Math.max(useStudio(playbackEnd), 0.001);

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
    let shown = -1;
    let lastSec = -1;
    let lastShot = -1;
    const sync = () => {
      const track = trackRef.current;
      if (!track || S.t === shown) return;
      shown = S.t;
      const frac = Math.min(1, Math.max(0, S.t / total));
      if (progressRef.current) progressRef.current.style.transform = `scaleX(${frac})`;
      if (thumbRef.current) thumbRef.current.style.transform = `translate3d(${(frac * 100).toFixed(4)}%,0,0)`;
      track.setAttribute("aria-valuenow", S.t.toFixed(2));
      const sec = Math.floor(S.t);
      if (sec !== lastSec) {
        lastSec = sec;
        track.setAttribute("aria-valuetext", `${stamp(S.t)} of ${stamp(total)}`);
        if (timeRef.current) timeRef.current.textContent = stamp(S.t);
      }
      if (shotRef.current) {
        const i = shotIndex(S.t);
        if (i !== lastShot) {
          lastShot = i;
          const name = S.comments[i];
          shotRef.current.textContent = name ? `Shot ${i} · ${name}` : `Shot ${i}`;
        }
      }
    };
    sync();
    return S.watch("time", sync);
  }, [total]);

  useEffect(() => () => scrub.dispose(), [scrub]);

  const timeFromPointer = (e: ReactPointerEvent<HTMLDivElement>, refreshRect = false): ReviewScrubPoint => {
    let r = refreshRect ? null : trackRectRef.current;
    if (!r) {
      const rect = trackRef.current!.getBoundingClientRect();
      r = { left: rect.left, width: rect.width };
      trackRectRef.current = r;
    }
    const pct = Math.min(Math.max((e.clientX - r.left) / Math.max(r.width, 1), 0), 1);
    return { t: pct * total, pct: pct * 100 };
  };

  const finishDrag = () => {
    if (scrub.finish()) trackRef.current?.removeAttribute("data-dragging");
  };

  const initialShot = shotIndex(S.t);
  const initialShotName = S.comments[initialShot];

  return (
    <div
      className="border-hairline-subtle flex flex-col gap-0.5 border-b px-3 pt-2 pb-1"
      aria-label={compare ? "Compare playback scrub" : "Review playback scrub"}
    >
      <div className="flex items-center justify-between gap-2 text-xs tabular-nums">
        <div className="flex min-w-0 items-center gap-2">
          <span className="font-mono whitespace-nowrap">
            <span ref={timeRef} className="text-primary-text font-semibold">
              {stamp(S.t)}
            </span>
            <span className="text-muted-foreground"> / {stamp(total)}</span>
          </span>
          <span ref={shotRef} className="text-muted-foreground truncate">
            {initialShotName ? `Shot ${initialShot} · ${initialShotName}` : `Shot ${initialShot}`}
          </span>
        </div>
        {hover && (
          <span className="bg-card text-foreground text-tag shrink-0 rounded px-1.5 py-0.5 font-mono whitespace-nowrap">
            {stamp(hover.t)} · Shot {shotIndex(hover.t)}
          </span>
        )}
      </div>
      <div
        ref={trackRef}
        role="slider"
        tabIndex={0}
        aria-label={compare ? "Compare playhead" : "Review playhead"}
        aria-valuemin={0}
        aria-valuenow={+S.t.toFixed(2)}
        aria-valuemax={+total.toFixed(2)}
        className="group/scrub focus-visible:ring-ring relative h-7 w-full cursor-pointer touch-none rounded-md outline-none select-none [contain:layout_style] focus-visible:ring-2 pointer-coarse:h-10"
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          e.currentTarget.setAttribute("data-dragging", "");
          scrub.start(timeFromPointer(e, true));
        }}
        onPointerMove={(e) => scrub.move(timeFromPointer(e))}
        onPointerLeave={() => scrub.leave()}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        onLostPointerCapture={finishDrag}
        onKeyDown={(e) => {
          if (compare && handleCompareSeekKey(e)) return;
          const step = e.shiftKey ? 1 / FPS : 1;
          const by =
            e.key === "ArrowRight" || e.key === "ArrowUp"
              ? step
              : e.key === "ArrowLeft" || e.key === "ArrowDown"
                ? -step
                : e.key === "PageUp"
                  ? 5
                  : e.key === "PageDown"
                    ? -5
                    : 0;
          if (by) seek(S.t + by);
          else if (e.key === "Home") seek(0);
          else if (e.key === "End") seek(total);
          else return;
          e.preventDefault();
          e.stopPropagation();
        }}
      >
        <div className="bg-scrubber-track absolute inset-x-0 top-1/2 h-1.5 -translate-y-1/2 overflow-hidden rounded-full">
          <div
            ref={progressRef}
            className="bg-primary h-full w-full origin-left [transform:scaleX(0)] will-change-transform"
          />
        </div>
        {SHOTS_OUT.map(
          (s, i) =>
            s.t > 0 && (
              <span
                key={`cut-${i}`}
                aria-hidden
                style={{ "--x": `${(s.t / total) * 100}%` }}
                className="bg-scrubber-tick pointer-events-none absolute top-1/2 left-(--x) h-2.5 w-px -translate-x-1/2 -translate-y-1/2"
              />
            ),
        )}
        {noteMarks.map((m) => (
          <span
            key={m.id}
            aria-hidden
            style={
              m.color
                ? { "--x": `${(m.t / total) * 100}%`, "--mark-color": m.color }
                : { "--x": `${(m.t / total) * 100}%` }
            }
            className={cn(
              "pointer-events-none absolute top-1/2 left-(--x) -translate-x-1/2 -translate-y-1/2 rounded-full",
              m.done ? "h-1.5 w-1" : "h-3.5 w-1",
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
          />
        ))}
        {hover && (
          <span
            aria-hidden
            style={{ "--x": `${hover.pct}%` }}
            className="bg-playhead pointer-events-none absolute top-1/2 left-(--x) h-4 w-px -translate-x-1/2 -translate-y-1/2"
          />
        )}
        <span
          ref={thumbRef}
          aria-hidden
          className="pointer-events-none absolute inset-0 will-change-transform"
        >
          <span className="bg-primary ring-background absolute top-1/2 left-0 size-3.5 -translate-1/2 rounded-full shadow-md ring-2 transition-transform duration-150 ease-out group-hover/scrub:scale-115 group-data-dragging/scrub:scale-125 motion-reduce:transition-none" />
        </span>
      </div>
    </div>
  );
});

export const Transport = memo(function Transport() {
  const playing = useStudio((s) => s.playing),
    ready = useStudio((s) => s.ready),
    muted = useStudio((s) => s.muted),
    volume = useStudio((s) => s.volume),
    review = useStudio((s) => s.review);
  const canReturnFromNote = useStudio((s) => s.noteReturn !== null);
  const settingsOpen = useStudio((s) => s.settingsOpen),
    free = useStudio((s) => s.free),
    ink = useStudio((s) => s.ink),
    cam = useStudio((s) => s.cam),
    night = useStudio((s) => s.nightVision),
    livePreviewMode = useStudio((s) => s.livePreviewMode),
    compareVideoMode = useStudio((s) => s.compareVideoMode),
    compareVideoReady = useStudio((s) => s.compareVideo.status === "ready"),
    compareVideoError = useStudio((s) =>
      s.compareVideo.status === "error" ? s.compareVideo.error : null,
    ),
    hasActiveCompareVideo = useStudio((s) => {
      const path = s.compareVideo.status === "none" ? null : s.compareVideo.path;
      return Boolean(path && s.compareCatalog.videos.some((v) => v.path === path));
    }),
    hasCompareVideos = useStudio((s) =>
      s.compareCatalog.videos.some((v) => v.category === "compare"),
    ),
    full = useFullscreen();
  const compareUnavailable =
    compareVideoMode && (!hasActiveCompareVideo || Boolean(compareVideoError));
  const compareExtendsTimeline = useStudio((s) => {
    if (!s.compareVideoMode) return false;
    void s.compareVideo;
    void s.compareCatalog;
    void s.metaRev;
    return comparePlaybackEnd() > DURATION + 1 / FPS;
  });
  return (
    <div className="bg-background upright:flex-none upright:rounded-none sideways:rounded-none @container col-start-1 row-start-2 flex min-w-0 flex-col overflow-hidden rounded-b-lg in-data-cli-expanded:hidden in-data-inspector-active:hidden in-data-lessons-focused:hidden in-data-review:col-start-2 in-data-wide:col-start-2">
      {(review || compareExtendsTimeline) && <PlaybackScrubBar compare={compareVideoMode} />}
      <PendingChangesBar />
      <div className="flex min-w-0 items-center gap-1.5 px-3 py-1 @max-[380px]:gap-1 @max-[380px]:px-2">
        <Button
          variant="secondary"
          size="md"
          className="min-w-19 @max-[440px]:min-w-0"
          aria-label={playing ? "Pause" : "Play"}
          disabled={
            !playing &&
            (compareVideoMode ? !compareVideoReady || Boolean(compareVideoError) : !ready)
          }
          onClick={togglePlay}
        >
          {playing ? <Pause data-icon="inline-start" /> : <Play data-icon="inline-start" />}
          <span className="@max-[440px]:hidden">{playing ? "Pause" : "Play"}</span>
        </Button>
        <Button
          size="md"
          className="upright:flex-1 sideways:flex-1"
          disabled={compareUnavailable}
          onClick={(e) => openNote(null, true, originOf(e.currentTarget), { x: 0.5, y: 0.88 })}
          aria-label="Add note"
        >
          <Pencil data-icon="inline-start" />
          <span className="upright:inline sideways:inline @max-[420px]:hidden">Note</span>
        </Button>
        {canReturnFromNote && (
          <Tip label="Back to previous frame">
            <Button
              variant="toolbar"
              size="icon"
              aria-label="Back to previous frame"
              onClick={returnFromNote}
            >
              <Undo2 aria-hidden />
            </Button>
          </Tip>
        )}
        <Tip label="Draw on the picture (G): pen, arrow, box, or a path across seconds">
          <Button
            variant="toolbar"
            size="md"
            className={cn(!ink && "@max-[330px]:hidden")}
            aria-label="Draw"
            aria-pressed={!!ink}
            disabled={compareUnavailable}
            onClick={() => setInk(ink ? null : "pen")}
          >
            <Brush data-icon="inline-start" />
            <span className="@max-[480px]:hidden">Draw</span>
          </Button>
        </Tip>
        <Tip label="Compare video: watch REF | OURS side-by-side or rendered video, click to pin, drag to draw">
          <Button
            variant="toolbar"
            size="md"
            className={cn(
              "pointer-coarse:hidden",
              !compareVideoMode && (free ? "@max-[720px]:hidden" : "@max-[460px]:hidden"),
            )}
            aria-label="Compare video"
            aria-pressed={compareVideoMode}
            onClick={toggleCompareVideoMode}
          >
            <Columns2 data-icon="inline-start" />
            <span className={cn("@max-[760px]:hidden", free && "hidden")}>Compare</span>
            {hasCompareVideos && !compareVideoMode && (
              <span aria-hidden className="bg-primary size-1.5 shrink-0 rounded-full" />
            )}
          </Button>
        </Tip>
        <Tip label="Free camera (F): left-drag to look, Shift+left-drag to orbit, middle-drag to pan, left-click to select, right-click or drag for notes, W A S D to fly, Space up, Shift down">
          <Button
            variant="toolbar"
            size="md"
            className={cn("pointer-coarse:hidden", !free && "@max-[520px]:hidden")}
            aria-label="Free camera"
            aria-pressed={free}
            onClick={() => engine.setFree(!free)}
          >
            <Move3d data-icon="inline-start" />
            <span className="@max-[820px]:hidden">Free camera</span>
          </Button>
        </Tip>
        {free && !compareVideoMode && (
          <Tip label="Night vision: light up this view and clear the fog to find your way. The film's own light stays as it is">
            <Button
              variant="toolbar"
              size="md"
              className="@max-[640px]:hidden pointer-coarse:hidden"
              aria-label="Night vision"
              aria-pressed={night}
              onClick={() => setPref("nightVision", !night)}
            >
              <MoonStar data-icon="inline-start" />
              <span className="@max-[1240px]:hidden">Night vision</span>
            </Button>
          </Tip>
        )}
        {free && cam && !compareVideoMode && (
          <Tip label="Add a camera keyframe at the playhead from this view (Shift+K)">
            <Button
              variant="toolbar"
              size="md"
              className="@max-[640px]:hidden pointer-coarse:hidden"
              aria-label="Add keyframe from view"
              onClick={() => saveView()}
            >
              <Save data-icon="inline-start" />
              <span className="@max-[1100px]:hidden">Add keyframe</span>
            </Button>
          </Tip>
        )}
        <div className="upright:hidden sideways:hidden flex min-w-0 flex-1 items-center justify-center gap-1.5 overflow-hidden px-1 @max-[560px]:justify-end">
          <AiPresence className="max-w-full" />
        </div>
        <div className="upright:ml-0 sideways:ml-0 ms-auto flex flex-none items-center gap-0.5">
          {!compareVideoMode && (
            <>
              <ClipExport className="@max-[420px]:hidden pointer-coarse:hidden" />
              <SnapshotButtons className="@max-[600px]:hidden pointer-coarse:hidden" />
              <Tip label="Live preview: Draft skips heavy GPU effects during playback for smooth FPS (full look when paused). Full keeps all effects & full resolution while playing. Final renders are always full quality.">
                <ToggleGroup
                  value={[livePreviewMode]}
                  onValueChange={(v: string[]) => {
                    if (v[0]) setPref("livePreviewMode", v[0] as LivePreviewMode);
                  }}
                  variant="segment"
                  size="sm"
                  spacing={0.5}
                  aria-label="Live preview mode"
                  data-testid="live-preview-mode-toggle"
                  className="@max-[520px]:hidden pointer-coarse:hidden"
                >
                  <ToggleGroupItem value="draft">Draft</ToggleGroupItem>
                  <ToggleGroupItem value="full">Full</ToggleGroupItem>
                </ToggleGroup>
              </Tip>
            </>
          )}
          <PreviewControls />
          {canFullscreen() && (
            <Tip label={full ? "Leave full screen (Esc)" : "Full screen preview (Ctrl+Shift+F)"}>
              <Button
                variant="toolbar"
                size="icon-lg"
                className={square}
                aria-label={full ? "Leave full screen" : "Full screen preview"}
                onClick={toggleFullscreen}
              >
                {full ? <Minimize /> : <Maximize />}
              </Button>
            </Tip>
          )}
          <div
            className="upright:hidden sideways:hidden ms-1 flex h-8 w-24 items-center @max-[1060px]:w-20 @max-[900px]:hidden pointer-coarse:hidden"
            title="Volume (Ctrl+↑ ↓)"
          >
            <Slider
              min={0}
              max={1}
              step={0.05}
              value={muted ? 0 : volume}
              onValueChange={(v: number | readonly number[]) =>
                setVolume(typeof v === "number" ? v : v[0])
              }
              aria-label="Volume"
              format={{ style: "percent" }}
            />
          </div>
        </div>
        <Popover open={settingsOpen} onOpenChange={(open) => set({ settingsOpen: open })}>
          <PopoverTrigger
            render={
              <Button
                variant="toolbar"
                size="icon-lg"
                className={square}
                title="Settings"
                aria-label="Settings"
              />
            }
          >
            <Ellipsis />
          </PopoverTrigger>
          <PopoverContent
            variant="flush"
            side="top"
            align="end"
            sideOffset={8}
            className="h-[min(720px,var(--available-height))] w-[min(400px,calc(100vw-24px))]"
          >
            {settingsOpen && (
              <Suspense fallback={null}>
                <Settings />
              </Suspense>
            )}
          </PopoverContent>
        </Popover>
      </div>
    </div>
  );
});
