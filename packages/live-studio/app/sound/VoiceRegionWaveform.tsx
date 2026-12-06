import { useEffect, useEffectEvent, useRef, useState } from "react";
import WaveSurfer from "wavesurfer.js";
import HoverPlugin from "wavesurfer.js/dist/plugins/hover.esm.js";
import MinimapPlugin from "wavesurfer.js/dist/plugins/minimap.esm.js";
import RegionsPlugin, { type Region } from "wavesurfer.js/dist/plugins/regions.esm.js";
import TimelinePlugin from "wavesurfer.js/dist/plugins/timeline.esm.js";

import { Slider } from "@/components/Slider";
import { Button } from "@/components/ui/button";

import { bindVoiceRegionSelection } from "./voice-region-gesture";
import { fitWaveformSelection } from "./voice-region-view";

const selectionId = "voice-section";
const selectionColor = "color-mix(in srgb, var(--primary) 32%, transparent)";
const cursorColor = "var(--voice-region-cursor, transparent)";
const timeLabel = (seconds: number) => `${seconds.toFixed(2)}s`;

type WaveformState = {
  duration: number;
  peaks?: number[];
} & ({ status: "loading" | "error" } | { status: "ready"; zoom: number });

function spectrumScale(wave: WaveSurfer, zoomPixelsPerSecond: number, duration: number) {
  return zoomPixelsPerSecond || wave.getWidth() / duration;
}

export function VoiceRegionWaveform({
  audioUrl,
  duration,
  peaks,
  from,
  to,
  playhead,
  livePlayhead,
  disabled,
  select,
  seek,
  audition,
}: {
  audioUrl: string;
  duration: number;
  peaks?: number[];
  from: number;
  to: number;
  playhead?: number;
  livePlayhead?: () => number | undefined;
  disabled: boolean;
  select: (range: number[]) => void;
  seek: (seconds: number) => void;
  audition: () => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const player = useRef<WaveSurfer | null>(null);
  const selected = useRef<Region | null>(null);
  const spectrum = useRef<WaveSurfer | null>(null);
  const zoomPixels = useRef(0);
  const [waveform, setWaveform] = useState<WaveformState>({ duration, peaks, status: "loading" });
  if (waveform.duration !== duration || waveform.peaks !== peaks)
    setWaveform({ duration, peaks, status: "loading" });
  const ready = waveform.status === "ready";
  const failed = waveform.status === "error";
  const zoom = waveform.status === "ready" ? waveform.zoom : 1;
  const [showSpectrogram, setShowSpectrogram] = useState(false);
  const playing = livePlayhead !== undefined;

  const selectionOptions = useEffectEvent(() => ({
    start: from,
    end: to,
    drag: !disabled,
    resize: !disabled,
  }));
  const commit = useEffectEvent((region: Region) => {
    if (disabled || (region.start === from && region.end === to)) return;
    select(fitWaveformSelection(region.start, region.end, duration));
  });
  const auditionSelection = useEffectEvent(() => {
    if (!disabled) audition();
  });
  const canSelect = useEffectEvent(() => !disabled);
  const readLivePlayhead = useEffectEvent(() => livePlayhead?.());
  const seekOriginal = useEffectEvent((seconds: number) => {
    if (!disabled) seek(seconds);
    player.current?.setTime(readLivePlayhead() ?? playhead ?? 0);
  });

  useEffect(() => {
    if (!host.current || duration <= 0) return;
    const regionPlugin = RegionsPlugin.create();
    const colors = getComputedStyle(host.current);
    const waveColor = colors.color;
    const progressColor = colors.getPropertyValue("--primary").trim() || waveColor;
    const minimap = MinimapPlugin.create({
      height: 24,
      waveColor,
      progressColor,
      cursorColor,
      overlayColor: selectionColor,
    });
    const wave = WaveSurfer.create({
      container: host.current,
      height: 94,
      barWidth: 2,
      barGap: 1,
      barRadius: 1,
      waveColor,
      progressColor,
      cursorColor,
      cursorWidth: 2,
      autoScroll: false,
      plugins: [
        regionPlugin,
        TimelinePlugin.create({ height: 22 }),
        HoverPlugin.create({ formatTimeCallback: timeLabel }),
        minimap,
      ],
    });
    player.current = wave;
    let unbindSelection: (() => void) | undefined;
    wave.on("ready", () => {
      if (player.current !== wave) return;
      const region = regionPlugin.addRegion({
        id: selectionId,
        ...selectionOptions(),
        minLength: Math.min(0.01, duration),
        color: selectionColor,
      });
      selected.current = region;
      unbindSelection = bindVoiceRegionSelection(wave, region, canSelect, commit);
      setWaveform({ duration, peaks, status: "ready", zoom: 1 });
    });
    regionPlugin.on("region-updated", commit);
    regionPlugin.on("region-double-clicked", auditionSelection);
    wave.on("interaction", seekOriginal);
    minimap.on("click", (fraction) => {
      const time = fraction * duration;
      seekOriginal(time);
      const visibleSeconds = duration * (wave.getWidth() / wave.getWrapper().clientWidth);
      wave.setScrollTime(Math.max(0, time - visibleSeconds / 2));
    });
    wave.on("scroll", (_from, _to, pixels) => spectrum.current?.setScroll(pixels));
    wave.on("resize", () => {
      const spectrumWave = spectrum.current;
      if (!spectrumWave || zoomPixels.current) return;
      spectrumWave.setOptions({ minPxPerSec: spectrumScale(wave, zoomPixels.current, duration) });
    });
    void wave.load("", [peaks?.length ? peaks : [0, 0]], duration).catch(() => {
      if (player.current === wave) setWaveform({ duration, peaks, status: "error" });
    });
    return () => {
      unbindSelection?.();
      player.current = null;
      selected.current = null;
      zoomPixels.current = 0;
      wave.destroy();
    };
  }, [duration, peaks]);

  useEffect(() => {
    selected.current?.setOptions({ start: from, end: to, drag: !disabled, resize: !disabled });
  }, [from, to, disabled]);

  useEffect(() => {
    if (ready && !playing) player.current?.setTime(playhead ?? 0);
  }, [playhead, playing, ready]);

  useEffect(() => {
    if (!playing || !ready) return;
    let frame = 0;
    let previous: number | undefined;
    const draw = () => {
      frame = requestAnimationFrame(draw);
      const wave = player.current;
      const time = readLivePlayhead();
      if (!wave || time === undefined) return;
      const scale = zoomPixels.current;
      if (previous !== undefined && scale) {
        const first = wave.getScroll() / scale;
        const last = first + wave.getWidth() / scale;
        if (previous >= first && previous <= last && (time < first || time > last)) {
          wave.setScrollTime(time);
        }
      }
      wave.setTime(time);
      previous = time;
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [playing, ready]);

  function changeZoom(factor: number, anchor?: number | "section") {
    const wave = player.current;
    if (!wave || !ready || (factor === zoom && anchor !== "section")) return;
    const width = wave.getWidth();
    const surface = wave.getWrapper().getBoundingClientRect();
    const viewportLeft = surface.left + wave.getScroll();
    zoomPixels.current = factor === 1 ? 0 : (width * factor) / duration;
    wave.zoom(zoomPixels.current);
    spectrum.current?.setOptions({
      minPxPerSec: spectrumScale(wave, zoomPixels.current, duration),
    });
    if (factor === 1) wave.setScroll(0);
    else if (anchor === "section")
      wave.setScrollTime(Math.max(0, (from + to - duration / factor) / 2));
    else {
      const pointer = anchor ?? viewportLeft + width / 2;
      const fraction = (pointer - surface.left) / surface.width;
      const zoomedWidth = wave.getWrapper().getBoundingClientRect().width;
      wave.setScroll(fraction * zoomedWidth - (pointer - viewportLeft));
    }
    spectrum.current?.setScroll(wave.getScroll());
    setWaveform((current) => (current.status === "ready" ? { ...current, zoom: factor } : current));
  }

  const wheelZoom = useEffectEvent((event: WheelEvent) => {
    if (!ready || (!event.ctrlKey && !event.metaKey) || !event.deltaY) return;
    event.preventDefault();
    changeZoom(Math.max(1, Math.min(128, zoom * (event.deltaY < 0 ? 1.25 : 0.8))), event.clientX);
  });
  useEffect(() => {
    const element = host.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => wheelZoom(event);
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, []);

  return (
    <div className="min-w-0 space-y-2" aria-label="Recording waveform">
      <div className="flex flex-wrap gap-1.5">
        <Button
          variant="ghost"
          size="sm"
          onClick={() => changeZoom(Math.min(128, zoom * 2))}
          disabled={!ready || zoom >= 128}
        >
          Zoom in
        </Button>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => changeZoom(Math.max(1, zoom / 2))}
          disabled={!ready || zoom <= 1}
        >
          Zoom out
        </Button>
        <Button
          variant="ghost"
          size="sm"
          onClick={() =>
            changeZoom(Math.min(128, Math.max(1, duration / (1.25 * (to - from)))), "section")
          }
          disabled={!ready || to <= from}
        >
          Zoom to section
        </Button>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => changeZoom(1)}
          disabled={!ready || zoom === 1}
        >
          Fit waveform
        </Button>
        <Button
          variant={showSpectrogram ? "lit" : "ghost"}
          size="sm"
          aria-pressed={showSpectrogram}
          onClick={() => setShowSpectrogram((show) => !show)}
        >
          Spectrogram
        </Button>
      </div>
      <div
        className="bg-backdrop text-muted-foreground overflow-hidden rounded-md px-1 data-[audition]:[--voice-region-cursor:var(--primary)]"
        data-voice-waveform
        data-audition={playhead === undefined ? undefined : ""}
        ref={host}
      />
      {failed && (
        <p role="alert" className="text-destructive-text text-xs">
          Waveform unavailable. Use Start and End to select the section.
        </p>
      )}
      {!failed && (
        <p className="text-muted-foreground text-xs">
          Drag to select or trim. Double-click to listen. Ctrl/⌘ + scroll zooms at the pointer.
        </p>
      )}
      {!peaks?.length && !failed && (
        <p className="text-muted-foreground text-xs">Recorded waveform peaks are unavailable.</p>
      )}
      {playhead !== undefined && (
        <div className="flex items-center gap-2">
          <span className="text-muted-foreground flex-none text-xs">Playhead</span>
          <Slider
            aria-label="Playhead in selected section"
            appearance="scrub"
            min={from}
            max={to}
            step={0.01}
            value={playhead}
            disabled={disabled}
            format={{ style: "unit", unit: "second", maximumFractionDigits: 2 }}
            onValueChange={(value) => {
              if (typeof value === "number") seek(value);
            }}
          />
        </div>
      )}
      {showSpectrogram && (
        <RecordingSpectrogram
          key={audioUrl}
          audioUrl={audioUrl}
          pixelsPerSecond={() =>
            player.current ? spectrumScale(player.current, zoomPixels.current, duration) : 0
          }
          attach={(wave) => {
            spectrum.current = wave;
            if (wave && player.current) {
              wave.setOptions({
                minPxPerSec: spectrumScale(player.current, zoomPixels.current, duration),
              });
              wave.setScroll(player.current.getScroll());
            }
          }}
        />
      )}
    </div>
  );
}

function RecordingSpectrogram({
  audioUrl,
  pixelsPerSecond,
  attach,
}: {
  audioUrl: string;
  pixelsPerSecond: () => number;
  attach: (wave: WaveSurfer | null) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const connect = useEffectEvent(attach);
  const initialScale = useEffectEvent(pixelsPerSecond);

  useEffect(() => {
    const container = host.current;
    if (!container) return;
    let active = true;
    let wave: WaveSurfer | undefined;
    void import("wavesurfer.js/dist/plugins/spectrogram.esm.js")
      .then(({ default: SpectrogramPlugin }) => {
        if (!active) return;
        const spectrogram = SpectrogramPlugin.create({
          rendering: "windowed",
          labels: true,
          height: 118,
          colorMap: "roseus",
          useWebWorker: true,
          fallbackToMainThread: false,
        });
        spectrogram.on("ready", () => active && setStatus("ready"));
        spectrogram.on("error", () => active && setStatus("error"));
        wave = WaveSurfer.create({
          container,
          height: 0,
          minPxPerSec: initialScale(),
          sampleRate: 24_000,
          interact: false,
          hideScrollbar: true,
          plugins: [spectrogram],
        });
        wave.on("scroll", (_from, _to, left) => {
          container.style.setProperty("--spectrogram-scroll", `${left}px`);
        });
        return wave.load(audioUrl).then(() => {
          if (active && wave) connect(wave);
        });
      })
      .catch(() => active && setStatus("error"));
    return () => {
      active = false;
      connect(null);
      wave?.destroy();
    };
  }, [audioUrl]);

  return (
    <div aria-label="Recording spectrogram" className="bg-backdrop overflow-hidden rounded-md">
      {status === "loading" && (
        <p role="status" className="text-muted-foreground p-2 text-xs">
          Analyzing the original audio…
        </p>
      )}
      {status === "error" && (
        <p role="alert" className="text-destructive-text p-2 text-xs">
          Could not analyze this recording.
        </p>
      )}
      <div
        className="pointer-events-none px-1 [&>div::part(spec-labels)]:left-0 [&>div::part(spec-labels)]:[transform:translateX(var(--spectrogram-scroll,0px))]"
        ref={host}
      />
    </div>
  );
}
