import { Check, Clapperboard, Download, Loader2, X } from "lucide-react";
import type { AudioBufferSource, BufferTarget, Mp4OutputFormat, Output } from "mediabunny";
import {
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useRef,
  useState,
} from "react";

import { Segmented } from "@/components/inspector";
import { NumberField } from "@/components/NumberField";
import { Tip } from "@/components/Tip";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

import { shotEnd, shotIndex } from "../core/film";
import { DURATION, SHOTS_OUT } from "../core/filmMeta";
import { S } from "../core/state";
import { say, set, useStudio } from "../core/store";
import { FPS, r3, stamp } from "../core/time";
import { seek, setPlaying } from "../playback/transport";
import { renderAudioSpan } from "../sound/mixer";
import { holdFilmCamera } from "./film-camera";
import { frameSize } from "./frame";
import { nightVision } from "./nightvision";
import { drainFrameQueue, renderExportFrame } from "./render";

type QualityPreset = "360p" | "540p";

const QUALITY_INFO: Record<QualityPreset, { label: string; long: number; bitrate: number }> = {
  "360p": { label: "360p", long: 640, bitrate: 600_000 },
  "540p": { label: "540p", long: 960, bitrate: 1_000_000 },
};

const MIN_SPAN = 0.2;

const defaultSpanForTime = (t: number, inOut: [number, number] | null): [number, number] => {
  if (inOut && inOut[1] - inOut[0] >= MIN_SPAN) return [r3(inOut[0]), r3(inOut[1])];
  const i = shotIndex(t);
  if (SHOTS_OUT[i]) {
    const a = SHOTS_OUT[i].t,
      b = shotEnd(i);
    if (b - a >= MIN_SPAN && (SHOTS_OUT.length > 1 || b - a <= 12)) return [r3(a), r3(b)];
  }
  const a = r3(Math.max(0, Math.min(DURATION - 4, t - 1))),
    b = r3(Math.min(DURATION, a + Math.min(4, DURATION)));
  return [a, Math.max(Math.min(DURATION, a + MIN_SPAN), b)];
};

const triggerDownload = (url: string, name: string) => {
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
};

function RangeBar({
  from,
  to,
  duration,
  onChange,
}: {
  from: number;
  to: number;
  duration: number;
  onChange: (nextFrom: number, nextTo: number) => void;
}) {
  const track = useRef<HTMLDivElement>(null);
  const drag = useRef<
    | { kind: "left" | "right" }
    | { kind: "move"; startX: number; origFrom: number; origTo: number }
    | null
  >(null);
  const total = Math.max(duration, MIN_SPAN);

  const timeAtPointer = (clientX: number) => {
    const r = track.current!.getBoundingClientRect();
    const frac = Math.min(1, Math.max(0, (clientX - r.left) / Math.max(r.width, 1)));
    return frac * total;
  };

  const onMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    if (d.kind === "left") {
      const next = r3(Math.max(0, Math.min(to - MIN_SPAN, timeAtPointer(e.clientX))));
      onChange(next, to);
      seek(next);
    } else if (d.kind === "right") {
      const next = r3(Math.min(total, Math.max(from + MIN_SPAN, timeAtPointer(e.clientX))));
      onChange(from, next);
      seek(next);
    } else if (d.kind === "move") {
      const r = track.current!.getBoundingClientRect();
      const dt = ((e.clientX - d.startX) / Math.max(r.width, 1)) * total;
      const len = d.origTo - d.origFrom;
      const nextFrom = r3(Math.max(0, Math.min(total - len, d.origFrom + dt)));
      onChange(nextFrom, r3(nextFrom + len));
    }
  };

  const leftPct = (from / total) * 100,
    widthPct = Math.max(2, ((to - from) / total) * 100);

  return (
    <div
      ref={track}
      aria-label="Export time range"
      className="bg-scrubber-track ring-hairline relative h-8 w-full touch-none rounded-md ring-1 select-none"
      onPointerMove={onMove}
      onPointerUp={() => {
        drag.current = null;
      }}
      onPointerCancel={() => {
        drag.current = null;
      }}
      onLostPointerCapture={() => {
        drag.current = null;
      }}
    >
      {SHOTS_OUT.map(
        (s, i) =>
          s.t > 0 && (
            <span
              key={`shot-tick-${i}`}
              aria-hidden
              style={{ "--ce-left": `${(s.t / total) * 100}%` } as CSSProperties}
              className="bg-scrubber-tick pointer-events-none absolute inset-y-1 left-(--ce-left) w-px"
            />
          ),
      )}
      <div
        role="presentation"
        style={{ "--ce-left": `${leftPct}%`, "--ce-w": `${widthPct}%` } as CSSProperties}
        className="bg-primary/25 border-primary absolute inset-y-0 left-(--ce-left) w-(--ce-w) cursor-grab rounded border-y active:cursor-grabbing"
        onPointerDown={(e) => {
          if (e.button !== 0 || (e.target as HTMLElement).dataset.handle) return;
          track.current?.setPointerCapture(e.pointerId);
          drag.current = { kind: "move", startX: e.clientX, origFrom: from, origTo: to };
        }}
      >
        <button
          type="button"
          data-handle="left"
          aria-label="Adjust export start time"
          className="bg-primary hover:bg-primary/90 focus-visible:ring-ring absolute inset-y-0 -left-1.5 w-3 cursor-ew-resize rounded-s transition-colors duration-100 outline-none focus-visible:ring-2 motion-reduce:transition-none"
          onPointerDown={(e) => {
            e.stopPropagation();
            track.current?.setPointerCapture(e.pointerId);
            drag.current = { kind: "left" };
          }}
        />
        <button
          type="button"
          data-handle="right"
          aria-label="Adjust export end time"
          className="bg-primary hover:bg-primary/90 focus-visible:ring-ring absolute inset-y-0 -right-1.5 w-3 cursor-ew-resize rounded-e transition-colors duration-100 outline-none focus-visible:ring-2 motion-reduce:transition-none"
          onPointerDown={(e) => {
            e.stopPropagation();
            track.current?.setPointerCapture(e.pointerId);
            drag.current = { kind: "right" };
          }}
        />
      </div>
    </div>
  );
}

type ExportLifecycle =
  | { status: "idle" }
  | { status: "exporting"; frame: number; total: number; abort: AbortController }
  | { status: "canceling"; abort: AbortController }
  | { status: "ready"; url: string; name: string }
  | { status: "error"; message: string };

const isExportBusy = (state: ExportLifecycle) =>
  state.status === "exporting" || state.status === "canceling";

export function ClipExport({ className }: { className?: string }) {
  useStudio((s) => s.metaRev);
  const ratio = useStudio((s) => s.ratio);
  const inOut = useStudio((s) => s.inOut);
  const [open, setOpen] = useState(false);
  const [range, setRange] = useState<[number, number]>(() => defaultSpanForTime(S.t, inOut));
  const [quality, setQuality] = useState<QualityPreset>("540p");
  const [controller] = useState(() => {
    let current: ExportLifecycle = { status: "idle" };
    return {
      get: () => current,
      set: (next: ExportLifecycle) => {
        const prev = current;
        current = next;
        if (
          prev.status === "exporting" &&
          (next.status === "canceling" ||
            (next.status === "exporting" && next.abort !== prev.abort))
        ) {
          prev.abort.abort();
        }
        if (prev.status === "ready" && (next.status !== "ready" || next.url !== prev.url)) {
          URL.revokeObjectURL(prev.url);
        }
      },
      dispose: () => {
        const prev = current;
        current = { status: "idle" };
        if (prev.status === "exporting" || prev.status === "canceling") prev.abort.abort();
        if (prev.status === "ready") URL.revokeObjectURL(prev.url);
      },
    };
  });
  const [job, setJob] = useState<ExportLifecycle>({ status: "idle" });

  const transition = (next: ExportLifecycle) => {
    controller.set(next);
    setJob(next);
  };

  useEffect(() => () => controller.dispose(), [controller]);

  const [from, to] = range;
  const preset = QUALITY_INFO[quality];
  const [rawW, rawH] = frameSize(preset.long);
  const outW = rawW & ~1,
    outH = rawH & ~1;
  const firstFrame = Math.max(0, Math.round(from * FPS)),
    lastFrame = Math.max(firstFrame, Math.round(to * FPS) - 1),
    frameCount = lastFrame - firstFrame + 1;

  const updateRange = (nextFrom: number, nextTo: number) => {
    const a = r3(Math.max(0, Math.min(DURATION - MIN_SPAN, nextFrom))),
      b = r3(Math.min(DURATION, Math.max(a + MIN_SPAN, nextTo)));
    setRange([a, b]);
    if (!isExportBusy(controller.get())) transition({ status: "idle" });
  };

  const updateQuality = (next: QualityPreset) => {
    setQuality(next);
    if (!isExportBusy(controller.get())) transition({ status: "idle" });
  };

  const handleOpenChange = (nextOpen: boolean) => {
    setOpen(nextOpen);
    const cur = controller.get();
    if (nextOpen && !isExportBusy(cur)) {
      setRange(defaultSpanForTime(S.t, inOut));
      if (cur.status === "error") transition({ status: "idle" });
    }
  };

  const renderAndDownload = async () => {
    if (isExportBusy(controller.get())) return;
    if (typeof VideoEncoder !== "function") {
      transition({ status: "error", message: "Open Studio in Chrome or Edge to export MP4 clips." });
      return;
    }
    if (!S.render || !S.el?.canvas) {
      transition({
        status: "error",
        message: "Preview is still loading. Wait for the picture to appear, then export again.",
      });
      return;
    }
    if (S.tools?.renderer?.getContext?.()?.isContextLost?.()) {
      transition({
        status: "error",
        message: "Preview WebGL context was lost. Wait for GPU recovery or reload the page, then export again.",
      });
      return;
    }

    const canvas = document.createElement("canvas");
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      transition({
        status: "error",
        message: "Unable to prepare the export canvas. Reload the page and try again.",
      });
      return;
    }

    const abort = new AbortController();
    transition({ status: "exporting", frame: 0, total: frameCount, abort });

    S.clipExporting = true;
    if (S.playing) setPlaying(false);
    const savedT = S.t;
    const release = holdFilmCamera(S.tools?.free);
    nightVision(false);

    let output: Output<Mp4OutputFormat, BufferTarget> | null = null;
    try {
      await drainFrameQueue();
      if (abort.signal.aborted) return;
      const { AudioBufferSource, BufferTarget, CanvasSource, Mp4OutputFormat, Output } =
        await import("mediabunny");
      if (abort.signal.aborted) return;
      const format = new Mp4OutputFormat({ fastStart: "in-memory" });
      output = new Output({ format, target: new BufferTarget() });
      const videoSource = new CanvasSource(canvas, {
        codec: "avc",
        bitrate: preset.bitrate,
        keyFrameInterval: 1,
      });
      output.addVideoTrack(videoSource, { frameRate: FPS });

      const spanStart = firstFrame / FPS,
        spanEnd = (lastFrame + 1) / FPS;
      const audioBuffer = await renderAudioSpan(spanStart, spanEnd, abort.signal);
      if (abort.signal.aborted) {
        await output.cancel();
        return;
      }
      let audioSource: AudioBufferSource | null = null;
      if (audioBuffer && typeof AudioEncoder !== "undefined") {
        let audioCodec: "aac" | "opus" = "aac";
        const aac = await AudioEncoder.isConfigSupported({
          codec: "mp4a.40.2",
          sampleRate: audioBuffer.sampleRate,
          numberOfChannels: audioBuffer.numberOfChannels,
          bitrate: 96_000,
        }).catch(() => ({ supported: false }));
        if (abort.signal.aborted) {
          await output.cancel();
          return;
        }
        if (!aac.supported) audioCodec = "opus";
        audioSource = new AudioBufferSource({ codec: audioCodec, bitrate: 96_000 });
        output.addAudioTrack(audioSource);
      }

      await output.start();
      if (abort.signal.aborted) {
        await output.cancel();
        return;
      }
      if (audioSource && audioBuffer) {
        await audioSource.add(audioBuffer);
        audioSource.close();
      }

      for (let f = firstFrame; f <= lastFrame; f++) {
        if (abort.signal.aborted) {
          await output.cancel();
          return;
        }
        const t = f / FPS;
        let captured = false;
        await renderExportFrame(
          t,
          () => {
            ctx.clearRect(0, 0, outW, outH);
            ctx.drawImage(S.el.canvas, 0, 0, outW, outH);
            captured = true;
          },
          abort.signal,
        );
        if (abort.signal.aborted) {
          await output.cancel();
          return;
        }
        if (!captured) throw new Error("Preview renderer became unavailable");
        await videoSource.add((f - firstFrame) / FPS, 1 / FPS);
        if (abort.signal.aborted) {
          await output.cancel();
          return;
        }
        transition({ status: "exporting", frame: f - firstFrame + 1, total: frameCount, abort });
        if ((f - firstFrame) % 2 === 1) await new Promise((r) => setTimeout(r, 0));
      }

      if (abort.signal.aborted) {
        await output.cancel();
        return;
      }

      videoSource.close();
      await output.finalize();
      if (abort.signal.aborted) return;
      const buffer = output.target.buffer;
      if (!buffer) throw new Error("MP4 buffer missing");

      const safeFilm = (S.film || "film").replace(/[^\w.-]+/g, "_") || "film";
      const fileName = `${safeFilm}-${spanStart.toFixed(1)}s-${spanEnd.toFixed(1)}s-${quality}.mp4`;
      const blob = new Blob([buffer], { type: "video/mp4" });
      const url = URL.createObjectURL(blob);
      transition({ status: "ready", url, name: fileName });
      triggerDownload(url, fileName);
      say(`Exported ${fileName} (${outW}×${outH})`);
    } catch (e) {
      if (!abort.signal.aborted) {
        const reason = e instanceof Error ? e.message.replace(/\.+$/, "") : "";
        transition({
          status: "error",
          message: reason
            ? `Unable to export MP4 clip (${reason}). Try a shorter range or lower quality.`
            : "Unable to export MP4 clip. Try a shorter range or lower quality.",
        });
      }
      await output?.cancel().catch(() => {});
    } finally {
      release?.();
      if (S.playing) setPlaying(false);
      S.t = savedT;
      S.clipExporting = false;
      S.dirty = true;
      const cur = controller.get();
      if ((cur.status === "exporting" || cur.status === "canceling") && cur.abort === abort) {
        transition({ status: "idle" });
      }
    }
  };

  const exporting = isExportBusy(job);

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <Tip label="Export a quick preview MP4 clip (360p or 540p)">
        <PopoverTrigger
          render={
            <Button
              variant="toolbar"
              size="icon-lg"
              aria-label="Export clip (MP4)"
              aria-busy={exporting}
              className={cn("pointer-coarse:size-10", className)}
            />
          }
        >
          {exporting ? <Loader2 className="motion-safe:animate-spin" /> : <Clapperboard />}
        </PopoverTrigger>
      </Tip>
      <PopoverContent
        side="top"
        align="end"
        sideOffset={8}
        className="w-[min(25rem,calc(100vw-24px))]"
      >
        <div className="flex flex-col gap-3.5 p-0.5">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <h3 className="text-heading-foreground text-sm/snug font-semibold">
                Export MP4 clip
              </h3>
              <p className="text-muted-foreground text-ui/relaxed mt-0.5 text-pretty">
                Pick a time range below to download a quick preview MP4.
              </p>
            </div>
            <Button
              variant="quiet"
              size="icon-xs"
              aria-label="Close export MP4 clip"
              onClick={() => setOpen(false)}
            >
              <X />
            </Button>
          </div>

          <div className="flex flex-col gap-2">
            <div className="flex items-baseline justify-between gap-2 tabular-nums">
              <span className="text-foreground text-sm font-medium">
                {stamp(from)} – {stamp(to)}
              </span>
              <span className="text-muted-foreground text-ui">
                {(to - from).toFixed(2)}s · {frameCount} {frameCount === 1 ? "frame" : "frames"}
              </span>
            </div>
            <RangeBar from={from} to={to} duration={DURATION} onChange={updateRange} />
            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
              <Tip label="Set export range to the shot at the playhead">
                <Button
                  variant="subtle"
                  size="md"
                  onClick={() => {
                    const i = shotIndex(S.t);
                    updateRange(SHOTS_OUT[i]?.t ?? 0, shotEnd(i));
                  }}
                >
                  This shot
                </Button>
              </Tip>
              {inOut && (
                <Tip label="Copy the timeline In–Out loop range into export">
                  <Button
                    variant="subtle"
                    size="md"
                    onClick={() => updateRange(inOut[0], inOut[1])}
                  >
                    Match In–Out
                  </Button>
                </Tip>
              )}
              <Tip label="Apply this export range to the timeline In–Out loop markers">
                <Button
                  variant="quiet"
                  size="md"
                  onClick={() => {
                    set({ inOut: [from, to] });
                    S.dirty = true;
                  }}
                >
                  Set timeline In–Out
                </Button>
              </Tip>
              <Tip label="Select the entire film from 00:00.000 to the end">
                <Button variant="quiet" size="md" onClick={() => updateRange(0, DURATION)}>
                  Whole film
                </Button>
              </Tip>
            </div>
            {SHOTS_OUT.length > 1 && (
              <div className="flex gap-1 overflow-x-auto pt-0.5 pb-1">
                {SHOTS_OUT.map((s, i) => {
                  const a = s.t,
                    b = shotEnd(i);
                  const active = Math.abs(from - a) < 0.05 && Math.abs(to - b) < 0.05;
                  return (
                    <Button
                      key={`pick-shot-${i}`}
                      variant={active ? "secondary" : "quiet"}
                      size="sm"
                      aria-pressed={active}
                      className="flex-none"
                      onClick={() => updateRange(a, b)}
                    >
                      <span className="tabular-nums">Shot {i}</span>
                    </Button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div className="flex flex-col gap-1">
              <label htmlFor="clip-export-start" className="text-label text-ui font-medium">
                Start (s)
              </label>
              <NumberField
                id="clip-export-start"
                size="comfortable"
                name="Export start (s)"
                value={from}
                min={0}
                max={Math.max(0, to - MIN_SPAN)}
                step={0.1}
                digits={2}
                onSave={(v) => {
                  if (v !== undefined) updateRange(v, to);
                }}
              />
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor="clip-export-end" className="text-label text-ui font-medium">
                End (s)
              </label>
              <NumberField
                id="clip-export-end"
                size="comfortable"
                name="Export end (s)"
                value={to}
                min={Math.min(DURATION, from + MIN_SPAN)}
                max={DURATION}
                step={0.1}
                digits={2}
                onSave={(v) => {
                  if (v !== undefined) updateRange(from, v);
                }}
              />
            </div>
          </div>

          <div className="flex items-center justify-between gap-2">
            <div className="flex flex-col gap-0.5">
              <span className="text-foreground text-sm font-medium">Quality</span>
              <span className="text-muted-foreground text-ui tabular-nums">
                {outW} × {outH} · {ratio}
              </span>
            </div>
            <Segmented
              label="Export quality"
              value={quality}
              items={[
                {
                  id: "360p",
                  title: <span className="tabular-nums">360p</span>,
                  ariaLabel: "360p",
                },
                {
                  id: "540p",
                  title: <span className="tabular-nums">540p</span>,
                  ariaLabel: "540p",
                },
              ]}
              onChange={updateQuality}
            />
          </div>

          {job.status === "exporting" && (
            <div className="flex flex-col gap-1.5">
              <div className="text-ui flex items-center justify-between tabular-nums">
                <span className="text-primary-text font-medium">
                  Exporting frame {job.frame} of {job.total}…
                </span>
                <span className="text-foreground">
                  {Math.round((job.frame / Math.max(1, job.total)) * 100)}%
                </span>
              </div>
              <div className="bg-scrubber-track h-1.5 w-full overflow-hidden rounded-full">
                <div
                  style={
                    {
                      "--ce-prog": String(job.frame / Math.max(1, job.total)),
                    } as CSSProperties
                  }
                  className="bg-primary ease-studio-out h-full w-full origin-left scale-x-(--ce-prog) transition-transform duration-75 motion-reduce:transition-none"
                />
              </div>
            </div>
          )}

          {job.status === "error" && (
            <p role="alert" className="text-destructive text-ui/relaxed">
              {job.message}
            </p>
          )}

          {job.status === "ready" && (
            <div className="bg-card border-hairline flex items-center justify-between gap-2 rounded-md border px-2.5 py-2">
              <span className="text-ok-text text-ui flex min-w-0 items-center gap-1.5 tabular-nums">
                <Check className="size-3.5 flex-none" />
                <span className="truncate">{job.name}</span>
              </span>
              <Button
                variant="secondary"
                size="sm"
                className="flex-none"
                onClick={() => triggerDownload(job.url, job.name)}
              >
                <Download data-icon="inline-start" aria-hidden />
                Download again
              </Button>
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-0.5">
            {job.status === "exporting" ? (
              <Button
                variant="remove"
                size="md"
                onClick={() => transition({ status: "canceling", abort: job.abort })}
              >
                Cancel export
              </Button>
            ) : job.status === "canceling" ? (
              <Button variant="remove" size="md" disabled>
                Canceling…
              </Button>
            ) : (
              <>
                <Button variant="quiet" size="md" onClick={() => setOpen(false)}>
                  Close
                </Button>
                <Button size="md" onClick={() => void renderAndDownload()}>
                  <Download data-icon="inline-start" aria-hidden />
                  Export MP4
                </Button>
              </>
            )}
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
