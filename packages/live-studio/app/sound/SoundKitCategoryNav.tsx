import {
  Check,
  Footprints,
  Laugh,
  LayoutGrid,
  type LucideIcon,
  MousePointerClick,
  Music,
  Pencil,
  Plus,
  Trees,
  TrendingUp,
  Wind,
  Zap,
} from "lucide-react";
import { type KeyboardEvent as ReactKeyboardEvent, useRef } from "react";

import { Separator } from "@/components/ui/separator";
import { cn } from "@/lib/utils";

import {
  KIT_CATEGORIES,
  KIT_CATEGORY_IDS,
  type KitCategoryId,
} from "../../src/sound-kit-classify.mjs";
import { HorizontalScrollRail } from "./HorizontalScrollRail";
import type { KitCategoryCounts, KitCategoryFilter, KitViewTab } from "./sound-kit-view";

export interface CustomViewNavItem {
  id: string;
  name: string;
  icon: string;
  count: number;
}

export interface CustomViewNavProps {
  customViews?: readonly CustomViewNavItem[];
  activeCustomViewId?: string | null;
  onSelectCustomView?: (id: string) => void;
  onCreateCustomView?: () => void;
  onEditCustomView?: (id: string) => void;
}

const CATEGORY_FILTER_ORDER: readonly KitCategoryFilter[] = ["all", ...KIT_CATEGORY_IDS];

const KIT_CATEGORY_ICON: Record<KitCategoryId, LucideIcon> = {
  bgm: Music,
  whoosh: Wind,
  "pop-ui": MousePointerClick,
  impact: Zap,
  riser: TrendingUp,
  ambience: Trees,
  "foley-core": Footprints,
  "comedy-glitch": Laugh,
};

export function SoundKitCategoryButtons({
  tab,
  activeCategory,
  counts,
  onSelect,
  customViews,
  activeCustomViewId,
  onSelectCustomView,
  onCreateCustomView,
  onEditCustomView,
}: {
  tab: KitViewTab;
  activeCategory: KitCategoryFilter | null;
  counts: KitCategoryCounts;
  onSelect: (next: KitCategoryFilter) => void;
} & CustomViewNavProps) {
  const effectiveCategory = activeCustomViewId ? null : activeCategory;
  const countOf = (id: KitCategoryFilter) =>
    id === "all" ? counts.totals[tab] : counts.byCategory[id][tab];
  const showCustomSection = Boolean((customViews && customViews.length > 0) || onCreateCustomView);

  return (
    <>
      <button
        type="button"
        aria-current={effectiveCategory === "all" ? "true" : undefined}
        onClick={() => onSelect("all")}
        className={cn(
          "studio-press focus-visible:ring-ring flex h-7 w-full items-center justify-between gap-1.5 rounded-md px-2 text-start text-xs transition-colors duration-150 outline-none focus-visible:ring-2 motion-reduce:transition-none pointer-coarse:h-9",
          effectiveCategory === "all"
            ? "bg-raised-3 text-primary-text font-medium"
            : "text-foreground/80 hover:bg-card/80 hover:text-foreground",
        )}
      >
        <span className="flex min-w-0 items-center gap-1.5">
          <LayoutGrid
            aria-hidden
            className={cn(
              "size-3.5 flex-none",
              effectiveCategory === "all" ? "text-primary-text" : "text-muted-foreground",
            )}
          />
          <span className="truncate">All categories</span>
        </span>
        <span
          className={cn(
            "text-tag tabular-nums",
            effectiveCategory === "all" ? "text-primary-text" : "text-foreground/70",
          )}
        >
          {countOf("all").toLocaleString()}
        </span>
      </button>

      <Separator className="my-1" />

      {KIT_CATEGORIES.map((cat) => {
        const c = counts.byCategory[cat.id];
        const active = effectiveCategory === cat.id;
        const tabCount = countOf(cat.id);
        const Icon = KIT_CATEGORY_ICON[cat.id];
        return (
          <button
            key={cat.id}
            type="button"
            title={cat.hint}
            aria-current={active ? "true" : undefined}
            onClick={() => onSelect(cat.id)}
            className={cn(
              "studio-press focus-visible:ring-ring flex h-7 w-full items-center justify-between gap-1.5 rounded-md px-2 text-start text-xs transition-colors duration-150 outline-none focus-visible:ring-2 motion-reduce:transition-none pointer-coarse:h-9",
              active
                ? "bg-raised-3 text-primary-text font-medium"
                : "text-foreground/80 hover:bg-card/80 hover:text-foreground",
            )}
          >
            <span className="flex min-w-0 items-center gap-1.5">
              <Icon
                aria-hidden
                className={cn(
                  "size-3.5 flex-none",
                  active ? "text-primary-text" : "text-muted-foreground",
                )}
              />
              <span className="truncate">{cat.title}</span>
            </span>
            <span className="flex flex-none items-center gap-1 tabular-nums">
              {c.core > 0 && tab !== "core" && (
                <span className="text-tag text-ok-text inline-flex items-center gap-0.5 font-medium">
                  {c.core}
                  <Check aria-hidden className="size-2.5" />
                  <span className="sr-only"> in core</span>
                </span>
              )}
              <span className={cn("text-tag", active ? "text-primary-text" : "text-foreground/70")}>
                {tabCount.toLocaleString()}
              </span>
            </span>
          </button>
        );
      })}

      {showCustomSection && (
        <>
          <Separator className="my-1" />

          {customViews?.map((view) => {
            const active = activeCustomViewId === view.id;
            return (
              <div
                key={view.id}
                data-custom-view-item={view.id}
                className={cn(
                  "group/view flex h-7 w-full items-center gap-0.5 rounded-md transition-colors duration-150 motion-reduce:transition-none pointer-coarse:h-9",
                  active
                    ? "bg-raised-3 text-primary-text font-medium"
                    : "text-foreground/80 hover:bg-card/80 hover:text-foreground",
                )}
              >
                <button
                  type="button"
                  aria-current={active ? "true" : undefined}
                  title={view.name}
                  onClick={() => onSelectCustomView?.(view.id)}
                  className="studio-press focus-visible:ring-ring flex h-full min-w-0 flex-1 items-center justify-between gap-1.5 rounded-md px-2 text-start text-xs outline-none focus-visible:ring-2"
                >
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span aria-hidden className="flex-none text-xs leading-none">
                      {view.icon || "✨"}
                    </span>
                    <span className="truncate">{view.name}</span>
                  </span>
                  <span
                    className={cn(
                      "text-tag flex-none tabular-nums",
                      active ? "text-primary-text" : "text-foreground/70",
                    )}
                  >
                    {view.count.toLocaleString()}
                  </span>
                </button>
                {onEditCustomView && (
                  <button
                    type="button"
                    aria-label={`Edit view ${view.name}`}
                    title={`Edit ${view.name}`}
                    onClick={() => onEditCustomView(view.id)}
                    className="focus-visible:ring-ring text-muted-foreground hover:text-foreground me-1 inline-flex size-5 flex-none items-center justify-center rounded-sm opacity-0 transition-opacity outline-none group-focus-within/view:opacity-100 group-hover/view:opacity-100 focus-visible:opacity-100 focus-visible:ring-2"
                  >
                    <Pencil aria-hidden className="size-3" />
                  </button>
                )}
              </div>
            );
          })}

          {onCreateCustomView && (
            <button
              type="button"
              data-create-custom-view
              onClick={onCreateCustomView}
              className="studio-press focus-visible:ring-ring text-muted-foreground hover:bg-card/80 hover:text-foreground flex h-7 w-full items-center gap-1.5 rounded-md px-2 text-start text-xs transition-colors duration-150 outline-none focus-visible:ring-2 motion-reduce:transition-none pointer-coarse:h-9"
            >
              <Plus aria-hidden className="size-3.5 flex-none" />
              <span className="truncate">New view</span>
            </button>
          )}
        </>
      )}
    </>
  );
}

export function SoundKitCategoryRail({
  tab,
  category,
  counts,
  onSelect,
  customViews,
  activeCustomViewId,
  onSelectCustomView,
  onCreateCustomView,
  onEditCustomView,
}: {
  tab: KitViewTab;
  category: KitCategoryFilter;
  counts: KitCategoryCounts;
  onSelect: (next: KitCategoryFilter) => void;
} & CustomViewNavProps) {
  return (
    <nav
      aria-label="Core Sound Kit categories"
      className="border-border/50 flex w-46 flex-none flex-col gap-0.5 overflow-y-auto overscroll-contain border-e px-2 py-2.5 @max-[440px]:hidden"
    >
      <SoundKitCategoryButtons
        tab={tab}
        activeCategory={category}
        counts={counts}
        onSelect={onSelect}
        customViews={customViews}
        activeCustomViewId={activeCustomViewId}
        onSelectCustomView={onSelectCustomView}
        onCreateCustomView={onCreateCustomView}
        onEditCustomView={onEditCustomView}
      />
    </nav>
  );
}

export function SoundKitCategoryStrip({
  tab,
  category,
  counts,
  onSelect,
  customViews,
  activeCustomViewId,
  onSelectCustomView,
  onCreateCustomView,
  onEditCustomView,
}: {
  tab: KitViewTab;
  category: KitCategoryFilter;
  counts: KitCategoryCounts;
  onSelect: (next: KitCategoryFilter) => void;
} & CustomViewNavProps) {
  const radioRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const effectiveCategory = activeCustomViewId ? null : category;
  const countOf = (id: KitCategoryFilter) =>
    id === "all" ? counts.totals[tab] : counts.byCategory[id][tab];
  const edgesKey = `${tab}:${category}:${activeCustomViewId ?? ""}:${customViews?.length ?? 0}:${counts.totals.core}:${counts.totals.inbox}:${counts.totals.pass}:${counts.totals.popular}:${counts.totals.ban}`;

  const handleRadioKeyDown = (e: ReactKeyboardEvent<HTMLButtonElement>, idx: number) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft" && e.key !== "Home" && e.key !== "End") {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    const len = CATEGORY_FILTER_ORDER.length;
    const nextIdx =
      e.key === "Home"
        ? 0
        : e.key === "End"
          ? len - 1
          : (idx + (e.key === "ArrowRight" ? 1 : -1) + len) % len;
    const next = CATEGORY_FILTER_ORDER[nextIdx];
    if (!next) return;
    onSelect(next);
    radioRefs.current[nextIdx]?.focus();
  };

  return (
    <div className="@min-[441px]:hidden">
      <HorizontalScrollRail
        label="Core Sound Kit categories"
        leftLabel="Scroll categories left"
        rightLabel="Scroll categories right"
        edgesKey={edgesKey}
        className="gap-1"
      >
        <button
          ref={(el) => {
            radioRefs.current[0] = el;
          }}
          type="button"
          role="radio"
          tabIndex={effectiveCategory === "all" || effectiveCategory === null ? 0 : -1}
          aria-checked={effectiveCategory === "all"}
          onKeyDown={(e) => handleRadioKeyDown(e, 0)}
          onClick={() => onSelect("all")}
          className={cn(
            "focus-visible:ring-ring studio-press flex h-7 flex-none items-center gap-1 rounded-full border px-2.5 text-xs font-medium whitespace-nowrap transition-colors outline-none focus-visible:ring-2 motion-reduce:transition-none",
            effectiveCategory === "all"
              ? "border-primary/45 bg-tint text-primary-text"
              : "border-border/60 text-foreground/80 hover:border-border hover:text-foreground bg-transparent",
          )}
        >
          <LayoutGrid aria-hidden className="size-3 flex-none opacity-80" />
          <span>All</span>
          <span
            className={cn(
              "text-tag tabular-nums",
              effectiveCategory === "all" ? "text-primary-text/90" : "text-muted-foreground",
            )}
          >
            {countOf("all").toLocaleString()}
          </span>
        </button>
        {KIT_CATEGORIES.map((cat, idx) => {
          const active = effectiveCategory === cat.id;
          const radioIdx = idx + 1;
          const Icon = KIT_CATEGORY_ICON[cat.id];
          return (
            <button
              key={cat.id}
              ref={(el) => {
                radioRefs.current[radioIdx] = el;
              }}
              type="button"
              role="radio"
              tabIndex={active ? 0 : -1}
              aria-checked={active}
              title={cat.hint}
              onKeyDown={(e) => handleRadioKeyDown(e, radioIdx)}
              onClick={() => onSelect(cat.id)}
              className={cn(
                "focus-visible:ring-ring studio-press flex h-7 flex-none items-center gap-1 rounded-full border px-2.5 text-xs font-medium whitespace-nowrap transition-colors outline-none focus-visible:ring-2 motion-reduce:transition-none",
                active
                  ? "border-primary/45 bg-tint text-primary-text"
                  : "border-border/60 text-foreground/80 hover:border-border hover:text-foreground bg-transparent",
              )}
            >
              <Icon aria-hidden className="size-3 flex-none opacity-80" />
              <span>{cat.title}</span>
              <span
                className={cn(
                  "text-tag tabular-nums",
                  active ? "text-primary-text/90" : "text-muted-foreground",
                )}
              >
                {countOf(cat.id).toLocaleString()}
              </span>
            </button>
          );
        })}

        {customViews?.map((view) => {
          const active = activeCustomViewId === view.id;
          return (
            <div
              key={view.id}
              className={cn(
                "flex h-7 flex-none items-center rounded-full border transition-colors",
                active
                  ? "border-primary/45 bg-tint text-primary-text"
                  : "border-border/60 text-foreground/80 hover:border-border hover:text-foreground bg-transparent",
              )}
            >
              <button
                type="button"
                aria-pressed={active}
                title={view.name}
                onClick={() => onSelectCustomView?.(view.id)}
                className="focus-visible:ring-ring studio-press flex h-full items-center gap-1 rounded-full px-2.5 text-xs font-medium whitespace-nowrap outline-none focus-visible:ring-2"
              >
                <span aria-hidden className="text-xs leading-none">
                  {view.icon || "✨"}
                </span>
                <span>{view.name}</span>
                <span
                  className={cn(
                    "text-tag tabular-nums",
                    active ? "text-primary-text/90" : "text-muted-foreground",
                  )}
                >
                  {view.count.toLocaleString()}
                </span>
              </button>
              {onEditCustomView && active && (
                <button
                  type="button"
                  aria-label={`Edit view ${view.name}`}
                  title={`Edit ${view.name}`}
                  onClick={() => onEditCustomView(view.id)}
                  className="focus-visible:ring-ring text-primary-text/80 hover:text-primary-text me-1.5 inline-flex size-4 items-center justify-center rounded-full outline-none focus-visible:ring-2"
                >
                  <Pencil aria-hidden className="size-2.5" />
                </button>
              )}
            </div>
          );
        })}

        {onCreateCustomView && (
          <button
            type="button"
            data-create-custom-view
            onClick={onCreateCustomView}
            className="focus-visible:ring-ring studio-press border-border/60 text-muted-foreground hover:border-border hover:text-foreground flex h-7 flex-none items-center gap-1 rounded-full border border-dashed px-2.5 text-xs font-medium whitespace-nowrap transition-colors outline-none focus-visible:ring-2"
          >
            <Plus aria-hidden className="size-3 flex-none" />
            <span>New view</span>
          </button>
        )}
      </HorizontalScrollRail>
    </div>
  );
}
