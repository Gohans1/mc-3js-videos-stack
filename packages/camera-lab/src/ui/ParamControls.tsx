import { Button } from "@ui-sdk/react/button";
import { Field, FieldLabel } from "@ui-sdk/react/field";
import {
  Slider,
  SliderControl,
  SliderIndicator,
  SliderThumb,
  SliderTrack,
  SliderValue,
} from "@ui-sdk/react/slider";
import { Toggle } from "@ui-sdk/react/toggle";
import { mmOf } from "film-kit/lens";
import { ChevronUp, RotateCcw, SlidersHorizontal } from "lucide-react";
import { memo, useEffect, useRef, useState } from "react";

import { PARAM_DEFS } from "../presets";
import type { CameraLabEngineApi, ParamKey, ResolvedParams, ShotPreset } from "../types";

export const MOBILE_DRAWER_SNAP_POINTS = [0.34, 0.56];
export const MOBILE_DRAWER_MODAL_ABOVE = 0.34;

export interface ParamControlsProps {
  engine?: CameraLabEngineApi | null;
  preset: ShotPreset;
  params: ResolvedParams;
  showHeading?: boolean;
  onChangeParam: (key: ParamKey, value: number) => void;
  onReset: () => void;
}

function formatParamValue(key: ParamKey, value: number): string {
  const def = PARAM_DEFS[key];
  const rounded = value.toFixed(def.precision);
  return def.unit === "f/" ? `f/${rounded}` : `${rounded}${def.unit}`;
}

export const LiveOpticsSummary = memo(function LiveOpticsSummary({
  engine,
  params,
}: {
  engine?: CameraLabEngineApi | null;
  params: ResolvedParams;
}) {
  const spanRef = useRef<HTMLSpanElement>(null);
  const lastTextRef = useRef<string>("");

  useEffect(() => {
    if (!engine) return;
    const sync = (t: ReturnType<CameraLabEngineApi["getTelemetry"]>) => {
      const next = `${Math.round(t.mm)}mm · f/${t.fstop.toFixed(1)}`;
      if (spanRef.current && lastTextRef.current !== next) {
        lastTextRef.current = next;
        spanRef.current.textContent = next;
      }
    };
    sync(engine.getTelemetry());
    return engine.subscribeFrame(sync);
  }, [engine]);

  const fallback = `${Math.round(mmOf(params.fov))}mm · f/${params.aperture.toFixed(1)}`;
  return (
    <span ref={spanRef} className="num font-mono text-[11px] text-[var(--text-muted)]">
      {fallback}
    </span>
  );
});

export const ParamSlidersBody = memo(function ParamSlidersBody({
  preset,
  params,
  showHeading = false,
  onChangeParam,
  onReset,
}: ParamControlsProps) {
  return (
    <div className="flex flex-col gap-2" data-drawer-no-drag>
      {showHeading && (
        <div className="flex items-center justify-between gap-2">
          <span className="text-[12px] font-semibold text-[var(--text-primary)]">
            Adjust · {preset.label}
          </span>
          <Button
            aria-label="Reset Parameters"
            onClick={onReset}
            className="ui-press ui-hover inline-flex h-7 items-center gap-1 rounded-[var(--radius-inner)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-[11px] font-medium text-[var(--text-secondary)]"
          >
            <RotateCcw aria-hidden="true" className="h-3 w-3" />
            Reset
          </Button>
        </div>
      )}

      <div className="flex flex-col gap-1.5">
        {preset.controls.map((key) => {
          const def = PARAM_DEFS[key];
          const val = params[key];
          return (
            <Field key={key} className="flex flex-col gap-0.5">
              <Slider
                value={val}
                min={def.min}
                max={def.max}
                step={def.step}
                thumbAlignment="edge"
                format={(v) => formatParamValue(key, v)}
                onValueChange={(next) => {
                  if (typeof next === "number" && Number.isFinite(next)) {
                    onChangeParam(key, next);
                  }
                }}
              >
                <div className="flex items-center justify-between text-[11.5px]">
                  <FieldLabel className="font-medium text-[var(--text-secondary)]">
                    {def.label}
                  </FieldLabel>
                  <SliderValue className="num font-mono text-[11px] text-[var(--accent)]" />
                </div>
                <SliderControl>
                  <SliderTrack>
                    <SliderIndicator />
                    <SliderThumb aria-label={def.label} />
                  </SliderTrack>
                </SliderControl>
              </Slider>
            </Field>
          );
        })}
      </div>

      {!showHeading && (
        <div className="flex justify-end pt-1">
          <Button
            aria-label="Reset Parameters"
            onClick={onReset}
            className="ui-press ui-hover inline-flex h-7 items-center gap-1 rounded-[var(--radius-inner)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-[11px] font-medium text-[var(--text-secondary)]"
          >
            <RotateCcw aria-hidden="true" className="h-3 w-3" />
            Reset
          </Button>
        </div>
      )}
    </div>
  );
});

export const DesktopAdjustPanel = memo(function DesktopAdjustPanel(props: ParamControlsProps) {
  const [open, setOpen] = useState(false);
  const { engine, preset, params } = props;

  return (
    <div className="flex flex-col gap-2">
      <Toggle
        aria-label="Adjust Shot Parameters"
        pressed={open}
        onPressedChange={setOpen}
        className="ui-press ui-hover flex h-9 w-full items-center justify-between rounded-[var(--radius-mid)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-[12px] font-medium text-[var(--text-primary)] data-[pressed]:border-[var(--accent-edge)] data-[pressed]:bg-[var(--accent-surface)]"
      >
        <span className="inline-flex min-w-0 items-center gap-2">
          <SlidersHorizontal aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
          <span className="truncate">Adjust · {preset.label}</span>
        </span>
        <span className="inline-flex shrink-0 items-center gap-1.5">
          <LiveOpticsSummary engine={engine} params={params} />
          <ChevronUp
            aria-hidden="true"
            className={[
              "h-3.5 w-3.5 text-[var(--text-muted)] transition-transform duration-150",
              open ? "rotate-180" : "rotate-0",
            ].join(" ")}
          />
        </span>
      </Toggle>

      {open && (
        <div className="rounded-[var(--radius-mid)] border border-[var(--border-subtle)] bg-[var(--bg-surface)]/75 p-3">
          <ParamSlidersBody {...props} showHeading={false} />
        </div>
      )}
    </div>
  );
});
