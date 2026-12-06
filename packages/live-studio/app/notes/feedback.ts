import {
  feedbackSummary,
  type FeedbackType,
  hasFeedbackFields,
  isReferenceFocus,
  type NoteFeedback,
  noteTypes,
  REF_TEMPLATE_LABELS,
} from "../../src/note-feedback";

export const EMPTY_FEEDBACK: NoteFeedback = {};

export const FEEDBACK_TOPIC_KEYS = [
  ["q", "acting"],
  ["w", "camera-movement"],
  ["e", "blur"],
  ["r", "emotion"],
  ["t", "transition"],
  ["s", "sfx"],
  ["a", "camera-angle"],
  ["d", "motion-blur"],
  ["f", "assets-sets"],
  ["c", "clipping"],
  ["l", "lighting"],
] as const satisfies ReadonlyArray<readonly [string, FeedbackType]>;

export type FeedbackShortcut =
  | { kind: "topic"; topic: FeedbackType }
  | { kind: "rating"; rating: number }
  | { kind: "reference" };

type ShortcutEvent = Pick<KeyboardEvent, "key" | "altKey" | "ctrlKey" | "metaKey" | "shiftKey"> &
  Partial<Pick<KeyboardEvent, "isComposing">>;

export const feedbackShortcut = (event: ShortcutEvent): FeedbackShortcut | null => {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.isComposing)
    return null;
  if (/^\d$/.test(event.key)) return { kind: "rating", rating: Number(event.key) || 10 };
  const key = event.key.toLowerCase();
  if (key === "g") return { kind: "reference" };
  const topic = FEEDBACK_TOPIC_KEYS.find(([candidate]) => candidate === key)?.[1];
  return topic ? { kind: "topic", topic } : null;
};

export const toggleFeedbackTopic = (feedback: NoteFeedback, topic: FeedbackType): NoteFeedback => {
  const topics = feedback.types ?? [];
  const types = topics.includes(topic)
    ? topics.filter((item) => item !== topic)
    : [...topics, topic];
  return { ...feedback, types: types.length ? types : undefined };
};

export const withFeedbackShortcut = (
  feedback: NoteFeedback,
  shortcut: FeedbackShortcut,
  sourceCategory?: string,
): NoteFeedback => {
  if (shortcut.kind === "topic") return toggleFeedbackTopic(feedback, shortcut.topic);
  if (shortcut.kind === "reference") return toggleReferenceFocus(feedback, sourceCategory);
  return { ...feedback, rating: feedback.rating === shortcut.rating ? undefined : shortcut.rating };
};

export const toggleReferenceFocus = (
  feedback: NoteFeedback,
  sourceCategory?: string,
): NoteFeedback =>
  isReferenceFocus(feedback, sourceCategory)
    ? { ...feedback, purpose: "feedback", refTemplate: undefined }
    : { ...feedback, purpose: "reference", refDirection: undefined };

export const feedbackForSave = (feedback: NoteFeedback, sourceCategory?: string): NoteFeedback => {
  const { purpose, refTemplate, refDirection, ...fields } = feedback;
  return isReferenceFocus({ purpose }, sourceCategory)
    ? { ...fields, purpose: "reference", ...(refTemplate ? { refTemplate } : {}) }
    : { ...fields, ...(refDirection ? { refDirection } : {}) };
};

export { hasFeedbackFields as hasFeedback, feedbackSummary as feedbackText };

export const restoreFeedback = (raw: unknown): NoteFeedback => {
  if (!raw || typeof raw !== "object") return EMPTY_FEEDBACK;
  const saved = raw as NoteFeedback;
  const types = [...new Set(noteTypes(saved))];
  const { rating } = saved;
  return {
    ...(saved.purpose === "reference" || saved.purpose === "feedback"
      ? { purpose: saved.purpose }
      : {}),
    ...(saved.refTemplate && Object.hasOwn(REF_TEMPLATE_LABELS, saved.refTemplate)
      ? { refTemplate: saved.refTemplate }
      : {}),
    ...(types.length ? { types } : {}),
    ...(typeof rating === "number" && Number.isInteger(rating) && rating >= 1 && rating <= 10
      ? { rating }
      : {}),
    ...(saved.refDirection === "more" || saved.refDirection === "less"
      ? { refDirection: saved.refDirection }
      : {}),
    ...(saved.keyAction === true ? { keyAction: true } : {}),
  };
};
