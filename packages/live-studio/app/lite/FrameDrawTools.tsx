import { ArrowUpRight, Pencil, Route, Square, Undo2 } from "lucide-react";

import { Button } from "@/components/ui/button";

import {
  lite,
  liteComposeOf,
  liteInkMarksOf,
  liteInkToolOf,
  liteNoteSavingOf,
  useLite,
} from "./store.ts";

const TOOLS = [
  ["pen", "Pen", Pencil],
  ["arrow", "Arrow", ArrowUpRight],
  ["box", "Box", Square],
  ["path", "Path", Route],
] as const;

export function FrameDrawTools() {
  const creating = useLite((state) => liteComposeOf(state)?.kind === "create");
  const saving = useLite(liteNoteSavingOf);
  const tool = useLite(liteInkToolOf);
  const hasStrokes = useLite((state) => liteInkMarksOf(state).length > 0);
  if (!creating) return null;
  return (
    <div
      role="group"
      aria-label="Draw on video"
      className="bg-scrim-strong pointer-events-none absolute bottom-2 left-2 z-9 flex max-w-[calc(100%-1rem)] flex-wrap gap-1 rounded-lg p-1 opacity-0 group-hover/stage:pointer-events-auto group-hover/stage:opacity-100 focus-within:pointer-events-auto focus-within:opacity-100 pointer-coarse:pointer-events-auto pointer-coarse:opacity-100"
    >
      {TOOLS.map(([kind, label, Icon]) => (
        <Button
          key={kind}
          type="button"
          variant={tool === kind ? "lit" : "tool"}
          size="sm"
          aria-pressed={tool === kind}
          disabled={saving}
          onClick={() => lite.setInkTool(tool === kind ? null : kind)}
        >
          <Icon aria-hidden data-icon="inline-start" />
          {label}
        </Button>
      ))}
      {hasStrokes && (
        <>
          <Button
            type="button"
            variant="tool"
            size="icon-sm"
            aria-label="Undo last stroke"
            disabled={saving}
            onClick={() => lite.undoInk()}
          >
            <Undo2 aria-hidden />
          </Button>
          <Button type="button" variant="tool" size="sm" disabled={saving} onClick={lite.clearInk}>
            Clear
          </Button>
        </>
      )}
    </div>
  );
}
