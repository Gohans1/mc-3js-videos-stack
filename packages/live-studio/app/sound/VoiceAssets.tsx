import { GripVertical, Loader2, Pause, Play, Plus } from "lucide-react";
import { useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

import { S } from "../core/state";
import { say } from "../core/store";
import {
  audioAssetError,
  type GeneratedAudio,
  setAudioAssetDrag,
  useGeneratedAudio,
} from "./audio-assets";
import { formatSoundDuration } from "./library-view";
import {
  addAudioItems,
  type LibraryItem,
  listen,
  listening,
  listenUrl,
  subscribeAudition,
} from "./sound";
import { playgroundAudioUrl } from "./voice-preview-utils";
import { voiceAssetEntries, voiceFileEntry } from "./voice-asset-entries";

export { voiceAssetEntries };

export function AddGeneratedVoice({ asset, label }: { asset: GeneratedAudio; label: string }) {
  const [busy, setBusy] = useState(false);
  const add = async () => {
    const at = S.t;
    setBusy(true);
    try {
      const item = await useGeneratedAudio(asset);
      addAudioItems([item], at, { kind: "voice" });
    } catch (error) {
      say(audioAssetError(error), 6000);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      className="flex-none"
      title={label}
      aria-label={label}
      disabled={busy}
      onClick={() => void add()}
    >
      {busy ? <Loader2 className="animate-spin motion-reduce:animate-none" /> : <Plus />}
    </Button>
  );
}

const PAGE = 24;

export function VoiceAssets({
  entries,
  reveal,
}: {
  entries: ReturnType<typeof voiceAssetEntries>;
  reveal: { item: LibraryItem; seq: number } | null;
}) {
  const playing = useSyncExternalStore(subscribeAudition, listening, listening);
  const [limit, setLimit] = useState(PAGE);
  const row = useRef<HTMLLIElement>(null);
  const sourceName = reveal?.item.name;
  const seq = reveal?.seq;
  useLayoutEffect(() => {
    if (seq !== undefined) row.current?.scrollIntoView({ block: "nearest" });
  }, [seq]);
  const visible = entries.slice(0, limit);
  if (reveal && !visible.some((entry) => entry.id === sourceName)) {
    visible.unshift(
      entries.find((entry) => entry.id === sourceName) ?? voiceFileEntry(reveal.item),
    );
  }
  if (!visible.length) return null;
  return (
    <section aria-label="Voice files and recordings" className="flex flex-col gap-1.5">
      <h4 className="text-muted-foreground px-0.5 text-xs font-medium">Voice files & recordings</h4>
      <ul className="border-border/60 bg-card/55 divide-border/50 divide-y rounded-md border">
        {visible.map((entry) => {
          const active = playing === entry.id;
          const revealed = entry.id === sourceName;
          return (
            <li
              key={`${entry.scope}:${entry.id}`}
              ref={revealed ? row : undefined}
              data-voice-file={entry.id}
              data-revealed={revealed || undefined}
              draggable
              onDragStart={(event) =>
                setAudioAssetDrag(
                  event.dataTransfer,
                  entry.kind === "file" ? { source: "library", name: entry.id } : entry.asset,
                )
              }
              className="hover:bg-raised-3 data-[revealed]:bg-tint data-[revealed]:ring-primary/60 flex min-h-9 cursor-grab items-center gap-1.5 px-1.5 py-1 active:cursor-grabbing data-[revealed]:ring-1 data-[revealed]:ring-inset"
            >
              <GripVertical aria-hidden className="text-muted-foreground size-3.5 flex-none" />
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="flex-none"
                aria-pressed={active}
                aria-label={`${active ? "Pause" : "Preview"} ${entry.title}`}
                onClick={() =>
                  entry.kind === "file"
                    ? listen(entry.id)
                    : listenUrl(entry.id, playgroundAudioUrl(entry.asset.file, entry.asset.scope))
                }
              >
                {active ? <Pause className="fill-current" /> : <Play className="fill-current" />}
              </Button>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-xs font-medium" title={entry.title}>
                  {entry.title}
                </span>
                {entry.kind === "recording" && entry.recorded && (
                  <span className="text-muted-foreground truncate text-xs tabular-nums">
                    {entry.recorded}
                  </span>
                )}
              </span>
              {entry.seconds > 0 && (
                <span className="text-muted-foreground flex-none text-xs tabular-nums">
                  {formatSoundDuration(entry.seconds, "sfx")}
                </span>
              )}
              <Badge variant="tag" className="flex-none">
                {entry.scope}
              </Badge>
              {entry.kind === "file" ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  className="flex-none"
                  aria-label={`Add ${entry.title} to Voice timeline`}
                  title="Add to Voice timeline at playhead"
                  onClick={() => addAudioItems([entry.item], S.t, { kind: "voice" })}
                >
                  <Plus />
                </Button>
              ) : (
                <AddGeneratedVoice
                  asset={entry.asset}
                  label={`Add ${entry.title} to Voice timeline`}
                />
              )}
            </li>
          );
        })}
      </ul>
      {entries.length > limit && (
        <Button variant="secondary" size="sm" onClick={() => setLimit((count) => count + PAGE)}>
          Show more voice files ({entries.length - limit})
        </Button>
      )}
    </section>
  );
}
