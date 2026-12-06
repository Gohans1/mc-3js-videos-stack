import { z } from "zod";

import { BEAT_HIGHLIGHT_COLORS } from "./model";

const name = z.string().trim().min(1).max(120);
const text = z.string().trim().min(1).max(100_000);
const id = z.string().uuid();
const highlight = z.object({
  start: z.number().int().nonnegative(),
  end: z.number().int().positive(),
  color: z.enum(BEAT_HIGHLIGHT_COLORS),
});
const highlights = z.array(highlight).readonly().optional();

const removalTarget = z.union([
  z.object({ kind: z.enum(["beat", "draft", "note", "proposal", "snapshot"]), id }),
  z.object({ kind: z.literal("variant"), beatId: id, draftId: id }),
]);
export type RemovalTarget = z.infer<typeof removalTarget>;

export const newScript = z.object({ title: name, text });
export const deskChange = z.discriminatedUnion("type", [
  z.object({ type: z.literal("add"), text, highlights }),
  z.object({ type: z.literal("edit"), beatId: id, text, highlights }),
  highlight.extend({ type: z.literal("highlight"), beatId: id }),
  z.object({ type: z.literal("clearHighlights"), beatId: id }),
  z.object({
    type: z.literal("draft"),
    name,
    segments: z.array(z.object({ beatId: id, text })).min(1),
  }),
  z.object({ type: z.literal("use"), beatId: id, draftId: id }),
  z.object({
    type: z.literal("note"),
    beatId: id,
    excerpt: z.string().max(100_000).optional(),
    text,
  }),
  z.object({ type: z.literal("resolve"), noteId: id }),
  z.object({ type: z.literal("snapshot"), name }),
  z.object({
    type: z.literal("propose"),
    beatId: id,
    baseText: text,
    text,
    reason: text.optional(),
  }),
  z.object({ type: z.literal("review"), proposalId: id, accept: z.boolean() }),
  z.object({ type: z.literal("remove"), target: removalTarget }),
]);
export type DeskChange = z.infer<typeof deskChange>;
