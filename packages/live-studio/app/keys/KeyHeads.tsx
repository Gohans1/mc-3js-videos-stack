import { ChevronRight } from "lucide-react";

import { cn } from "@/lib/utils";

import { useActivity } from "../activity/activity";
import { useStudio } from "../core/store";
import {
  files,
  fileTitle,
  fold,
  HEAD_H,
  isFolded,
  labelSteps,
  lines,
  type Row,
  ROW_H,
  rowsOf,
} from "./keys";

function RowName({ row }: { row: Row }) {
  const [a, b] = labelSteps(row);
  if (b === undefined) return <span className="truncate">{a}</span>;
  return (
    <span className="flex min-w-0">
      <span className="text-muted-foreground min-w-0 shrink-[999] truncate">{a}</span>
      <span aria-hidden className="text-muted-foreground mx-1 flex-none">
        ›
      </span>
      <span className="min-w-0 truncate">{b}</span>
    </span>
  );
}

export function KeyHeads() {
  useStudio((s) => s.keysRev);
  const activity = useActivity((state) => state.lit);
  return (
    <ul
      aria-label="Keyframe tracks"
      className="border-track-line bg-track-head border-e"
    >
      {lines().map((l) =>
        l.kind === "file" ? (
          <li
            key={`f${l.f}`}
            data-ai-lit={`keys-file:${l.f}` in activity || undefined}
            style={{ "--row-h": `${HEAD_H}px` }}
            className="bg-card h-(--row-h)"
          >
            <button
              type="button"
              aria-expanded={!isFolded(l.f)}
              aria-label={`${fileTitle(l.f)}, ${rowsOf(l.f).length} row${rowsOf(l.f).length === 1 ? "" : "s"}`}
              title={files[l.f].file}
              onClick={() => fold(l.f, !isFolded(l.f))}
              className="group/head text-ui text-label hover:text-foreground focus-visible:ring-ring flex h-full w-full items-center gap-1 ps-1 pe-2 text-start font-medium outline-none focus-visible:ring-2 focus-visible:ring-inset"
            >
              <ChevronRight
                aria-hidden
                className={cn(
                  "text-muted-foreground group-hover/head:text-foreground size-3.5 flex-none motion-safe:transition-transform",
                  !isFolded(l.f) && "rotate-90",
                )}
              />
              <span className="min-w-0 flex-1 truncate">{fileTitle(l.f)}</span>
              <span className="text-tag text-muted-foreground flex-none tabular-nums">
                {rowsOf(l.f).length}
              </span>
            </button>
          </li>
        ) : (
          <li
            key={l.row.id}
            data-ai-lit={`keys-row:${l.row.id}` in activity || undefined}
            style={{ "--row-h": `${ROW_H}px` }}
            title={l.row.label}
            className="text-label flex h-(--row-h) items-center ps-5.5 pe-2 text-xs"
          >
            <RowName row={l.row} />
          </li>
        ),
      )}
    </ul>
  );
}
