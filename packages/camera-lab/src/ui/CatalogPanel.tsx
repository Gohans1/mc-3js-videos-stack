import { Button } from "@ui-sdk/react/button";
import {
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
} from "@ui-sdk/react/segmented-control";
import {
  Tabs,
  TabsIndicator,
  TabsList,
  TabsPanel,
  TabsTab,
  TabsTabIcon,
} from "@ui-sdk/react/tabs";
import {
  Aperture,
  Compass,
  Frame,
  Gauge,
  LayoutGrid,
  Maximize2,
  Move3d,
  Search,
  X,
} from "lucide-react";
import { type ComponentType, memo, useMemo, useState } from "react";

import {
  CATEGORY_SUBTOPICS,
  type CategoryNavId,
  TIER_ITEMS,
  type TierId,
  filterPresets,
  groupPresetsByCategory,
} from "../catalogMeta";
import { CATEGORIES } from "../presets";
import type { CategoryId, PresetId, ShotPreset } from "../types";
import { ShotCard } from "./ShotCard";

const CATEGORY_ICONS: Record<CategoryNavId, ComponentType<{ className?: string }>> = {
  all: LayoutGrid,
  angle: Compass,
  size: Maximize2,
  framing: Frame,
  motion: Move3d,
  speed: Gauge,
  lens: Aperture,
};

interface CatalogPanelProps {
  activeId: PresetId;
  compareEnabled: boolean;
  compareId: PresetId | null;
  tier: TierId;
  category: CategoryNavId;
  subtopic: string;
  onTierChange: (tier: TierId) => void;
  onCategoryChange: (cat: CategoryNavId) => void;
  onSubtopicChange: (sub: string) => void;
  onSelectPreset: (preset: ShotPreset) => void;
}

export const CatalogPanel = memo(function CatalogPanel({
  activeId,
  compareEnabled,
  compareId,
  tier,
  category,
  subtopic,
  onTierChange,
  onCategoryChange,
  onSubtopicChange,
  onSelectPreset,
}: CatalogPanelProps) {
  const [query, setQuery] = useState("");
  const trimmedQuery = query.trim().toLowerCase();

  const filtered = useMemo(() => {
    const base = filterPresets({ tier, category, subtopic });
    if (!trimmedQuery) return base;
    return base.filter(
      (p) =>
        p.label.toLowerCase().includes(trimmedQuery) ||
        p.id.toLowerCase().includes(trimmedQuery) ||
        p.category.toLowerCase().includes(trimmedQuery) ||
        (p.badge?.toLowerCase().includes(trimmedQuery) ?? false),
    );
  }, [tier, category, subtopic, trimmedQuery]);

  const groups = useMemo(() => groupPresetsByCategory(filtered), [filtered]);
  const subtopics = category === "all" ? null : CATEGORY_SUBTOPICS[category];

  return (
    <Tabs
      value={category}
      onValueChange={(next) => {
        if (next) onCategoryChange(next as CategoryNavId);
      }}
      className="flex min-h-0 min-w-0 flex-1 flex-col"
    >
      <div className="flex shrink-0 flex-col gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-chrome)] px-3 py-2.5">
        <div className="flex items-center gap-2">
          <div className="relative flex min-w-0 flex-1 items-center">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-[var(--text-muted)]"
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search 50 camera shots…"
              aria-label="Search Camera Shots"
              className="showcase-input h-8 w-full rounded-[var(--radius-mid)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] pr-7 pl-8 text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
            />
            {query && (
              <Button
                aria-label="Clear Shot Search"
                onClick={() => setQuery("")}
                className="ui-press absolute right-1 grid h-6 w-6 place-items-center rounded-[var(--radius-inner)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                <X aria-hidden="true" className="h-3.5 w-3.5" />
              </Button>
            )}
          </div>

          <SegmentedControl
            aria-label="Shot Tier"
            value={tier}
            onValueChange={(v) => {
              if (v === "all" || v === "basic" || v === "advanced") onTierChange(v);
            }}
            className="shrink-0"
          >
            <SegmentedControlIndicator />
            {TIER_ITEMS.map((item) => (
              <SegmentedControlItem
                key={item.id}
                value={item.id}
                className="px-2 py-0.5 text-[11px] font-medium"
              >
                {item.label}
              </SegmentedControlItem>
            ))}
          </SegmentedControl>
        </div>

        <TabsList
          aria-label="Shot Category"
          className="scroll-contain flex flex-wrap items-center gap-1"
        >
          <TabsIndicator />
          <TabsTab
            value="all"
            className="relative z-10 inline-flex h-7 shrink-0 items-center gap-1 rounded-[var(--radius-inner)] px-2 text-[11px] font-medium text-[var(--text-muted)] data-[selected]:text-[var(--text-primary)]"
          >
            <TabsTabIcon>
              <LayoutGrid className="h-3 w-3" />
            </TabsTabIcon>
            All
          </TabsTab>
          {CATEGORIES.map((cat) => {
            const Icon = CATEGORY_ICONS[cat.id as CategoryId];
            return (
              <TabsTab
                key={cat.id}
                value={cat.id}
                className="relative z-10 inline-flex h-7 shrink-0 items-center gap-1 rounded-[var(--radius-inner)] px-2 text-[11px] font-medium text-[var(--text-muted)] data-[selected]:text-[var(--text-primary)]"
              >
                <TabsTabIcon>
                  <Icon className="h-3 w-3" />
                </TabsTabIcon>
                {cat.shortLabel}
              </TabsTab>
            );
          })}
        </TabsList>

        {subtopics && (
          <div className="flex items-center justify-between gap-2">
            <SegmentedControl
              aria-label="Subtopic Filter"
              value={subtopic}
              onValueChange={(next) => {
                if (next) onSubtopicChange(next);
              }}
            >
              <SegmentedControlIndicator />
              {subtopics.map((sub) => (
                <SegmentedControlItem
                  key={sub.id}
                  value={sub.id}
                  className="px-2 py-0.5 text-[11px] font-medium"
                >
                  {sub.label}
                </SegmentedControlItem>
              ))}
            </SegmentedControl>
            <span className="num text-[11px] font-medium text-[var(--text-muted)]">
              {filtered.length}
            </span>
          </div>
        )}
      </div>

      <TabsPanel value={category} className="scroll-contain min-h-0 flex-1 overflow-y-auto px-3 py-3">
        {filtered.length === 0 ? (
          <div role="status" className="flex flex-col items-center justify-center gap-2 py-12 text-center">
            <p className="m-0 text-[12.5px] font-medium text-[var(--text-secondary)]">
              No camera shots match your filters.
            </p>
            <Button
              aria-label="Reset Shot Filters"
              onClick={() => {
                setQuery("");
                onTierChange("all");
                onCategoryChange("all");
                onSubtopicChange("all");
              }}
              className="ui-press ui-hover h-8 rounded-[var(--radius-mid)] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-[11.5px] font-medium text-[var(--text-primary)]"
            >
              Clear filters
            </Button>
          </div>
        ) : category === "all" && !trimmedQuery ? (
          <div className="flex flex-col gap-5">
            {groups.map((group) => (
              <section key={group.category} aria-label={`${group.label} Section`}>
                <div className="sticky top-0 z-10 mb-2 flex items-center justify-between rounded-[var(--radius-inner)] bg-[var(--bg-chrome)]/95 px-2 py-1 backdrop-blur-sm">
                  <h2 className="num m-0 text-[12px] font-semibold text-[var(--text-primary)]">
                    {group.label}
                    <span className="ml-1.5 text-[11px] font-normal text-[var(--text-muted)]">
                      {group.presets.length}
                    </span>
                  </h2>
                  <span className="text-[10px] font-medium text-[var(--text-muted)] uppercase">
                    {group.tier}
                  </span>
                </div>
                <div className="showcase-grid">
                  {group.presets.map((preset) => (
                    <ShotCard
                      key={preset.id}
                      preset={preset}
                      active={preset.id === activeId}
                      compareB={compareEnabled && preset.id === compareId}
                      onSelect={onSelectPreset}
                    />
                  ))}
                </div>
              </section>
            ))}
          </div>
        ) : (
          <div className="showcase-grid">
            {filtered.map((preset) => (
              <ShotCard
                key={preset.id}
                preset={preset}
                active={preset.id === activeId}
                compareB={compareEnabled && preset.id === compareId}
                onSelect={onSelectPreset}
              />
            ))}
          </div>
        )}
      </TabsPanel>
    </Tabs>
  );
});
