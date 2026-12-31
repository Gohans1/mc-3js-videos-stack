import type { CSSProperties, ReactNode } from "react";

import {
  DropdownMenuCheckboxItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@/components/ui/dropdown-menu";

import { NOTE_TYPE_LABELS, NOTE_TYPES, REF_TEMPLATE_LABELS } from "../../src/note-feedback";
import {
  DEFAULT_NOTE_NEAR_SECONDS,
  NOTE_TOPIC_COLORS,
  type NoteMetadataFilter,
} from "./note-filter";

type Choice = readonly [value: string, label: string];
const scores: Choice[] = Array.from({ length: 10 }, (_, i) => [String(i + 1), `${i + 1}/10`]);
const aiScores: Choice[] = [["0", "0/10"], ...scores];
const refTemplates = Object.entries(REF_TEMPLATE_LABELS);
const timelineFields = [
  ["from", "From"],
  ["to", "To"],
  ["near", "Near"],
  ["within", `Within (default ${DEFAULT_NOTE_NEAR_SECONDS} seconds)`],
] as const;
const dateFields = [
  ["createdFrom", "From"],
  ["createdTo", "To"],
] as const;
function FilterSubmenu({ label, children }: { label: string; children: ReactNode }) {
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>{label}</DropdownMenuSubTrigger>
      <DropdownMenuSubContent motion="none" font="md" className="max-h-80 min-w-40 overflow-y-auto">
        {children}
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}

function ChoiceFilter({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly Choice[];
  value?: string;
  onChange: (value: string | undefined) => void;
}) {
  const active = options.find(([id]) => id === value);
  return (
    <FilterSubmenu label={active ? `${label} · ${active[1]}` : label}>
      <DropdownMenuRadioGroup
        value={value ?? "all"}
        onValueChange={(next) => onChange(next === "all" ? undefined : String(next))}
      >
        <DropdownMenuRadioItem value="all">Any</DropdownMenuRadioItem>
        {options.map(([id, name]) => (
          <DropdownMenuRadioItem value={id} key={id}>
            {name}
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
    </FilterSubmenu>
  );
}

export function NoteFilterFields({
  filter,
  onChange,
  videos,
}: {
  filter: NoteMetadataFilter;
  onChange: (filter: NoteMetadataFilter) => void;
  videos: readonly Choice[];
}) {
  const topics = filter.topics ?? [];
  return (
    <>
      <ChoiceFilter
        label="Purpose"
        options={[
          ["feedback", "Feedback"],
          ["reference", "Reference focus"],
          ["always", "Always"],
          ["rule", "Rule"],
        ]}
        value={filter.purpose}
        onChange={(purpose) =>
          onChange({ ...filter, purpose: purpose as NoteMetadataFilter["purpose"] })
        }
      />
      <FilterSubmenu label={topics.length ? `Topics (${topics.length})` : "Topics"}>
        {NOTE_TYPES.map((topic) => (
          <DropdownMenuCheckboxItem
            key={topic}
            checked={topics.includes(topic)}
            onCheckedChange={(checked) => {
              const next = !checked
                ? topics.filter((item) => item !== topic)
                : topic === "normal"
                  ? [topic]
                  : [...topics.filter((item) => item !== "normal"), topic];
              onChange({ ...filter, topics: next });
            }}
          >
            <span
              aria-hidden
              className="size-2 shrink-0 rounded-full bg-(--topic-color)"
              style={{ "--topic-color": NOTE_TOPIC_COLORS[topic] } as CSSProperties}
            />
            {NOTE_TYPE_LABELS[topic]}
          </DropdownMenuCheckboxItem>
        ))}
      </FilterSubmenu>
      <ChoiceFilter
        label="Original score"
        options={scores}
        value={filter.rating?.toString()}
        onChange={(rating) =>
          onChange({ ...filter, rating: rating === undefined ? undefined : Number(rating) })
        }
      />
      <ChoiceFilter
        label="AI score"
        options={aiScores}
        value={filter.aiRating?.toString()}
        onChange={(aiRating) =>
          onChange({ ...filter, aiRating: aiRating === undefined ? undefined : Number(aiRating) })
        }
      />
      <ChoiceFilter
        label="Review score"
        options={scores}
        value={filter.reviewRating?.toString()}
        onChange={(reviewRating) =>
          onChange({
            ...filter,
            reviewRating: reviewRating === undefined ? undefined : Number(reviewRating),
          })
        }
      />
      <ChoiceFilter
        label="Reference template"
        options={refTemplates}
        value={filter.refTemplate}
        onChange={(refTemplate) =>
          onChange({ ...filter, refTemplate: refTemplate as NoteMetadataFilter["refTemplate"] })
        }
      />
      <ChoiceFilter
        label="Reference direction"
        options={[
          ["more", "More like ref"],
          ["less", "Less like ref"],
        ]}
        value={filter.refDirection}
        onChange={(refDirection) =>
          onChange({ ...filter, refDirection: refDirection as NoteMetadataFilter["refDirection"] })
        }
      />
      <ChoiceFilter
        label="Voice cue"
        options={[
          ["yes", "Has voice cue"],
          ["no", "No voice cue"],
        ]}
        value={filter.keyAction === undefined ? undefined : filter.keyAction ? "yes" : "no"}
        onChange={(value) =>
          onChange({ ...filter, keyAction: value === undefined ? undefined : value === "yes" })
        }
      />
      {videos.length > 0 && (
        <ChoiceFilter
          label="Source video"
          options={videos}
          value={filter.video}
          onChange={(video) => onChange({ ...filter, video })}
        />
      )}
      <FilterSubmenu
        label={
          filter.from !== undefined || filter.to !== undefined || filter.near !== undefined
            ? "Timeline · Active"
            : "Timeline"
        }
      >
        <div className="grid min-w-48 gap-1.5 p-2">
          {timelineFields.map(([key, label]) => (
            <label key={key} className="grid gap-0.5 text-xs">
              {key === "within" ? label : `${label} (seconds)`}
              <input
                type="number"
                min={0}
                step="any"
                aria-label={`Timeline ${label.toLowerCase()}`}
                className="border-input bg-background h-7 min-w-0 rounded-md border px-2 tabular-nums"
                value={filter[key] ?? ""}
                onKeyDown={(event) => {
                  if (event.key !== "Escape") event.stopPropagation();
                }}
                onChange={(event) =>
                  onChange({
                    ...filter,
                    [key]: Number.isFinite(event.currentTarget.valueAsNumber)
                      ? Math.max(0, event.currentTarget.valueAsNumber)
                      : undefined,
                  })
                }
              />
            </label>
          ))}
        </div>
      </FilterSubmenu>
      <FilterSubmenu
        label={filter.createdFrom || filter.createdTo ? "Created date · Active" : "Created date"}
      >
        <div className="grid min-w-48 gap-1.5 p-2">
          {dateFields.map(([key, label]) => (
            <label key={key} className="grid gap-0.5 text-xs">
              {label}
              <input
                type="date"
                aria-label={`Created ${label.toLowerCase()}`}
                className="border-input bg-background h-7 min-w-0 rounded-md border px-2 tabular-nums"
                value={filter[key] ?? ""}
                onKeyDown={(event) => {
                  if (event.key !== "Escape") event.stopPropagation();
                }}
                onChange={(event) =>
                  onChange({ ...filter, [key]: event.currentTarget.value || undefined })
                }
              />
            </label>
          ))}
        </div>
      </FilterSubmenu>
    </>
  );
}
