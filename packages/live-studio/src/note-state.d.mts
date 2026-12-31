import type { Note, NoteState } from "../app/notes/slice";
import type { NoteReview } from "./note-review";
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
  | { options: { text?: string; against?: string[]; options: (Omit<NoteOption, "picture"> & { data?: string })[] } }
  | { pick: { round: string; picked: number[]; text?: string } }
  | { wantsOptions: number | null }
  | { again: string }
  | { text: string }
  | { remember: "film" | "all" | null }
  | { learned: { what: string } };
export interface NoteOption {
  name: string;
  picture?: string;
  breaks?: boolean;
  why?: string;
  make?: string;
  did?: string;
}
export interface NoteRound {
  at: string;
  text?: string;
  against?: string[];
  options: NoteOption[];
  picked?: number[];
  answeredAt?: string;
  words?: string;
}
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
export interface NoteStanding {
  state?: NoteState;
  done?: boolean;
  fixes?: readonly { ask?: boolean }[];
  rounds?: readonly NoteRound[];
}
export function stands(n: { purpose?: string }): boolean;
export function noteState(n: NoteStanding): NoteState;
export function isChoosing(n: NoteStanding): boolean;
export function isAsking(n: NoteStanding): boolean;
export function lastRound(n: Partial<Note>): NoteRound | undefined;
export function wantedOptions(n: Partial<Note>): number | undefined;
export const FEWEST_OPTIONS: number;
export const MOST_OPTIONS: number;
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
