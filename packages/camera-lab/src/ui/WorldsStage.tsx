import { Button } from "@ui-sdk/react/button";
import { Check, Copy, Globe, ImageOff } from "lucide-react";
import { memo, useState } from "react";

import {
  formatWorldMb,
  formatWorldSize,
  WORLD_KIND_LABEL,
  worldItemThumbUrl,
} from "../worlds/worlds";
import type { WorldItem, WorldMeta } from "../worlds/types";

interface WorldsStageProps {
  world: WorldMeta | null;
  item: WorldItem | null;
  copiedCommand: boolean;
  onCopyCommand: (item: WorldItem) => void;
}

export const WorldsStage = memo(function WorldsStage({
  world,
  item,
  copiedCommand,
  onCopyCommand,
}: WorldsStageProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const thumb = item ? worldItemThumbUrl(item) : null;
  const showImage = Boolean(thumb) && !imgFailed;

  if (!world || !item) {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center bg-[var(--bg-stage)] text-[12.5px] text-[var(--text-muted)]">
        Pick an area, corner or object to see it.
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--bg-stage)]">
      <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden p-4">
        {showImage && thumb ? (
          <img
            key={thumb}
            src={thumb}
            alt={item.label}
            onError={() => setImgFailed(true)}
            className="max-h-full max-w-full rounded-[var(--radius-mid)] border border-[var(--border-subtle)] object-contain shadow-[0_18px_60px_rgba(0,0,0,0.45)]"
          />
        ) : (
          <div className="flex flex-col items-center justify-center gap-2 text-center text-[var(--text-muted)]">
            {thumb ? <ImageOff className="h-8 w-8 opacity-50" /> : <Globe className="h-8 w-8 opacity-50" />}
            <span className="text-[12px]">
              {thumb ? "Picture not rendered yet." : "No picture for this piece yet."}
            </span>
          </div>
        )}
        <span className="pointer-events-none absolute top-5 left-5 inline-flex items-center gap-1.5 rounded-[var(--radius-inner)] bg-black/72 px-2 py-1 text-[10px] font-semibold tracking-wide text-[var(--text-secondary)] uppercase backdrop-blur-[4px]">
          {world.label} · {WORLD_KIND_LABEL[item.kind]}
        </span>
      </div>

      <div className="shrink-0 border-t border-[var(--border-subtle)] bg-[var(--bg-chrome)] px-4 py-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="m-0 text-[15px] font-semibold text-[var(--text-primary)]">{item.label}</h2>
              <span className="rounded-[var(--radius-inner)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-muted)]">
                {item.id}
              </span>
            </div>
            {item.about && (
              <p className="mt-1 mb-0 max-w-[80ch] text-[12px] leading-relaxed text-[var(--text-secondary)]">
                {item.about}
              </p>
            )}
            <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[var(--text-muted)]">
              <span className="num">{formatWorldSize(item.size)}</span>
              <span className="num">{formatWorldMb(item.mb)}</span>
              <span className="num">{item.files} files</span>
              {item.area && item.kind === "object" && <span>group: {item.area}</span>}
            </div>
          </div>

          <Button
            aria-label="Copy World Command"
            onClick={() => onCopyCommand(item)}
            className="ui-press ui-hover inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[var(--radius-inner)] border border-[var(--accent-edge)] bg-[var(--accent-surface)] px-3 text-[11.5px] font-semibold text-[var(--text-primary)]"
          >
            {copiedCommand ? (
              <Check aria-hidden="true" className="h-3.5 w-3.5 text-[var(--accent)]" />
            ) : (
              <Copy aria-hidden="true" className="h-3.5 w-3.5 text-[var(--accent)]" />
            )}
            <span>Copy Command</span>
          </Button>
        </div>

        <div className="mt-2.5 flex items-center gap-2 rounded-[var(--radius-mid)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2">
          <span className="shrink-0 text-[10px] font-semibold tracking-wide text-[var(--text-muted)] uppercase">
            Take it
          </span>
          <code className="min-w-0 flex-1 overflow-x-auto font-mono text-[11.5px] whitespace-nowrap text-[var(--text-primary)]">
            {item.command}
          </code>
        </div>
      </div>
    </div>
  );
});

export default WorldsStage;
