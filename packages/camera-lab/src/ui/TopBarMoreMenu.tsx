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
import { Toggle } from "@ui-sdk/react/toggle";
import { Braces, Code2, Hash, MoreHorizontal, Repeat, RotateCcw } from "lucide-react";

import { FLY_SPEED, prefersTouchOrbit } from "../engine/stageFlight";
import type { ActiveDomainId, GuideId } from "../types";

const GUIDE_OPTIONS: readonly { id: GuideId; label: string }[] = [
  { id: "thirds", label: "Rule of Thirds" },
  { id: "center", label: "Center Crosshair" },
  { id: "horizon", label: "Horizon Level" },
  { id: "safe", label: "Safe Frame" },
] as const;

interface TopBarMoreMenuProps {
  domain: ActiveDomainId;
  guides: readonly GuideId[];
  loop: boolean;
  flySpeed: number;
  onGuidesChange: (guides: readonly GuideId[]) => void;
  onLoopToggle: (loop: boolean) => void;
  onFlySpeedChange: (mps: number) => void;
  onResetStageView: () => void;
  onCopyActiveId: () => void;
  onCopySnippet: () => void;
  onCopyJson: () => void;
}

export function TopBarMoreMenu({
  domain,
  guides,
  loop,
  flySpeed,
  onGuidesChange,
  onLoopToggle,
  onFlySpeedChange,
  onResetStageView,
  onCopyActiveId,
  onCopySnippet,
  onCopyJson,
}: TopBarMoreMenuProps) {
  const toggleGuide = (id: GuideId, pressed: boolean) => {
    if (pressed) {
      if (!guides.includes(id)) onGuidesChange([...guides, id]);
    } else {
      onGuidesChange(guides.filter((g) => g !== id));
    }
  };

  return (
    <Popover>
      <PopoverTrigger
        aria-label="More Options"
        className="ui-press ui-hover grid h-8 w-8 shrink-0 place-items-center rounded-[var(--radius-mid)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)]"
      >
        <MoreHorizontal aria-hidden="true" className="h-4 w-4" />
      </PopoverTrigger>
      <PopoverContent side="bottom" align="end" sideOffset={8} className="z-50 w-60 p-3">
        {domain === "camera" && (
          <>
            <PopoverTitle className="mb-2 text-[12px] font-semibold text-[var(--text-primary)]">
              Framing Guides
            </PopoverTitle>
            <div className="flex flex-col gap-1.5">
              {GUIDE_OPTIONS.map((opt) => (
                <Toggle
                  key={opt.id}
                  pressed={guides.includes(opt.id)}
                  onPressedChange={(pressed) => toggleGuide(opt.id, pressed)}
                  className="ui-press ui-hover flex h-8 items-center justify-between rounded-[var(--radius-inner)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-[12px] text-[var(--text-secondary)] data-[pressed]:border-[var(--accent-edge)] data-[pressed]:bg-[var(--accent-surface)] data-[pressed]:text-[var(--text-primary)]"
                >
                  <span>{opt.label}</span>
                  <span aria-hidden="true" className="text-[10px] font-semibold">
                    {guides.includes(opt.id) ? "ON" : "OFF"}
                  </span>
                </Toggle>
              ))}
            </div>
            <div className="my-2.5 h-px bg-[var(--border-subtle)]" />
          </>
        )}

        {domain !== "camera" && domain !== "worlds" && !prefersTouchOrbit() && (
          <>
            <Field className="flex flex-col gap-0.5">
              <Slider
                value={flySpeed}
                min={FLY_SPEED.min}
                max={FLY_SPEED.max}
                step={FLY_SPEED.step}
                thumbAlignment="edge"
                format={(v) => `${v.toFixed(1)} m/s`}
                onValueChange={(next) => {
                  if (typeof next === "number" && Number.isFinite(next)) onFlySpeedChange(next);
                }}
              >
                <div className="flex items-center justify-between text-[12px]">
                  <FieldLabel className="font-medium text-[var(--text-primary)]">
                    Fly Speed
                  </FieldLabel>
                  <SliderValue className="num font-mono text-[11px] text-[var(--accent)]" />
                </div>
                <SliderControl>
                  <SliderTrack>
                    <SliderIndicator />
                    <SliderThumb aria-label="Fly Speed" />
                  </SliderTrack>
                </SliderControl>
              </Slider>
            </Field>
            <p className="mt-0.5 text-[10.5px] leading-snug text-[var(--text-muted)]">
              Free-fly through objects. Double-tap W to sprint 2×.
            </p>
            <div className="my-2.5 h-px bg-[var(--border-subtle)]" />
          </>
        )}

        <div className="flex flex-col gap-1.5">
          {domain !== "camera" && (
            <Button
              aria-label="Reset Camera View"
              onClick={onResetStageView}
              className="ui-press ui-hover flex h-8 items-center justify-between rounded-[var(--radius-inner)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-[12px] font-medium text-[var(--text-primary)]"
            >
              <span className="inline-flex items-center gap-2">
                <RotateCcw aria-hidden="true" className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                Reset View
              </span>
            </Button>
          )}

          {domain !== "assets" && (
            <Toggle
              aria-label="Loop Playback"
              pressed={loop}
              onPressedChange={onLoopToggle}
              className="ui-press ui-hover flex h-8 items-center justify-between rounded-[var(--radius-inner)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-[12px] text-[var(--text-secondary)] data-[pressed]:border-[var(--accent-edge)] data-[pressed]:bg-[var(--accent-surface)] data-[pressed]:text-[var(--text-primary)]"
            >
              <span className="inline-flex items-center gap-2">
                <Repeat aria-hidden="true" className="h-3.5 w-3.5" />
                Loop Playback
              </span>
              <span aria-hidden="true" className="text-[10px] font-semibold">
                {loop ? "ON" : "OFF"}
              </span>
            </Toggle>
          )}

          {domain === "dances" && (
            <>
              <Button
                aria-label="Copy Dance ID"
                onClick={onCopyActiveId}
                className="ui-press ui-hover flex h-8 items-center justify-between rounded-[var(--radius-inner)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-[12px] font-medium text-[var(--text-primary)]"
              >
                <span className="inline-flex items-center gap-2">
                  <Hash aria-hidden="true" className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                  Copy Dance ID
                </span>
              </Button>
              <Button
                aria-label="Copy Dance Snippet"
                onClick={onCopySnippet}
                className="ui-press ui-hover flex h-8 items-center justify-between rounded-[var(--radius-inner)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-[12px] font-medium text-[var(--text-primary)]"
              >
                <span className="inline-flex items-center gap-2">
                  <Code2 aria-hidden="true" className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                  Copy Code Snippet
                </span>
              </Button>
            </>
          )}

          {domain === "assets" && (
            <Button
              aria-label="Copy Asset ID"
              onClick={onCopyActiveId}
              className="ui-press ui-hover flex h-8 items-center justify-between rounded-[var(--radius-inner)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-[12px] font-medium text-[var(--text-primary)]"
            >
              <span className="inline-flex items-center gap-2">
                <Hash aria-hidden="true" className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                Copy Asset ID
              </span>
            </Button>
          )}

          <Button
            aria-label="Copy JSON"
            onClick={onCopyJson}
            className="ui-press ui-hover flex h-8 items-center justify-between rounded-[var(--radius-inner)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-[12px] font-medium text-[var(--text-primary)]"
          >
            <span className="inline-flex items-center gap-2">
              <Braces aria-hidden="true" className="h-3.5 w-3.5 text-[var(--text-muted)]" />
              Copy JSON Spec
            </span>
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
