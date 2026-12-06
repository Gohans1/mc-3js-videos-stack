import {
  Check,
  CheckCheck,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Film,
  Layers,
  Loader2,
  Pause,
  Play,
  Sparkles,
  Star,
  StickyNote,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import { isSafeSoundId } from "../../src/sound-kit-classify.mjs";
import type { RecommendedSound } from "../../src/sound-kit-similar.d.mts";
import { Tip } from "../components/Tip";
import { say, useStudio } from "../core/store";
import { cleanAudioTitle, formatSoundDuration } from "./library-view";
import type { ClipRef } from "./slice";
import {
  clearClipAlternatives,
  clipOf,
  ensureSoundLibrary,
  familyItemsOf,
  itemOf,
  kindOf,
  listening,
  locked,
  removeClipAlternative,
  subscribeAudition,
  swapSound,
  switchClipAlternative,
} from "./sound";
import {
  applyKitSoundToFilm,
  fetchRecommendedKit,
  playKitSound,
  previewSoundInVideo,
  saveKitAb,
  stopVideoPreview,
  stopVideoPreviewIfTarget,
  useSoundKit,
} from "./sound-kit-client";
import { buildClipAlternativeOrder, inferClipKitCategory } from "./sound-kit-view";

export function ClipKitSwapBar({ clip, className }: { clip: ClipRef; className?: string }) {
  const kit = useSoundKit(true);
  useStudio((s) => s.soundRev);
  const nowPlaying = useSyncExternalStore(subscribeAudition, listening, listening);
  const c = clipOf(clip);
  const [loaded, setLoaded] = useState<{
    baseKey: string;
    reqKey: string;
    picks: readonly RecommendedSound[];
  }>({
    baseKey: "",
    reqKey: "",
    picks: [],
  });
  const [showKitSuggestions, setShowKitSuggestions] = useState(false);
  const [savedAltOrder, setSavedAltOrder] = useState<{ clipKey: string; order: string[] }>({
    clipKey: "",
    order: [],
  });

  const { list: clipList, i: clipIndex } = clip;
  const clipKey = `${clipList}:${clipIndex}`;

  useEffect(() => {
    void ensureSoundLibrary();
  }, []);

  useEffect(
    () => () => {
      stopVideoPreviewIfTarget({ list: clipList, i: clipIndex });
    },
    [clipList, clipIndex],
  );

  const isPreviewingThisClip =
    kit.videoPreview.active &&
    kit.videoPreview.targetClip?.list === clipList &&
    kit.videoPreview.targetClip?.i === clipIndex;
  const rawClipName = c?.name ?? "";
  const baseClipName = isPreviewingThisClip
    ? (kit.videoPreview.originalClipName ?? rawClipName)
    : rawClipName;
  const baseClipTry = isPreviewingThisClip
    ? (kit.videoPreview.originalClipTry ?? c?.try ?? null)
    : (c?.try ?? null);

  const clipAlternatives = useMemo(() => {
    const prevOrder = savedAltOrder.clipKey === clipKey ? savedAltOrder.order : [];
    return buildClipAlternativeOrder(baseClipName, baseClipTry, prevOrder);
  }, [clipKey, baseClipName, baseClipTry, savedAltOrder]);

  const hasClipAlternatives = clipAlternatives.length >= 2;
  const shouldLoadCoreRecs = !hasClipAlternatives || showKitSuggestions;

  const baseItem = baseClipName ? itemOf(baseClipName) : undefined;
  const familyTakes = baseClipName ? familyItemsOf(baseClipName) : [];
  const hasFamilyTakes = familyTakes.length >= 2;
  const clipCategory = baseClipName
    ? inferClipKitCategory(baseClipName, clipList, baseItem, kit.state)
    : null;
  const coreCount = Object.values(kit.state.items).filter(
    (x) => x.status === "core" && (!clipCategory || x.category === clipCategory),
  ).length;
  const baseKey = baseClipName && coreCount > 0 ? `${baseClipName}\0${clipCategory ?? ""}` : "";
  const reqKey = baseKey && shouldLoadCoreRecs ? `${baseKey}\0${kit.stateRev}` : "";

  useEffect(() => {
    if (!reqKey || !baseKey) return;
    const controller = new AbortController();
    void fetchRecommendedKit({
      category: clipCategory,
      top: 5,
      ref: baseClipName,
      signal: controller.signal,
    }).then((res) => {
      if (controller.signal.aborted) return;
      setLoaded({ baseKey, reqKey, picks: res?.picks ?? [] });
    });
    return () => controller.abort();
  }, [reqKey, baseKey, clipCategory, baseClipName]);

  const picks = baseKey && loaded.baseKey === baseKey ? loaded.picks : [];

  if (!c || locked(clip)) return null;
  if (!hasClipAlternatives && !hasFamilyTakes && (!baseKey || picks.length === 0)) return null;

  const isAudioPlaying = (id: string) => kit.loudnessPlayingId === id || nowPlaying === id;

  const handleSwitchTake = (nextName: string, takeNumber: number) => {
    if (isPreviewingThisClip) stopVideoPreview(true);
    if (nextName !== baseClipName) {
      swapSound(clip, nextName);
      const lib = itemOf(nextName);
      const label = cleanAudioTitle(lib?.title || nextName, {
        mc: lib ? kindOf(lib) === "mc" : false,
      });
      say(`Switched to ${label} #${takeNumber} · Ctrl+Z to undo`, 1600);
    }
    playKitSound(nextName, { forcePlay: true });
  };

  const stepFamilyTake = (delta: -1 | 1) => {
    if (familyTakes.length < 2) return;
    const curIdx = Math.max(
      0,
      familyTakes.findIndex((v) => v.name === baseClipName),
    );
    const nextIdx = (curIdx + delta + familyTakes.length) % familyTakes.length;
    const target = familyTakes[nextIdx]!;
    handleSwitchTake(target.name, target.variant ?? nextIdx + 1);
  };

  const handleSwitchAlternative = (nextId: string, audition = false) => {
    setSavedAltOrder({ clipKey, order: clipAlternatives });
    if (isPreviewingThisClip) stopVideoPreview(true);
    switchClipAlternative(clip, nextId, true);
    const lib = itemOf(nextId);
    const label = cleanAudioTitle(lib?.title || nextId, { mc: lib ? kindOf(lib) === "mc" : false });
    if (audition) playKitSound(nextId, { forcePlay: true });
    say(`Switched to ${label} (${clipAlternatives.length} options kept)`);
  };

  const stepAlternative = (delta: -1 | 1) => {
    if (clipAlternatives.length < 2) return;
    const curIdx = Math.max(0, clipAlternatives.indexOf(baseClipName));
    const nextIdx = (curIdx + delta + clipAlternatives.length) % clipAlternatives.length;
    handleSwitchAlternative(clipAlternatives[nextIdx]!, true);
  };

  const loadIntoAb = () => {
    const ids = [...new Set([baseClipName, ...picks.map((p) => p.id)])]
      .filter((id) => isSafeSoundId(id))
      .slice(0, 4);
    if (!ids.length) return;
    void saveKitAb(ids).then((saved) => {
      if (saved) say(`Loaded ${ids.length} sounds into Core Kit A/B deck`);
    });
  };

  const renderKitMetaLine = (id: string, fallbackSeconds?: number, fallbackRating?: number, fallbackNote?: string) => {
    const lib = itemOf(id);
    const kitEntry = Object.hasOwn(kit.state.items, id) ? kit.state.items[id] : undefined;
    const secs = lib?.seconds ?? fallbackSeconds ?? 0;
    const dur = secs > 0 ? formatSoundDuration(secs, lib ? kindOf(lib) : "sfx") : "";
    const rating = kitEntry?.rating ?? fallbackRating ?? 0;
    const note = kitEntry?.note || fallbackNote || "";
    if (!dur && !rating && !note) return null;
    return (
      <span className="text-muted-foreground text-tag flex min-w-0 items-center gap-1.5 leading-tight">
        {dur && <span className="flex-none tabular-nums">{dur}</span>}
        {rating > 0 && (
          <span className="text-favorite inline-flex flex-none items-center gap-0.5 tabular-nums">
            <Star aria-hidden className="size-2.5 fill-current" />
            {rating}
          </span>
        )}
        {note && (
          <span
            title={note}
            className="text-primary-text/85 inline-flex min-w-0 items-center gap-0.5 truncate"
          >
            <StickyNote aria-hidden className="size-2.5 flex-none opacity-80" />
            <span className="truncate">{note}</span>
          </span>
        )}
      </span>
    );
  };

  return (
    <div data-keep-click-focus className={cn("flex flex-col gap-2", className)}>
      {hasFamilyTakes && (
        <div
          data-clip-takes
          className="border-border/60 bg-raised-2/60 flex flex-col gap-1.5 rounded-lg border p-2"
        >
          <div className="flex items-center gap-1">
            <Layers aria-hidden className="text-primary-text size-3 flex-none" />
            <span className="text-tag text-foreground min-w-0 truncate font-semibold">
              Takes · {familyTakes.length}
            </span>
            <div className="ms-auto flex flex-none items-center gap-1">
              <Tip label="Previous take">
                <Button
                  variant="tool"
                  size="icon-sm"
                  aria-label="Previous take"
                  onClick={() => stepFamilyTake(-1)}
                >
                  <ChevronLeft />
                </Button>
              </Tip>
              <Tip label="Next take">
                <Button
                  variant="tool"
                  size="icon-sm"
                  aria-label="Next take"
                  onClick={() => stepFamilyTake(1)}
                >
                  <ChevronRight />
                </Button>
              </Tip>
              <Tip label="Hear current take live in video">
                <Button
                  variant="tool"
                  size="icon-sm"
                  aria-pressed={isPreviewingThisClip && kit.videoPreview.soundId === baseClipName}
                  aria-label="Hear current take in video"
                  onClick={() => {
                    if (isPreviewingThisClip && kit.videoPreview.soundId === baseClipName) {
                      stopVideoPreview(true);
                    } else {
                      void previewSoundInVideo(baseClipName, clip);
                    }
                  }}
                >
                  <Film />
                </Button>
              </Tip>
            </div>
          </div>
          <div className="flex max-h-24 flex-wrap gap-1 overflow-y-auto overscroll-contain">
            {familyTakes.map((take, idx) => {
              const num = take.variant ?? idx + 1;
              const isCurrent = take.name === baseClipName;
              const dur = formatSoundDuration(take.seconds, kindOf(take));
              return (
                <Tip
                  key={take.name}
                  label={
                    isCurrent
                      ? `Current take #${num}${dur ? ` (${dur})` : ""} — click to hear`
                      : `Switch to take #${num}${dur ? ` (${dur})` : ""}`
                  }
                >
                  <Button
                    variant={isCurrent ? "default" : "secondary"}
                    size="xs"
                    aria-pressed={isCurrent}
                    aria-label={`Switch to take #${num}`}
                    onClick={() => handleSwitchTake(take.name, num)}
                  >
                    #{num}
                  </Button>
                </Tip>
              );
            })}
          </div>
        </div>
      )}

      {hasClipAlternatives && (
        <div
          data-clip-alternatives
          className="border-primary/35 bg-raised-2/75 flex flex-col gap-1.5 rounded-lg border p-2"
        >
          <div className="flex items-center gap-1">
            <Layers aria-hidden className="text-primary-text size-3.5 flex-none" />
            <span className="text-tag text-foreground min-w-0 truncate font-semibold">
              Clip Options · {clipAlternatives.length}
            </span>
            <div className="ms-auto flex flex-none items-center gap-1">
              <Tip label="Previous option">
                <Button
                  variant="tool"
                  size="icon-sm"
                  aria-label="Previous clip option"
                  onClick={() => stepAlternative(-1)}
                >
                  <ChevronLeft />
                </Button>
              </Tip>
              <Tip label="Next option">
                <Button
                  variant="tool"
                  size="icon-sm"
                  aria-label="Next clip option"
                  onClick={() => stepAlternative(1)}
                >
                  <ChevronRight />
                </Button>
              </Tip>
              {isPreviewingThisClip ? (
                <Button variant="secondary" size="xs" onClick={() => stopVideoPreview(true)}>
                  <X data-icon="inline-start" />
                  Revert
                </Button>
              ) : (
                <Tip label="Keep only the current sound and clear the other options (Ctrl+Z to undo)">
                  <Button
                    variant="tool"
                    size="xs"
                    aria-label="Lock in current sound and clear alternatives"
                    onClick={() => {
                      clearClipAlternatives(clip);
                      say("Locked in current sound · Ctrl+Z to restore options");
                    }}
                  >
                    <CheckCheck data-icon="inline-start" />
                    Keep 1
                  </Button>
                </Tip>
              )}
            </div>
          </div>

          <div className="flex max-h-72 flex-col gap-1 overflow-y-auto overscroll-contain pe-0.5">
            {clipAlternatives.map((id, idx) => {
              const isCurrent = id === baseClipName;
              const isLive = isPreviewingThisClip && kit.videoPreview.soundId === id;
              const isDecoding = kit.videoPreviewPendingId === id;
              const isStudioPlaying = isAudioPlaying(id);
              const lib = itemOf(id);
              const label = cleanAudioTitle(lib?.title || id, {
                mc: lib ? kindOf(lib) === "mc" : false,
              });
              const kitEntry = Object.hasOwn(kit.state.items, id) ? kit.state.items[id] : undefined;
              const titleTip = kitEntry?.note ? `${label}\nNote: ${kitEntry.note}` : label;
              return (
                <div
                  key={id}
                  data-clip-alt={id}
                  className={cn(
                    "flex items-center gap-1.5 rounded-md border px-1.5 py-1 transition-colors duration-150 motion-reduce:transition-none",
                    isLive
                      ? "border-primary bg-tint"
                      : isCurrent
                        ? "border-primary/50 bg-raised-3"
                        : "border-border/50 bg-card/80 hover:bg-raised-3/60",
                  )}
                >
                  <Tip label={isStudioPlaying ? "Pause preview" : "Hear sound"}>
                    <Button
                      variant="tool"
                      size="icon-sm"
                      aria-pressed={isStudioPlaying}
                      aria-label={`${isStudioPlaying ? "Pause" : "Hear"} ${label}`}
                      onClick={() => playKitSound(id)}
                    >
                      {isStudioPlaying ? (
                        <Pause className="fill-current" />
                      ) : (
                        <Play className="translate-x-[0.5px] fill-current" />
                      )}
                    </Button>
                  </Tip>
                  <Tip label="Hear live in video at this clip's exact position">
                    <Button
                      variant="tool"
                      size="icon-sm"
                      aria-pressed={isLive}
                      aria-busy={isDecoding}
                      aria-label={`${isLive ? "Stop previewing" : "Hear"} ${label} in video`}
                      onClick={() => {
                        if (isLive) stopVideoPreview(true);
                        else void previewSoundInVideo(id, clip);
                      }}
                    >
                      {isDecoding ? <Loader2 className="motion-safe:animate-spin" /> : <Film />}
                    </Button>
                  </Tip>
                  <div className="flex min-w-0 flex-1 flex-col">
                    <span title={titleTip} className="text-tag text-foreground min-w-0 truncate">
                      <span className="text-muted-foreground tabular-nums">{idx + 1}. </span>
                      {label}
                    </span>
                    {renderKitMetaLine(id)}
                  </div>
                  {isCurrent ? (
                    <Badge variant="open">Current</Badge>
                  ) : (
                    <>
                      <Button
                        variant="secondary"
                        size="xs"
                        aria-label={`Switch to ${label}`}
                        onClick={() => handleSwitchAlternative(id, false)}
                      >
                        <Check data-icon="inline-start" />
                        Use
                      </Button>
                      <Tip label="Remove this option from clip">
                        <Button
                          variant="quiet"
                          size="icon-sm"
                          aria-label={`Remove ${label} from options`}
                          onClick={() => removeClipAlternative(clip, id)}
                        >
                          <X />
                        </Button>
                      </Tip>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {hasClipAlternatives && baseKey && (
        <Button
          variant="quiet"
          size="xs"
          className="w-full justify-between"
          aria-expanded={showKitSuggestions}
          onClick={() => setShowKitSuggestions((v) => !v)}
        >
          <span className="inline-flex items-center gap-1.5">
            <Sparkles aria-hidden className="size-3" />
            Core Kit suggestions{clipCategory ? ` · ${clipCategory}` : ""}
          </span>
          {showKitSuggestions ? <ChevronUp className="size-3" /> : <ChevronDown className="size-3" />}
        </Button>
      )}

      {(!hasClipAlternatives || showKitSuggestions) && baseKey && picks.length > 0 && (
        <div className="border-border/60 bg-raised-2/60 flex flex-col gap-1.5 rounded-lg border p-2">
          <div className="flex items-center gap-1.5">
            <Sparkles aria-hidden className="text-primary-text size-3 flex-none" />
            <span className="text-tag text-foreground font-semibold">
              Core Kit Quick-Swap{clipCategory ? ` · ${clipCategory}` : ""}
            </span>
            {isPreviewingThisClip && !hasClipAlternatives ? (
              <Button
                variant="secondary"
                size="xs"
                className="ms-auto"
                onClick={() => stopVideoPreview(true)}
              >
                <X data-icon="inline-start" />
                Revert
              </Button>
            ) : (
              <Tip label="Load current clip + top picks into the A/B deck">
                <Button variant="tool" size="xs" className="ms-auto" onClick={loadIntoAb}>
                  Load A/B
                </Button>
              </Tip>
            )}
          </div>
          <div className="flex flex-col gap-1">
            {picks.map((p, idx) => {
              const isCurrent = p.id === baseClipName;
              const isLive = isPreviewingThisClip && kit.videoPreview.soundId === p.id;
              const isDecoding = kit.videoPreviewPendingId === p.id;
              const isStudioPlaying = isAudioPlaying(p.id);
              const label = cleanAudioTitle(p.title || p.id, { mc: itemOf(p.id)?.kind === "mc" });
              return (
                <div
                  key={p.id}
                  className={cn(
                    "flex items-center gap-1.5 rounded-md border px-1.5 py-1 transition-colors duration-150 motion-reduce:transition-none",
                    isLive
                      ? "border-primary bg-tint"
                      : isCurrent
                        ? "border-primary/45 bg-raised-3"
                        : "border-border/50 bg-card/80",
                  )}
                >
                  <Tip label={isStudioPlaying ? "Pause preview" : "Hear sound"}>
                    <Button
                      variant="tool"
                      size="icon-sm"
                      aria-pressed={isStudioPlaying}
                      aria-label={`${isStudioPlaying ? "Pause" : "Hear"} ${label}`}
                      onClick={() => playKitSound(p.id)}
                    >
                      {isStudioPlaying ? (
                        <Pause className="fill-current" />
                      ) : (
                        <Play className="translate-x-[0.5px] fill-current" />
                      )}
                    </Button>
                  </Tip>
                  <Tip label="Hear live in video at this clip's exact position">
                    <Button
                      variant="tool"
                      size="icon-sm"
                      aria-pressed={isLive}
                      aria-busy={isDecoding}
                      aria-label={`${isLive ? "Stop previewing" : "Hear"} ${label} in video`}
                      onClick={() => {
                        if (isLive) stopVideoPreview(true);
                        else void previewSoundInVideo(p.id, clip);
                      }}
                    >
                      {isDecoding ? <Loader2 className="motion-safe:animate-spin" /> : <Film />}
                    </Button>
                  </Tip>
                  <div className="flex min-w-0 flex-1 flex-col">
                    <span
                      title={p.note ? `${label}\nNote: ${p.note}` : label}
                      className="text-tag text-foreground min-w-0 truncate"
                    >
                      <span className="text-muted-foreground tabular-nums">{idx + 1}. </span>
                      {label}
                    </span>
                    {renderKitMetaLine(p.id, p.seconds, p.rating, p.note)}
                  </div>
                  {isCurrent ? (
                    <Badge variant="open">Current</Badge>
                  ) : (
                    <Button
                      variant="secondary"
                      size="xs"
                      aria-label={`Use ${label}`}
                      onClick={() =>
                        void applyKitSoundToFilm(
                          p.id,
                          p.category,
                          picks.filter((x) => x.id !== p.id).map((x) => x.id),
                          clip,
                        )
                      }
                    >
                      <Check data-icon="inline-start" />
                      Use
                    </Button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
