import { Button } from "@ui-sdk/react/button";
import {
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
} from "@ui-sdk/react/segmented-control";
import { Check, Copy, Globe, Search, X } from "lucide-react";
import { memo, useMemo, useState } from "react";

import {
  formatWorldMb,
  formatWorldSize,
  WORLD_KIND_LABEL,
  worldItemKey,
  worldItemThumbUrl,
} from "../worlds/worlds";
import type { WorldItem, WorldItemKind, WorldMeta } from "../worlds/types";
import { ShowcaseCard } from "./ShowcaseCard";

type KindFilter = "all" | WorldItemKind;

interface WorldsPanelProps {
  world: WorldMeta | null;
  loading: boolean;
  error: string | null;
  activeKey: string | null;
  copiedCommand: boolean;
  onSelect: (item: WorldItem) => void;
  onCopyCommand: (item: WorldItem) => void;
}

export const WorldsPanel = memo(function WorldsPanel({
  world,
  loading,
  error,
  activeKey,
  copiedCommand,
  onSelect,
  onCopyCommand,
}: WorldsPanelProps) {
  const [kindFilter, setKindFilter] = useState<KindFilter>("all");
  const [query, setQuery] = useState("");

  const items = world?.items ?? [];
  const counts = useMemo(
    () => ({
      area: items.filter((i) => i.kind === "area").length,
      corner: items.filter((i) => i.kind === "corner").length,
      object: items.filter((i) => i.kind === "object").length,
    }),
    [items],
  );

  const trimmedQuery = query.trim().toLowerCase();
  const filtered = useMemo(
    () =>
      items.filter((item) => {
        if (kindFilter !== "all" && item.kind !== kindFilter) return false;
        if (!trimmedQuery) return true;
        return (
          item.label.toLowerCase().includes(trimmedQuery) ||
          item.id.toLowerCase().includes(trimmedQuery) ||
          (item.about?.toLowerCase().includes(trimmedQuery) ?? false) ||
          (item.area?.toLowerCase().includes(trimmedQuery) ?? false)
        );
      }),
    [items, kindFilter, trimmedQuery],
  );

  const activeItem = items.find((item) => worldItemKey(item) === activeKey) ?? null;

  if (loading) {
    return (
      <div role="status" className="flex flex-1 items-center justify-center p-6 text-[12px] text-[var(--text-muted)]">
        Loading worlds…
      </div>
    );
  }

  if (error || !world) {
    return (
      <div role="alert" className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
        <p className="m-0 text-[12.5px] font-medium text-[var(--text-secondary)]">
          {error ?? "No worlds found."}
        </p>
        <p className="m-0 text-[11px] text-[var(--text-muted)]">
          Run <span className="font-mono">bun run sync:worlds</span> in packages/camera-lab.
        </p>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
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
            placeholder={`Search ${items.length} areas, corners & objects…`}
            aria-label="Search Worlds"
            className="showcase-input h-8 w-full rounded-[var(--radius-mid)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] pr-7 pl-8 text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
          />
          {query && (
            <Button
              aria-label="Clear World Search"
              onClick={() => setQuery("")}
              className="ui-press absolute right-1 grid h-6 w-6 place-items-center rounded-[var(--radius-inner)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            >
              <X aria-hidden="true" className="h-3.5 w-3.5" />
            </Button>
          )}
        </div>

        <div className="flex items-center justify-between gap-2">
          <SegmentedControl
            aria-label="World Item Kind"
            value={kindFilter}
            onValueChange={(next) => {
              if (next === "all" || next === "area" || next === "corner" || next === "object") {
                setKindFilter(next);
              }
            }}
          >
            <SegmentedControlIndicator />
            <SegmentedControlItem value="all" className="px-2 py-0.5 text-[11px] font-medium">
              All {items.length}
            </SegmentedControlItem>
            <SegmentedControlItem value="area" className="px-2 py-0.5 text-[11px] font-medium">
              Areas {counts.area}
            </SegmentedControlItem>
            <SegmentedControlItem value="corner" className="px-2 py-0.5 text-[11px] font-medium">
              Corners {counts.corner}
            </SegmentedControlItem>
            <SegmentedControlItem value="object" className="px-2 py-0.5 text-[11px] font-medium">
              Objects {counts.object}
            </SegmentedControlItem>
          </SegmentedControl>
          <span className="num text-[11px] font-medium text-[var(--text-muted)]">
            {filtered.length}
          </span>
        </div>
      </div>

      <div className="scroll-contain min-h-0 flex-1 overflow-y-auto px-3 py-3">
        {filtered.length === 0 ? (
          <div role="status" className="flex flex-col items-center justify-center gap-2 py-12 text-center">
            <p className="m-0 text-[12.5px] font-medium text-[var(--text-secondary)]">
              Nothing in {world.label} matches your filters.
            </p>
            <Button
              aria-label="Reset World Filters"
              onClick={() => {
                setQuery("");
                setKindFilter("all");
              }}
              className="ui-press ui-hover h-8 rounded-[var(--radius-mid)] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-[11.5px] font-medium text-[var(--text-primary)]"
            >
              Clear filters
            </Button>
          </div>
        ) : (
          <div className="showcase-grid">
            {filtered.map((item) => {
              const key = worldItemKey(item);
              const thumb = worldItemThumbUrl(item);
              return (
                <ShowcaseCard
                  key={key}
                  ariaLabel={item.label}
                  title={item.label}
                  subtitle={`${formatWorldSize(item.size)} · ${formatWorldMb(item.mb)}`}
                  thumbUrl={thumb ?? ""}
                  active={key === activeKey}
                  topRightBadge={
                    <span
                      aria-hidden="true"
                      className="rounded-[var(--radius-inner)] bg-black/72 px-1.5 py-0.5 text-[9px] leading-none font-semibold text-[var(--text-secondary)] uppercase backdrop-blur-[4px]"
                    >
                      {WORLD_KIND_LABEL[item.kind]}
                    </span>
                  }
                  fallbackVisual={<Globe className="h-5 w-5 opacity-60" />}
                  onSelect={() => onSelect(item)}
                />
              );
            })}
          </div>
        )}
      </div>

      {activeItem && (
        <div className="shrink-0 border-t border-[var(--border-subtle)] bg-[var(--bg-chrome)] px-3.5 py-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <span className="truncate text-[12.5px] font-semibold text-[var(--text-primary)]">
                {activeItem.label}
              </span>
              <span className="shrink-0 rounded-[var(--radius-inner)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[9.5px] font-semibold text-[var(--text-muted)] uppercase">
                {WORLD_KIND_LABEL[activeItem.kind]}
              </span>
            </div>
            <Button
              aria-label="Copy World Command"
              onClick={() => onCopyCommand(activeItem)}
              className="ui-press ui-hover inline-flex h-7 shrink-0 items-center gap-1.5 rounded-[var(--radius-inner)] border border-[var(--accent-edge)] bg-[var(--accent-surface)] px-2.5 text-[11px] font-semibold text-[var(--text-primary)]"
            >
              {copiedCommand ? (
                <Check aria-hidden="true" className="h-3 w-3 text-[var(--accent)]" />
              ) : (
                <Copy aria-hidden="true" className="h-3 w-3 text-[var(--accent)]" />
              )}
              <span>Copy Command</span>
            </Button>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10.5px] text-[var(--text-muted)]">
            <span className="font-mono text-[var(--text-secondary)]">{activeItem.id}</span>
            <span>·</span>
            <span className="num">{formatWorldSize(activeItem.size)}</span>
            <span>·</span>
            <span className="num">{formatWorldMb(activeItem.mb)}</span>
            <span>·</span>
            <span className="num">{activeItem.files} files</span>
          </div>
          <div className="mt-1.5 truncate rounded-[var(--radius-inner)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 font-mono text-[10.5px] text-[var(--text-secondary)]">
            {activeItem.command}
          </div>
        </div>
      )}
    </div>
  );
});

export default WorldsPanel;
