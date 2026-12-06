import type { Note, NoteState } from "../app/notes/slice";
import type { NoteReview, NoteReviewInput } from "./note-review";
import type { NoteWork } from "./note-work";

export interface FixCam {
  p: number[];
  l: number[];
  fov?: number;
  roll?: number;
  wave?: number;
}

export type NoteChange =
  | { claim: true }
  | { release: true }
  | {
      fix: {
        what?: string;
        rating?: number;
        ask?: boolean;
        claimedAt?: string;
        checkpoint?: string;
        after?: string;
        afterData?: string;
        noAfterReason?: string;
        t?: number;
        cam?: FixCam;
      };
    }
  | { done: boolean }
  | { approve: true }
  | { review: NoteReviewInput }
  | { again: string }
  | { text: string }
  | { remember: "film" | "all" | null }
  | { learned: { what: string } };
export interface ThreadLine {
  by: "creator" | "ai";
  text: string;
  at: string;
  ask?: boolean;
  rating?: number;
  checkpoint?: string;
  after?: string;
  noAfterReason?: string;
  t?: number;
  cam?: FixCam;
  review?: NoteReview;
  work?: NoteWork;
  reworded?: boolean;
}
export const WORD_NEAR: number;
export const STATES: NoteState[];
export function noteState(n: Partial<Note>): NoteState;
export function wholeNote(n: unknown): boolean;
export function fixIssue(
  n: Note,
  fix: Extract<NoteChange, { fix: unknown }>["fix"],
): string | undefined;
export function applyChange(
  n: Note,
  change: NoteChange,
  at?: string,
): { ok: true } | { ok: false; why: string };
export function noteThread(n: Note, options?: { rewordings?: boolean }): ThreadLine[];
