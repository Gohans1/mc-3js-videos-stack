import type { CSSProperties } from "react";
import { aiScoreColor, formatNoteScore } from "./ai-score";

export function FixScores({ initial, self }: { initial?: number; self: number }) {
  return (
    <span className="border-border inline-flex flex-wrap gap-x-3 gap-y-1 rounded-md border px-2 py-1 align-middle text-xs leading-normal tabular-nums">
      <span className="text-muted-foreground whitespace-nowrap">
        Your initial score{" "}
        <strong className="text-foreground font-semibold">{formatNoteScore(initial)}</strong>
      </span>
      <span className="text-muted-foreground whitespace-nowrap">
        AI self-score{" "}
        <strong
          className="font-semibold text-(--score-color)"
          style={{ "--score-color": aiScoreColor(self) } as CSSProperties}
        >
          {formatNoteScore(self)}
        </strong>
      </span>
    </span>
  );
}
