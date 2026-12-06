import { useEffectEvent, useLayoutEffect, useRef, useState } from "react";

const WAVE_HEIGHT = 28;
const BAR_WIDTH = 2;
const BAR_GAP = 1;
const BAR_STEP = BAR_WIDTH + BAR_GAP;
let cachedWaveColors: { wave: string; progress: string } | null = null;

const drawBars = (
  canvas: HTMLCanvasElement,
  peaks: readonly number[],
  widthCss: number,
  progressFraction: number,
  waveColor: string,
  progressColor: string,
) => {
  if (widthCss <= 0 || !peaks.length) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const pixelW = Math.max(1, Math.round(widthCss * dpr));
  const pixelH = Math.max(1, Math.round(WAVE_HEIGHT * dpr));
  if (canvas.width !== pixelW || canvas.height !== pixelH) {
    canvas.width = pixelW;
    canvas.height = pixelH;
  }
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, widthCss, WAVE_HEIGHT);

  let maxPeak = 0;
  for (let i = 0; i < peaks.length; i++) {
    const a = Math.abs(peaks[i]!);
    if (a > maxPeak) maxPeak = a;
  }
  const scale = maxPeak > 0 ? 1 / maxPeak : 1;
  const barCount = Math.max(1, Math.floor((widthCss + BAR_GAP) / BAR_STEP));
  const progressX = Math.max(0, Math.min(1, progressFraction)) * widthCss;
  const centerY = WAVE_HEIGHT * 0.5;
  const n = peaks.length;

  ctx.fillStyle = progressColor;
  let splitDrawn = false;
  for (let i = 0; i < barCount; i++) {
    const x = i * BAR_STEP;
    if (!splitDrawn && x >= progressX) {
      ctx.fillStyle = waveColor;
      splitDrawn = true;
    }
    const start = Math.floor((i * n) / barCount);
    const end = Math.max(start + 1, Math.floor(((i + 1) * n) / barCount));
    let amp = 0;
    for (let j = start; j < end; j++) {
      const a = Math.abs(peaks[j]!);
      if (a > amp) amp = a;
    }
    const h = Math.max(2, Math.round(Math.min(1, amp * scale) * WAVE_HEIGHT));
    const y = Math.round(centerY - h * 0.5);
    ctx.fillRect(x, y, BAR_WIDTH, h);
  }
};

export function AuditionWaveform({
  waveform,
  initialPeaks,
  at,
  duration,
  seek,
}: {
  waveform: () => Promise<{ peaks: number[] } | null | undefined>;
  initialPeaks?: { peaks: number[] } | null;
  at: number;
  duration: number;
  seek: (seconds: number) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const cursorRef = useRef<HTMLDivElement | null>(null);
  const hasSyncPeaks = Boolean(initialPeaks?.peaks.length && duration > 0);
  const cachedPeaks = useRef<number[] | null>(hasSyncPeaks ? initialPeaks!.peaks : null);
  const colorsRef = useRef<{ wave: string; progress: string }>({
    wave: "currentColor",
    progress: "currentColor",
  });
  const colorsResolvedRef = useRef(false);
  const lastPaintRef = useRef<{ width: number; progressBar: number; peaks: number[] | null }>({
    width: 0,
    progressBar: -1,
    peaks: null,
  });
  const [ready, setReady] = useState(hasSyncPeaks);
  const onSeek = useEffectEvent(seek);
  const currentDuration = useEffectEvent(() => duration);
  const loadWaveform = useEffectEvent(waveform);

  useLayoutEffect(() => {
    const container = host.current;
    if (!container) return;
    let active = true;

    const surface = document.createElement("div");
    surface.style.width = "100%";
    const shadow = surface.attachShadow({ mode: "open" });
    const wrapper = document.createElement("div");
    wrapper.setAttribute("part", "wrapper");
    wrapper.style.position = "relative";
    wrapper.style.width = "100%";
    wrapper.style.height = `${WAVE_HEIGHT}px`;
    wrapper.style.cursor = "pointer";
    wrapper.style.touchAction = "none";
    wrapper.style.userSelect = "none";
    wrapper.style.overflow = "hidden";

    const canvas = document.createElement("canvas");
    canvas.style.display = "block";
    canvas.style.width = "100%";
    canvas.style.height = `${WAVE_HEIGHT}px`;

    const cursor = document.createElement("div");
    cursor.setAttribute("part", "cursor");
    cursor.style.position = "absolute";
    cursor.style.top = "0";
    cursor.style.bottom = "0";
    cursor.style.left = "0%";
    cursor.style.width = "1px";
    cursor.style.pointerEvents = "none";

    wrapper.append(canvas, cursor);
    shadow.appendChild(wrapper);
    container.replaceChildren(surface);
    surfaceRef.current = surface;
    wrapperRef.current = wrapper;
    canvasRef.current = canvas;
    cursorRef.current = cursor;

    let dragging = false;
    const seekFromPointer = (clientX: number) => {
      const dur = currentDuration();
      if (!(dur > 0)) return;
      const rect = wrapper.getBoundingClientRect();
      if (!(rect.width > 0)) return;
      const fraction = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      onSeek(fraction * dur);
    };
    const onPointerDown = (event: PointerEvent) => {
      if (event.button !== 0 && event.pointerType === "mouse") return;
      dragging = true;
      try {
        wrapper.setPointerCapture(event.pointerId);
      } catch {}
      seekFromPointer(event.clientX);
    };
    const onPointerMove = (event: PointerEvent) => {
      if (!dragging) return;
      seekFromPointer(event.clientX);
    };
    const stopDrag = (event: PointerEvent) => {
      if (!dragging) return;
      dragging = false;
      try {
        if (wrapper.hasPointerCapture(event.pointerId)) {
          wrapper.releasePointerCapture(event.pointerId);
        }
      } catch {}
    };
    wrapper.addEventListener("pointerdown", onPointerDown);
    wrapper.addEventListener("pointermove", onPointerMove);
    wrapper.addEventListener("pointerup", stopDrag);
    wrapper.addEventListener("pointercancel", stopDrag);

    const resolveColors = () => {
      if (colorsResolvedRef.current) return;
      if (!cachedWaveColors) {
        const colors = getComputedStyle(container);
        const wave = colors.color || "currentColor";
        const progress = colors.getPropertyValue("--primary").trim() || wave;
        cachedWaveColors = { wave, progress };
      }
      colorsRef.current = cachedWaveColors;
      cursor.style.background = cachedWaveColors.progress;
      colorsResolvedRef.current = true;
    };

    const observer = new ResizeObserver(() => {
      const peaks = cachedPeaks.current;
      if (!peaks) return;
      resolveColors();
      const width = wrapper.clientWidth || container.clientWidth;
      if (width <= 0 || width === lastPaintRef.current.width) return;
      lastPaintRef.current.width = width;
      const leftPct = Number.parseFloat(cursor.style.left) || 0;
      drawBars(
        canvas,
        peaks,
        width,
        leftPct / 100,
        colorsRef.current.wave,
        colorsRef.current.progress,
      );
    });
    observer.observe(wrapper);

    if (cachedPeaks.current?.length && currentDuration() > 0) {
      resolveColors();
    } else {
      void Promise.resolve()
        .then(() => loadWaveform())
        .then((envelope) => {
          if (!active || !envelope?.peaks.length || currentDuration() <= 0) return;
          resolveColors();
          cachedPeaks.current = envelope.peaks;
          setReady(true);
        })
        .catch(() => {
          if (active) setReady(false);
        });
    }

    return () => {
      active = false;
      observer.disconnect();
      wrapper.removeEventListener("pointerdown", onPointerDown);
      wrapper.removeEventListener("pointermove", onPointerMove);
      wrapper.removeEventListener("pointerup", stopDrag);
      wrapper.removeEventListener("pointercancel", stopDrag);
      cachedPeaks.current = null;
      colorsResolvedRef.current = false;
      surfaceRef.current = null;
      wrapperRef.current = null;
      canvasRef.current = null;
      cursorRef.current = null;
      container.replaceChildren();
    };
  }, []);

  useLayoutEffect(() => {
    if (!ready) return;
    const peaks = cachedPeaks.current;
    const wrapper = wrapperRef.current;
    const canvas = canvasRef.current;
    const cursor = cursorRef.current;
    if (!peaks || !wrapper || !canvas || !cursor) return;
    if (!colorsResolvedRef.current && host.current) {
      if (!cachedWaveColors) {
        const colors = getComputedStyle(host.current);
        const wave = colors.color || "currentColor";
        const progress = colors.getPropertyValue("--primary").trim() || wave;
        cachedWaveColors = { wave, progress };
      }
      colorsRef.current = cachedWaveColors;
      cursor.style.background = cachedWaveColors.progress;
      colorsResolvedRef.current = true;
    }

    const fraction = duration > 0 ? Math.max(0, Math.min(1, at / duration)) : 0;
    cursor.style.left = `${fraction * 100}%`;

    const width = wrapper.clientWidth || host.current?.clientWidth || 0;
    if (width <= 0) return;
    const progressBar = Math.floor((fraction * width) / BAR_STEP);
    const last = lastPaintRef.current;
    if (last.width !== width || last.progressBar !== progressBar || last.peaks !== peaks) {
      last.width = width;
      last.progressBar = progressBar;
      last.peaks = peaks;
      drawBars(canvas, peaks, width, fraction, colorsRef.current.wave, colorsRef.current.progress);
    }
  }, [ready, at, duration]);

  return (
    <div
      ref={host}
      hidden={!ready}
      aria-hidden="true"
      className="peer text-muted-foreground group-has-[:focus-visible]/audition:ring-ring min-w-0 rounded-sm group-has-[:focus-visible]/audition:ring-2"
    />
  );
}
