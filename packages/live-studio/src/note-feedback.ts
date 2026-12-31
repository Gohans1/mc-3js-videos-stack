export const FEEDBACK_TYPES = [
  "sfx",
  "transition",
  "camera-angle",
  "camera-movement",
  "motion-blur",
  "blur",
  "clipping",
  "acting",
  "lighting",
  "emotion",
  "assets-sets",
] as const;

export const NOTE_TYPES = ["normal", ...FEEDBACK_TYPES] as const;

export type FeedbackType = (typeof FEEDBACK_TYPES)[number];
export type NoteType = (typeof NOTE_TYPES)[number];
export type RefDirection = "more" | "less";

export const REF_TEMPLATE_LABELS = {
  "match-transition": "Match the transition",
  "match-framing": "Match the framing",
  "match-movement": "Match the camera movement",
  "match-acting": "Match the pose and acting",
  "match-assets": "Recreate the asset or set",
  "match-lighting": "Match the lighting",
  "match-focus": "Match the focus and blur",
  "match-sound": "Match the sound cue",
  "match-timing": "Match the action timing",
} as const;

export type RefTemplate = keyof typeof REF_TEMPLATE_LABELS;

export const NOTE_TYPE_LABELS: Readonly<Record<NoteType, string>> = {
  normal: "Normal",
  sfx: "SFX",
  transition: "Transition",
  "camera-angle": "Camera angle",
  "camera-movement": "Camera movement",
  "motion-blur": "Motion blur",
  blur: "Focus / blur",
  clipping: "Clipping",
  acting: "Acting",
  lighting: "Lighting",
  emotion: "Emotion",
  "assets-sets": "Assets & sets",
};

export interface NoteFeedback {
  purpose?: "reference" | "feedback" | "always" | "rule";
  refTemplate?: RefTemplate;
  type?: NoteType;
  types?: FeedbackType[];
  rating?: number;
  refDirection?: RefDirection;
  keyAction?: boolean;
}

export const isReferenceFocus = (feedback: NoteFeedback, sourceCategory?: string) =>
  (feedback.purpose ?? sourceCategory) === "reference";

export const REF_DIRECTION_LABELS = { more: "More like ref", less: "Less like ref" } as const;

export const hasFeedbackFields = (feedback: NoteFeedback) =>
  Boolean(
    noteTypes(feedback).length ||
    feedback.rating ||
    feedback.refDirection ||
    feedback.keyAction ||
    feedback.purpose === "reference" ||
    feedback.refTemplate,
  );

export const feedbackSummary = (feedback: NoteFeedback): string =>
  [
    feedback.purpose === "reference" ? "Reference focus" : "",
    feedback.refTemplate ? REF_TEMPLATE_LABELS[feedback.refTemplate] : "",
    ...noteTypes(feedback).map((type) => NOTE_TYPE_LABELS[type]),
    feedback.rating
      ? `${feedback.purpose === "reference" ? "Priority " : ""}${feedback.rating}/10`
      : "",
    feedback.refDirection ? REF_DIRECTION_LABELS[feedback.refDirection] : "",
    feedback.keyAction ? "Key action" : "",
  ]
    .filter(Boolean)
    .join(" · ");

export function noteTypes({ type, types }: NoteFeedback): FeedbackType[] {
  if (Array.isArray(types)) return types.filter((topic) => FEEDBACK_TYPES.includes(topic));
  return type && type !== "normal" && FEEDBACK_TYPES.includes(type) ? [type] : [];
}
