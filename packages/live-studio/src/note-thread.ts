import { isChoosing, type NoteRound } from "./note-state.mjs";
import type { NoteWork } from "./note-work";

export type NoteState = "open" | "fixing" | "check" | "done";

interface ThreadFix {
  what: string;
  at?: string;
  ask?: boolean;
  rating?: number;
  work?: NoteWork;
  checkpoint?: string;
}

interface ThreadSource<Fix extends ThreadFix> {
  state?: NoteState;
  rounds?: NoteRound[];
  fixes?: readonly Fix[];
  asks?: readonly { text: string; at?: string }[];
  edits?: readonly { was: string; at?: string }[];
}

export interface NotePriorEntry {
  by: "creator" | "ai";
  text: string;
  at: string;
  ask?: boolean;
  rating?: number;
  work?: NoteWork;
  checkpoint?: string;
  reworded?: boolean;
}

export interface NoteThreadSummary<Fix extends ThreadFix> {
  activeFix: Fix | null;
  activeAsk: { text: string; at?: string } | null;
  prior: NotePriorEntry[];
}

export const summarizeNoteThread = <Fix extends ThreadFix>(
  note: ThreadSource<Fix>,
  state: NoteState,
): NoteThreadSummary<Fix> => {
  const fixes = note.fixes ?? [];
  const asks = note.asks ?? [];
  const edits = note.edits ?? [];
  const lastFix = fixes.at(-1) ?? null;
  const lastAsk = asks.at(-1) ?? null;

  let activeAsk: { text: string; at?: string } | null = null;
  let activeFix: Fix | null = null;
  if (
    (state === "open" || state === "fixing") &&
    lastAsk &&
    (!lastFix || (lastAsk.at ?? "") >= (lastFix.at ?? ""))
  ) {
    activeAsk = lastAsk;
  } else if (!isChoosing(note)) activeFix = lastFix;

  const prior: NotePriorEntry[] = [
    ...fixes
      .filter((f) => f !== activeFix)
      .map((f): NotePriorEntry => ({
        by: "ai",
        text: f.what,
        at: f.at ?? "",
        ask: !!f.ask,
        ...(f.rating !== undefined ? { rating: f.rating } : {}),
        ...(f.work !== undefined ? { work: f.work } : {}),
        checkpoint: f.checkpoint,
      })),
    ...asks
      .filter((a) => a !== activeAsk)
      .map((a): NotePriorEntry => ({ by: "creator", text: a.text, at: a.at ?? "" })),
    ...edits.map((e): NotePriorEntry => ({
      by: "creator",
      text: e.was,
      at: e.at ?? "",
      reworded: true,
    })),
  ].toSorted((a, b) => (a.at > b.at ? 1 : a.at < b.at ? -1 : 0));

  return { activeFix, activeAsk, prior };
};

export const isCreatorNeedsWork = (note: ThreadSource<ThreadFix>, state: NoteState) =>
  state === "open" && summarizeNoteThread(note, state).activeAsk !== null;
