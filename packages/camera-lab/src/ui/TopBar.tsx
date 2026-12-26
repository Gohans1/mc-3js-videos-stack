import { Button } from "@ui-sdk/react/button";
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@ui-sdk/react/popover";
import {
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
} from "@ui-sdk/react/segmented-control";
import { Toggle } from "@ui-sdk/react/toggle";
import { Check, Columns2, Copy, Eye, PanelLeftOpen, RotateCcw } from "lucide-react";
import { memo } from "react";

import { PRESETS, PRESET_BY_ID } from "../presets";
import type {
  ActiveDomainId,
  GuideId,
  PresetId,
  SkyPresetId,
  ViewMode,
} from "../types";
import { SkyControls } from "./SkyControls";
import { TopBarMoreMenu } from "./TopBarMoreMenu";

interface TopBarProps {
  domain: ActiveDomainId;
  activeItemLabel: string;
  activeItemBadge?: string;
  sidebarCollapsed: boolean;
  viewMode: ViewMode;
  compareEnabled: boolean;
  compareId: PresetId | null;
  guides: readonly GuideId[];
  loop: boolean;
  flySpeed: number;
  copiedPrompt: boolean;
  assetCutaway: boolean;
  assetSupportsCutaway: boolean;
  skyPreset: SkyPresetId;
  sunAzimuth: number;
  sunElevation: number;
  exposure: number;
  onExpandSidebar: () => void;
  onViewModeChange: (mode: ViewMode) => void;
  onCompareToggle: (enabled: boolean) => void;
  onCompareTargetChange: (id: PresetId) => void;
  onGuidesChange: (guides: readonly GuideId[]) => void;
  onLoopToggle: (loop: boolean) => void;
  onFlySpeedChange: (mps: number) => void;
  onAssetCutawayToggle: (cutaway: boolean) => void;
  onResetStageView: () => void;
  onSkyPresetChange: (preset: SkyPresetId) => void;
  onSunAzimuthChange: (deg: number) => void;
  onSunElevationChange: (deg: number) => void;
  onExposureChange: (ev: number) => void;
  onResetSky: () => void;
  onCopyPrompt: () => void;
  onCopyActiveId: () => void;
  onCopySnippet: () => void;
  onCopyJson: () => void;
}

function CopyButton({
  ariaLabel,
  copied,
  onClick,
}: {
  ariaLabel: string;
  copied: boolean;
  onClick: () => void;
}) {
  return (
    <Button
      aria-label={ariaLabel}
      onClick={onClick}
      className="ui-press inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[var(--radius-mid)] border border-[var(--accent-edge)] bg-[var(--accent-surface)] px-2.5 text-[11.5px] font-semibold text-[var(--text-primary)]"
    >
      <span className="relative grid h-3.5 w-3.5 place-items-center">
        <Copy
          aria-hidden="true"
          className={[
            "icon-swap-item absolute h-3.5 w-3.5 text-[var(--accent)]",
            copied ? "scale-50 opacity-0 blur-[3px]" : "scale-100 opacity-100 blur-none",
          ].join(" ")}
        />
        <Check
          aria-hidden="true"
          className={[
            "icon-swap-item absolute h-3.5 w-3.5 text-[var(--accent)]",
            copied ? "scale-100 opacity-100 blur-none" : "scale-50 opacity-0 blur-[3px]",
          ].join(" ")}
        />
      </span>
      <span>Copy</span>
    </Button>
  );
}

export const TopBar = memo(function TopBar(props: TopBarProps) {
  const {
    domain,
    activeItemLabel,
    activeItemBadge,
    sidebarCollapsed,
    viewMode,
    compareEnabled,
    compareId,
    copiedPrompt,
    assetCutaway,
    assetSupportsCutaway,
    skyPreset,
    sunAzimuth,
    sunElevation,
    exposure,
  } = props;

  const compareLabel = compareId ? PRESET_BY_ID[compareId].label : "Pick B";

  return (
    <header className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-chrome)] px-3.5">
      <div className="flex min-w-0 items-center gap-2.5">
        {sidebarCollapsed && (
          <Button
            aria-label="Expand Sidebar"
            title="Show library ([)"
            onClick={props.onExpandSidebar}
            className="ui-press ui-hover inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[var(--radius-mid)] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 text-[11.5px] font-semibold text-[var(--text-primary)]"
          >
            <PanelLeftOpen aria-hidden="true" className="h-3.5 w-3.5 text-[var(--accent)]" />
            <span>Library</span>
          </Button>
        )}

        <h1 className="m-0 truncate text-[13.5px] font-semibold tracking-tight text-[var(--text-primary)]">
          {activeItemLabel}
        </h1>

        {activeItemBadge && (
          <span className="shrink-0 rounded-[var(--radius-inner)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--text-muted)]">
            {activeItemBadge}
          </span>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        {domain !== "worlds" && (
          <>
            <SkyControls
              skyPreset={skyPreset}
              sunAzimuth={sunAzimuth}
              sunElevation={sunElevation}
              exposure={exposure}
              onSkyPresetChange={props.onSkyPresetChange}
              onSunAzimuthChange={props.onSunAzimuthChange}
              onSunElevationChange={props.onSunElevationChange}
              onExposureChange={props.onExposureChange}
              onResetSky={props.onResetSky}
            />

            <span aria-hidden="true" className="mx-0.5 h-4 w-px bg-[var(--border-subtle)]" />
          </>
        )}

        {domain === "camera" && (
          <>
            <SegmentedControl
              aria-label="Viewport Mode"
              value={viewMode}
              onValueChange={(next) => {
                if (next === "cam" || next === "split" || next === "director") {
                  props.onViewModeChange(next);
                }
              }}
            >
              <SegmentedControlIndicator />
              <SegmentedControlItem value="cam" className="px-2 py-1 text-[11px] font-medium">
                Cam
              </SegmentedControlItem>
              <SegmentedControlItem value="split" className="px-2 py-1 text-[11px] font-medium">
                Split
              </SegmentedControlItem>
              <SegmentedControlItem value="director" className="px-2 py-1 text-[11px] font-medium">
                3D
              </SegmentedControlItem>
            </SegmentedControl>

            <Toggle
              aria-label="Compare A/B"
              pressed={compareEnabled}
              onPressedChange={props.onCompareToggle}
              className="ui-press ui-hover inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[var(--radius-mid)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-[11.5px] font-medium text-[var(--text-secondary)] data-[pressed]:border-[var(--compare-b)] data-[pressed]:bg-[var(--compare-b-surface)] data-[pressed]:text-[var(--compare-b)]"
            >
              <Columns2 aria-hidden="true" className="h-3.5 w-3.5" />
              <span>Compare</span>
            </Toggle>

            {compareEnabled && (
              <Popover>
                <PopoverTrigger
                  aria-label="Choose Compare B"
                  className="ui-press ui-hover inline-flex h-8 max-w-[144px] shrink-0 items-center truncate rounded-[var(--radius-mid)] border border-[var(--compare-b)] bg-[var(--compare-b-surface)] px-2.5 text-[11.5px] font-medium text-[var(--text-primary)]"
                >
                  <span className="truncate">B: {compareLabel}</span>
                </PopoverTrigger>
                <PopoverContent side="bottom" align="end" sideOffset={8} className="z-50 w-56 p-2.5">
                  <PopoverTitle className="mb-2 text-[12px] font-semibold text-[var(--text-primary)]">
                    Compare Target (B)
                  </PopoverTitle>
                  <div className="scroll-contain grid max-h-64 grid-cols-1 gap-1 overflow-y-auto">
                    {PRESETS.map((p) => (
                      <Button
                        key={p.id}
                        aria-label={`Set Compare B to ${p.label}`}
                        onClick={() => props.onCompareTargetChange(p.id)}
                        className={[
                          "ui-press ui-hover flex h-7 items-center justify-between rounded-[var(--radius-inner)] px-2 text-left text-[11.5px]",
                          p.id === compareId
                            ? "bg-[var(--compare-b-surface)] font-semibold text-[var(--compare-b)]"
                            : "text-[var(--text-primary)]",
                        ].join(" ")}
                      >
                        <span className="truncate">{p.label}</span>
                        {p.badge && (
                          <span aria-hidden="true" className="num text-[10px] text-[var(--text-muted)]">
                            {p.badge}
                          </span>
                        )}
                      </Button>
                    ))}
                  </div>
                </PopoverContent>
              </Popover>
            )}

            <CopyButton
              ariaLabel="Copy Prompt"
              copied={copiedPrompt}
              onClick={props.onCopyPrompt}
            />
          </>
        )}

        {domain === "dances" && (
          <>
            <Button
              aria-label="Reset Stage View"
              onClick={props.onResetStageView}
              className="ui-press ui-hover inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[var(--radius-mid)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-[11.5px] font-medium text-[var(--text-secondary)]"
            >
              <RotateCcw aria-hidden="true" className="h-3.5 w-3.5" />
              <span>Reset</span>
            </Button>

            <CopyButton
              ariaLabel="Copy Dance Prompt"
              copied={copiedPrompt}
              onClick={props.onCopyPrompt}
            />
          </>
        )}

        {domain === "assets" && (
          <>
            {assetSupportsCutaway && (
              <Toggle
                aria-label="Cutaway Roof"
                pressed={assetCutaway}
                onPressedChange={props.onAssetCutawayToggle}
                className="ui-press ui-hover inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[var(--radius-mid)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-[11.5px] font-medium text-[var(--text-secondary)] data-[pressed]:border-[var(--accent-edge)] data-[pressed]:bg-[var(--accent-surface)] data-[pressed]:text-[var(--text-primary)]"
              >
                <Eye aria-hidden="true" className="h-3.5 w-3.5" />
                <span>Cutaway</span>
              </Toggle>
            )}

            <Button
              aria-label="Reset Stage View"
              onClick={props.onResetStageView}
              className="ui-press ui-hover inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[var(--radius-mid)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-[11.5px] font-medium text-[var(--text-secondary)]"
            >
              <RotateCcw aria-hidden="true" className="h-3.5 w-3.5" />
              <span>Reset</span>
            </Button>

            <CopyButton
              ariaLabel="Copy Asset Snippet"
              copied={copiedPrompt}
              onClick={props.onCopySnippet}
            />
          </>
        )}

        {domain === "worlds" && (
          <CopyButton
            ariaLabel="Copy World Command"
            copied={copiedPrompt}
            onClick={props.onCopyPrompt}
          />
        )}

        <TopBarMoreMenu
          domain={domain}
          guides={props.guides}
          loop={props.loop}
          flySpeed={props.flySpeed}
          onGuidesChange={props.onGuidesChange}
          onLoopToggle={props.onLoopToggle}
          onFlySpeedChange={props.onFlySpeedChange}
          onResetStageView={props.onResetStageView}
          onCopyActiveId={props.onCopyActiveId}
          onCopySnippet={props.onCopySnippet}
          onCopyJson={props.onCopyJson}
        />
      </div>
    </header>
  );
});
