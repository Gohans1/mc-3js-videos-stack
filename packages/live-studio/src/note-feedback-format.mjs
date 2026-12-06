import { NOTE_TYPE_LABELS, noteTypes, REF_TEMPLATE_LABELS } from "./note-feedback.ts";
import {
  lastAiRating,
  lastReview,
  REVIEW_PASS_SCORE,
  REVIEW_TEMPLATE_LABELS,
} from "./note-review.ts";
import { noteState } from "./note-state.mjs";
import { formatNoteWorkTime, noteWorkElapsedMs } from "./note-work.ts";

export const activeNoteWorkElapsedMs = (note, now) =>
  noteState(note) === "fixing" ? noteWorkElapsedMs(note.claimedAt, now) : undefined;

export const formattedNoteWork = (work) =>
  Number.isFinite(work?.elapsedMs) && work.elapsedMs >= 0
    ? formatNoteWorkTime(work.elapsedMs)
    : null;

export const approvalReviewLine = (review) => {
  if (!review || review.rating < REVIEW_PASS_SCORE) return null;
  const feedback = [review.template && REVIEW_TEMPLATE_LABELS[review.template], review.text]
    .filter(Boolean)
    .join(" · ");
  return `review: ${review.rating}/10${feedback ? ` · ${feedback}` : ""}`;
};

export const noteFeedbackTags = (note) => {
  const labels = noteTypes(note).map((type) => NOTE_TYPE_LABELS[type]);
  if (note.purpose === "reference") labels.push("Reference focus");
  if (note.refTemplate && Object.hasOwn(REF_TEMPLATE_LABELS, note.refTemplate))
    labels.push(REF_TEMPLATE_LABELS[note.refTemplate]);
  if (Number.isInteger(note.rating) && note.rating >= 1 && note.rating <= 10)
    labels.push(`${note.purpose === "reference" ? "Priority " : ""}${note.rating}/10`);
  const aiRating = lastAiRating(note);
  if (aiRating !== undefined) labels.push(`AI ${aiRating}/10`);
  if (note.refDirection === "more") labels.push("More like ref");
  if (note.refDirection === "less") labels.push("Less like ref");
  if (note.keyAction === true) labels.push("Key action");
  const review = lastReview(note);
  if (review) labels.push(`Last review ${review.rating}/10`);
  return labels;
};
