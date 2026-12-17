import { Button } from "@ui-sdk/react/button";
import {
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
} from "@ui-sdk/react/segmented-control";
import { Tabs, TabsIndicator, TabsList, TabsPanel, TabsTab } from "@ui-sdk/react/tabs";
import { Boxes, Search, X } from "lucide-react";
import { memo, useEffect, useMemo, useState } from "react";

import {
  ASSETS_CATALOG,
  ASSET_BY_ID,
  ASSET_CATEGORIES,
  DEFAULT_ASSET_ID,
  PROP_ASSETS,
  SET_ASSETS,
} from "../assets/catalog";
import type { AssetMeta } from "../assets/types";
import { getAssetThumbUrl } from "../thumbs";
import type { AssetCategoryId, AssetScale, AssetTelemetry } from "../types";
import { AssetDetailStrip } from "./AssetDetailStrip";
import { ShowcaseCard } from "./ShowcaseCard";

type AssetScaleFilter = "all" | AssetScale;
type AssetCategoryNav = "all" | AssetCategoryId;

interface AssetsPanelProps {
  activeId: string;
  assetLoading: boolean;
  assetTelemetry: AssetTelemetry | null;
  copiedSnippet: boolean;
  onSelectAsset: (id: string) => void;
  onPrefetchAsset?: (id: string) => void;
  onCopySnippet: (snippet: string, label: string) => void;
  onVisibleIdsChange?: (ids: readonly string[]) => void;
}

export const AssetsPanel = memo(function AssetsPanel({
  activeId,
  assetLoading,
  assetTelemetry,
  copiedSnippet,
  onSelectAsset,
  onPrefetchAsset,
  onCopySnippet,
  onVisibleIdsChange,
}: AssetsPanelProps) {
  const [scaleFilter, setScaleFilter] = useState<AssetScaleFilter>("all");
  const [categoryFilter, setCategoryFilter] = useState<AssetCategoryNav>("all");
  const [query, setQuery] = useState("");
  const [fromSetId, setFromSetId] = useState<string | null>(null);

  const trimmedQuery = query.trim().toLowerCase();

  const visibleCategories = useMemo(() => {
    if (scaleFilter === "set") return ASSET_CATEGORIES.filter((c) => c.scale === "set");
    if (scaleFilter === "prop") return ASSET_CATEGORIES.filter((c) => c.scale === "prop");
    return ASSET_CATEGORIES;
  }, [scaleFilter]);

  const effectiveCategory: AssetCategoryNav =
    categoryFilter === "all" || visibleCategories.some((c) => c.id === categoryFilter)
      ? categoryFilter
      : "all";

  const filtered = useMemo(
    () =>
      ASSETS_CATALOG.filter((asset) => {
        if (scaleFilter !== "all" && asset.scale !== scaleFilter) return false;
        if (effectiveCategory !== "all" && asset.category !== effectiveCategory) return false;
        if (!trimmedQuery) return true;
        return (
          asset.label.toLowerCase().includes(trimmedQuery) ||
          asset.id.toLowerCase().includes(trimmedQuery) ||
          asset.subpath.toLowerCase().includes(trimmedQuery) ||
          asset.category.toLowerCase().includes(trimmedQuery)
        );
      }),
    [scaleFilter, effectiveCategory, trimmedQuery],
  );

  const grouped = useMemo(() => {
    const byCat = new Map<AssetCategoryId, AssetMeta[]>();
    for (const item of filtered) {
      const list = byCat.get(item.category);
      if (list) list.push(item);
      else byCat.set(item.category, [item]);
    }
    return ASSET_CATEGORIES.filter((c) => byCat.has(c.id)).map((meta) => ({
      meta,
      items: byCat.get(meta.id)!,
    }));
  }, [filtered]);

  useEffect(() => {
    onVisibleIdsChange?.(filtered.map((a) => a.id));
  }, [filtered, onVisibleIdsChange]);

  const activeAsset: AssetMeta =
    ASSET_BY_ID[activeId] ?? ASSET_BY_ID[DEFAULT_ASSET_ID] ?? ASSETS_CATALOG[0]!;

  const renderCard = (asset: AssetMeta) => {
    const active = asset.id === activeAsset.id;
    const topRightBadge = (
      <>
        {asset.hasAnimation && (
          <span
            aria-hidden="true"
            className="rounded-[var(--radius-inner)] bg-black/76 px-1.5 py-0.5 text-[9px] leading-none font-semibold text-[var(--accent)] uppercase backdrop-blur-[4px]"
          >
            Anim
          </span>
        )}
        <span
          aria-hidden="true"
          className="rounded-[var(--radius-inner)] bg-black/72 px-1.5 py-0.5 text-[9px] leading-none font-semibold text-[var(--text-secondary)] uppercase backdrop-blur-[4px]"
        >
          {asset.scale === "set" ? "Set" : "Prop"}
        </span>
      </>
    );

    return (
      <ShowcaseCard
        key={asset.id}
        ariaLabel={asset.label}
        title={asset.label}
        subtitle={asset.scale === "set" ? `${asset.includedItemIds?.length ?? 0} props` : asset.subpath}
        thumbUrl={getAssetThumbUrl(asset.id)}
        active={active}
        loading={active && assetLoading}
        topRightBadge={topRightBadge}
        fallbackVisual={<Boxes className="h-5 w-5 opacity-60" />}
        onSelect={() => {
          setFromSetId(null);
          onSelectAsset(asset.id);
        }}
        onPrefetch={onPrefetchAsset ? () => onPrefetchAsset(asset.id) : undefined}
      />
    );
  };

  return (
    <Tabs
      value={effectiveCategory}
      onValueChange={(next) => {
        if (next) setCategoryFilter(next as AssetCategoryNav);
      }}
      className="flex min-h-0 min-w-0 flex-1 flex-col"
    >
      <div className="flex shrink-0 flex-col gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-chrome)] px-3 py-2.5">
        <div className="relative flex items-center">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-[var(--text-muted)]"
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={`Search ${ASSETS_CATALOG.length} sets & props…`}
            aria-label="Search Assets"
            className="showcase-input h-8 w-full rounded-[var(--radius-mid)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] pr-7 pl-8 text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
          />
          {query && (
            <Button
              aria-label="Clear Asset Search"
              onClick={() => setQuery("")}
              className="ui-press absolute right-1 grid h-6 w-6 place-items-center rounded-[var(--radius-inner)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            >
              <X aria-hidden="true" className="h-3.5 w-3.5" />
            </Button>
          )}
        </div>

        <div className="flex items-center justify-between gap-2">
          <SegmentedControl
            aria-label="Asset Scale"
            value={scaleFilter}
            onValueChange={(next) => {
              if (next === "all" || next === "set" || next === "prop") {
                setScaleFilter(next);
                setCategoryFilter("all");
              }
            }}
          >
            <SegmentedControlIndicator />
            <SegmentedControlItem value="all" className="px-2.5 py-0.5 text-[11px] font-medium">
              All {ASSETS_CATALOG.length}
            </SegmentedControlItem>
            <SegmentedControlItem value="set" className="px-2.5 py-0.5 text-[11px] font-medium">
              Sets {SET_ASSETS.length}
            </SegmentedControlItem>
            <SegmentedControlItem value="prop" className="px-2.5 py-0.5 text-[11px] font-medium">
              Props {PROP_ASSETS.length}
            </SegmentedControlItem>
          </SegmentedControl>
          <span className="num text-[11px] font-medium text-[var(--text-muted)]">
            {filtered.length}
          </span>
        </div>

        <TabsList
          aria-label="Asset Category"
          className="scroll-contain flex flex-wrap items-center gap-1"
        >
          <TabsIndicator />
          <TabsTab
            value="all"
            className="relative z-10 inline-flex h-7 shrink-0 items-center rounded-[var(--radius-inner)] px-2 text-[11px] font-medium text-[var(--text-muted)] data-[selected]:text-[var(--text-primary)]"
          >
            All
          </TabsTab>
          {visibleCategories.map((cat) => (
            <TabsTab
              key={cat.id}
              value={cat.id}
              className="relative z-10 inline-flex h-7 shrink-0 items-center rounded-[var(--radius-inner)] px-2 text-[11px] font-medium text-[var(--text-muted)] data-[selected]:text-[var(--text-primary)]"
            >
              {cat.shortLabel}
            </TabsTab>
          ))}
        </TabsList>
      </div>

      <TabsPanel value={effectiveCategory} className="scroll-contain min-h-0 flex-1 overflow-y-auto px-3 py-3">
        {filtered.length === 0 ? (
          <div role="status" className="flex flex-col items-center justify-center gap-2 py-12 text-center">
            <p className="m-0 text-[12.5px] font-medium text-[var(--text-secondary)]">
              No assets match your filters.
            </p>
            <Button
              aria-label="Reset Asset Filters"
              onClick={() => {
                setQuery("");
                setScaleFilter("all");
                setCategoryFilter("all");
              }}
              className="ui-press ui-hover h-8 rounded-[var(--radius-mid)] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-[11.5px] font-medium text-[var(--text-primary)]"
            >
              Clear filters
            </Button>
          </div>
        ) : effectiveCategory === "all" && !trimmedQuery ? (
          <div className="flex flex-col gap-5">
            {grouped.map((group) => (
              <section key={group.meta.id} aria-label={`${group.meta.label} Assets`}>
                <div className="sticky top-0 z-10 mb-2 flex items-center justify-between rounded-[var(--radius-inner)] bg-[var(--bg-chrome)]/95 px-2 py-1 backdrop-blur-sm">
                  <h2 className="num m-0 text-[12px] font-semibold text-[var(--text-primary)]">
                    {group.meta.label}
                    <span className="ml-1.5 text-[11px] font-normal text-[var(--text-muted)]">
                      {group.items.length}
                    </span>
                  </h2>
                  <span className="text-[10px] font-medium text-[var(--text-muted)] uppercase">
                    {group.meta.scale}
                  </span>
                </div>
                <div className="showcase-grid">
                  {group.items.map(renderCard)}
                </div>
              </section>
            ))}
          </div>
        ) : (
          <div className="showcase-grid">
            {filtered.map(renderCard)}
          </div>
        )}
      </TabsPanel>

      <AssetDetailStrip
        activeAsset={activeAsset}
        assetTelemetry={assetTelemetry}
        fromSetId={fromSetId}
        copiedSnippet={copiedSnippet}
        onJumpToProp={(id, setId) => {
          setFromSetId(setId);
          onSelectAsset(id);
        }}
        onBackToSet={(setId) => {
          setFromSetId(null);
          onSelectAsset(setId);
        }}
        onCopySnippet={onCopySnippet}
      />
    </Tabs>
  );
});

export default AssetsPanel;
