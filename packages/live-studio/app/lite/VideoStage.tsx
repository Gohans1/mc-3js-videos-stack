import { AlertCircle, Columns2, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import { stored } from "../core/storage.ts";
import { resolveNoteMedia } from "../notes/note-card-meta.ts";
import {
  awaitingNoteReview,
  matchesNoteMetadata,
  matchesOverlayStatus,
  noteMatchesOverlayVideo,
} from "../notes/note-filter.ts";
import {
  type ActivePinNote,
  activeStageNotes,
  type PinLike,
  resolvePinLayout,
  StageReviewClock,
} from "../notes/pinfade.ts";
import { createNoteReviewDot, setStageNoteLabel } from "../notes/stage-review.ts";
import {
  compareStageAspect,
  compareVideoUrl,
  composeMatchesStageSpace,
  noteMatchesStageSpace,
} from "../picture/compare-video-model.ts";
import { PinnedCompose } from "./ComposeDock.tsx";
import { FrameDrawTools } from "./FrameDrawTools.tsx";
import { drawInkCanvas, type SavedInkEntry } from "./ink.ts";
import { inkSpan, noteState } from "./model.ts";
import { playback } from "./playback.ts";
import { createStagePointerHandler } from "./stage-pointer.ts";
import {
  lite,
  liteCatalogErrorOf,
  liteCatalogLoadedOf,
  liteCatalogVideosOf,
  liteComposeOf,
  liteDraftOf,
  liteInkMarksOf,
  liteInkToolOf,
  liteNoteSavingOf,
  liteVideoErrorOf,
  liteVideoMetaOf,
  liteVideoPathOf,
  liteVideoReadyOf,
  liteVideoReloadSeqOf,
  useLite,
} from "./store.ts";
import type { Mark } from "./types.ts";

type VideoQuality = "original" | "preview";

type VideoRendition =
  | { status: "original" }
  | { status: "preparing"; useOriginal: () => void }
  | { status: "switchable"; original: string; preview: string; active: VideoQuality };

type VideoRecovery = {
  path: string;
  source: string;
  reloadSeq: number;
  time: number;
  resume: boolean;
} & ({ status: "refreshing"; request: AbortController } | { status: "retried" });

const RECOVERY_PROGRESS_SECONDS = 1;
const VIDEO_QUALITY_KEY = "studio.lite.videoRendition";

export function VideoStage({ onReviewNote }: { onReviewNote: (id: string) => void }) {
  const videos = useLite(liteCatalogVideosOf);
  const videosLoaded = useLite(liteCatalogLoadedOf);
  const selectedPath = useLite(liteVideoPathOf);
  const videoMeta = useLite(liteVideoMetaOf);
  const videoReady = useLite(liteVideoReadyOf);
  const videoError = useLite(liteVideoErrorOf);
  const videoReloadSeq = useLite(liteVideoReloadSeqOf);
  const catalogError = useLite(liteCatalogErrorOf);
  const ratio = useLite((s) => s.film.ratio);
  const duration = useLite((s) => s.film.duration);
  const muted = useLite((s) => s.muted);
  const volume = useLite((s) => s.volume);
  const rate = useLite((s) => s.rate);
  const notes = useLite((s) => s.notes);
  const status = useLite((s) => s.noteStatus);
  const filters = useLite((s) => s.noteMetadataFilter);
  const showStageNotes = useLite((s) => s.showStageNotes);
  const showReviewPins = useLite((s) => s.showReviewPins);
  const compose = useLite(liteComposeOf);
  const draft = useLite(liteDraftOf);
  const drawing = useLite((s) => Boolean(liteInkToolOf(s)));
  const inkMarks = useLite(liteInkMarksOf);
  const inkRev = useLite((s) => s.inkRev);
  const [buffering, setBuffering] = useState(false);
  const [rendition, setRendition] = useState<VideoRendition>({ status: "original" });
  const preferredQuality = useRef<VideoQuality | null>(null);
  const recoveryRef = useRef<VideoRecovery | null>(null);
  const cancelRecovery = useCallback(() => {
    const previous = recoveryRef.current;
    recoveryRef.current = null;
    if (previous?.status === "refreshing") previous.request.abort();
  }, []);
  useEffect(() => cancelRecovery, [selectedPath, cancelRecovery]);
  const rememberQuality = useCallback((quality: VideoQuality) => {
    preferredQuality.current = quality;
    stored.set(VIDEO_QUALITY_KEY, quality);
  }, []);

  const activeItem = useMemo(
    () => videos.find((v) => v.path === selectedPath) ?? null,
    [videos, selectedPath],
  );
  const videoSrc = activeItem ? compareVideoUrl(activeItem) : undefined;
  const matchedMeta = activeItem && videoMeta?.path === activeItem.path ? videoMeta : null;
  const aspect = useMemo(
    () => compareStageAspect(activeItem, matchedMeta?.width ?? 0, matchedMeta?.height ?? 0, ratio),
    [activeItem, matchedMeta?.width, matchedMeta?.height, ratio],
  );

  const viewRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const pinsRef = useRef<HTMLDivElement>(null);
  const inkRef = useRef<HTMLCanvasElement>(null);
  const inkDirtyRef = useRef(false);
  const liveMarkRef = useRef<Mark | null>(null);
  const stageSizeRef = useRef({ width: 0, height: 0 });
  const pinCacheRef = useRef<{
    sig: string;
    stack?: HTMLDivElement;
    frameEls: Map<string, HTMLDivElement>;
    pinEls: Map<string, HTMLDivElement>;
  }>({ sig: "", frameEls: new Map(), pinEls: new Map() });
  const pointerHandlerRef = useRef<ReturnType<typeof createStagePointerHandler> | null>(null);
  const [reviewClock] = useState(() => new StageReviewClock());
  const reviewPath = useRef<string | undefined>(undefined);

  const overlays = useMemo(() => {
    if (!showStageNotes) return [];
    return notes.filter(
      (note) =>
        matchesOverlayStatus(note, status) &&
        matchesNoteMetadata(note, filters) &&
        noteMatchesOverlayVideo(note, activeItem?.path),
    );
  }, [showStageNotes, notes, status, filters, activeItem?.path]);

  const savedInkEntries = useMemo<SavedInkEntry[]>(() => {
    const source = activeItem
      ? {
          category: activeItem.category,
          layout: activeItem.layoutExact
            ? activeItem.layout
            : (matchedMeta?.layout ?? activeItem.layout),
        }
      : null;
    const out: SavedInkEntry[] = [];
    for (const note of overlays) {
      if (noteState(note) !== "open" || !note.marks?.length || note.freeCam) continue;
      if (!noteMatchesStageSpace(note, true, source)) continue;
      const span = inkSpan(note.marks);
      if (span) out.push({ note, span });
    }
    return out;
  }, [overlays, activeItem, matchedMeta?.layout]);

  const openNotesSorted = useMemo(() => {
    return overlays
      .filter((n) => noteState(n) === "open" || awaitingNoteReview(n))
      .map((n) => ({ n, t: n.t }))
      .sort((a, b) => a.t - b.t);
  }, [overlays]);

  const fitStage = useCallback(
    (boxWidth?: number, boxHeight?: number) => {
      const view = viewRef.current;
      const stage = stageRef.current;
      if (!view || !stage) return;
      let width = boxWidth ?? 0;
      let height = boxHeight ?? 0;
      if (width <= 0 || height <= 0) {
        const r = view.getBoundingClientRect();
        width = r.width;
        height = r.height;
      }
      if (width <= 0 || height <= 0) return;
      const [w, h] = aspect;
      const s = Math.min(width / w, height / h);
      const nextW = Math.floor(s * w);
      const nextH = Math.floor(s * h);
      if (stageSizeRef.current.width === nextW && stageSizeRef.current.height === nextH) return;
      stage.style.width = `${nextW}px`;
      stage.style.height = `${nextH}px`;
      stageSizeRef.current = { width: nextW, height: nextH };
    },
    [aspect],
  );

  const renderOverlays = useCallback(
    (now: number) => {
      const spaceMatches =
        compose?.kind === "create"
          ? composeMatchesStageSpace(compose, true, activeItem?.path ?? null)
          : false;
      const liveMark = liveMarkRef.current;
      const baseDraftMarks = spaceMatches ? inkMarks : [];
      const draftMarks = liveMark ? [...baseDraftMarks, liveMark] : baseDraftMarks;
      const ownPin: PinLike | null =
        compose?.kind === "create" && spaceMatches && compose.pin ? compose.pin : null;

      const inkCanvas = inkRef.current;
      if (inkCanvas) {
        const maybeInk = savedInkEntries.length > 0 || draftMarks.length > 0;
        if (maybeInk || inkDirtyRef.current) {
          drawInkCanvas(inkCanvas, {
            now,
            saved: savedInkEntries,
            draftMarks,
            draftLabel: draft,
            hasDraftPin: Boolean(ownPin),
            width: stageSizeRef.current.width,
            height: stageSizeRef.current.height,
          });
          inkDirtyRef.current = maybeInk;
        }
      }

      const box = pinsRef.current;
      if (!box) return;
      if (reviewPath.current !== activeItem?.path) {
        reviewPath.current = activeItem?.path;
        reviewClock.reset();
      }
      const reviewDot = (note: { id: string; text: string }, className: string) =>
        createNoteReviewDot(
          className,
          note.text,
          box,
          () => {
            const current = lite.store.getState().notes.find((row) => row.id === note.id);
            return current && resolveNoteMedia(current, lite.getUnsentNotes());
          },
          () => onReviewNote(note.id),
          { id: note.id, clock: reviewClock, now: () => playback.t },
        );
      const source = activeItem
        ? {
            category: activeItem.category,
            layout: activeItem.layoutExact
              ? activeItem.layout
              : (matchedMeta?.layout ?? activeItem.layout),
          }
        : null;
      const { pins: here, frame: frameNotes } = activeStageNotes(
        openNotesSorted,
        now,
        1,
        (n) => noteMatchesStageSpace(n, true, source),
        reviewClock,
        showReviewPins,
      );

      if (!here.length && !frameNotes.length && !ownPin) {
        if (box.childElementCount > 0) box.textContent = "";
        const cache = pinCacheRef.current;
        cache.sig = "";
        cache.stack = undefined;
        cache.frameEls.clear();
        cache.pinEls.clear();
        return;
      }

      const want: (ActivePinNote & { saved: boolean })[] = here.map((p) => ({
        ...p,
        saved: true,
      }));
      if (ownPin) {
        want.push({
          id: "__own__",
          pin: ownPin,
          text: draft.trim() || ownPin.what,
          fade: 1,
          saved: false,
        });
      }

      const bw = stageSizeRef.current.width || box.clientWidth;
      const bh = stageSizeRef.current.height || box.clientHeight;
      const frameKeys = frameNotes.map((f) => `${f.id}\x1f${f.review ? 1 : 0}\x1f${f.text}`);
      const pinKeys = want.map(
        (p) => `${p.saved ? 1 : 0}\x1f${p.id}\x1f${p.pin.x}\x1f${p.pin.y}\x1f${p.review ? 1 : 0}\x1f${p.text}`,
      );
      const sig = `${bw}x${bh}\n${frameKeys.join("\n")}\n---\n${pinKeys.join("\n")}`;
      const cache = pinCacheRef.current;

      if (sig === cache.sig) {
        frameNotes.forEach((f, idx) => {
          const el = cache.frameEls.get(frameKeys[idx]);
          const opacity = f.fade < 1 ? String(f.fade) : "";
          if (el && el.style.opacity !== opacity) el.style.opacity = opacity;
        });
        want.forEach((p, idx) => {
          const el = cache.pinEls.get(pinKeys[idx]);
          const opacity = p.fade < 1 ? String(p.fade) : "";
          if (el && el.style.opacity !== opacity) el.style.opacity = opacity;
        });
        return;
      }

      const frameEls = new Map<string, HTMLDivElement>();
      if (frameNotes.length) {
        const stack = cache.stack ?? document.createElement("div");
        if (!cache.stack) {
          stack.className = "pin-stack";
          box.append(stack);
          cache.stack = stack;
        }
        frameNotes.forEach((f, idx) => {
          const key = frameKeys[idx];
          let el = cache.frameEls.get(key);
          if (!el) {
            el = document.createElement("div");
            el.className = "pin-frame";
            const dot = f.review
              ? reviewDot(f, "pin-frame-dot note-review-frame-dot")
              : document.createElement("span");
            if (f.review) el.dataset.review = "";
            else dot.className = "pin-frame-dot";
            const span = document.createElement("span");
            setStageNoteLabel(span, f);
            el.append(dot, span);
            stack.append(el);
          }
          el.style.opacity = f.fade < 1 ? String(f.fade) : "";
          frameEls.set(key, el);
        });
      } else {
        cache.stack?.remove();
        cache.stack = undefined;
      }
      for (const [key, el] of cache.frameEls) if (!frameEls.has(key)) el.remove();

      const pinEls = new Map<string, HTMLDivElement>();
      if (want.length) {
        const items: {
          d: HTMLDivElement;
          px: number;
          py: number;
          saved: boolean;
          words: HTMLElement | null;
        }[] = [];

        want.forEach((p, idx) => {
          const key = pinKeys[idx];
          const px = Number.isFinite(p.pin.x) ? Math.max(0.02, Math.min(0.98, p.pin.x)) : 0.04;
          const py = Number.isFinite(p.pin.y) ? Math.max(0.03, Math.min(0.97, p.pin.y)) : 0.06;
          let d = cache.pinEls.get(key);
          if (!d) {
            d = document.createElement("div");
            d.className = p.saved ? "pin saved" : "pin";
            d.style.left = `${px * 100}%`;
            d.style.top = `${py * 100}%`;
            if (p.text) {
              const words = document.createElement("i");
              setStageNoteLabel(words, p);
              if (py > 0.88) words.className = "up";
              d.append(words);
            }
            if (p.review) {
              d.dataset.review = "";
              d.append(reviewDot(p, "note-review-dot"));
            }
            box.append(d);
          }
          d.style.opacity = p.fade < 1 ? String(p.fade) : "";
          pinEls.set(key, d);
          items.push({ d, px, py, saved: p.saved, words: d.querySelector("i") });
        });

        if (bw > 0 && bh > 0) {
          const layout = resolvePinLayout(
            items.map(({ px, py, saved, words }) => ({
              x: px,
              y: py,
              labelWidth: words?.offsetWidth ?? 0,
              labelHeight: words?.offsetHeight ?? 0,
              dotRadius: saved ? 8 : 11,
            })),
            bw,
            bh,
          );
          items.forEach(({ d, words }, idx) => {
            const l = layout[idx]!;
            if (!d.matches(":has(.note-review-dot:hover)"))
              d.style.translate = l.dotDx || l.dotDy ? `${l.dotDx}px ${l.dotDy}px` : "";
            if (words) {
              words.classList.remove("up");
              words.style.top = "50%";
              words.style.bottom = "auto";
              words.style.translate = `${l.labelX}px ${l.labelY}px`;
            }
          });
        }
      }

      for (const [key, el] of cache.pinEls) if (!pinEls.has(key)) el.remove();
      pinCacheRef.current = { sig, stack: cache.stack, frameEls, pinEls };
    },
    [
      savedInkEntries,
      openNotesSorted,
      showReviewPins,
      activeItem,
      matchedMeta?.layout,
      compose,
      draft,
      inkMarks,
      onReviewNote,
      reviewClock,
    ],
  );

  const renderOverlaysRef = useRef(renderOverlays);
  useEffect(() => {
    renderOverlaysRef.current = renderOverlays;
  }, [renderOverlays]);

  useLayoutEffect(() => {
    playback.attach(videoRef.current);
    return () => playback.attach(null);
  }, []);

  useEffect(() => {
    playback.setFilmDuration(duration);
  }, [duration]);

  useEffect(() => {
    if (videoRef.current) videoRef.current.volume = volume;
  }, [volume]);

  useEffect(() => {
    playback.setRate(rate);
  }, [rate]);

  useLayoutEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    playback.setClip(activeItem?.startSec ?? 0);
    setBuffering(false);
    setRendition({ status: "original" });
    if (video.hasAttribute("src")) {
      video.removeAttribute("src");
      video.load();
    }
    if (!videoSrc) return;

    const controller = new AbortController();
    const timeout = AbortSignal.timeout(60_000);
    preferredQuality.current ??= stored.get(VIDEO_QUALITY_KEY) === "original" ? "original" : "preview";
    if (preferredQuality.current === "original") {
      video.src = videoSrc;
    } else {
      setRendition({
        status: "preparing",
        useOriginal: () => {
          cancelRecovery();
          rememberQuality("original");
          setRendition({ status: "original" });
          video.src = videoSrc;
        },
      });
    }
    const query = videoSrc.slice(videoSrc.indexOf("?"));
    void fetch(`/api/compare-videos/preview${query}`, {
      signal: AbortSignal.any([controller.signal, timeout]),
    })
      .then(async (response) => {
        if (!response.ok) return null;
        const { preview, previewVersion } = await response.json();
        if (preview !== true) return null;
        const version = typeof previewVersion === "string" ? previewVersion : "1";
        return `${videoSrc}&preview=${encodeURIComponent(version)}`;
      })
      .catch(() => null)
      .then((preview) => {
        if (controller.signal.aborted) return;
        const active = preferredQuality.current === "original" ? "original" : "preview";
        if (active === "preview") video.src = preview ?? videoSrc;
        setRendition(
          preview
            ? {
                status: "switchable",
                original: videoSrc,
                preview,
                active,
              }
            : { status: "original" },
        );
      });

    return () => controller.abort();
  }, [videoSrc, activeItem?.startSec, videoReloadSeq, rememberQuality, cancelRecovery]);

  useEffect(() => {
    if (!compose) pointerHandlerRef.current?.reset();
  }, [compose, selectedPath]);

  useEffect(() => {
    fitStage();
    renderOverlaysRef.current(playback.t);
    const view = viewRef.current;
    if (!view || typeof ResizeObserver !== "function") return;
    const ro = new ResizeObserver((entries) => {
      const cr = entries[0]?.contentRect;
      fitStage(cr?.width, cr?.height);
      renderOverlaysRef.current(playback.t);
    });
    ro.observe(view);
    return () => ro.disconnect();
  }, [fitStage]);

  useEffect(() => {
    renderOverlays(playback.t);
    return playback.subscribeTime((t) => renderOverlays(t));
  }, [renderOverlays, inkRev]);

  useEffect(() => {
    const canvas = inkRef.current;
    if (!canvas) return;

    const handler = createStagePointerHandler({
      getRect: () => canvas.getBoundingClientRect(),
      getContext: () => {
        const item = lite.activeVideo();
        const state = lite.store.getState();
        if (!item || liteVideoErrorOf(state)) return null;
        return {
          category: item.category,
          layout: lite.activeLayout(),
          noteSaving: liteNoteSavingOf(state),
          isEditing: state.composeState.status === "edit",
        };
      },
      getInkTool: () => liteInkToolOf(lite.store.getState()),
      getPlaybackTime: () => playback.t,
      isPlaying: () => playback.isPlaying,
      pause: () => playback.pause(),
      ensureComposeForDraw: (wasPlaying) => {
        if (lite.store.getState().composeState.status === "closed") {
          lite.openCreateNote(null, playback.t, wasPlaying, { autoFocus: false });
        }
      },
      openPin: (pin, t, wasPlaying) => {
        lite.openCreateNote(pin, t, wasPlaying);
      },
      getMarks: () => liteInkMarksOf(lite.store.getState()),
      setMarks: (marks) => lite.setInkMarks(marks),
      getLiveMark: () => liveMarkRef.current,
      setLiveMark: (mark) => {
        liveMarkRef.current = mark;
      },
      renderOverlays: () => renderOverlaysRef.current(playback.t),
      capturePointer: (pointerId) => {
        try {
          canvas.setPointerCapture(pointerId);
        } catch {}
      },
    });
    pointerHandlerRef.current = handler;

    const onDown = (e: PointerEvent) => {
      if (handler.onDown(e)) e.preventDefault();
    };
    const onMove = (e: PointerEvent) => handler.onMove(e);
    const onUp = (e: PointerEvent) => handler.onUp(e);
    const onCancel = (e: PointerEvent) => handler.onCancel(e);
    const onBlur = () => handler.reset();

    canvas.addEventListener("pointerdown", onDown);
    canvas.addEventListener("pointermove", onMove);
    canvas.addEventListener("pointerup", onUp);
    canvas.addEventListener("pointercancel", onCancel);
    canvas.addEventListener("lostpointercapture", onCancel);
    window.addEventListener("blur", onBlur);
    return () => {
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerup", onUp);
      canvas.removeEventListener("pointercancel", onCancel);
      canvas.removeEventListener("lostpointercapture", onCancel);
      window.removeEventListener("blur", onBlur);
      handler.reset();
      if (pointerHandlerRef.current === handler) pointerHandlerRef.current = null;
    };
  }, []);

  const showEmpty = !activeItem || Boolean(videoError);
  const errorText = videoError ?? catalogError;
  const switchRendition = (next: VideoQuality) => {
    const video = videoRef.current;
    if (!video || rendition.status !== "switchable") return;
    playback.pause();
    playback.seekAfterClipChange(playback.t);
    setRendition({ ...rendition, active: next });
    setBuffering(true);
    video.src = rendition[next];
  };
  const acceptFrame = (video: HTMLVideoElement) => {
    if (
      video.error ||
      video.seeking ||
      video.videoWidth === 0 ||
      video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA
    ) {
      return;
    }
    if (!liteVideoReadyOf(lite.store.getState())) {
      lite.onVideoMetadata(
        video.videoWidth,
        video.videoHeight,
        Number.isFinite(video.duration) ? video.duration : 0,
      );
    }
    setBuffering(false);
    const recovery = recoveryRef.current;
    if (
      recovery?.status === "retried" &&
      recovery.path === selectedPath &&
      recovery.reloadSeq === videoReloadSeq &&
      recovery.resume
    ) {
      recovery.resume = false;
      if (video.currentTime < video.duration - 0.02) void video.play().catch(() => {});
    }
  };

  const handleVideoError = (video: HTMLVideoElement) => {
    if (!activeItem || !videoSrc || !video.error || !video.hasAttribute("src")) return;
    if (video.error.code === MediaError.MEDIA_ERR_ABORTED) return;

    const { path, name } = activeItem;
    const failure = () => {
      if (rendition.status === "switchable" && video.getAttribute("src") === rendition.preview) {
        switchRendition("original");
        setRendition({ status: "original" });
        return;
      }
      if (recoveryRef.current?.path === path) recoveryRef.current.resume = false;
      playback.pause();
      setBuffering(false);
      lite.onVideoError(`Could not load ${name}. Refresh to retry.`);
    };

    const time = playback.t;
    const previous = recoveryRef.current;
    if (previous?.path === path && previous.reloadSeq === videoReloadSeq) {
      if (previous.status === "refreshing") return;
      if (
        previous.source === videoSrc &&
        Math.abs(previous.time - time) < RECOVERY_PROGRESS_SECONDS
      ) {
        failure();
        return;
      }
    }

    const request = new AbortController();
    const recovery: VideoRecovery = {
      status: "refreshing",
      request,
      path,
      source: videoSrc,
      reloadSeq: videoReloadSeq,
      time,
      resume: playback.isPlaying && !video.ended,
    };
    recoveryRef.current = recovery;
    playback.pause();
    playback.seekAfterClipChange(time);
    setBuffering(true);
    void lite
      .loadVideos(undefined, { path, reloadSeq: videoReloadSeq, signal: request.signal })
      .then((catalog) => {
        if (recoveryRef.current !== recovery) return;
        const state = lite.store.getState();
        const reloadSeq = catalog ? videoReloadSeq + 1 : videoReloadSeq;
        if (liteVideoPathOf(state) !== path || state.video.reloadSeq !== reloadSeq) return;
        recoveryRef.current = {
          status: "retried",
          path,
          source: videoSrc,
          time,
          resume: recovery.resume,
          reloadSeq,
        };
        if (!catalog) failure();
      });
  };
  return (
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-black">
      <div
        ref={viewRef}
        className="group/stage @container relative flex min-h-0 w-full flex-1 items-center justify-center"
      >
        <div
          ref={stageRef}
          data-lite-stage
          className="bg-stage @container relative flex-none overflow-hidden"
        >
          <video
            ref={videoRef}
            data-video-path={activeItem?.path}
            muted={muted}
            playsInline
            preload="auto"
            crossOrigin="anonymous"
            onLoadedMetadata={(e) => {
              const video = e.currentTarget;
              if (video.videoWidth === 0) {
                lite.onVideoError(`${activeItem?.name ?? "This file"} has no video track.`);
                return;
              }
              playback.onLoadedMetadata(video);
            }}
            onLoadedData={(e) => acceptFrame(e.currentTarget)}
            onCanPlay={(e) => acceptFrame(e.currentTarget)}
            onPlay={() => playback.onPlay()}
            onPlaying={() => setBuffering(false)}
            onWaiting={(e) => {
              if (!e.currentTarget.paused) setBuffering(true);
            }}
            onPause={(e) => {
              if (e.currentTarget.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
                setBuffering(false);
              }
              playback.onPause();
            }}
            onEnded={() => {
              setBuffering(false);
              playback.onPause();
            }}
            onSeeked={(e) => {
              playback.onSeeked();
              acceptFrame(e.currentTarget);
            }}
            onError={(e) => handleVideoError(e.currentTarget)}
            className={cn(
              "pointer-events-none absolute inset-0 block size-full object-fill",
              !videoSrc && "hidden",
            )}
          />
          <div
            ref={pinsRef}
            data-lite-pins
            data-drawing={drawing || undefined}
            className="pointer-events-none absolute inset-0 z-6 overflow-hidden"
          />
          <canvas
            ref={inkRef}
            data-lite-ink
            aria-label="Video frame: tap to pin or drag to draw"
            className="absolute inset-0 z-5 block size-full cursor-crosshair touch-none"
          />
          {!showEmpty && (!videoReady || buffering) && (
            <div className="pointer-events-none absolute inset-0 z-6 grid place-items-center">
              <div className="bg-scrim-strong text-foreground flex flex-col items-center gap-2 rounded-md px-3 py-2 text-sm">
                <span role="status" data-lite-video-status>
                  {videoReady
                    ? "Buffering…"
                    : rendition.status === "preparing"
                      ? "Preparing preview…"
                      : "Loading video…"}
                </span>
                {rendition.status === "preparing" && (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    className="pointer-events-auto"
                    onClick={rendition.useOriginal}
                  >
                    Load original
                  </Button>
                )}
              </div>
            </div>
          )}
        </div>

        {!showEmpty && rendition.status === "switchable" && (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="absolute top-2 right-2 z-6"
            disabled={!!compose}
            onClick={() => {
              cancelRecovery();
              const next = rendition.active === "preview" ? "original" : "preview";
              rememberQuality(next);
              switchRendition(next);
            }}
          >
            {rendition.active === "preview" ? "Original" : "Data saver"}
          </Button>
        )}

        <FrameDrawTools />
        {compose?.pin && <PinnedCompose pin={compose.pin} viewRef={viewRef} stageRef={stageRef} />}
        {showEmpty && (
          <div
            data-lite-video-empty
            className="pointer-events-auto absolute inset-0 z-6 grid place-items-center p-3"
          >
            <div className="bg-card/95 border-hairline-strong flex w-full max-w-xs flex-col gap-2.5 rounded-xl border p-4 shadow-lg">
              <div className="flex items-start gap-2">
                {errorText ? (
                  <AlertCircle aria-hidden className="text-warn-text mt-0.5 size-4 shrink-0" />
                ) : (
                  <Columns2 aria-hidden className="text-primary-text mt-0.5 size-4 shrink-0" />
                )}
                <div className="min-w-0 flex-1">
                  <p className="text-foreground text-sm font-semibold">
                    {errorText
                      ? "Could not load video"
                      : !videosLoaded
                        ? "Loading videos…"
                        : "No rendered videos yet"}
                  </p>
                  <p className="text-muted-foreground mt-0.5 text-xs leading-relaxed">
                    {errorText
                      ? errorText
                      : !videosLoaded
                        ? "Scanning renders/reference/, renders/, and references/."
                        : "Render a compare or draft MP4, then tap refresh."}
                  </p>
                </div>
              </div>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => void lite.refreshAll()}
                className="self-start"
              >
                <RefreshCw aria-hidden data-icon="inline-start" />
                Refresh
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
