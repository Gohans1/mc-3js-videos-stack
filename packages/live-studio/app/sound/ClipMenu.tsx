import { useState } from "react";

import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";

import type { Bind } from "../core/state";
import { S } from "../core/state";
import { get, useStudio } from "../core/store";
import { askPaste, copyAttrs, hasAttrs } from "../timeline/attributes";
import { copy, cut, hasCopy, paste } from "../timeline/clipboard";
import {
  type BatchSpeedMode,
  ContextSpeedSection,
} from "../timeline/ContextSpeedSection";
import { clipAtPointer } from "./lanes";
import { resolveClipMenuRevealCounts } from "./library-view";
import { retimedLength } from "./retime";
import type { ClipRef } from "./slice";
import {
  allClipsMuted,
  applyJCut,
  applyLCut,
  audibleName,
  clipCutBounds,
  clipOf,
  clockOf,
  closeGapBeforeClip,
  gapBeforeClip,
  isVoiceAssetName,
  isVoiceClip,
  itemOf,
  lanes,
  locked,
  picked,
  removeClips,
  revealSoundInAudio,
  setClips,
  setClipsRate,
  setRate,
  span,
  splitClips,
  toggleMuteClips,
} from "./sound";

export function ClipMenu({ bind }: { bind: Bind }) {
  const picks = useStudio((s) => s.clips),
    [contextClip, setContextClip] = useState<ClipRef | null>(null),
    [draftRate, setDraftRate] = useState<number | null>(null),
    [batchMode, setBatchMode] = useState<BatchSpeedMode>("set"),
    [ripple, setRipple] = useState(false);
  useStudio((s) => s.soundRev);
  useStudio((s) => s.timingRev);
  const onClip = contextClip !== null;
  const targetClips = picks.length > 0 ? picks : contextClip ? [contextClip] : [];
  const editableClips = targetClips.filter((c) => clipOf(c) && !locked(c));
  const multiClip = targetClips.length > 1;
  const singleEntry = !multiClip && targetClips[0] ? clipOf(targetClips[0]) : null;
  const [singleFrom, singleTo] = !multiClip && targetClips[0] ? span(targetClips[0]) : [0, 0];
  const rates = editableClips.map((c) => clipOf(c)?.rate ?? 1);
  const firstRate = rates[0] ?? clipOf(contextClip)?.rate ?? 1;
  const mixedRates = rates.length > 1 && rates.some((r) => Math.abs(r - firstRate) > 0.005);
  const lockedCount = targetClips.length - editableClips.length;

  const contextName = clipOf(contextClip)?.name;
  const canRevealVoice =
    contextClip &&
    contextName &&
    isVoiceClip(contextClip) &&
    (isVoiceAssetName(contextName) || itemOf(contextName));
  const inside = picks.some((c) => {
    const [a, b] = span(c);
    return a + 0.05 < S.t && S.t < b - 0.05;
  });
  const isLocked = onClip && picks.length === 1 && locked(picks[0]);
  const allLocked = picks.length > 0 && picks.every((c) => locked(c));
  const allMuted = allClipsMuted(picks);
  const distinctNames = [
    ...new Set(
      picks
        .map((c) => {
          const row = clipOf(c);
          return row ? (audibleName(row) ?? row.name) : undefined;
        })
        .filter((n): n is string => Boolean(n)),
    ),
  ];
  const { kitCount, allCount } = resolveClipMenuRevealCounts(distinctNames, lanes?.narration);
  const cutInfo = onClip && picks.length === 1 ? clipCutBounds(picks[0]) : null;
  const gap = onClip && picks.length === 1 ? gapBeforeClip(picks[0]) : 0;
  const pasteItem = (
    <ContextMenuItem disabled={!hasCopy()} onClick={paste}>
      Paste<ContextMenuShortcut>Ctrl+V</ContextMenuShortcut>
    </ContextMenuItem>
  );
  return (
    <ContextMenu>
      <ContextMenuTrigger
        className="min-w-0"
        onContextMenu={(e) => {
          const r = clipAtPointer(e);
          setContextClip(r);
          setDraftRate(null);
          if (r && !picked(r)) setClips([r]);
        }}
      >
        <canvas
          ref={bind("lanes")}
          aria-label="Audio timeline. Drop an audio file to add it. Drag a clip to move it, drag its edge to trim, or right-click for more actions."
          className="block w-full touch-none"
        />
      </ContextMenuTrigger>
      <ContextMenuContent className="min-w-60">
        {!onClip ? (
          pasteItem
        ) : (
          <>
            <ContextSpeedSection
              key={targetClips.map((c) => `${c.list}:${c.i}`).join(",")}
              label={multiClip ? `Clip speed (${targetClips.length})` : "Clip speed"}
              value={multiClip && batchMode === "scale" ? 1 : firstRate}
              mixed={multiClip && mixedRates}
              mode={multiClip ? batchMode : undefined}
              onModeChange={multiClip ? setBatchMode : undefined}
              ripple={multiClip ? ripple : undefined}
              onRippleChange={multiClip ? setRipple : undefined}
              disabled={allLocked || editableClips.length === 0}
              statusNote={
                allLocked
                  ? "Track is locked"
                  : lockedCount > 0
                    ? `Skipped ${lockedCount} locked clip${lockedCount > 1 ? "s" : ""}`
                    : undefined
              }
              durationPreview={
                singleEntry
                  ? {
                      from: singleTo - singleFrom,
                      to:
                        draftRate !== null
                          ? retimedLength(
                              singleEntry,
                              singleTo - singleFrom,
                              draftRate,
                              singleFrom,
                              clockOf(singleEntry),
                            )
                          : undefined,
                    }
                  : null
              }
              onPreview={(v) => setDraftRate(v)}
              onCancel={() => setDraftRate(null)}
              onCommit={(v) => {
                setDraftRate(null);
                if (!editableClips.length) return;
                if (multiClip) {
                  setClipsRate(editableClips, v, { mode: batchMode, ripple });
                } else {
                  setRate(editableClips[0]!, v);
                }
              }}
            />
            <ContextMenuSeparator />
            <ContextMenuItem onClick={copy}>
              Copy<ContextMenuShortcut>Ctrl+C</ContextMenuShortcut>
            </ContextMenuItem>
            <ContextMenuItem onClick={cut}>
              Cut<ContextMenuShortcut>Ctrl+X</ContextMenuShortcut>
            </ContextMenuItem>
            {pasteItem}
            <ContextMenuItem disabled={allLocked} onClick={() => toggleMuteClips(get().clips)}>
              {allMuted
                ? picks.length > 1
                  ? `Enable ${picks.length} clips`
                  : "Enable"
                : picks.length > 1
                  ? `Disable ${picks.length} clips`
                  : "Disable"}
              <ContextMenuShortcut>D</ContextMenuShortcut>
            </ContextMenuItem>
            <ContextMenuItem onClick={() => removeClips(get().clips)}>
              Delete<ContextMenuShortcut>Del</ContextMenuShortcut>
            </ContextMenuItem>
            <ContextMenuSeparator />
            {canRevealVoice && (
              <ContextMenuItem onClick={() => revealSoundInAudio([contextClip], "voice")}>
                Reveal in Voice library
              </ContextMenuItem>
            )}
            <ContextMenuItem
              disabled={!kitCount}
              onClick={() => revealSoundInAudio(get().clips, "kit")}
            >
              {kitCount > 1 ? `Reveal ${kitCount} sounds in Core Kit` : "Reveal in Core Kit"}
            </ContextMenuItem>
            <ContextMenuItem
              disabled={!allCount}
              onClick={() => revealSoundInAudio(get().clips, "all")}
            >
              {allCount > 1 ? `Reveal ${allCount} sounds in All Library` : "Reveal in All Library"}
            </ContextMenuItem>
            <ContextMenuSeparator />
            <ContextMenuItem disabled={!inside} onClick={() => splitClips(get().clips)}>
              Split at playhead<ContextMenuShortcut>Ctrl+B</ContextMenuShortcut>
            </ContextMenuItem>
            <ContextMenuItem disabled={gap <= 0} onClick={() => closeGapBeforeClip(picks[0])}>
              Close gap before clip
            </ContextMenuItem>
            <ContextMenuItem
              disabled={isLocked || !cutInfo?.jCut.changed}
              onClick={() => picks.length === 1 && applyJCut(picks[0])}
            >
              J-Cut (Lead In)
              <ContextMenuShortcut>
                {isLocked
                  ? "locked"
                  : cutInfo?.jCut.changed
                    ? `-${cutInfo.jCut.delta}s`
                    : cutInfo?.jCut.blockedBy === "source"
                      ? "trimIn=0"
                      : cutInfo?.jCut.blockedBy === "cut"
                        ? "no cut"
                        : "blocked"}
              </ContextMenuShortcut>
            </ContextMenuItem>
            <ContextMenuItem
              disabled={isLocked || !cutInfo?.lCut.changed}
              onClick={() => picks.length === 1 && applyLCut(picks[0])}
            >
              L-Cut (Trail Out)
              <ContextMenuShortcut>
                {isLocked
                  ? "locked"
                  : cutInfo?.lCut.changed
                    ? `+${cutInfo.lCut.delta}s`
                    : cutInfo?.lCut.blockedBy === "source"
                      ? "at end"
                      : cutInfo?.lCut.blockedBy === "cut"
                        ? "no cut"
                        : "blocked"}
              </ContextMenuShortcut>
            </ContextMenuItem>
            <ContextMenuSeparator />
            <ContextMenuItem onClick={copyAttrs}>
              Copy attributes<ContextMenuShortcut>Ctrl+Alt+C</ContextMenuShortcut>
            </ContextMenuItem>
            <ContextMenuItem disabled={!hasAttrs()} onClick={askPaste}>
              Paste attributes<ContextMenuShortcut>Ctrl+Alt+V</ContextMenuShortcut>
            </ContextMenuItem>
          </>
        )}
      </ContextMenuContent>
    </ContextMenu>
  );
}
