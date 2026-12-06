import { type NoteFeedback, type NoteType, noteTypes } from "../../src/note-feedback";
import { lastAiRating, lastReview } from "../../src/note-review";
import { noteState } from "../../src/note-state.mjs";
import type { NoteState, NoteStatusFilter } from "./slice";

interface NoteMetadata extends NoteFeedback {
  fixes?: { rating?: number; ask?: boolean; review?: { rating: number } }[];
  state?: NoteState;
  done?: boolean;
  t?: number;
  at?: string;
  compareVideo?: { path: string; category?: string };
}

export const DEFAULT_NOTE_NEAR_SECONDS = 2;

export interface NoteMetadataFilter {
  purpose?: "feedback" | "reference";
  topics?: NoteType[];
  rating?: number;
  aiRating?: number;
  reviewRating?: number;
  refTemplate?: NoteFeedback["refTemplate"];
  refDirection?: NoteFeedback["refDirection"];
  keyAction?: boolean;
  video?: string;
  near?: number;
  within?: number;
  from?: number;
  to?: number;
  createdFrom?: string;
  createdTo?: string;
  order?: "timeline-asc" | "timeline-desc" | "created-asc" | "created-desc";
}

export const noteVideoOptions = (notes: readonly NoteMetadata[]) =>
  [...new Set(notes.map((note) => note.compareVideo?.path ?? ""))]
    .sort()
    .map((path) => [path, path || "Live (no recorded source)"] as const);

export const notePurpose = (note: NoteMetadata) =>
  note.purpose === "reference" ? "reference" : "feedback";

const metadataState = (note: NoteMetadata) => noteState({ state: note.state, done: note.done });

export const matchesNoteMetadata = (note: NoteMetadata, filters: NoteMetadataFilter): boolean => {
  if (filters.purpose && notePurpose(note) !== filters.purpose) return false;
  if (filters.topics?.length) {
    const topics = noteTypes(note);
    if (
      !filters.topics.every((topic) =>
        topic === "normal" ? !topics.length : topics.includes(topic),
      )
    )
      return false;
  }
  const created = note.at?.slice(0, 10);
  return (
    (filters.rating === undefined || note.rating === filters.rating) &&
    (filters.aiRating === undefined || lastAiRating(note) === filters.aiRating) &&
    (filters.reviewRating === undefined || lastReview(note)?.rating === filters.reviewRating) &&
    (filters.refTemplate === undefined || note.refTemplate === filters.refTemplate) &&
    (filters.refDirection === undefined || note.refDirection === filters.refDirection) &&
    (filters.keyAction === undefined || Boolean(note.keyAction) === filters.keyAction) &&
    (filters.video === undefined || (note.compareVideo?.path ?? "") === filters.video) &&
    (filters.near === undefined ||
      (note.t !== undefined &&
        Math.abs(note.t - filters.near) <= (filters.within ?? DEFAULT_NOTE_NEAR_SECONDS))) &&
    (filters.from === undefined || (note.t !== undefined && note.t >= filters.from)) &&
    (filters.to === undefined || (note.t !== undefined && note.t <= filters.to)) &&
    (!filters.createdFrom || (created !== undefined && created >= filters.createdFrom)) &&
    (!filters.createdTo || (created !== undefined && created <= filters.createdTo))
  );
};

export const metadataFilterCount = (filter: NoteMetadataFilter) =>
  (filter.topics?.length ?? 0) +
  Object.entries(filter).filter(
    ([key, value]) =>
      key !== "topics" && key !== "within" && key !== "order" && value !== undefined,
  ).length;

export const orderNoteGroup = <N extends NoteMetadata>(
  notes: N[],
  order?: NoteMetadataFilter["order"],
): N[] => {
  if (!order) return notes;
  const byTime = order === "timeline-asc" || order === "timeline-desc";
  const direction = order.endsWith("asc") ? 1 : -1;
  return notes.toSorted(
    (a, b) =>
      direction * (byTime ? (a.t ?? 0) - (b.t ?? 0) : (a.at ?? "").localeCompare(b.at ?? "")),
  );
};

export const awaitingNoteReview = (note: NoteMetadata) =>
  metadataState(note) === "check" && Boolean(note.fixes?.length && !note.fixes.at(-1)?.ask);

export const matchesOverlayStatus = (
  note: NoteMetadata,
  status: NoteStatusFilter,
) => {
  if (status === "all") return true;
  if (status === "open" && notePurpose(note) === "reference") return false;
  const state = metadataState(note);
  const asks = state === "check" && Boolean(note.fixes?.at(-1)?.ask);
  return status === "asking" ? asks : status === state && !asks;
};

export const noteMatchesOverlayVideo = (note: NoteMetadata, path?: string | null) => {
  const recordedPath = note.compareVideo?.path;
  if (recordedPath) return recordedPath === path;
  return !path || (notePurpose(note) === "feedback" && !awaitingNoteReview(note));
};

export const NOTE_TOPIC_COLORS: Record<NoteType, string> = {
  normal: "var(--primary)",
  sfx: "#22d3ee",
  transition: "#a78bfa",
  "camera-angle": "#38bdf8",
  "camera-movement": "#2dd4bf",
  "motion-blur": "#67e8f9",
  blur: "#94a3b8",
  clipping: "#fb7185",
  acting: "#fbbf24",
  lighting: "#facc15",
  emotion: "#f472b6",
  "assets-sets": "#4ade80",
};

export const noteTimelineColor = (note: NoteMetadata, preferred?: readonly NoteType[]) => {
  const topics = noteTypes(note);
  const topic =
    preferred?.find((entry) => entry !== "normal" && topics.includes(entry)) ?? topics[0];
  return topic ? NOTE_TOPIC_COLORS[topic] : undefined;
};
