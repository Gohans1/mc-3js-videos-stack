import { useRef, useState } from "react";

import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";

import { DURATION } from "../core/filmMeta";
import type { Bind } from "../core/state";
import { get, useStudio } from "../core/store";
import { FPS } from "../core/time";
import { copy, cut, hasCopy, paste } from "../timeline/clipboard";
import { ContextSpeedSection } from "../timeline/ContextSpeedSection";
import {
  applyTextBatchSpeed,
  neighborMaxEnd,
  type TextSpanBaseline,
} from "../timeline/speed-batch";
import {
  edit,
  items,
  locked,
  nameOf,
  pickText,
  preview,
  removeTexts,
  resolveItem,
  restore,
  setTrack,
  snapshot,
} from "./text";
import { textAtPointer } from "./textrow";

export function TextTrackMenu({ bind }: { bind: Bind }) {
  useStudio((s) => s.textRev);
  const picks = useStudio((s) => s.textPicks);
  const [menuBase, setMenuBase] = useState<{
    entries: TextSpanBaseline[];
    factor: number;
  } | null>(null);
  const [ripple, setRipple] = useState(false);
  const previewSnapRef = useRef<string | null>(null);
  const preDragFactorRef = useRef(1);

  const entries = menuBase?.entries ?? [];
  const editable = entries.filter((e) => !locked(e.index));
  const multi = entries.length > 1;
  const firstEntry = entries[0];
  const firstItem = firstEntry !== undefined ? items[firstEntry.index] : undefined;
  const allLocked = entries.length > 0 && editable.length === 0;
  const firstTrack = firstItem?.track ?? 0;

  const clearPreview = (restoreFactor = false) => {
    if (previewSnapRef.current !== null) {
      restore(previewSnapRef.current);
      previewSnapRef.current = null;
      if (restoreFactor) {
        setMenuBase((prev) => (prev ? { ...prev, factor: preDragFactorRef.current } : prev));
      }
    }
  };

  const applyFactor = (factor: number, livePreview: boolean) => {
    if (!editable.length) return;
    const clamped = Math.max(0.1, Math.min(10, factor));
    const mutate = (f: { items: typeof items }) =>
      applyTextBatchSpeed(f.items, editable, clamped, {
        ripple: multi && ripple,
        timelineEnd: DURATION,
        minLen: 1 / FPS,
      });
    if (livePreview) {
      if (previewSnapRef.current === null) {
        previewSnapRef.current = snapshot();
        preDragFactorRef.current = menuBase?.factor ?? 1;
      }
      restore(previewSnapRef.current);
      preview(mutate);
      setMenuBase((prev) => (prev ? { ...prev, factor: clamped } : prev));
      return;
    }
    clearPreview();
    edit(mutate);
    setMenuBase((prev) => (prev ? { ...prev, factor: clamped } : prev));
  };

  const pasteItem = (
    <ContextMenuItem disabled={!hasCopy()} onClick={paste}>
      Paste<ContextMenuShortcut>Ctrl+V</ContextMenuShortcut>
    </ContextMenuItem>
  );

  return (
    <ContextMenu
      onOpenChange={(open) => {
        if (!open) clearPreview();
      }}
    >
      <ContextMenuTrigger
        className="min-w-0"
        onContextMenu={(e) => {
          clearPreview();
          const idx = textAtPointer(e);
          if (idx < 0) {
            setMenuBase(null);
            return;
          }
          const already = get().textPicks.includes(idx);
          if (!already) pickText([idx]);
          const targets = already ? get().textPicks : [idx];
          const pickedSet = new Set(targets);
          const captured: TextSpanBaseline[] = targets.flatMap((i) => {
            const it = items[i];
            if (!it) return [];
            const track = it.track ?? 0;
            const others = items.filter((o, j) => !pickedSet.has(j) && (o.track ?? 0) === track);
            const res = resolveItem(it);
            return [
              {
                index: i,
                from: it.from,
                to: it.to,
                maxEnd: neighborMaxEnd(it.from, it.to, others, DURATION),
                inLen: res.in?.fx ? (it.in?.len ?? res.in.len) : undefined,
                outLen: res.out?.fx ? (it.out?.len ?? res.out.len) : undefined,
              },
            ];
          });
          setMenuBase({ entries: captured, factor: 1 });
        }}
      >
        <canvas
          ref={bind("textrow")}
          aria-label="Text tracks: click an item to edit it, drag to move or retime it, drag its edges to trim, drag on empty space to select several"
          className="block w-full touch-none"
        />
      </ContextMenuTrigger>
      <ContextMenuContent className="min-w-60">
        {!firstEntry || !firstItem ? (
          pasteItem
        ) : (
          <>
            <ContextMenuGroup>
              <ContextMenuLabel>
                {multi ? `${entries.length} text items` : nameOf(firstItem)}
              </ContextMenuLabel>
            </ContextMenuGroup>
            <ContextSpeedSection
              key={entries.map((e) => e.index).join(",")}
              label={multi ? `Block speed (${entries.length})` : "Block speed"}
              value={menuBase?.factor ?? 1}
              ripple={multi ? ripple : undefined}
              onRippleChange={multi ? setRipple : undefined}
              disabled={allLocked}
              statusNote={allLocked ? "Text track is locked" : undefined}
              statusAction={
                allLocked
                  ? {
                      label: `Unlock Text track ${firstTrack + 1}`,
                      onClick: () => setTrack(firstTrack, { lock: false }),
                    }
                  : undefined
              }
              durationPreview={
                !multi
                  ? {
                      from: firstEntry.to - firstEntry.from,
                      to: firstItem.to - firstItem.from,
                    }
                  : null
              }
              onPreview={(v) => applyFactor(v, true)}
              onCancel={() => clearPreview(true)}
              onCommit={(v) => applyFactor(v, false)}
            />
            <ContextMenuSeparator />
            <ContextMenuItem onClick={copy}>
              Copy<ContextMenuShortcut>Ctrl+C</ContextMenuShortcut>
            </ContextMenuItem>
            <ContextMenuItem onClick={cut}>
              Cut<ContextMenuShortcut>Ctrl+X</ContextMenuShortcut>
            </ContextMenuItem>
            {pasteItem}
            <ContextMenuItem
              disabled={allLocked}
              onClick={() => removeTexts(picks.length ? picks : [firstEntry.index])}
            >
              Delete<ContextMenuShortcut>Del</ContextMenuShortcut>
            </ContextMenuItem>
          </>
        )}
      </ContextMenuContent>
    </ContextMenu>
  );
}
