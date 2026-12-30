export const REVIEW_PASS_SCORE = 9;

export const REVIEW_TEMPLATE_LABELS = {
  "closer-to-ref": "More like ref",
  "smoother-motion": "Smooth the movement",
  "match-framing": "Match the framing",
  "adjust-focus": "Adjust focus / blur",
  "refine-expression": "Refine the expression",
  "transition-timing": "Fix the transition timing",
} as const;

type ReviewTemplate = keyof typeof REVIEW_TEMPLATE_LABELS;

export interface NoteReview {
  rating: number;
  template?: ReviewTemplate;
  text?: string;
  at: string;
}

export const lastReview = <R extends { rating: number }>(note: {
  fixes?: readonly { review?: R }[];
}) => note.fixes?.findLast((fix) => fix.review)?.review;

export const lastAiRating = (note: { fixes?: readonly { ask?: boolean; rating?: number }[] }) =>
  note.fixes?.findLast((fix) => !fix.ask && Number.isInteger(fix.rating))?.rating;
