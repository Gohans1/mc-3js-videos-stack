import { RotateCcw } from "lucide-react";
import { type KeyboardEvent, useRef, useState } from "react";

import { Slider } from "@/components/Slider";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import type { Ease } from "../core/ease";
import { type BatchSpeedMode, EASE_PRESETS, SPEED_PRESETS } from "./speed-batch";

export {
  applyLayerBatchSpeed,
  applyTextBatchSpeed,
  type BatchAudioClipChange,
  type BatchAudioClipInput,
  type BatchAudioRetimePlan,
  type BatchSpeedMode,
  EASE_PRESETS,
  FREEZE_PRESETS,
  type LayerSpanBaseline,
  neighborMaxEnd,
  planBatchAudioRetime,
  type ScaledSpan,
  scaleFxByFactor,
  scaleGroupSpansBySpeed,
  scaleKeyTimesBySpeed,
  scaleRowKeyTimesBySpeed,
  scaleSpanBySpeed,
  scaleSpeedValue,
  SPEED_PRESETS,
  type TextSpanBaseline,
} from "./speed-batch";

const stopMenuEvent = (e: { stopPropagation: () => void }) => {
  e.stopPropagation();
};

const keepInputUnblurred = (e: { stopPropagation: () => void; preventDefault: () => void }) => {
  e.stopPropagation();
  e.preventDefault();
};

const stopMenuKeyDown = (e: KeyboardEvent) => {
  if (e.key !== "Escape") e.stopPropagation();
};

export interface ContextSpeedSectionProps {
  label?: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  digits?: number;
  unit?: string;
  presets?: readonly number[];
  resetValue?: number;
  resetLabel?: string;
  mixed?: boolean;
  badge?: string;
  mode?: BatchSpeedMode;
  onModeChange?: (mode: BatchSpeedMode) => void;
  ripple?: boolean;
  onRippleChange?: (ripple: boolean) => void;
  durationPreview?: { from: number; to?: number } | null;
  statusNote?: string;
  statusAction?: { label: string; onClick: () => void };
  disabled?: boolean;
  onPreview?: (value: number) => void;
  onCommit: (value: number) => void;
  onCancel?: () => void;
}

export function ContextSpeedSection({
  label = "Speed",
  value,
  min = 0.1,
  max = 10,
  step = 0.01,
  digits = 2,
  unit = "x",
  presets = SPEED_PRESETS,
  resetValue = 1,
  resetLabel,
  mixed = false,
  badge,
  mode,
  onModeChange,
  ripple,
  onRippleChange,
  durationPreview = null,
  statusNote,
  statusAction,
  disabled = false,
  onPreview,
  onCommit,
  onCancel,
}: ContextSpeedSectionProps) {
  const [sliderDraft, setSliderDraft] = useState<number | null>(null);
  const [textDraft, setTextDraft] = useState<string | null>(null);
  const textDirtyRef = useRef(false);
  const ignoreNextBlurRef = useRef(false);

  const clampedValue = Math.max(min, Math.min(max, Number.isFinite(value) ? value : resetValue));
  const shown = sliderDraft ?? clampedValue;
  const isScale = mode === "scale";
  const effectiveMixed = !isScale && mixed;
  const atReset = !effectiveMixed && Math.abs(shown - resetValue) < 0.005;
  const resetText = resetLabel ?? `${resetValue}${unit}`;

  const clampAndRound = (raw: number) => {
    const clamped = Math.max(min, Math.min(max, raw));
    const scale = 10 ** digits;
    return Math.round(clamped * scale) / scale;
  };

  const commitNumber = (raw: number) => {
    setSliderDraft(null);
    setTextDraft(null);
    textDirtyRef.current = false;
    if (!Number.isFinite(raw)) {
      onCancel?.();
      return;
    }
    onCommit(clampAndRound(raw));
  };

  const commitText = () => {
    if (textDraft === null) return;
    const dirty = textDirtyRef.current;
    const draft = textDraft;
    setTextDraft(null);
    textDirtyRef.current = false;
    if (!dirty) return;
    const parsed = Number(draft.trim().replace(",", "."));
    if (!Number.isFinite(parsed)) {
      onCancel?.();
      return;
    }
    commitNumber(parsed);
  };

  return (
    <div
      data-context-speed
      onPointerDown={stopMenuEvent}
      onPointerUp={stopMenuEvent}
      onMouseDown={stopMenuEvent}
      onClick={stopMenuEvent}
      onKeyDown={stopMenuKeyDown}
      className="flex w-57 flex-col gap-1.5 px-2 py-1.5 select-none"
    >
      <div className="flex items-center gap-1.5">
        <span className="text-foreground min-w-0 flex-1 truncate text-xs font-semibold">
          {label}
        </span>
        {badge && (
          <span className="bg-warn/15 text-warn-text border-warn/35 text-tag rounded border px-1 py-0.5 leading-none font-medium">
            {badge}
          </span>
        )}
        {effectiveMixed && !badge && (
          <span className="bg-secondary text-muted-foreground text-tag rounded px-1 py-0.5 leading-none font-medium">
            Mixed
          </span>
        )}
        <span className="text-foreground/90 font-mono text-xs tabular-nums">
          {effectiveMixed && sliderDraft === null
            ? "—"
            : `${isScale ? "×" : ""}${shown.toFixed(digits)}${isScale ? "" : unit}`}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          disabled={disabled || atReset}
          aria-label={`Reset ${label} to ${resetText}`}
          onMouseDown={keepInputUnblurred}
          onClick={() => commitNumber(resetValue)}
        >
          <RotateCcw />
          <span className="tabular-nums">{resetText}</span>
        </Button>
      </div>

      {(onModeChange || onRippleChange) && (
        <div className="flex items-center gap-1.5">
          {onModeChange && mode && (
            <div
              role="radiogroup"
              aria-label="Batch speed mode"
              className="bg-backdrop/90 border-hairline flex flex-1 gap-0.5 rounded border p-0.5"
            >
              {(
                [
                  { id: "set", title: "Set" },
                  { id: "scale", title: "Scale ×" },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  role="radio"
                  disabled={disabled}
                  aria-checked={mode === m.id}
                  onMouseDown={keepInputUnblurred}
                  onClick={() => {
                    setSliderDraft(null);
                    setTextDraft(null);
                    textDirtyRef.current = false;
                    onModeChange(m.id);
                  }}
                  className={cn(
                    "text-tag h-5 flex-1 cursor-pointer rounded-xs font-medium transition-colors outline-none disabled:pointer-events-none disabled:opacity-45",
                    mode === m.id
                      ? "bg-tint text-primary-text"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {m.title}
                </button>
              ))}
            </div>
          )}
          {onRippleChange && ripple !== undefined && (
            <button
              type="button"
              disabled={disabled}
              aria-pressed={ripple}
              onMouseDown={keepInputUnblurred}
              onClick={() => onRippleChange(!ripple)}
              className={cn(
                "text-tag h-6 cursor-pointer rounded border px-1.5 font-medium transition-colors outline-none disabled:pointer-events-none disabled:opacity-45",
                ripple
                  ? "border-primary/50 bg-tint text-primary-text"
                  : "border-hairline bg-card/80 text-muted-foreground hover:text-foreground",
              )}
            >
              Ripple
            </button>
          )}
        </div>
      )}

      <div
        className={cn(
          "grid gap-1",
          presets.length === 4 ? "grid-cols-4" : "grid-cols-6",
        )}
      >
        {presets.map((preset) => {
          const active = !effectiveMixed && Math.abs(shown - preset) < 0.01;
          return (
            <button
              key={preset}
              type="button"
              disabled={disabled}
              aria-pressed={active}
              onMouseDown={keepInputUnblurred}
              onClick={() => commitNumber(preset)}
              className={cn(
                "focus-visible:ring-ring text-tag flex h-6 cursor-pointer items-center justify-center rounded border font-medium tabular-nums transition-colors outline-none focus-visible:ring-1 disabled:pointer-events-none disabled:opacity-45",
                active
                  ? "border-primary/50 bg-tint text-primary-text"
                  : "border-hairline bg-card/80 text-muted-foreground hover:bg-accent hover:text-accent-foreground",
              )}
            >
              {isScale ? `×${preset}` : `${preset}${unit}`}
            </button>
          );
        })}
      </div>

      <div className="flex items-center gap-2">
        <Slider
          appearance="adjust"
          className="min-w-0 flex-1"
          min={min}
          max={max}
          step={step}
          value={shown}
          disabled={disabled}
          aria-label={label}
          onValueChange={(v) => {
            const next = typeof v === "number" ? v : v[0];
            setSliderDraft(next);
            onPreview?.(next);
          }}
          onValueCommitted={(v) => {
            const next = typeof v === "number" ? v : v[0];
            commitNumber(next);
          }}
          onValueCancelled={() => {
            setSliderDraft(null);
            onCancel?.();
          }}
        />
        <label className="relative flex w-16 flex-none items-center">
          <input
            type="text"
            inputMode="decimal"
            aria-label={`${label} value`}
            disabled={disabled}
            value={textDraft ?? shown.toFixed(digits)}
            onFocus={(e) => {
              ignoreNextBlurRef.current = false;
              textDirtyRef.current = false;
              setTextDraft(shown.toFixed(digits));
              e.currentTarget.select();
            }}
            onChange={(e) => {
              textDirtyRef.current = true;
              setTextDraft(e.target.value);
            }}
            onBlur={() => {
              if (ignoreNextBlurRef.current) {
                ignoreNextBlurRef.current = false;
                return;
              }
              commitText();
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                e.stopPropagation();
                ignoreNextBlurRef.current = true;
                commitText();
                e.currentTarget.blur();
              } else if (e.key === "Escape") {
                if (textDraft !== null) {
                  e.preventDefault();
                  e.stopPropagation();
                  ignoreNextBlurRef.current = true;
                  textDirtyRef.current = false;
                  setTextDraft(null);
                  onCancel?.();
                  e.currentTarget.blur();
                }
              } else {
                e.stopPropagation();
              }
            }}
            className="border-input bg-backdrop text-foreground focus-visible:border-ring focus-visible:ring-ring h-6 w-full rounded border pe-4 ps-1.5 text-right font-mono text-xs tabular-nums outline-none focus-visible:ring-1 disabled:pointer-events-none disabled:opacity-45"
          />
          <span
            aria-hidden
            className="text-muted-foreground text-tag pointer-events-none absolute end-1.5 font-mono"
          >
            {unit}
          </span>
        </label>
      </div>

      {durationPreview && (
        <p className="text-muted-foreground text-tag leading-tight tabular-nums">
          Duration {durationPreview.from.toFixed(2)}s
          {durationPreview.to !== undefined &&
            Math.abs(durationPreview.to - durationPreview.from) > 0.004 &&
            ` → ${durationPreview.to.toFixed(2)}s`}
        </p>
      )}

      {(statusNote || statusAction) && (
        <div className="flex flex-col gap-1 pt-0.5">
          {statusNote && (
            <p className="text-muted-foreground text-tag leading-snug">{statusNote}</p>
          )}
          {statusAction && (
            <Button
              type="button"
              variant="secondary"
              size="xs"
              className="h-6 w-full"
              onMouseDown={keepInputUnblurred}
              onClick={statusAction.onClick}
            >
              {statusAction.label}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

export function ContextEaseStrip({
  label = "Ease",
  value,
  fallback = "smooth",
  disabled = false,
  onPick,
}: {
  label?: string;
  value: Ease | undefined;
  fallback?: string;
  disabled?: boolean;
  onPick: (ease: Ease) => void;
}) {
  const activeId = typeof value === "string" ? value : value === undefined ? fallback : null;
  return (
    <div
      data-context-ease
      onPointerDown={stopMenuEvent}
      onPointerUp={stopMenuEvent}
      onMouseDown={stopMenuEvent}
      onClick={stopMenuEvent}
      onKeyDown={stopMenuKeyDown}
      className="flex w-57 flex-col gap-1 px-2 py-1.5 select-none"
    >
      <span className="text-muted-foreground text-tag font-medium">{label}</span>
      <div className="grid grid-cols-4 gap-1">
        {EASE_PRESETS.map((preset) => {
          const active = activeId === preset.id;
          return (
            <button
              key={preset.id}
              type="button"
              disabled={disabled}
              aria-pressed={active}
              onClick={() => onPick(preset.id)}
              className={cn(
                "focus-visible:ring-ring text-tag flex h-6 cursor-pointer items-center justify-center rounded border px-1 font-medium transition-colors outline-none focus-visible:ring-1 disabled:pointer-events-none disabled:opacity-45",
                active
                  ? "border-primary/50 bg-tint text-primary-text"
                  : "border-hairline bg-card/80 text-muted-foreground hover:bg-accent hover:text-accent-foreground",
              )}
            >
              {preset.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
