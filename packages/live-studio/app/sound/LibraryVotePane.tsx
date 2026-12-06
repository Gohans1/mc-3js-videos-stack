import { Film, Headphones, Keyboard, Redo2, Undo2 } from "lucide-react";
import {
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

import { isSafeSoundId, type KitStatus } from "../../src/sound-kit-classify.mjs";
import { Tip } from "../components/Tip";
import { chunkRows } from "../components/virtual-utils";
import { VirtualList } from "../components/VirtualList";
import { get, say, useStudio } from "../core/store";
import { audioAssetError, promoteAudioToGlobal } from "./audio-assets";
import type { LibraryGroup } from "./library-view";
import { clipOf, kindOf, listening, locked, stopAudition, swapSounds } from "./sound";
import {
  acquireWorkbenchMount,
  applyKitSoundToFilm,
  getSoundKitSnapshot,
  isEditableSoundClip,
  playKitSound,
  previewSoundInVideo,
  redoKit,
  removeKitItem,
  saveKitItem,
  type SoundKitSnapshot,
  stopMiniStudioBuffer,
  stopVideoPreview,
  toggleKitAbSlot,
  undoKit,
  warmAbAudio,
} from "./sound-kit-client";
import {
  buildLibraryVoteRows,
  type KitRow,
  nextFocusAfterTriage,
  resolveKitTargetRowId,
  shouldInterceptKitKey,
  stepFocusIndex,
} from "./sound-kit-view";
import { SoundKitAbDeck } from "./SoundKitAbDeck";
import { KitRowCard } from "./SoundKitRowCard";
import { SoundKitSimilarDrawer } from "./SoundKitSimilarDrawer";

const GRID_GAP_PX = 8;
const GRID_MIN_CARD_REM = 16;
const VOTE_CARD_PX = 92;
const VOTE_DIVIDER_PX = 28;

type VoteVirtualEntry =
  | { kind: "divider"; id: "passed" | "banned"; count: number }
  | { kind: "grid-row"; rows: readonly KitRow[] };

const voteEntryKey = (entry: VoteVirtualEntry) =>
  entry.kind === "divider" ? `__vote_divider_${entry.id}__` : entry.rows[0]!.id;

export const LibraryVotePane = memo(function LibraryVotePane({
  groups,
  kit,
  selectedClipNames,
  revealedKey,
  favoriteIds,
  variantCursor,
  nowPlaying,
  side,
  resetKey,
}: {
  groups: readonly LibraryGroup[];
  kit: SoundKitSnapshot;
  selectedClipNames: ReadonlySet<string>;
  revealedKey: string | null;
  favoriteIds: ReadonlySet<string>;
  variantCursor: Readonly<Record<string, number>>;
  nowPlaying: string;
  side: boolean;
  resetKey: string;
}) {
  const clip = useStudio((s) => s.clip);
  const clips = useStudio((s) => s.clips);
  const editableSelectedCount = useMemo(
    () => clips.filter((ref) => clipOf(ref) && !locked(ref)).length,
    [clips],
  );
  const hasEditableClip =
    isEditableSoundClip(clip) ||
    (kit.videoPreview.active && isEditableSoundClip(kit.videoPreview.targetClip));

  const [videoMode, setVideoMode] = useState(false);
  const [selectedAbSlot, setSelectedAbSlot] = useState(0);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [metaOpenId, setMetaOpenId] = useState<string | null>(null);
  const [similarId, setSimilarId] = useState<string | null>(null);
  const [promotingId, setPromotingId] = useState<string | null>(null);

  const handlePromoteGlobal = useCallback(async (row: KitRow) => {
    setPromotingId(row.id);
    try {
      const res = await promoteAudioToGlobal(row.id, row.title);
      say(
        res.alreadyGlobal
          ? `"${row.title}" is already in Global library`
          : `Added "${res.item.title || row.title}" to Global library${res.fromFilm ? ` (from ${res.fromFilm})` : ""}`,
        3200,
      );
    } catch (error) {
      say(audioAssetError(error), 4500);
    } finally {
      setPromotingId((cur) => (cur === row.id ? null : cur));
    }
  }, []);
  const [gridCols, setGridCols] = useState(1);

  const paneRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const scrollToRef = useRef<
    ((index: number, align?: "auto" | "center" | "start" | "end") => void) | null
  >(null);

  useEffect(() => acquireWorkbenchMount(), []);

  useEffect(() => {
    if (kit.state.abSlots.length) warmAbAudio(kit.state.abSlots);
  }, [kit.state.abSlots]);

  useLayoutEffect(() => {
    const el = listRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const scrollEl = (el.firstElementChild as HTMLElement | null) ?? el;
    const syncCols = () => {
      const style = getComputedStyle(scrollEl);
      const pad = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
      const rootPx = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      const minCardPx = GRID_MIN_CARD_REM * rootPx;
      const avail = Math.max(0, scrollEl.clientWidth - pad);
      const next = Math.max(
        1,
        Math.min(4, Math.floor((avail + GRID_GAP_PX) / (minCardPx + GRID_GAP_PX))),
      );
      setGridCols((prev) => (prev === next ? prev : next));
    };
    syncCols();
    const ro = new ResizeObserver(syncCols);
    ro.observe(scrollEl);
    return () => ro.disconnect();
  }, [side]);

  const rows = useMemo(
    () =>
      buildLibraryVoteRows({
        groups,
        kitState: kit.state,
        kindOf,
        favoriteIds,
        variantCursor,
      }),
    [groups, kit.state, favoriteIds, variantCursor],
  );

  const { virtualEntries, activeCount, passedTotal, bannedTotal, passedDividerIdx, bannedDividerIdx } =
    useMemo(() => {
      const activeRows: KitRow[] = [];
      const passedRows: KitRow[] = [];
      const bannedRows: KitRow[] = [];
      for (const r of rows) {
        if (r.status === "pass") passedRows.push(r);
        else if (r.status === "ban") bannedRows.push(r);
        else activeRows.push(r);
      }
      const entries: VoteVirtualEntry[] = [];
      for (const chunk of chunkRows(activeRows, gridCols)) {
        entries.push({ kind: "grid-row", rows: chunk });
      }
      let passDiv = -1;
      if (passedRows.length > 0) {
        passDiv = entries.length;
        entries.push({ kind: "divider", id: "passed", count: passedRows.length });
        for (const chunk of chunkRows(passedRows, gridCols)) {
          entries.push({ kind: "grid-row", rows: chunk });
        }
      }
      let banDiv = -1;
      if (bannedRows.length > 0) {
        banDiv = entries.length;
        entries.push({ kind: "divider", id: "banned", count: bannedRows.length });
        for (const chunk of chunkRows(bannedRows, gridCols)) {
          entries.push({ kind: "grid-row", rows: chunk });
        }
      }
      return {
        virtualEntries: entries,
        activeCount: activeRows.length,
        passedTotal: passedRows.length,
        bannedTotal: bannedRows.length,
        passedDividerIdx: passDiv,
        bannedDividerIdx: banDiv,
      };
    }, [rows, gridCols]);

  const rowEntryIndex = useMemo(() => {
    const map = new Map<string, number>();
    virtualEntries.forEach((entry, idx) => {
      if (entry.kind === "grid-row") {
        for (const r of entry.rows) map.set(r.id, idx);
      }
    });
    return map;
  }, [virtualEntries]);
  const rowEntryIndexRef = useRef(rowEntryIndex);
  useEffect(() => {
    rowEntryIndexRef.current = rowEntryIndex;
  }, [rowEntryIndex]);

  const estimateEntrySize = useCallback(
    (index: number) => (virtualEntries[index]?.kind === "divider" ? VOTE_DIVIDER_PX : VOTE_CARD_PX),
    [virtualEntries],
  );

  const focusedRow =
    rows.find(
      (r) => r.id === focusedId || (focusedId !== null && r.variantIds.includes(focusedId)),
    ) ??
    rows[0] ??
    null;

  const stickyKeys = useMemo(() => {
    const out: string[] = [];
    const pushForRowId = (id: string) => {
      const idx = rowEntryIndex.get(id);
      if (idx === undefined) return;
      const entry = virtualEntries[idx];
      if (!entry) return;
      const key = voteEntryKey(entry);
      if (!out.includes(key)) out.push(key);
    };
    if (focusedRow) pushForRowId(focusedRow.id);
    if (revealedKey) {
      const hit = rows.find((r) => r.id === revealedKey || r.variantIds.includes(revealedKey));
      if (hit) pushForRowId(hit.id);
    }
    return out;
  }, [focusedRow, revealedKey, rows, rowEntryIndex, virtualEntries]);

  const focusRow = (id: string | null) => {
    requestAnimationFrame(() => {
      if (id) {
        const entryIdx = rowEntryIndexRef.current.get(id);
        if (entryIdx !== undefined) scrollToRef.current?.(entryIdx, "auto");
        requestAnimationFrame(() => {
          const el = listRef.current?.querySelector<HTMLElement>(
            `[data-kit-row="${CSS.escape(id)}"]`,
          );
          if (el) {
            el.querySelector<HTMLElement>("[data-kit-row-focus]")?.focus({ preventScroll: true });
            return;
          }
          paneRef.current?.focus({ preventScroll: true });
        });
        return;
      }
      paneRef.current?.focus({ preventScroll: true });
    });
  };

  const restoreFocus = () => {
    requestAnimationFrame(() => {
      paneRef.current?.focus({ preventScroll: true });
    });
  };

  const stopRowPlaybackIfActive = (rowId: string) => {
    const live = getSoundKitSnapshot();
    if (live.videoPreview.active && live.videoPreview.soundId === rowId) {
      stopVideoPreview(true);
    } else if (live.loudnessPlayingId === rowId || listening() === rowId) {
      stopMiniStudioBuffer();
      stopAudition();
    }
  };

  const auditionRow = (row: KitRow, forcePlay = true) => {
    setFocusedId(row.id);
    if (row.missingFromLibrary) return;
    if (videoMode) void previewSoundInVideo(row.id);
    else playKitSound(row.id, { forcePlay, loudnessMatch: false });
  };

  const setAuditionMode = (nextVideoMode: boolean) => {
    if (videoMode === nextVideoMode) return;
    if (videoMode && !nextVideoMode) stopVideoPreview(true);
    setVideoMode(nextVideoMode);
  };

  const triageRow = async (row: KitRow, status: KitStatus) => {
    if (!isSafeSoundId(row.id)) {
      say(`"${row.title}" uses an unsupported sound ID for voting`, 3500);
      return;
    }
    const activeRows = rows.filter((r) => r.status !== "pass" && r.status !== "ban");
    const passedRows = rows.filter((r) => r.status === "pass");
    const bannedRows = rows.filter((r) => r.status === "ban");
    const sinksToBottom = status === "pass" || status === "ban";
    let nextId: string | null;
    if (sinksToBottom) {
      nextId = nextFocusAfterTriage(activeRows, row.id);
    } else if (row.status === "pass") {
      nextId = nextFocusAfterTriage(passedRows, row.id) ?? nextFocusAfterTriage(rows, row.id);
    } else if (row.status === "ban") {
      nextId = nextFocusAfterTriage(bannedRows, row.id) ?? nextFocusAfterTriage(rows, row.id);
    } else {
      const idx = activeRows.findIndex((r) => r.id === row.id);
      nextId = idx >= 0 && idx + 1 < activeRows.length ? activeRows[idx + 1]!.id : row.id;
    }

    const saved = await saveKitItem({
      id: row.id,
      category: row.category,
      status,
      addedBy: "human",
    });
    if (!saved) return;

    if (status === "core") say(`Kept "${row.title}" in Core Kit (${row.category}) · Ctrl+Z to undo`);
    else if (status === "pass") say(`Passed "${row.title}" — pushed to bottom · Ctrl+Z to undo`);
    else if (status === "ban") say(`Banned "${row.title}" — pushed to bottom · Ctrl+Z to undo`);
    else say(`Restored "${row.title}" to active list · Ctrl+Z to undo`);

    if (nextId === null) {
      stopRowPlaybackIfActive(row.id);
      setFocusedId(null);
      focusRow(null);
      return;
    }

    const nextRow = nextId !== row.id ? rows.find((r) => r.id === nextId) : null;
    const autoPlayNext = Boolean(nextRow && !nextRow.missingFromLibrary && sinksToBottom);
    if (sinksToBottom && !autoPlayNext) stopRowPlaybackIfActive(row.id);
    if (nextId !== row.id) {
      setFocusedId(nextId);
      focusRow(nextId);
      if (autoPlayNext && nextRow) {
        if (videoMode) void previewSoundInVideo(nextRow.id);
        else playKitSound(nextRow.id, { forcePlay: true, loudnessMatch: false });
      }
    } else {
      focusRow(row.id);
    }
  };

  const rateRow = async (row: KitRow, rating: number) => {
    if (!isSafeSoundId(row.id)) return;
    const saved = await saveKitItem({
      id: row.id,
      category: row.category,
      rating,
      addedBy: "human",
    });
    if (!saved) return;
    say(
      rating > 0
        ? `Rated "${row.title}" ${rating}/5★ · Ctrl+Z to undo`
        : `Cleared rating for "${row.title}" · Ctrl+Z to undo`,
    );
  };

  const restorePassedRow = async (row: KitRow) => {
    const passedRows = rows.filter((r) => r.status === "pass");
    const nextId = nextFocusAfterTriage(passedRows, row.id) ?? nextFocusAfterTriage(rows, row.id);
    const keepRecord =
      kit.state.abSlots.includes(row.id) ||
      row.rating > 0 ||
      row.tags.length > 0 ||
      row.note.length > 0 ||
      row.wins > 0 ||
      row.losses > 0 ||
      row.picks > 0;
    const saved = keepRecord
      ? await saveKitItem({
          id: row.id,
          category: row.category,
          status: "inbox",
          addedBy: "human",
        })
      : await removeKitItem(row.id);
    if (!saved) return;
    say(`Restored "${row.title}" to active list`);
    if (nextId && nextId !== row.id) {
      setFocusedId(nextId);
      focusRow(nextId);
    } else {
      setFocusedId(row.id);
      focusRow(row.id);
    }
  };

  const handleKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const mod = e.ctrlKey || e.metaKey;
    if (mod && !e.altKey) {
      const k = e.key.toLowerCase();
      if (k === "z" && !e.shiftKey) {
        if (
          e.target instanceof HTMLElement &&
          (e.target.isContentEditable || e.target.closest("input, textarea"))
        )
          return;
        e.preventDefault();
        e.stopPropagation();
        e.nativeEvent.stopPropagation();
        if (kit.canUndo) void undoKit();
        return;
      }
      if (k === "y" || (k === "z" && e.shiftKey)) {
        if (
          e.target instanceof HTMLElement &&
          (e.target.isContentEditable || e.target.closest("input, textarea"))
        )
          return;
        e.preventDefault();
        e.stopPropagation();
        e.nativeEvent.stopPropagation();
        if (kit.canRedo) void redoKit();
        return;
      }
      return;
    }
    if (e.altKey || e.shiftKey) return;
    const key = e.key;
    if (!shouldInterceptKitKey(e.target, key)) return;
    const lower = key.toLowerCase();
    const consume = () => {
      e.preventDefault();
      e.stopPropagation();
      e.nativeEvent.stopPropagation();
    };

    if (key === "Escape") {
      if (similarId) {
        consume();
        const closingId = similarId;
        setSimilarId(null);
        focusRow(closingId);
      } else if (kit.videoPreview.active) {
        consume();
        stopVideoPreview(true);
      }
      return;
    }

    if (key === "1" || key === "2" || key === "3" || key === "4") {
      consume();
      const slotIdx = Number(key) - 1;
      const slotId = kit.state.abSlots[slotIdx];
      if (!slotId) return;
      setSelectedAbSlot(slotIdx);
      if (rows.some((r) => r.id === slotId)) setFocusedId(slotId);
      if (videoMode) void previewSoundInVideo(slotId);
      else playKitSound(slotId, { forcePlay: true, loudnessMatch: true });
      return;
    }

    if (lower === "v") {
      consume();
      setAuditionMode(!videoMode);
      return;
    }

    const targetRowId = resolveKitTargetRowId(e.target);
    const activeRow = (targetRowId ? rows.find((r) => r.id === targetRowId) : null) ?? focusedRow;

    if (key === "ArrowDown" || key === "ArrowUp") {
      consume();
      if (!rows.length) return;
      const curIdx = activeRow ? rows.findIndex((r) => r.id === activeRow.id) : -1;
      const nextIdx = stepFocusIndex(curIdx, key === "ArrowDown" ? 1 : -1, rows.length);
      const nextRow = rows[nextIdx];
      if (!nextRow) return;
      auditionRow(nextRow, true);
      focusRow(nextRow.id);
      return;
    }

    if (key === " ") {
      consume();
      if (!activeRow) return;
      if (kit.videoPreview.active && kit.videoPreview.soundId === activeRow.id) {
        stopVideoPreview(true);
      } else {
        auditionRow(activeRow, false);
      }
      return;
    }

    if (lower === "k") {
      consume();
      if (activeRow && activeRow.status !== "core") void triageRow(activeRow, "core");
      return;
    }

    if (lower === "p") {
      consume();
      if (activeRow && (activeRow.status === null || activeRow.status === "inbox")) {
        void triageRow(activeRow, "pass");
      }
      return;
    }

    if (lower === "x") {
      consume();
      if (activeRow && activeRow.status !== "ban") void triageRow(activeRow, "ban");
      return;
    }

    if (lower === "a") {
      consume();
      if (!activeRow || activeRow.status === "ban" || !isSafeSoundId(activeRow.id)) return;
      void toggleKitAbSlot(activeRow.id);
      return;
    }

    if (lower === "s") {
      consume();
      if (!activeRow) return;
      setSimilarId((cur) => (cur === activeRow.id ? null : activeRow.id));
    }
  };

  return (
    <div
      ref={paneRef}
      tabIndex={-1}
      data-sound-kit
      data-keep-click-focus
      role="region"
      aria-label="Audio library vote mode"
      onKeyDown={handleKeyDown}
      className={cn(
        "flex min-h-0 flex-1 flex-col overflow-hidden outline-none",
        !side && "h-[min(70vh,28rem)] min-h-64",
      )}
    >
      <div className="border-border/50 bg-card/40 flex flex-none flex-wrap items-center gap-1.5 border-b px-3 py-1.5">
        <span className="text-tag text-muted-foreground tabular-nums">
          {activeCount.toLocaleString()} active
        </span>
        {passedTotal > 0 && passedDividerIdx >= 0 && (
          <Tip label={`Jump to ${passedTotal.toLocaleString()} passed sounds at bottom`}>
            <Button
              variant="tool"
              size="xs"
              onClick={() => scrollToRef.current?.(passedDividerIdx, "start")}
            >
              Passed ({passedTotal.toLocaleString()})
            </Button>
          </Tip>
        )}
        {bannedTotal > 0 && bannedDividerIdx >= 0 && (
          <Tip label={`Jump to ${bannedTotal.toLocaleString()} banned sounds at bottom`}>
            <Button
              variant="tool"
              size="xs"
              onClick={() => scrollToRef.current?.(bannedDividerIdx, "start")}
            >
              Banned ({bannedTotal.toLocaleString()})
            </Button>
          </Tip>
        )}

        <div className="ms-auto flex items-center gap-1">
          <Tip
            label={kit.lastUndoLabel ? `Undo: ${kit.lastUndoLabel} (Ctrl+Z)` : "Undo (Ctrl+Z)"}
          >
            <Button
              variant="quiet"
              size="icon-sm"
              aria-label="Undo vote change"
              disabled={!kit.canUndo}
              onClick={() => void undoKit().finally(restoreFocus)}
            >
              <Undo2 />
            </Button>
          </Tip>
          <Tip
            label={kit.lastRedoLabel ? `Redo: ${kit.lastRedoLabel} (Ctrl+Y)` : "Redo (Ctrl+Y)"}
          >
            <Button
              variant="quiet"
              size="icon-sm"
              aria-label="Redo vote change"
              disabled={!kit.canRedo}
              onClick={() => void redoKit().finally(restoreFocus)}
            >
              <Redo2 />
            </Button>
          </Tip>

          <div
            role="group"
            aria-label="Audition output target (V)"
            className="bg-raised-2 border-border/60 inline-flex items-center rounded-lg border p-0.5"
          >
            <Tip label="Audition directly in Studio (V)">
              <button
                type="button"
                aria-pressed={!videoMode}
                onClick={() => setAuditionMode(false)}
                className={cn(
                  "studio-press focus-visible:ring-ring text-tag inline-flex h-5.5 items-center gap-1 rounded-md px-1.5 font-medium whitespace-nowrap transition-colors outline-none focus-visible:ring-2 motion-reduce:transition-none",
                  !videoMode
                    ? "bg-tint text-primary-text"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                <Headphones aria-hidden className="size-3" />
                <span className="hidden @min-[500px]:inline">Studio</span>
              </button>
            </Tip>
            <Tip label="Audition live inside the video at the clip or playhead (V)">
              <button
                type="button"
                aria-pressed={videoMode}
                onClick={() => setAuditionMode(true)}
                className={cn(
                  "studio-press focus-visible:ring-ring text-tag inline-flex h-5.5 items-center gap-1 rounded-md px-1.5 font-medium whitespace-nowrap transition-colors outline-none focus-visible:ring-2 motion-reduce:transition-none",
                  videoMode
                    ? "bg-primary text-primary-foreground font-semibold"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                <Film aria-hidden className="size-3" />
                <span className="hidden @min-[500px]:inline">In Video</span>
              </button>
            </Tip>
          </div>

          <Popover>
            <Tip label="Vote mode shortcuts">
              <PopoverTrigger
                render={<Button variant="quiet" size="icon-sm" aria-label="Vote mode shortcuts" />}
              >
                <Keyboard />
              </PopoverTrigger>
            </Tip>
            <PopoverContent align="end" className="w-64">
              <div className="flex flex-col gap-2">
                <p className="text-foreground text-xs font-semibold">Vote shortcuts</p>
                <dl className="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1.5 text-xs">
                  <dt className="flex items-center gap-0.5">
                    <Kbd>↑</Kbd>
                    <Kbd>↓</Kbd>
                  </dt>
                  <dd className="text-muted-foreground">Play previous / next</dd>
                  <dt>
                    <Kbd>Space</Kbd>
                  </dt>
                  <dd className="text-muted-foreground">Play / pause</dd>
                  <dt className="flex items-center gap-0.5">
                    <Kbd>K</Kbd>
                    <Kbd>P</Kbd>
                    <Kbd>X</Kbd>
                  </dt>
                  <dd className="text-muted-foreground">Keep · Pass · Ban</dd>
                  <dt>
                    <Kbd>S</Kbd>
                  </dt>
                  <dd className="text-muted-foreground">Find similar</dd>
                  <dt className="flex items-center gap-0.5">
                    <Kbd>A</Kbd>
                    <Kbd>1–4</Kbd>
                  </dt>
                  <dd className="text-muted-foreground">Toggle A/B · Switch slots</dd>
                  <dt>
                    <Kbd>V</Kbd>
                  </dt>
                  <dd className="text-muted-foreground">Toggle Studio / In Video</dd>
                  <dt className="flex items-center gap-0.5">
                    <Kbd>Ctrl+Z</Kbd>
                    <Kbd>Ctrl+Y</Kbd>
                  </dt>
                  <dd className="text-muted-foreground">Undo / redo vote</dd>
                </dl>
              </div>
            </PopoverContent>
          </Popover>
        </div>
      </div>

      <div
        ref={listRef}
        style={
          {
            "--sound-grid-cols": gridCols,
            "--sound-grid-gap": `${GRID_GAP_PX}px`,
          } as CSSProperties
        }
        className="flex min-h-0 flex-1 flex-col overflow-hidden"
      >
        <VirtualList
          items={virtualEntries}
          getKey={voteEntryKey}
          estimateSize={estimateEntrySize}
          gap={GRID_GAP_PX}
          overscan={6}
          measure={false}
          role="list"
          ariaLabel="Audio library vote candidates"
          className={side ? "scroll-fade px-3 py-3" : "scroll-fade py-2"}
          stickyKeys={stickyKeys}
          scrollToRef={scrollToRef}
          resetKey={resetKey}
          data-arrow-scroll
          renderItem={(entry) => {
            if (entry.kind === "divider") {
              return (
                <div
                  role="presentation"
                  data-kit-passed-divider={entry.id === "passed" ? "" : undefined}
                  className="text-tag text-muted-foreground flex items-center gap-2 pt-2 pb-0.5"
                >
                  <span className="bg-border/70 h-px flex-1" aria-hidden />
                  <span className="whitespace-nowrap">
                    {entry.id === "passed"
                      ? `Passed (${entry.count.toLocaleString()}) · still searchable by AI`
                      : `Banned (${entry.count.toLocaleString()}) · excluded from AI search`}
                  </span>
                  <span className="bg-border/70 h-px flex-1" aria-hidden />
                </div>
              );
            }
            return (
              <div className="grid h-[92px] grid-cols-[repeat(var(--sound-grid-cols),minmax(0,1fr))] items-stretch gap-x-(--sound-grid-gap)">
                {entry.rows.map((row) => {
                  const isFocused = focusedRow?.id === row.id;
                  const isPlaying = kit.videoPreview.active
                    ? kit.videoPreview.soundId === row.id
                    : kit.loudnessPlayingId === row.id || nowPlaying === row.id;
                  return (
                    <KitRowCard
                      key={row.id}
                      row={row}
                      tab="popular"
                      showStatusBadges
                      isFocused={isFocused}
                      isPlaying={isPlaying}
                      isTimelineSelected={row.variantIds.some((vid) => selectedClipNames.has(vid))}
                      isRevealed={
                        revealedKey !== null &&
                        (revealedKey === row.id || row.variantIds.includes(revealedKey))
                      }
                      hasSelectedClip={hasEditableClip}
                      selectedClipCount={editableSelectedCount}
                      similarOpen={similarId === row.id}
                      metaOpen={metaOpenId === row.id}
                      onFocus={() => setFocusedId(row.id)}
                      onToggleMeta={() => {
                        setFocusedId(row.id);
                        setMetaOpenId((cur) => (cur === row.id ? null : row.id));
                      }}
                      onTogglePlay={() => {
                        if (isPlaying) {
                          if (kit.videoPreview.active) stopVideoPreview(true);
                          else playKitSound(row.id, { forcePlay: false, loudnessMatch: false });
                        } else {
                          auditionRow(row, false);
                        }
                      }}
                      onTriage={(nextStatus) => {
                        void triageRow(row, nextStatus);
                      }}
                      onRate={(rating) => {
                        void rateRow(row, rating);
                      }}
                      onRestorePass={() => {
                        void restorePassedRow(row);
                      }}
                      onToggleAb={() => {
                        if (!isSafeSoundId(row.id)) return;
                        void toggleKitAbSlot(row.id);
                      }}
                      onToggleSimilar={() =>
                        setSimilarId((cur) => (cur === row.id ? null : row.id))
                      }
                      onApply={() => void applyKitSoundToFilm(row.id, row.category)}
                      promotingGlobal={promotingId === row.id}
                      onPromoteGlobal={() => void handlePromoteGlobal(row)}
                      onBatchSwitch={() => {
                        stopVideoPreview(true);
                        const editable = get().clips.filter(
                          (ref) => clipOf(ref) && !locked(ref),
                        );
                        const switched = swapSounds(editable, row.id);
                        if (switched > 0) {
                          say(
                            `Switched ${switched} ${switched === 1 ? "clip" : "clips"} to ${row.title} · Ctrl+Z to undo`,
                          );
                        }
                      }}
                      onRemove={() => {
                        const nextId = nextFocusAfterTriage(rows, row.id);
                        void removeKitItem(row.id).then((saved) => {
                          if (!saved) return;
                          stopRowPlaybackIfActive(row.id);
                          setFocusedId(nextId);
                          focusRow(nextId);
                          say(`Removed "${row.title}" from Sound Kit · Ctrl+Z to undo`);
                        });
                      }}
                      onSaveTags={(tags) => {
                        if (!isSafeSoundId(row.id)) return;
                        void saveKitItem({
                          id: row.id,
                          category: row.category,
                          ...(row.status ? { status: row.status } : {}),
                          tags,
                          addedBy: "human",
                        });
                      }}
                      onSaveNote={(note) => {
                        if (!isSafeSoundId(row.id)) return;
                        void saveKitItem({
                          id: row.id,
                          category: row.category,
                          ...(row.status ? { status: row.status } : {}),
                          note,
                          addedBy: "human",
                        });
                      }}
                    />
                  );
                })}
              </div>
            );
          }}
        />
      </div>

      {similarId && (
        <SoundKitSimilarDrawer
          targetId={similarId}
          fallbackCategory={rows.find((r) => r.id === similarId)?.category ?? "foley-core"}
          kitState={kit.state}
          videoMode={videoMode}
          videoPreview={kit.videoPreview}
          loudnessPlayingId={kit.loudnessPlayingId}
          onRestoreFocus={restoreFocus}
          onClose={() => {
            const closingId = similarId;
            setSimilarId(null);
            focusRow(closingId);
          }}
        />
      )}

      {kit.state.abSlots.length > 0 && (
        <SoundKitAbDeck
          state={kit.state}
          reasons={kit.reasons}
          videoMode={videoMode}
          videoPreview={kit.videoPreview}
          loudnessPlayingId={kit.loudnessPlayingId}
          abLoudnessMatch={kit.abLoudnessMatch}
          activeCategory="all"
          selectedSlot={selectedAbSlot}
          onSelectSlotIndex={setSelectedAbSlot}
          onSelectSlot={(id) => {
            if (rows.some((r) => r.id === id)) setFocusedId(id);
          }}
          onRestoreFocus={restoreFocus}
        />
      )}
    </div>
  );
});
