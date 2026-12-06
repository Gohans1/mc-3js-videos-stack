import { Download, Loader2, Pause, Play } from "lucide-react";
import { type PointerEvent, useEffect, useRef } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { toast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";

import { onEvent } from "../core/events";
import { DURATION } from "../core/filmMeta";
import { S } from "../core/state";
import { get, say, set, useDialogModal, useStudio, type VideoDownloadPhase } from "../core/store";
import { useNoteTimelineMarks } from "../notes/useNoteTimelineMarks";
import { seek, setPlaying, togglePlay } from "../playback/transport";
import { skimSound } from "../sound/skim";

const clock = (t: number) => {
  const s = Math.floor(t);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};
const spoken = (t: number) => {
  const s = Math.floor(t),
    m = Math.floor(s / 60),
    r = s % 60;
  return `${m ? `${m} minute${m === 1 ? "" : "s"} ` : ""}${r} second${r === 1 ? "" : "s"}`;
};

const clampRatio = (t: number, d: number) => (d > 0 ? Math.min(Math.max(t / d, 0), 1) : 0);

function Scrub() {
  const noteMarks = useNoteTimelineMarks();
  const metaRev = useStudio((s) => s.metaRev);
  const track = useRef<HTMLDivElement>(null),
    trackRectRef = useRef<{ left: number; width: number } | null>(null),
    progress = useRef<HTMLDivElement>(null),
    thumb = useRef<HTMLSpanElement>(null),
    time = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const el = track.current;
    trackRectRef.current = null;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      trackRectRef.current = null;
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    let shown = -1;
    let lastSec = -1;
    const follow = () => {
      if (S.t === shown || !track.current || !time.current) return;
      shown = S.t;
      const ratio = clampRatio(S.t, DURATION);
      if (progress.current) progress.current.style.transform = `scaleX(${ratio})`;
      if (thumb.current) thumb.current.style.transform = `translate3d(${(ratio * 100).toFixed(4)}%,0,0)`;
      track.current.setAttribute("aria-valuenow", S.t.toFixed(2));
      const sec = Math.floor(S.t);
      if (sec !== lastSec) {
        lastSec = sec;
        track.current.setAttribute("aria-valuetext", spoken(S.t));
        time.current.textContent = clock(S.t);
      }
    };
    follow();
    return S.watch("time", follow);
  }, [metaRev]);
  const at = (e: PointerEvent, refreshRect = false) => {
    let r = refreshRect ? null : trackRectRef.current;
    if (!r) {
      const rect = track.current!.getBoundingClientRect();
      r = { left: rect.left, width: rect.width };
      trackRectRef.current = r;
    }
    return (Math.min(Math.max(e.clientX - r.left, 0), r.width) / r.width) * DURATION;
  };
  const end = () => {
    if (!S.dragging) return;
    const resume = S.dragging.resume;
    S.dragging = null;
    S.dirty = true;
    track.current?.removeAttribute("data-dragging");
    if (resume) setPlaying(true);
  };
  return (
    <>
      <div
        ref={track}
        role="slider"
        tabIndex={0}
        aria-label="Playhead"
        aria-valuemin={0}
        aria-valuenow={+S.t.toFixed(2)}
        aria-valuemax={+(DURATION || 0).toFixed(2)}
        className="group/scrub focus-visible:ring-ring relative h-8 min-w-0 flex-1 cursor-pointer touch-none rounded-md outline-none select-none after:absolute after:inset-x-0 after:-inset-y-1 focus-visible:ring-2"
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          e.currentTarget.setAttribute("data-dragging", "");
          S.dragging = { resume: S.playing };
          if (S.playing) setPlaying(false);
          seek(at(e, true));
          skimSound(S.t);
        }}
        onPointerMove={(e) => {
          if (!S.dragging) return;
          seek(at(e));
          skimSound(S.t);
        }}
        onPointerUp={end}
        onPointerCancel={end}
        onLostPointerCapture={end}
        onKeyDown={(e) => {
          const by = {
            ArrowRight: 1,
            ArrowUp: 1,
            ArrowLeft: -1,
            ArrowDown: -1,
            PageUp: 10,
            PageDown: -10,
          }[e.key];
          if (by) seek(S.t + by);
          else if (e.key === "Home") seek(0);
          else if (e.key === "End") seek(DURATION);
          else return;
          e.preventDefault();
        }}
      >
        <div className="bg-scrubber-track absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 overflow-hidden rounded-full">
          <div
            ref={progress}
            className="bg-primary h-full w-full origin-left [transform:scaleX(0)] will-change-transform"
          />
        </div>
        {DURATION > 0 &&
          noteMarks.map((m) => (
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
                  ? { "--x": `${clampRatio(m.t, DURATION) * 100}%`, "--mark-color": m.color }
                  : { "--x": `${clampRatio(m.t, DURATION) * 100}%` }
              }
            />
          ))}
        <span
          ref={thumb}
          aria-hidden
          className="pointer-events-none absolute inset-0 will-change-transform"
        >
          <span className="bg-foreground ring-scrim-soft absolute top-1/2 left-0 size-3.5 -translate-1/2 rounded-full shadow-md ring-2 transition-transform duration-150 ease-out group-data-dragging/scrub:scale-125 motion-reduce:transition-none" />
        </span>
      </div>
      <span className="text-muted-foreground flex-none text-xs tabular-nums">
        <span ref={time} className="text-foreground">
          0:00
        </span>
        <span aria-hidden> / {clock(DURATION)}</span>
      </span>
    </>
  );
}

const PREPARING_VIDEO_MSG = "Preparing 540p video…";
const VIDEO_PREP_TIMEOUT_MS = 120_000;

let videoToastId = "";

const notifyVideo = (
  message: string,
  type: "success" | "warning" | "error",
  description?: string,
) => {
  say(message);
  if (videoToastId) toast.close(videoToastId);
  videoToastId = toast.add({ title: message, description, type });
};

type VideoDownloadTimer =
  { status: "idle" } | { status: "armed"; timer: ReturnType<typeof setTimeout> };

let videoDownloadTimer: VideoDownloadTimer = { status: "idle" };
let videoCheckSeq = 0;

const transitionVideoDownload = (next: VideoDownloadPhase, extra?: { hasVideo?: boolean }) => {
  if (videoDownloadTimer.status === "armed") {
    clearTimeout(videoDownloadTimer.timer);
    videoDownloadTimer = { status: "idle" };
  }
  set({ ...extra, videoDownload: next });
  if (next === "downloading") {
    const timer = setTimeout(() => {
      if (videoDownloadTimer.status !== "armed" || videoDownloadTimer.timer !== timer) return;
      if (get().videoDownload !== "downloading") {
        videoDownloadTimer = { status: "idle" };
        return;
      }
      transitionVideoDownload("idle");
      notifyVideo("Video download timed out — check studio", "warning");
    }, VIDEO_PREP_TIMEOUT_MS);
    videoDownloadTimer = { status: "armed", timer };
  }
};

onEvent("video-ready", () => {
  if (get().videoDownload !== "downloading") return;
  transitionVideoDownload("idle");
  notifyVideo("Light video ready", "success");
});

onEvent("video-failed", () => {
  if (get().videoDownload !== "downloading") return;
  transitionVideoDownload("idle", { hasVideo: false });
  notifyVideo("No rendered video yet — run render clip", "warning");
});

const triggerVideoDownload = (filename: string) => {
  const link = document.createElement("a");
  link.href = "/api/video.mp4";
  link.download = filename;
  link.click();
};

function DownloadVideoButton() {
  const phase = useStudio((s) => s.videoDownload);
  const confirmOpen = phase === "confirming";
  useDialogModal("phoneDownload", confirmOpen);
  const filename = `${(S.film || "film").replace(/[^\w.-]+/g, "_") || "film"}-540p.mp4`;
  const busy = phase === "checking" || phase === "downloading";

  const onDownloadTap = async () => {
    if (get().videoDownload !== "idle") return;
    const seq = ++videoCheckSeq;
    transitionVideoDownload("checking");
    let nextPhase: "idle" | "confirming" = "idle";
    let nextHasVideo: boolean | undefined;
    try {
      const r = await fetch("/api/film.json", {
        cache: "no-store",
        signal: AbortSignal.timeout(5000),
      }).catch(() => null);
      if (videoCheckSeq !== seq || get().videoDownload !== "checking") return;
      if (!r?.ok) {
        notifyVideo("Couldn’t check video availability", "error");
        return;
      }
      const meta = (await r.json().catch(() => null)) as { video?: boolean } | null;
      if (videoCheckSeq !== seq || get().videoDownload !== "checking") return;
      if (!meta?.video) {
        nextHasVideo = false;
        notifyVideo("No rendered video yet — run render clip", "warning");
        return;
      }
      nextHasVideo = true;
      nextPhase = "confirming";
    } finally {
      if (videoCheckSeq === seq && get().videoDownload === "checking") {
        transitionVideoDownload(
          nextPhase,
          nextHasVideo === undefined ? undefined : { hasVideo: nextHasVideo },
        );
      }
    }
  };

  const confirmDownload = () => {
    if (get().videoDownload !== "confirming") return;
    transitionVideoDownload("downloading");
    say(PREPARING_VIDEO_MSG, 0);
    triggerVideoDownload(filename);
  };

  return (
    <>
      <Button
        variant="quiet"
        size="phone-bar"
        aria-busy={busy}
        aria-label="Download light video (540p)"
        className="relative flex-none after:absolute after:-inset-1"
        onClick={() => void onDownloadTap()}
      >
        {busy ? <Loader2 className="motion-safe:animate-spin" /> : <Download />}
      </Button>
      <Dialog
        open={confirmOpen}
        onOpenChange={(open) => {
          if (!open && get().videoDownload === "confirming") {
            transitionVideoDownload("idle");
          }
        }}
      >
        <DialogContent font="md" className="max-w-[min(22rem,calc(100%-2rem))]">
          <DialogHeader>
            <DialogTitle>Download light video?</DialogTitle>
            <DialogDescription>Save {filename} (540p MP4) to this device.</DialogDescription>
          </DialogHeader>
          <DialogFooter className="flex-row justify-end">
            <DialogClose render={<Button variant="outline" size="phone-cta" />}>Cancel</DialogClose>
            <Button size="phone-cta" onClick={confirmDownload}>
              Download
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function PhoneBar() {
  const playing = useStudio((s) => s.playing);
  const ready = useStudio((s) => s.ready);
  return (
    <div className="bg-background flex flex-none items-center gap-1.5 px-2.5 py-0.5">
      <Button
        variant="secondary"
        size="phone-bar"
        className="relative flex-none after:absolute after:-inset-1"
        aria-label={playing ? "Pause" : "Play"}
        disabled={!ready}
        onClick={togglePlay}
      >
        {playing ? <Pause /> : <Play />}
      </Button>
      <Scrub />
      <DownloadVideoButton />
    </div>
  );
}
