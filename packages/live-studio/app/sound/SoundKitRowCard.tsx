import {
  ArrowDownToLine,
  ArrowLeftRight,
  Ban,
  Check,
  Columns2,
  Globe,
  Loader2,
  MoreHorizontal,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Sparkles,
  Star,
  StickyNote,
  Tag,
  Trash2,
} from "lucide-react";
import { memo, type PointerEvent as ReactPointerEvent } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

import type { KitCategoryId, KitStatus } from "../../src/sound-kit-classify.mjs";
import { Tip } from "../components/Tip";
import { toggleFavorite } from "../core/favorites";
import { useStudio } from "../core/store";
import { startCarry } from "./lanes";
import { originOf, originTitle } from "./library-view";
import { lightSounds, pickNamesUses, useCountOfNames } from "./sound";
import { isKitRowDragStartTarget, type KitRow, type KitViewTab } from "./sound-kit-view";
import { SoundMetaPopoverContent } from "./SoundMetaPopover";
import { StarRatingPicker } from "./StarRatingPicker";

export { StarRatingPicker };

export const KitRowCard = memo(function KitRowCard({
  row,
  tab,
  isFocused,
  isPlaying,
  isTimelineSelected = false,
  isRevealed = false,
  hasSelectedClip,
  selectedClipCount = 0,
  similarOpen,
  metaOpen,
  showStatusBadges,
  availableTags = [],
  onFocus,
  onStartCarry,
  onTogglePlay,
  onToggleMeta,
  onTriage,
  onRate,
  onRestorePass,
  onToggleAb,
  onToggleSimilar,
  onApply,
  onBatchSwitch,
  promotingGlobal = false,
  onPromoteGlobal,
  onRemove,
  onSaveDisplayName,
  onSaveCategory,
  onSaveTags,
  onSaveNote,
}: {
  row: KitRow;
  tab: KitViewTab;
  isFocused: boolean;
  isPlaying: boolean;
  isTimelineSelected?: boolean;
  isRevealed?: boolean;
  hasSelectedClip: boolean;
  selectedClipCount?: number;
  similarOpen: boolean;
  metaOpen: boolean;
  showStatusBadges?: boolean;
  availableTags?: readonly string[];
  onFocus: () => void;
  onStartCarry?: () => void;
  onTogglePlay: () => void;
  onToggleMeta: () => void;
  onTriage: (status: KitStatus) => void;
  onRate?: (rating: number) => void;
  onRestorePass: () => void;
  onToggleAb: () => void;
  onToggleSimilar: () => void;
  onApply: () => void;
  onBatchSwitch?: () => void;
  promotingGlobal?: boolean;
  onPromoteGlobal?: () => void;
  onRemove: () => void;
  onSaveDisplayName?: (displayName: string) => void;
  onSaveCategory?: (category: KitCategoryId) => void;
  onSaveTags: (tags: string[]) => void;
  onSaveNote: (note: string) => void;
}) {
  const slotLetter = row.abIndex >= 0 ? String.fromCharCode(65 + row.abIndex) : null;
  const isPassed = row.status === "pass";
  const isBanned = row.status === "ban";
  const isCore = row.status === "core";
  const canPass = row.status === null || row.status === "inbox";
  const canDrag = !row.missingFromLibrary && !isBanned;
  const showBadges = showStatusBadges ?? tab === "popular";
  const uses = useCountOfNames(row.variantIds);
  const hasMeta = row.tags.length > 0 || row.note.length > 0 || row.displayName.length > 0;
  const isFavorite = useStudio((s) => s.favorites.sounds.includes(row.favoriteId));

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!canDrag || e.button !== 0 || !isKitRowDragStartTarget(e.target)) return;
    e.preventDefault();
    getSelection()?.removeAllRanges();
    const x0 = e.clientX;
    const y0 = e.clientY;
    const focusEl = e.currentTarget.querySelector<HTMLElement>("[data-kit-row-focus]");
    let carried = false;
    const stop = (ev: PointerEvent) => {
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", stop);
      removeEventListener("pointercancel", stop);
      if (ev.type === "pointerup" && !carried) {
        onFocus();
        focusEl?.focus({ preventScroll: true });
      }
    };
    const move = (ev: PointerEvent) => {
      if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return;
      carried = true;
      stop(ev);
      onStartCarry?.();
      startCarry(row.id, ev);
    };
    addEventListener("pointermove", move);
    addEventListener("pointerup", stop);
    addEventListener("pointercancel", stop);
  };

  return (
    <div
      data-kit-row={row.id}
      data-kit-status={row.status ?? "unreviewed"}
      data-timeline-selected={isTimelineSelected || undefined}
      onPointerDown={canDrag ? handlePointerDown : undefined}
      onDragStart={(e) => e.preventDefault()}
      onPointerEnter={() => lightSounds(row.variantIds)}
      onPointerLeave={() => lightSounds(null)}
      className={cn(
        "group flex h-full min-w-0 flex-col overflow-hidden rounded-lg border px-2.5 py-2 transition-colors duration-150 motion-reduce:transition-none",
        canDrag && "cursor-grab touch-none active:cursor-grabbing",
        isRevealed
          ? "border-primary bg-tint/45 ring-primary/50 ring-2"
          : isTimelineSelected
            ? "border-primary/70 bg-tint/25 ring-primary/35 ring-1"
            : isPlaying
              ? "border-primary/75 bg-raised-3"
              : isFocused
                ? "border-primary/45 bg-raised-3/70"
                : isPassed || isBanned
                  ? "border-border/55 bg-card/45 hover:bg-raised-3/45 border-dashed"
                  : "border-border bg-card/85 hover:border-raised-4/50 hover:bg-raised-3",
      )}
    >
      <div className="flex min-h-11 flex-1 items-start gap-2">
        <Tip label={isPlaying ? "Pause preview" : "Preview audio"}>
          <Button
            variant="cover"
            size="cover"
            className="mt-0.5 flex-none"
            disabled={row.missingFromLibrary}
            aria-pressed={isPlaying}
            aria-label={`${isPlaying ? "Pause" : "Play"} ${row.title}`}
            onClick={onTogglePlay}
          >
            <span aria-hidden className="grid place-items-center">
              <Play
                className={cn(
                  "col-start-1 row-start-1 translate-x-[0.5px] fill-current transition-opacity duration-150 motion-reduce:transition-none",
                  isPlaying && "opacity-0",
                )}
              />
              <Pause
                className={cn(
                  "col-start-1 row-start-1 fill-current transition-opacity duration-150 motion-reduce:transition-none",
                  !isPlaying && "opacity-0",
                )}
              />
            </span>
          </Button>
        </Tip>

        <div className="flex min-w-0 flex-1 flex-col justify-between gap-1 self-stretch">
          <div className="flex min-h-6 items-start gap-1">
            <button
              type="button"
              data-kit-row-focus
              onClick={onFocus}
              onFocus={(e) => {
                if (e.currentTarget.matches(":focus-visible")) onFocus();
              }}
              title={
                [
                  row.title,
                  row.displayName && row.originalTitle !== row.title
                    ? `Original: ${row.originalTitle}`
                    : "",
                  row.note ? `Note: ${row.note}` : "",
                ]
                  .filter(Boolean)
                  .join("\n")
              }
              className="focus-visible:ring-ring flex min-w-0 flex-1 flex-col items-start rounded py-0.5 text-start outline-none focus-visible:ring-2"
            >
              <span
                className={cn(
                  "text-ui min-w-0 w-full leading-snug font-medium wrap-anywhere",
                  row.note ? "line-clamp-1" : "line-clamp-2",
                  isPassed || isBanned ? "text-foreground/80" : "text-foreground",
                )}
              >
                {row.title}
              </span>
              {row.note && (
                <span className="text-primary-text/85 text-tag flex w-full min-w-0 items-center gap-1 leading-tight">
                  <StickyNote aria-hidden className="size-3 flex-none opacity-80" />
                  <span className="min-w-0 truncate">{row.note}</span>
                </span>
              )}
            </button>

            <div className="ms-auto flex flex-none items-center gap-1">
              <Popover open={metaOpen} onOpenChange={(open) => { if (open !== metaOpen) onToggleMeta(); }}>
                <Tip
                  label={
                    row.note
                      ? `Note: ${row.note}`
                      : hasMeta
                        ? "Edit name, tags & note"
                        : "Rename, tag & note"
                  }
                >
                  <PopoverTrigger
                    render={
                      <Button
                        variant="card-action"
                        size="icon-sm"
                        aria-pressed={hasMeta || metaOpen}
                        aria-label={`Name, tags and note for ${row.title}`}
                      />
                    }
                  >
                    <StickyNote className={cn(hasMeta && "text-primary-text")} />
                  </PopoverTrigger>
                </Tip>
                <PopoverContent align="end" className="w-80">
                  <SoundMetaPopoverContent
                    id={row.id}
                    originalTitle={row.originalTitle}
                    displayName={row.displayName}
                    category={row.category}
                    tags={row.tags}
                    note={row.note}
                    availableTags={availableTags}
                    meta={{
                      vaultCategory: row.libraryItem?.category,
                      sourceLabel: row.sourceLabel,
                      originLabel: row.libraryItem ? originTitle(originOf(row.libraryItem)) : undefined,
                      license: row.libraryItem?.license,
                      durationLabel: row.durationLabel,
                      variantCount: row.variantCount,
                      kind: row.kind,
                    }}
                    onSaveDisplayName={(next) => onSaveDisplayName?.(next)}
                    onSaveCategory={onSaveCategory}
                    onSaveTags={onSaveTags}
                    onSaveNote={onSaveNote}
                  />
                </PopoverContent>
              </Popover>

              {row.missingFromLibrary && onPromoteGlobal && (
                <Tip label="Add this sound to Global library so every film can play and use it">
                  <Button
                    variant="secondary"
                    size="xs"
                    disabled={promotingGlobal}
                    aria-busy={promotingGlobal}
                    aria-label={`Add ${row.title} to Global library`}
                    onClick={onPromoteGlobal}
                  >
                    {promotingGlobal ? (
                      <Loader2 data-icon="inline-start" className="motion-safe:animate-spin" />
                    ) : (
                      <Globe data-icon="inline-start" />
                    )}
                    Global
                  </Button>
                </Tip>
              )}

              {!row.missingFromLibrary && !isBanned && (
                selectedClipCount >= 1 && onBatchSwitch ? (
                  <Tip
                    label={
                      selectedClipCount > 1
                        ? `Switch all ${selectedClipCount} selected clips on timeline to ${row.title}`
                        : `Switch selected clip on timeline to ${row.title}`
                    }
                  >
                    <Button
                      variant="secondary"
                      size="xs"
                      aria-label={
                        selectedClipCount > 1
                          ? `Switch ${selectedClipCount} selected clips to ${row.title}`
                          : `Switch selected clip to ${row.title}`
                      }
                      onClick={onBatchSwitch}
                    >
                      <ArrowLeftRight data-icon="inline-start" />
                      {selectedClipCount > 1 ? `Switch ${selectedClipCount}` : "Switch"}
                    </Button>
                  </Tip>
                ) : (
                  <Tip label={hasSelectedClip ? "Swap onto selected clip" : "Add to track"}>
                    <Button
                      variant="card-action"
                      size="icon-sm"
                      aria-label={
                        hasSelectedClip
                          ? `Swap selected clip to ${row.title}`
                          : `Add ${row.title} at playhead`
                      }
                      onClick={onApply}
                    >
                      <Plus />
                    </Button>
                  </Tip>
                )
              )}

              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <Button
                      variant="card-action"
                      size="icon-sm"
                      aria-label={`More actions for ${row.title}`}
                    />
                  }
                >
                  <MoreHorizontal />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-52">
                  {!isBanned && (
                    <DropdownMenuItem onClick={onToggleAb}>
                      <Columns2 />
                      <span>
                        {slotLetter ? `Remove from A/B (${slotLetter})` : "Add to A/B tray"}
                      </span>
                      <DropdownMenuShortcut>A</DropdownMenuShortcut>
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuItem onClick={onToggleSimilar}>
                    <Sparkles />
                    <span>{similarOpen ? "Hide similar sounds" : "Find similar sounds"}</span>
                    <DropdownMenuShortcut>S</DropdownMenuShortcut>
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={onToggleMeta}>
                    <Tag />
                    <span>{metaOpen ? "Hide name, tags & note" : "Name, tags & note"}</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => toggleFavorite("sounds", row.favoriteId, row.title)}
                  >
                    <Star className={cn(isFavorite && "text-favorite fill-current")} />
                    <span>{isFavorite ? "Remove from Favorites" : "Add to Favorites"}</span>
                  </DropdownMenuItem>
                  {uses > 0 && (
                    <DropdownMenuItem onClick={() => pickNamesUses(row.variantIds, row.title)}>
                      <span>Select {uses > 1 ? `${uses} clips` : "clip"} on timeline</span>
                    </DropdownMenuItem>
                  )}
                  {isCore && (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem onClick={() => onTriage("ban")} variant="destructive">
                        <Ban />
                        <span>Ban from AI search</span>
                        <DropdownMenuShortcut>X</DropdownMenuShortcut>
                      </DropdownMenuItem>
                    </>
                  )}
                  {(row.missingFromLibrary ||
                    Boolean(row.libraryItem?.audioAssetKind) ||
                    row.libraryItem?.source === "film") &&
                    onPromoteGlobal && (
                      <DropdownMenuItem disabled={promotingGlobal} onClick={onPromoteGlobal}>
                        <Globe />
                        <span>Add to Global library</span>
                      </DropdownMenuItem>
                    )}
                  {row.status !== null && tab !== "popular" && (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem onClick={onRemove} variant="destructive">
                        <Trash2 />
                        <span>Remove from kit</span>
                      </DropdownMenuItem>
                    </>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>

          <div className="mt-auto flex min-h-6 min-w-0 flex-wrap items-center justify-between gap-1.5">
            <span className="text-muted-foreground flex min-w-0 flex-1 items-center gap-x-1.5 overflow-hidden text-xs leading-snug tabular-nums">
              {isTimelineSelected && <Badge variant="audio">Selected</Badge>}
              {showBadges && isCore && <Badge variant="done">Core</Badge>}
              {isPassed && <Badge variant="tag">Passed</Badge>}
              {showBadges && isBanned && <Badge variant="claim">Banned</Badge>}
              {slotLetter && <Badge variant="tag-mono">A/B {slotLetter}</Badge>}
              {row.tags.slice(0, 2).map((tag) => (
                <Badge key={tag} variant="tag">
                  #{tag}
                </Badge>
              ))}
              {row.tags.length > 2 && <Badge variant="tag">+{row.tags.length - 2}</Badge>}
              <span className="min-w-0 truncate">
                {row.category} · {row.sourceLabel}
              </span>
              <span className="flex-none">{row.durationLabel}</span>
              {row.variantCount > 1 && (
                <span className="flex-none">{row.variantCount}t</span>
              )}
              {(row.wins > 0 || row.losses > 0) && (
                <span className="hidden flex-none @min-[700px]:inline">
                  Elo {Math.round(row.elo)}
                </span>
              )}
            </span>

            <div className="ms-auto flex flex-none items-center gap-1">
              {isCore && onRate && (
                <StarRatingPicker rating={row.rating} title={row.title} onChange={onRate} />
              )}

              {!isCore && (
                <Tip label="Approve into Core Kit (K)">
                  <Button
                    variant="secondary"
                    size="xs"
                    aria-label={`Keep — approve ${row.title} into Core Kit`}
                    onClick={() => onTriage("core")}
                  >
                    <Check data-icon="inline-start" />
                    Keep
                  </Button>
                </Tip>
              )}

              {canPass && (
                <Tip label="Not now — push to bottom (P). AI can still find it.">
                  <Button
                    variant="tool"
                    size="xs"
                    aria-label={`Pass — push ${row.title} to bottom`}
                    onClick={() => onTriage("pass")}
                  >
                    <ArrowDownToLine data-icon="inline-start" />
                    Pass
                  </Button>
                </Tip>
              )}

              {isPassed && (
                <Tip label="Bring back to active list">
                  <Button
                    variant="tool"
                    size="xs"
                    aria-label={`Restore ${row.title} to active list`}
                    onClick={onRestorePass}
                  >
                    <RotateCcw data-icon="inline-start" />
                    Restore
                  </Button>
                </Tip>
              )}

              {isBanned ? (
                <Tip label="Restore to Popular Pool">
                  <Button
                    variant="secondary"
                    size="xs"
                    aria-label={`Unban — restore ${row.title} to Popular Pool`}
                    onClick={() => onTriage("inbox")}
                  >
                    <RotateCcw data-icon="inline-start" />
                    Unban
                  </Button>
                </Tip>
              ) : !isCore ? (
                <Tip label="Ban permanently from AI search (X)">
                  <Button
                    variant="remove"
                    size="icon-sm"
                    aria-label={`Ban ${row.title}`}
                    onClick={() => onTriage("ban")}
                  >
                    <Ban />
                  </Button>
                </Tip>
              ) : null}

              {uses > 0 && (
                <Tip
                  label={
                    uses > 1
                      ? `Select its ${uses} clips on the tracks`
                      : "Select its clip on the tracks"
                  }
                >
                  <button
                    type="button"
                    onClick={() => pickNamesUses(row.variantIds, row.title)}
                    aria-label={`Select the ${uses > 1 ? `${uses} clips` : "clip"} of ${row.title}`}
                    className={cn(
                      "focus-visible:ring-ring studio-press text-tag inline-flex h-6 flex-none items-center rounded-md px-2 font-medium tabular-nums transition-colors outline-none focus-visible:ring-2 motion-reduce:transition-none",
                      isTimelineSelected
                        ? "bg-tint text-primary-text"
                        : "bg-raised-3 text-foreground/85 hover:bg-tint hover:text-primary-text",
                    )}
                  >
                    {uses}×
                  </button>
                </Tip>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
});
