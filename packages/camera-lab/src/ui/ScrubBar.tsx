import { Button } from "@ui-sdk/react/button";
import {
  Slider,
  SliderControl,
  SliderIndicator,
  SliderThumb,
  SliderTrack,
  createSliderController,
} from "@ui-sdk/react/slider";
import { Pause, Play } from "lucide-react";
import { memo, useEffect, useMemo, useRef, useState } from "react";

import { sampleVelocityCurve } from "../presets";
import type { ActiveDomainId, CameraLabEngineApi, ResolvedParams, ShotPreset } from "../types";

const RATES = [0.25, 0.5, 1, 2] as const;

interface ScrubBarProps {
  domain: ActiveDomainId;
  engine: CameraLabEngineApi | null;
  preset: ShotPreset;
  params: ResolvedParams;
  durationSec: number;
  playing: boolean;
  playbackRate: number;
  hasAssetAnimation?: boolean;
  onTogglePlay: () => void;
  onCycleRate: (nextRate: number) => void;
}

export const ScrubBar = memo(function ScrubBar({
  domain,
  engine,
  preset,
  params,
  durationSec,
  playing,
  playbackRate,
  hasAssetAnimation = false,
  onTogglePlay,
  onCycleRate,
}: ScrubBarProps) {
  const [slider] = useState(() => createSliderController<number>());
  const dotWrapRef = useRef<HTMLSpanElement>(null);
  const timeRef = useRef<HTMLSpanElement>(null);
  const wasPlayingRef = useRef(false);
  const lastTimeTextRef = useRef<string>("");
  const lastDotTransformRef = useRef<string>("");
  const lastSliderSyncMsRef = useRef<number>(0);
  const lastSliderValRef = useRef<number>(-1);

  const showCurve =
    domain === "camera" && (preset.showSpeedCurve || preset.category === "motion");
  const effectiveDuration = Math.max(0.1, durationSec);

  const curve = useMemo(
    () => (showCurve ? sampleVelocityCurve(preset, params, 48) : []),
    [preset, params, showCurve],
  );

  const sparkline = useMemo(() => {
    if (!showCurve || curve.length === 0) return null;
    const pts = curve.map((sample, i) => {
      const x = (i / Math.max(1, curve.length - 1)) * 100;
      const y = 20 - Math.min(1, Math.max(0, sample.speedNorm)) * 16;
      return { x, y };
    });
    const d = pts
      .map((p, idx) => `${idx === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`)
      .join(" ");
    return { d, pts };
  }, [curve, showCurve]);

  useEffect(() => {
    if (!engine || domain === "assets") return;
    lastTimeTextRef.current = "";
    lastDotTransformRef.current = "";
    lastSliderSyncMsRef.current = 0;

    const applyFrame = (t01: number, dur: number, isPlaying: boolean) => {
      const clamped = Math.min(1, Math.max(0, t01));
      const targetVal = Math.round(clamped * 1000);
      const now = performance.now();
      const elapsed = now - lastSliderSyncMsRef.current;
      const delta = Math.abs(targetVal - lastSliderValRef.current);
      if (
        targetVal !== slider.getValue() &&
        (!isPlaying || elapsed >= 33 || delta >= 12)
      ) {
        lastSliderSyncMsRef.current = now;
        lastSliderValRef.current = targetVal;
        slider.setValue(targetVal, { reason: "imperative" });
      }
      if (dotWrapRef.current && sparkline) {
        const idx = Math.min(
          sparkline.pts.length - 1,
          Math.round(clamped * (sparkline.pts.length - 1)),
        );
        const pt = sparkline.pts[idx]!;
        const yPct = (pt.y / 22) * 100;
        const nextTransform = `translate3d(${pt.x.toFixed(2)}%, ${yPct.toFixed(2)}%, 0)`;
        if (lastDotTransformRef.current !== nextTransform) {
          lastDotTransformRef.current = nextTransform;
          dotWrapRef.current.style.transform = nextTransform;
        }
      }
      if (timeRef.current) {
        const safeDur = Math.max(0.1, dur);
        const nextText = `${(clamped * safeDur).toFixed(2)}s / ${safeDur.toFixed(1)}s`;
        if (lastTimeTextRef.current !== nextText) {
          lastTimeTextRef.current = nextText;
          timeRef.current.textContent = nextText;
        }
      }
    };

    const tel = engine.getTelemetry();
    applyFrame(tel.t, tel.durationSec, tel.playing);
    return engine.subscribeFrame((next) => {
      if (next.domain !== "assets") {
        applyFrame(next.t, next.durationSec, next.playing);
      }
    });
  }, [domain, engine, slider, sparkline]);

  if (domain === "assets" && !hasAssetAnimation) {
    return null;
  }

  const nextRate =
    RATES[(RATES.indexOf(playbackRate as (typeof RATES)[number]) + 1) % RATES.length] ?? 1;

  if (domain === "assets") {
    return (
      <div className="contain-lp flex h-11 shrink-0 items-center justify-between gap-3 border-t border-[var(--border-subtle)] bg-[var(--bg-chrome)] px-3.5">
        <div className="flex items-center gap-2">
          <Button
            aria-label="Play or Pause"
            onClick={onTogglePlay}
            className="ui-press ui-hover relative grid h-8 w-8 shrink-0 place-items-center rounded-[var(--radius-mid)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)]"
          >
            <Play
              aria-hidden="true"
              className={[
                "icon-swap-item absolute h-3.5 w-3.5 translate-x-[1px]",
                playing ? "scale-50 opacity-0 blur-[3px]" : "scale-100 opacity-100 blur-none",
              ].join(" ")}
            />
            <Pause
              aria-hidden="true"
              className={[
                "icon-swap-item absolute h-3.5 w-3.5",
                playing ? "scale-100 opacity-100 blur-none" : "scale-50 opacity-0 blur-[3px]",
              ].join(" ")}
            />
          </Button>
          <span className="inline-flex items-center gap-1.5 rounded-[var(--radius-inner)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-secondary)]">
            <span
              aria-hidden="true"
              className={[
                "h-1.5 w-1.5 rounded-full",
                playing ? "bg-[var(--accent)]" : "bg-[var(--text-muted)]",
              ].join(" ")}
            />
            Live loop
          </span>
        </div>

        <Button
          aria-label="Playback Rate"
          onClick={() => onCycleRate(nextRate)}
          className="num ui-press ui-hover h-8 shrink-0 rounded-[var(--radius-mid)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 font-mono text-[11px] font-medium text-[var(--text-primary)]"
        >
          {playbackRate}×
        </Button>
      </div>
    );
  }

  return (
    <div className="contain-lp flex h-12 shrink-0 items-center gap-3 border-t border-[var(--border-subtle)] bg-[var(--bg-chrome)] px-3.5">
      <Button
        aria-label="Play or Pause"
        onClick={onTogglePlay}
        className="ui-press ui-hover relative grid h-8 w-8 shrink-0 place-items-center rounded-[var(--radius-mid)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)]"
      >
        <Play
          aria-hidden="true"
          className={[
            "icon-swap-item absolute h-3.5 w-3.5 translate-x-[1px]",
            playing ? "scale-50 opacity-0 blur-[3px]" : "scale-100 opacity-100 blur-none",
          ].join(" ")}
        />
        <Pause
          aria-hidden="true"
          className={[
            "icon-swap-item absolute h-3.5 w-3.5",
            playing ? "scale-100 opacity-100 blur-none" : "scale-50 opacity-0 blur-[3px]",
          ].join(" ")}
        />
      </Button>

      <div
        className={[
          "relative flex min-w-0 flex-1 flex-col",
          sparkline ? "h-11 justify-end pb-0.5" : "h-9 justify-center",
        ].join(" ")}
        data-drawer-no-drag
      >
        {sparkline && (
          <div className="pointer-events-none absolute inset-x-0 top-1 h-[18px] overflow-visible">
            <svg
              viewBox="0 0 100 22"
              preserveAspectRatio="none"
              className="h-full w-full overflow-visible"
              aria-hidden="true"
            >
              <path
                d={sparkline.d}
                fill="none"
                stroke="var(--focus-reticle)"
                strokeWidth="1.3"
                opacity="0.72"
                vectorEffect="non-scaling-stroke"
              />
            </svg>
            <span
              ref={dotWrapRef}
              aria-hidden="true"
              className="pointer-events-none absolute inset-0"
              style={{ transform: "translate3d(0%, 50%, 0)" }}
            >
              <span className="absolute top-0 left-0 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[var(--focus-reticle)]" />
            </span>
          </div>
        )}

        <Slider
          min={0}
          max={1000}
          step={1}
          largeStep={50}
          defaultValue={0}
          thumbAlignment="edge"
          controller={slider}
          format={(v) => `${((v / 1000) * effectiveDuration).toFixed(2)}s`}
          onValueChange={(next, details) => {
            if (details.reason === "imperative" || !engine || typeof next !== "number") return;
            if (details.reason === "drag" && engine.getState().playing && !wasPlayingRef.current) {
              wasPlayingRef.current = true;
              engine.setPlaying(false);
            }
            engine.seek(next / 1000);
          }}
          onValueCommit={(_next, details) => {
            if (details.reason === "imperative") return;
            if (wasPlayingRef.current && engine) {
              wasPlayingRef.current = false;
              engine.setPlaying(true);
            }
          }}
          className="w-full"
        >
          <SliderControl className="min-h-[24px]">
            <SliderTrack className="h-1.5">
              <SliderIndicator />
              <SliderThumb aria-label="Timeline Scrubber" className="h-3.5 w-3.5" />
            </SliderTrack>
          </SliderControl>
        </Slider>
      </div>

      <span
        ref={timeRef}
        className="num hidden w-24 shrink-0 text-right font-mono text-[11px] text-[var(--text-muted)] sm:inline"
      >
        0.00s / {effectiveDuration.toFixed(1)}s
      </span>

      <Button
        aria-label="Playback Rate"
        onClick={() => onCycleRate(nextRate)}
        className="num ui-press ui-hover h-8 shrink-0 rounded-[var(--radius-mid)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 font-mono text-[11px] font-medium text-[var(--text-primary)]"
      >
        {playbackRate}×
      </Button>
    </div>
  );
});
