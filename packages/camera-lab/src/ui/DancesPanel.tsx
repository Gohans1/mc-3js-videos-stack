import { Button } from "@ui-sdk/react/button";
import {
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
} from "@ui-sdk/react/segmented-control";
import { ExternalLink, Music2, Search, X } from "lucide-react";
import { memo, useEffect, useMemo, useState } from "react";

import { DANCE_CATALOG, DEFAULT_DANCE_ID } from "../dances/catalog.generated";
import type { DanceTier } from "../domains/types";
import { getDanceThumbUrl } from "../thumbs";
import type { DanceMeta } from "../types";
import { ShowcaseCard } from "./ShowcaseCard";

type DanceTierFilter = "all" | DanceTier;

interface DancesPanelProps {
  activeId: string;
  danceLoading: boolean;
  onSelectDance: (id: string) => void;
  onPrefetchDance: (id: string) => void;
  onVisibleIdsChange?: (ids: readonly string[]) => void;
}

const TIER_FILTERS: readonly { id: DanceTierFilter; label: string }[] = [
  { id: "all", label: `All ${DANCE_CATALOG.length}` },
  { id: "S", label: "S" },
  { id: "A", label: "A" },
  { id: "B", label: "B" },
] as const;

export const DancesPanel = memo(function DancesPanel({
  activeId,
  danceLoading,
  onSelectDance,
  onPrefetchDance,
  onVisibleIdsChange,
}: DancesPanelProps) {
  const [tierFilter, setTierFilter] = useState<DanceTierFilter>("all");
  const [query, setQuery] = useState("");
  const trimmedQuery = query.trim().toLowerCase();

  const filtered = useMemo(
    () =>
      DANCE_CATALOG.filter((dance) => {
        if (tierFilter !== "all" && dance.tier !== tierFilter) return false;
        if (!trimmedQuery) return true;
        return (
          dance.title.toLowerCase().includes(trimmedQuery) ||
          dance.id.toLowerCase().includes(trimmedQuery) ||
          dance.mood.toLowerCase().includes(trimmedQuery) ||
          dance.aliases.some((a) => a.toLowerCase().includes(trimmedQuery))
        );
      }),
    [tierFilter, trimmedQuery],
  );

  useEffect(() => {
    onVisibleIdsChange?.(filtered.map((d) => d.id));
  }, [filtered, onVisibleIdsChange]);

  const activeDance: DanceMeta =
    DANCE_CATALOG.find((d) => d.id === activeId) ??
    DANCE_CATALOG.find((d) => d.id === DEFAULT_DANCE_ID) ??
    DANCE_CATALOG[0]!;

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
            placeholder="Search 17 dances…"
            aria-label="Search Dances"
            className="showcase-input h-8 w-full rounded-[var(--radius-mid)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] pr-7 pl-8 text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
          />
          {query && (
            <Button
              aria-label="Clear Dance Search"
              onClick={() => setQuery("")}
              className="ui-press absolute right-1 grid h-6 w-6 place-items-center rounded-[var(--radius-inner)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            >
              <X aria-hidden="true" className="h-3.5 w-3.5" />
            </Button>
          )}
        </div>

        <div className="flex items-center justify-between gap-2">
          <SegmentedControl
            aria-label="Dance Tier"
            value={tierFilter}
            onValueChange={(next) => {
              if (next === "all" || next === "S" || next === "A" || next === "B") {
                setTierFilter(next);
              }
            }}
          >
            <SegmentedControlIndicator />
            {TIER_FILTERS.map((item) => (
              <SegmentedControlItem
                key={item.id}
                value={item.id}
                className="px-2.5 py-0.5 text-[11px] font-medium"
              >
                {item.label}
              </SegmentedControlItem>
            ))}
          </SegmentedControl>

          <span className="num text-[11px] font-medium text-[var(--text-muted)]">
            {filtered.length} clips
          </span>
        </div>
      </div>

      <div className="scroll-contain min-h-0 flex-1 overflow-y-auto px-3 py-3">
        {filtered.length === 0 ? (
          <div role="status" className="flex flex-col items-center justify-center gap-2 py-12 text-center">
            <p className="m-0 text-[12.5px] font-medium text-[var(--text-secondary)]">
              No dances match your search.
            </p>
            <Button
              aria-label="Reset Dance Filters"
              onClick={() => {
                setQuery("");
                setTierFilter("all");
              }}
              className="ui-press ui-hover h-8 rounded-[var(--radius-mid)] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-[11.5px] font-medium text-[var(--text-primary)]"
            >
              Clear filters
            </Button>
          </div>
        ) : (
          <div className="showcase-grid">
            {filtered.map((dance) => {
              const active = dance.id === activeDance.id;
              const subtitle = `${dance.durationSec.toFixed(1)}s${
                typeof dance.bpm === "number" ? ` · ${Math.round(dance.bpm)} BPM` : ""
              }`;
              return (
                <ShowcaseCard
                  key={dance.id}
                  ariaLabel={dance.title}
                  title={dance.title}
                  subtitle={subtitle}
                  thumbUrl={getDanceThumbUrl(dance.id)}
                  active={active}
                  loading={active && danceLoading}
                  topRightBadge={
                    <span
                      aria-hidden="true"
                      className={[
                        "rounded-[var(--radius-inner)] px-1.5 py-0.5 text-[9.5px] leading-none font-semibold uppercase backdrop-blur-[4px]",
                        active
                          ? "bg-[var(--accent)] text-[var(--accent-ink)]"
                          : "bg-black/72 text-[var(--text-primary)]",
                      ].join(" ")}
                    >
                      {dance.tier}
                    </span>
                  }
                  fallbackVisual={<Music2 className="h-5 w-5 opacity-60" />}
                  onSelect={() => onSelectDance(dance.id)}
                  onPrefetch={() => onPrefetchDance(dance.id)}
                />
              );
            })}
          </div>
        )}
      </div>

      <div className="shrink-0 border-t border-[var(--border-subtle)] bg-[var(--bg-chrome)] px-3.5 py-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="truncate text-[12.5px] font-semibold text-[var(--text-primary)]">
            {activeDance.title}
          </span>
          <span className="shrink-0 rounded-[var(--radius-inner)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-muted)]">
            {activeDance.id}
          </span>
        </div>
        <p className="mt-1 line-clamp-2 text-[11px] leading-snug text-[var(--text-secondary)]">
          {activeDance.signatureMoves}
        </p>
        <div className="mt-1.5 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-[10.5px] text-[var(--text-muted)]">
          {activeDance.aliases.length > 0 && (
            <span className="truncate">aka {activeDance.aliases.slice(0, 3).join(", ")}</span>
          )}
          <a
            href={activeDance.credit.url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 truncate hover:text-[var(--text-primary)]"
          >
            <span>
              {activeDance.credit.author} · {activeDance.credit.license}
            </span>
            <ExternalLink aria-hidden="true" className="h-2.5 w-2.5 shrink-0" />
          </a>
        </div>
      </div>
    </div>
  );
});

export default DancesPanel;
