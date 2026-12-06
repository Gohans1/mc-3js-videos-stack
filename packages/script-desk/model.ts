export const BEAT_HIGHLIGHT_COLORS = ["green", "yellow", "red"] as const;
export const ORIGINAL_DRAFT_NAME = "Bản gốc";
export type BeatHighlightColor = (typeof BEAT_HIGHLIGHT_COLORS)[number];

export interface BeatHighlight {
  start: number;
  end: number;
  color: BeatHighlightColor;
}

export interface Beat {
  id: string;
  text: string;
  originalText?: string;
  sourceId?: string;
  editedBy?: "human" | "agent";
  highlights?: readonly BeatHighlight[];
}

export interface Draft {
  id: string;
  name: string;
  segments: Record<string, string>;
}

export interface Note {
  id: string;
  beatId: string;
  excerpt?: string;
  text: string;
  resolved: boolean;
}

export interface Proposal {
  id: string;
  beatId: string;
  baseText: string;
  text: string;
  reason?: string;
  status: "pending" | "accepted" | "rejected";
}

interface ScriptContent {
  beats: Beat[];
  drafts: Draft[];
  notes: Note[];
}

export interface Snapshot extends ScriptContent {
  id: string;
  name: string;
  createdAt: string;
}

export interface ScriptSummary {
  id: string;
  title: string;
  updatedAt: string;
}

export interface Script extends ScriptContent, ScriptSummary {
  revision: number;
  snapshots: Snapshot[];
  proposals: Proposal[];
}

export function scriptText(script: Pick<Script, "beats">) {
  return script.beats.map((beat) => beat.text).join("\n\n");
}
