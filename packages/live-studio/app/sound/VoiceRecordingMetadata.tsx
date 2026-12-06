import { Star } from "lucide-react";
import { useId, useState } from "react";

import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";

import type { VoicePlaygroundItem } from "../../src/voice-playground.mjs";
import { patchPlaygroundItem } from "./voice-playground-client";

type MetadataDraft = { tags: string; description: string; color: string };
type MetadataSave =
  | { status: "editing" | "saving" }
  | { status: "saved"; draft: MetadataDraft };

export function VoiceRecordingMetadata({ item }: { item: VoicePlaygroundItem }) {
  const id = useId();
  const [draft, setDraft] = useState<MetadataDraft>(() => ({
    tags: item.tags?.join(", ") ?? "",
    description: item.description ?? "",
    color: item.color ?? "",
  }));
  const [save, setSave] = useState<MetadataSave>({ status: "editing" });
  const saving = save.status === "saving";
  const saved = save.status === "saved" && save.draft === draft;
  return (
    <form
      aria-label="Recording notes and tags"
      className="border-hairline flex flex-col gap-3 border-t pt-4"
      onSubmit={async (event) => {
        event.preventDefault();
        if (saving) return;
        setSave({ status: "saving" });
        const tags = draft.tags.split(",").map((tag) => tag.trim()).filter(Boolean);
        const result = await patchPlaygroundItem(item.id, {
          tags: [...new Set(tags)],
          description: draft.description,
          color: draft.color || null,
        });
        setSave(result ? { status: "saved", draft } : { status: "editing" });
      }}
    >
      <div role="group" aria-label="Recording rating" className="flex flex-wrap items-center gap-1">
        <span className="text-muted-foreground mr-2 text-xs">Rating</span>
        {[1, 2, 3, 4, 5].map((rating) => (
          <Button
            key={rating}
            type="button"
            variant="favorite"
            size="icon-xs"
            aria-label={`${rating} ${rating === 1 ? "star" : "stars"}`}
            aria-pressed={item.rating === rating}
            onClick={() =>
              void patchPlaygroundItem(item.id, { rating: item.rating === rating ? null : rating })
            }
          >
            <Star className={rating <= (item.rating ?? 0) ? "fill-current" : ""} />
          </Button>
        ))}
      </div>
      <Field>
        <FieldLabel htmlFor={id + "-description"}>Description</FieldLabel>
        <Textarea
          id={id + "-description"}
          rows={2}
          maxLength={2000}
          value={draft.description}
          onChange={(event) => setDraft({ ...draft, description: event.currentTarget.value })}
          placeholder="When should this take be used?"
        />
      </Field>
      <Field>
        <FieldLabel htmlFor={id + "-tags"}>Tags</FieldLabel>
        <Input
          id={id + "-tags"}
          size="sm"
          value={draft.tags}
          placeholder="Separate with commas"
          onChange={(event) => setDraft({ ...draft, tags: event.currentTarget.value })}
        />
      </Field>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="text-muted-foreground flex items-center gap-2 text-xs">
          Color
          <input
            type="color"
            value={draft.color || "#558ad3"}
            className="h-7 w-9 cursor-pointer rounded"
            onChange={(event) => setDraft({ ...draft, color: event.currentTarget.value })}
          />
        </label>
        {draft.color && (
          <Button
            type="button"
            size="xs"
            variant="ghost"
            onClick={() => setDraft({ ...draft, color: "" })}
          >
            Clear color
          </Button>
        )}
        <Button type="submit" size="sm" variant="secondary" disabled={saving}>
          {saving ? "Saving…" : saved ? "Saved" : "Save details"}
        </Button>
      </div>
    </form>
  );
}
