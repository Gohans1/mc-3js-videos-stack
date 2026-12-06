import { REVIEW_PASS_SCORE } from "../../src/note-review";

export const formatNoteScore = (score?: number) => (score === undefined ? "—" : `${score}/10`);
export const reviewNoteScorePrefix = (initial?: number) => `You ${formatNoteScore(initial)} · AI `;

export function aiScoreColor(score: number) {
  if (score >= REVIEW_PASS_SCORE) return "var(--ok-text)";
  if (score >= 5) return "var(--warn-text)";
  return "var(--destructive-text)";
}
