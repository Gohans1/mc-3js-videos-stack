import {
  ChevronDown,
  Columns2,
  Download,
  MapPin,
  MapPinOff,
  MessageSquarePlus,
  PenLine,
  RefreshCw,
} from "lucide-react";
import { Fragment } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

import { pickDefaultLiteVideo } from "../../src/compare-video-meta.ts";
import {
  compareLayoutBadge,
  formatCompareAge,
  formatCompareBytes,
} from "../picture/compare-video-model.ts";
import { folderHint, groupVideosByCategory, type VideoCategoryGroup } from "./model.ts";
import { playback } from "./playback.ts";
import {
  lite,
  liteComposeOf,
  liteInkToolOf,
  liteNoteSavingOf,
  liteVideoMetaOf,
  liteVideoPathOf,
  useLite,
} from "./store.ts";

const compareRangeSuffix = /_\d+(?:\.\d+)?-\d+(?:\.\d+)?\.[^.]+$/;
const videoStem = (path: string) => path.slice(path.lastIndexOf("/") + 1).replace(/\.[^.]+$/, "");

export function VideoBar({ showNoteButton }: { showNoteButton: boolean }) {
  const { videos, canBuild } = useLite((s) => s.catalog);
  const selectedPath = useLite(liteVideoPathOf);
  const videoMeta = useLite(liteVideoMetaOf);
  const ratio = useLite((s) => s.film.ratio);
  const refreshing = useLite((s) => s.refreshing);
  const inkTool = useLite(liteInkToolOf);
  const compose = useLite(liteComposeOf);
  const noteSaving = useLite(liteNoteSavingOf);
  const showStageNotes = useLite((s) => s.showStageNotes);
  const showReviewPins = useLite((s) => s.showReviewPins);

  const activeItem = videos.find((v) => v.path === selectedPath) ?? null;
  const matchedMeta = activeItem && videoMeta?.path === activeItem.path ? videoMeta : null;
  const layout = activeItem?.layoutExact
    ? activeItem.layout
    : (matchedMeta?.layout ?? activeItem?.layout);
  const layoutBadge = activeItem && layout ? compareLayoutBadge(activeItem.category, layout) : null;
  const canonicalCompare =
    canBuild.ref && canBuild.ours
      ? `renders/reference/${videoStem(canBuild.ref)}_vs_${videoStem(canBuild.ours)}.mp4`
      : null;
  const fullComparisons = videos.filter(
    (video) =>
      video.category === "compare" &&
      !video.staleReason &&
      video.startSec === 0 &&
      !compareRangeSuffix.test(video.name),
  );
  const mainCompare =
    fullComparisons.find((video) => video.path === canonicalCompare)?.path ??
    pickDefaultLiteVideo(fullComparisons);
  const primaryPaths = new Set([mainCompare, canBuild.ours, canBuild.ref]);
  const mainGroups = groupVideosByCategory(
    videos.filter((v) => primaryPaths.has(v.path)),
    ratio,
  );
  const otherGroups = groupVideosByCategory(
    videos.filter((v) => !primaryPaths.has(v.path)),
    ratio,
  );
  const drawDisabled = !activeItem || compose?.kind === "edit" || noteSaving;

  const chooseVideo = (path: string) => {
    playback.pause();
    playback.clearPendingSeek();
    lite.selectVideo(path);
  };

  const videoOptions = (groups: VideoCategoryGroup[]) =>
    groups.map((group, index) => (
      <Fragment key={group.category}>
        {index > 0 && <DropdownMenuSeparator />}
        <DropdownMenuGroup>
          <DropdownMenuLabel>{group.label}</DropdownMenuLabel>
          {group.items.map((item) => {
            const tag = compareLayoutBadge(
              item.category,
              item.path === matchedMeta?.path ? matchedMeta.layout : item.layout,
            );
            const dir = folderHint(item.path);
            return (
              <DropdownMenuRadioItem
                key={item.path}
                value={item.path}
                label={item.name}
                aria-label={item.name}
                title={item.staleReason}
                closeOnClick
              >
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="truncate font-mono text-xs font-medium">{item.name}</span>
                  <span className="text-muted-foreground text-tag flex min-w-0 items-center gap-1 tabular-nums">
                    {dir && (
                      <>
                        <span className="truncate">{dir}</span>
                        <span>·</span>
                      </>
                    )}
                    <span className="shrink-0">{tag}</span>
                    {item.staleReason && <span>· Outdated</span>}
                    <span>·</span>
                    <span className="shrink-0">{formatCompareBytes(item.size)}</span>
                    <span>·</span>
                    <span className="shrink-0">{formatCompareAge(item.mtimeMs)}</span>
                  </span>
                </span>
              </DropdownMenuRadioItem>
            );
          })}
        </DropdownMenuGroup>
      </Fragment>
    ));

  const handleDownload = () => {
    if (!activeItem) return;
    const link = document.createElement("a");
    link.href = `/api/compare-videos/file?path=${encodeURIComponent(activeItem.path)}&download=1`;
    link.download = activeItem.name;
    link.click();
  };

  const toggleDraw = () => {
    if (drawDisabled) return;
    if (inkTool) {
      lite.setInkTool(null);
      return;
    }
    const wasPlaying = playback.isPlaying;
    if (wasPlaying) playback.pause();
    if (lite.store.getState().composeState.status === "closed") {
      lite.openCreateNote(null, playback.t, wasPlaying, { autoFocus: false });
    }
    lite.setInkTool("pen");
  };

  return (
    <div
      data-lite-video-bar
      role="group"
      aria-label="Video controls"
      className="bg-card/95 border-hairline-subtle flex flex-none items-center gap-1.5 border-b px-2 py-1"
    >
      {videos.length > 0 ? (
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger
            aria-label="Choose video"
            aria-description={activeItem?.staleReason ?? activeItem?.name}
            title={activeItem?.staleReason}
            disabled={noteSaving}
            render={
              <Button
                variant="outline"
                className="h-8 min-w-0 flex-1 justify-between pointer-coarse:h-8"
              />
            }
          >
            <span className="flex min-w-0 items-center gap-1.5">
              <Columns2 aria-hidden className="text-primary-text size-3.5 shrink-0" />
              <span className="truncate font-mono text-xs">
                {activeItem?.name ?? "Choose video…"}
              </span>
              {activeItem?.staleReason && <Badge variant="tag">Outdated</Badge>}
              {layoutBadge && (
                <Badge variant="tag" className="shrink-0">
                  {layoutBadge}
                </Badge>
              )}
            </span>
            <ChevronDown aria-hidden className="text-muted-foreground size-3.5" />
          </DropdownMenuTrigger>
          <DropdownMenuContent className="w-[min(calc(100vw-1rem),28rem)]">
            <DropdownMenuRadioGroup value={selectedPath ?? ""} onValueChange={chooseVideo}>
              {videoOptions(mainGroups)}
            </DropdownMenuRadioGroup>
            {otherGroups.length > 0 && (
              <>
                {mainGroups.length > 0 && <DropdownMenuSeparator />}
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger>Other versions and test clips</DropdownMenuSubTrigger>
                  <DropdownMenuSubContent className="w-[min(calc(100vw-1rem),25rem)]">
                    <DropdownMenuRadioGroup value={selectedPath ?? ""} onValueChange={chooseVideo}>
                      {videoOptions(otherGroups)}
                    </DropdownMenuRadioGroup>
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : (
        <div className="text-muted-foreground flex h-8 min-w-0 flex-1 items-center gap-1.5 px-1 text-xs">
          <Columns2 aria-hidden className="size-3.5 shrink-0" />
          <span className="truncate">No videos found</span>
        </div>
      )}

      {showNoteButton && (
        <Button
          type="button"
          variant="quiet"
          size="phone-bar"
          aria-label="Add note"
          title="Add note (M)"
          disabled={!activeItem || Boolean(compose)}
          onClick={() => {
            const wasPlaying = playback.isPlaying;
            if (wasPlaying) playback.pause();
            lite.openCreateNote(null, playback.t, wasPlaying);
          }}
          className="flex-none"
        >
          <MessageSquarePlus aria-hidden />
        </Button>
      )}

      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant="quiet"
              size="phone-bar"
              aria-label="Note overlays"
              title="Note overlays"
              className="flex-none"
            />
          }
        >
          {showStageNotes ? <MapPin aria-hidden /> : <MapPinOff aria-hidden />}
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuCheckboxItem
            checked={showStageNotes}
            onCheckedChange={lite.setShowStageNotes}
          >
            Notes on video
          </DropdownMenuCheckboxItem>
          <DropdownMenuCheckboxItem
            checked={showReviewPins}
            disabled={!showStageNotes}
            onCheckedChange={lite.setShowReviewPins}
          >
            Review dots on video
          </DropdownMenuCheckboxItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <Button
        type="button"
        variant={inkTool ? "lit" : "quiet"}
        size="phone-bar"
        aria-label={inkTool ? "Stop drawing" : "Draw on frame"}
        aria-pressed={Boolean(inkTool)}
        title={inkTool ? "Stop drawing (D)" : "Draw on frame (D)"}
        disabled={drawDisabled}
        onClick={toggleDraw}
        className="flex-none"
      >
        <PenLine aria-hidden />
      </Button>

      <Button
        type="button"
        variant="quiet"
        size="phone-bar"
        aria-label="Refresh videos and notes"
        title="Refresh videos and notes (R)"
        disabled={refreshing}
        onClick={() => void lite.refreshAll()}
        className="flex-none"
      >
        <RefreshCw aria-hidden className={cn(refreshing && "motion-safe:animate-spin")} />
      </Button>

      <Button
        type="button"
        variant="quiet"
        size="phone-bar"
        aria-label="Download video"
        title="Download video"
        disabled={!activeItem}
        onClick={handleDownload}
        className="flex-none"
      >
        <Download aria-hidden />
      </Button>
    </div>
  );
}
