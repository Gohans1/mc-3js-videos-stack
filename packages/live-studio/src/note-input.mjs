import * as z from "zod";

import { isValidCompareVideoPath } from "./compare-videos.mjs";
import {
  FEEDBACK_TYPES,
  feedbackSummary,
  hasFeedbackFields,
  NOTE_TYPES,
  REF_TEMPLATE_LABELS,
} from "./note-feedback.ts";
import { MOST_OPTIONS } from "./note-state.mjs";

const rating = z.number().int().min(1).max(10);
const optionCount = z.number().int().min(0).max(MOST_OPTIONS).refine((n) => n !== 1);
const jpeg = z.string().startsWith("data:image/jpeg;base64,/9j/").nullish();
const NoteCompareVideo = z.object({
  path: z.string().min(1).max(300).refine(isValidCompareVideoPath, "Invalid compare video path"),
  category: z.enum(["compare", "render", "reference"]),
  layout: z.enum(["hstack", "vstack", "single"]),
  startSec: z.number().finite().nonnegative().optional(),
  duration: z.number().finite().positive().optional(),
});

export const NoteIn = z.object({
  note: z
    .looseObject({
      id: z.string().regex(/^[a-z0-9]+$/),
      t: z.number().refine(Number.isFinite),
      text: z.string().trim().default(""),
      purpose: z.literal("reference").optional(),
      refTemplate: z.enum(Object.keys(REF_TEMPLATE_LABELS)).optional(),
      type: z.enum(NOTE_TYPES).optional(),
      types: z
        .array(z.enum(FEEDBACK_TYPES))
        .max(FEEDBACK_TYPES.length)
        .refine((topics) => new Set(topics).size === topics.length, "Each topic may appear once")
        .optional(),
      rating: rating.optional(),
      refDirection: z.enum(["more", "less"]).optional(),
      keyAction: z.boolean().optional(),
      wantsOptions: optionCount.optional(),
      staleBuild: z.boolean().optional(),
      compareVideo: NoteCompareVideo.optional(),
    })
    .refine(
      (note) => !note.refTemplate || note.purpose === "reference",
      "Reference templates require reference focus",
    )
    .refine(
      (note) => note.purpose !== "reference" || !note.refDirection,
      "Reference direction applies to repair feedback",
    )
    .refine((note) => note.text || hasFeedbackFields(note), "Write a note or select a field")
    .transform((note) => ({ ...note, text: note.text || feedbackSummary(note) })),
  img: jpeg,
  crop: jpeg,
  strip: jpeg,
  frames: z
    .array(z.object({ t: z.number().refine(Number.isFinite), img: jpeg }))
    .max(8)
    .optional(),
  refs: z.array(z.string().startsWith("data:image/jpeg;base64,/9j/")).max(6).optional(),
});

export const NoteChange = z.object({
  claim: z.literal(true).optional(),
  release: z.literal(true).optional(),
  text: z.string().optional(),
  remove: z.boolean().optional(),
  restore: z.boolean().optional(),
  done: z.boolean().optional(),
  fix: z
    .looseObject({
      what: z.string().optional(),
      ask: z.boolean().optional(),
      claimedAt: z.string().min(1).optional(),
      after: z.string().optional(),
      afterData: z.string().optional(),
      noAfterReason: z.string().optional(),
      t: z.number().finite().nonnegative().optional(),
      cam: z.looseObject({}).optional(),
    })
    .optional(),
  options: z
    .object({
      text: z.string().optional(),
      against: z.array(z.string().min(1)).optional(),
      options: z.array(
        z.object({
          name: z.string(),
          data: z.string().optional(),
          breaks: z.boolean().optional(),
          why: z.string().optional(),
          make: z.string().optional(),
          did: z.string().optional(),
        }),
      ),
    })
    .optional(),
  pick: z
    .object({
      round: z.string().min(1),
      picked: z.array(z.number().int()),
      text: z.string().optional(),
    })
    .optional(),
  wantsOptions: optionCount.nullable().optional(),
  again: z.string().optional(),
  remember: z.enum(["film", "all"]).nullable().optional(),
  learned: z.object({ what: z.string() }).optional(),
});
