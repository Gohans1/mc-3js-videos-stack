export const REVIEW_PASS_SCORE = 9;

export const REVIEW_TEMPLATE_LABELS = {
  "closer-to-ref": "More like ref",
  "smoother-motion": "Smooth the movement",
  "match-framing": "Match the framing",
  "adjust-focus": "Adjust focus / blur",
  "refine-expression": "Refine the expression",
  "transition-timing": "Fix the transition timing",
} as const;

export type ReviewTemplate = keyof typeof REVIEW_TEMPLATE_LABELS;

export interface NoteReviewInput {
  fixAt: string;
  rating: number;
  template?: ReviewTemplate;
  text?: string;
}

export interface NoteReview extends Omit<NoteReviewInput, "fixAt"> {
  at: string;
}

export const lastReview = <R extends { rating: number }>(note: {
  fixes?: readonly { review?: R }[];
}) => note.fixes?.findLast((fix) => fix.review)?.review;

export const lastAiRating = (note: { fixes?: readonly { ask?: boolean; rating?: number }[] }) =>
  note.fixes?.findLast((fix) => !fix.ask && Number.isInteger(fix.rating))?.rating;

interface ReviewableNote {
  state?: "open" | "fixing" | "check" | "done";
  done: boolean;
  fixes?: { at: string; ask?: boolean; review?: NoteReview }[];
  asks?: { text: string; at: string }[];
  approved?: string;
}

export function applyNoteReview(note: ReviewableNote, input: NoteReviewInput, at: string) {
  if (!input || typeof input.fixAt !== "string" || !input.fixAt)
    return "review needs the timestamp of the fix being scored";
  const { rating, template } = input;
  if (!Number.isInteger(rating) || rating < 1 || rating > 10)
    return "review takes a whole score from 1 to 10";
  if (template !== undefined && !Object.hasOwn(REVIEW_TEMPLATE_LABELS, template))
    return "review template is unknown";
  if (input.text !== undefined && typeof input.text !== "string")
    return "review feedback must be text";

  const fix = note.fixes?.at(-1);
  if (note.state !== "check" || !fix) return "no fix is waiting for a review";
  if (fix.at !== input.fixAt) return "this fix changed; review the latest version";
  if (fix.ask) return "the AI asked a question here: answer it instead";

  const text = input.text?.trim();
  fix.review = { rating, at, ...(template ? { template } : {}), ...(text ? { text } : {}) };
  const passed = rating >= REVIEW_PASS_SCORE;
  note.state = passed ? "done" : "open";
  note.done = passed;
  if (passed) {
    note.approved = at;
  } else {
    const feedback = `Review: ${rating}/10.${template ? ` ${REVIEW_TEMPLATE_LABELS[template]}.` : ""}${text ? ` ${text}` : ""}`;
    note.asks = [...(note.asks ?? []), { text: feedback, at }];
  }
}
