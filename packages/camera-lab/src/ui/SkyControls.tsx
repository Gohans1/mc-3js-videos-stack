import { Button } from "@ui-sdk/react/button";
import { Field, FieldLabel } from "@ui-sdk/react/field";
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@ui-sdk/react/popover";
import {
  Slider,
  SliderControl,
  SliderIndicator,
  SliderThumb,
  SliderTrack,
  SliderValue,
} from "@ui-sdk/react/slider";
import { ChevronDown, Moon, RotateCcw, Sparkles, Sun, Sunrise, Sunset } from "lucide-react";
import { memo } from "react";

import {
  EXPOSURE_RANGE,
  SKY_PRESETS,
  SKY_PRESET_LIST,
  SUN_AZIMUTH_RANGE,
  SUN_ELEVATION_RANGE,
  type SkyPresetId,
} from "../types";

interface SkyControlsProps {
  skyPreset: SkyPresetId;
  sunAzimuth: number;
  sunElevation: number;
  exposure: number;
  onSkyPresetChange: (preset: SkyPresetId) => void;
  onSunAzimuthChange: (deg: number) => void;
  onSunElevationChange: (deg: number) => void;
  onExposureChange: (ev: number) => void;
  onResetSky: () => void;
}

function SkyPresetIcon({ id }: { id: SkyPresetId }) {
  if (id === "dawn") return <Sunrise aria-hidden="true" className="h-3 w-3 drop-shadow" />;
  if (id === "sunset" || id === "golden") {
    return <Sunset aria-hidden="true" className="h-3 w-3 drop-shadow" />;
  }
  if (id === "twilight" || id === "night") {
    return <Moon aria-hidden="true" className="h-3 w-3 drop-shadow" />;
  }
  if (id === "studio") return <Sparkles aria-hidden="true" className="h-3 w-3 drop-shadow" />;
  return <Sun aria-hidden="true" className="h-3 w-3 drop-shadow" />;
}

export const SkyControls = memo(function SkyControls({
  skyPreset,
  sunAzimuth,
  sunElevation,
  exposure,
  onSkyPresetChange,
  onSunAzimuthChange,
  onSunElevationChange,
  onExposureChange,
  onResetSky,
}: SkyControlsProps) {
  const activeMeta = SKY_PRESETS[skyPreset];

  return (
    <Popover>
      <PopoverTrigger
        aria-label="Sky and Lighting"
        className="ui-press ui-hover inline-flex h-8 shrink-0 items-center gap-2 rounded-[var(--radius-mid)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-[11.5px] font-medium text-[var(--text-primary)]"
      >
        <span
          aria-hidden="true"
          className="h-3.5 w-3.5 shrink-0 rounded-full border border-white/25 shadow-inner"
          style={{
            background: `linear-gradient(180deg, ${activeMeta.swatchTop}, ${activeMeta.swatchBottom})`,
          }}
        />
        <span className="max-w-[92px] truncate">{activeMeta.label}</span>
        <ChevronDown aria-hidden="true" className="h-3 w-3 text-[var(--text-muted)]" />
      </PopoverTrigger>

      <PopoverContent side="bottom" align="end" sideOffset={8} className="z-50 w-[316px] p-3">
        <div className="mb-2.5 flex items-center justify-between gap-2">
          <PopoverTitle className="text-[12px] font-semibold text-[var(--text-primary)]">
            Sky & Atmosphere
          </PopoverTitle>
          <Button
            aria-label="Reset Sky"
            onClick={onResetSky}
            className="ui-press ui-hover inline-flex h-7 items-center gap-1 rounded-[var(--radius-inner)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-[11px] font-medium text-[var(--text-secondary)]"
          >
            <RotateCcw aria-hidden="true" className="h-3 w-3" />
            Reset
          </Button>
        </div>

        <div className="grid grid-cols-4 gap-1.5" role="group" aria-label="Sky Presets">
          {SKY_PRESET_LIST.map((preset) => {
            const active = preset.id === skyPreset;
            return (
              <Button
                key={preset.id}
                aria-label={`Sky Preset ${preset.label}`}
                aria-pressed={active}
                onClick={() => onSkyPresetChange(preset.id)}
                className={[
                  "ui-press flex flex-col overflow-hidden rounded-[var(--radius-inner)] border text-left",
                  active
                    ? "border-[var(--accent)] bg-[var(--accent-surface)] shadow-[0_0_0_1px_var(--accent-edge)]"
                    : "border-[var(--border-subtle)] bg-[var(--bg-surface)]",
                ].join(" ")}
              >
                <span
                  aria-hidden="true"
                  className="flex h-8 w-full items-end justify-end p-1 text-white/90"
                  style={{
                    background: `linear-gradient(180deg, ${preset.swatchTop}, ${preset.swatchBottom})`,
                  }}
                >
                  <SkyPresetIcon id={preset.id} />
                </span>
                <span
                  className={[
                    "w-full truncate px-1.5 py-1 text-center text-[10px] font-semibold",
                    active ? "text-[var(--text-primary)]" : "text-[var(--text-secondary)]",
                  ].join(" ")}
                >
                  {preset.shortLabel}
                </span>
              </Button>
            );
          })}
        </div>

        <div className="my-3 h-px bg-[var(--border-subtle)]" />

        <div className="flex flex-col gap-2">
          <Field className="flex flex-col gap-0.5">
            <Slider
              value={sunAzimuth}
              min={SUN_AZIMUTH_RANGE.min}
              max={SUN_AZIMUTH_RANGE.max}
              step={SUN_AZIMUTH_RANGE.step}
              thumbAlignment="edge"
              format={(v) => `${Math.round(v)}°`}
              onValueChange={(next) => {
                if (typeof next === "number" && Number.isFinite(next)) onSunAzimuthChange(next);
              }}
            >
              <div className="flex items-center justify-between text-[11.5px]">
                <FieldLabel className="font-medium text-[var(--text-secondary)]">
                  Sun Direction
                </FieldLabel>
                <SliderValue className="num font-mono text-[11px] text-[var(--accent)]" />
              </div>
              <SliderControl>
                <SliderTrack>
                  <SliderIndicator />
                  <SliderThumb aria-label="Sun Direction" />
                </SliderTrack>
              </SliderControl>
            </Slider>
          </Field>

          <Field className="flex flex-col gap-0.5">
            <Slider
              value={sunElevation}
              min={SUN_ELEVATION_RANGE.min}
              max={SUN_ELEVATION_RANGE.max}
              step={SUN_ELEVATION_RANGE.step}
              thumbAlignment="edge"
              format={(v) => `${Math.round(v)}°`}
              onValueChange={(next) => {
                if (typeof next === "number" && Number.isFinite(next)) onSunElevationChange(next);
              }}
            >
              <div className="flex items-center justify-between text-[11.5px]">
                <FieldLabel className="font-medium text-[var(--text-secondary)]">
                  Sun Height
                </FieldLabel>
                <SliderValue className="num font-mono text-[11px] text-[var(--accent)]" />
              </div>
              <SliderControl>
                <SliderTrack>
                  <SliderIndicator />
                  <SliderThumb aria-label="Sun Height" />
                </SliderTrack>
              </SliderControl>
            </Slider>
          </Field>

          <Field className="flex flex-col gap-0.5">
            <Slider
              value={exposure}
              min={EXPOSURE_RANGE.min}
              max={EXPOSURE_RANGE.max}
              step={EXPOSURE_RANGE.step}
              thumbAlignment="edge"
              format={(v) => v.toFixed(2)}
              onValueChange={(next) => {
                if (typeof next === "number" && Number.isFinite(next)) onExposureChange(next);
              }}
            >
              <div className="flex items-center justify-between text-[11.5px]">
                <FieldLabel className="font-medium text-[var(--text-secondary)]">
                  Exposure
                </FieldLabel>
                <SliderValue className="num font-mono text-[11px] text-[var(--accent)]" />
              </div>
              <SliderControl>
                <SliderTrack>
                  <SliderIndicator />
                  <SliderThumb aria-label="Exposure" />
                </SliderTrack>
              </SliderControl>
            </Slider>
          </Field>
        </div>
      </PopoverContent>
    </Popover>
  );
});
