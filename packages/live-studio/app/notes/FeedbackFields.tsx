import { ChevronDown } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { Popover, PopoverClose, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

import {
  isReferenceFocus,
  NOTE_TYPE_LABELS,
  type NoteFeedback,
  REF_DIRECTION_LABELS,
  REF_TEMPLATE_LABELS,
  type RefDirection,
  type RefTemplate,
} from "../../src/note-feedback";
import { FEEDBACK_TOPIC_KEYS, toggleFeedbackTopic, toggleReferenceFocus } from "./feedback";

const refTemplates = Object.entries(REF_TEMPLATE_LABELS) as [RefTemplate, string][];

export function FeedbackFields({
  feedback,
  onChange,
  disabled,
  sourceCategory,
}: {
  feedback: NoteFeedback;
  onChange: (feedback: NoteFeedback) => void;
  disabled: boolean;
  sourceCategory?: string;
}) {
  const reference = isReferenceFocus(feedback, sourceCategory);
  const renderTopic = ([key, type]: (typeof FEEDBACK_TOPIC_KEYS)[number]) => {
    const selected = feedback.types?.includes(type) ?? false;
    return (
      <Button
        key={type}
        type="button"
        variant={selected ? "lit" : "subtle"}
        size="sm"
        aria-pressed={selected}
        aria-keyshortcuts={key.toUpperCase()}
        disabled={disabled}
        className="pointer-coarse:min-h-9"
        onClick={() => onChange(toggleFeedbackTopic(feedback, type))}
      >
        {NOTE_TYPE_LABELS[type]}
        <Kbd aria-hidden className="pointer-coarse:hidden">
          {key.toUpperCase()}
        </Kbd>
      </Button>
    );
  };
  const extra = FEEDBACK_TOPIC_KEYS.slice(6);
  const extraSelected = extra.filter(([, type]) => feedback.types?.includes(type));
  return (
    <div className="mb-2 flex max-w-[65ch] flex-col gap-1.5">
      <div role="group" aria-label="Feedback topics" className="flex flex-wrap items-center gap-1">
        {FEEDBACK_TOPIC_KEYS.slice(0, 6).map(renderTopic)}
        <Popover>
          <PopoverTrigger
            render={
              <Button
                type="button"
                variant={extraSelected.length ? "lit" : "subtle"}
                size="sm"
                disabled={disabled}
                className="pointer-coarse:min-h-9"
              />
            }
          >
            More topics {extraSelected.length || ""}
            <ChevronDown aria-hidden data-icon="inline-end" />
          </PopoverTrigger>
          <PopoverContent
            align="start"
            aria-label="More feedback topics"
            className="w-fit max-w-[calc(100vw-1rem)]"
          >
            <div className="flex flex-wrap gap-1">{extra.map(renderTopic)}</div>
          </PopoverContent>
        </Popover>
        {extraSelected.length > 0 && (
          <span className="text-muted-foreground text-xs">
            {extraSelected.map(([, type]) => NOTE_TYPE_LABELS[type]).join(", ")}
          </span>
        )}
      </div>
      <div
        role="group"
        aria-label={reference ? "Reference priority out of 10" : "Rating out of 10"}
        className="flex items-center gap-1.5"
      >
        <span className="text-muted-foreground text-xs">{reference ? "Priority" : "Rating"}</span>
        <div className="grid min-w-0 flex-1 grid-cols-10 gap-0.5">
          {Array.from({ length: 10 }, (_, index) => {
            const rating = index + 1;
            const selected = feedback.rating === rating;
            return (
              <Button
                key={rating}
                type="button"
                variant={selected ? "lit" : "subtle"}
                size="icon-sm"
                className="w-full max-w-full min-w-0 pointer-coarse:min-h-9"
                aria-label={`${rating} out of 10`}
                aria-keyshortcuts={String(rating % 10)}
                aria-pressed={selected}
                disabled={disabled}
                onClick={() => onChange({ ...feedback, rating: selected ? undefined : rating })}
              >
                {rating}
              </Button>
            );
          })}
        </div>
      </div>
      <div className="flex flex-wrap gap-1">
        <Button
          type="button"
          size="sm"
          variant={reference ? "lit" : "subtle"}
          aria-pressed={reference}
          aria-keyshortcuts="G"
          disabled={disabled}
          className="pointer-coarse:min-h-9"
          onClick={() => onChange(toggleReferenceFocus(feedback, sourceCategory))}
        >
          Reference focus{" "}
          <Kbd aria-hidden className="pointer-coarse:hidden">
            G
          </Kbd>
        </Button>
        {reference ? (
          <Popover>
            <PopoverTrigger
              render={
                <Button
                  type="button"
                  variant={feedback.refTemplate ? "lit" : "subtle"}
                  size="sm"
                  disabled={disabled}
                  className="pointer-coarse:min-h-9"
                />
              }
            >
              {feedback.refTemplate
                ? REF_TEMPLATE_LABELS[feedback.refTemplate]
                : "Reference template"}
              <ChevronDown aria-hidden data-icon="inline-end" />
            </PopoverTrigger>
            <PopoverContent align="start" aria-label="Reference templates">
              <div className="flex flex-col items-stretch gap-1">
                {refTemplates.map(([id, label]) => (
                  <PopoverClose
                    key={id}
                    type="button"
                    aria-pressed={feedback.refTemplate === id}
                    render={
                      <Button size="sm" variant={feedback.refTemplate === id ? "lit" : "subtle"} />
                    }
                    onClick={() =>
                      onChange({
                        ...feedback,
                        refTemplate: feedback.refTemplate === id ? undefined : id,
                      })
                    }
                  >
                    {label}
                  </PopoverClose>
                ))}
              </div>
            </PopoverContent>
          </Popover>
        ) : (
          (["more", "less"] as const satisfies readonly RefDirection[]).map((direction) => {
            const selected = feedback.refDirection === direction;
            return (
              <Button
                key={direction}
                type="button"
                variant={selected ? "lit" : "subtle"}
                size="sm"
                aria-pressed={selected}
                disabled={disabled}
                className="pointer-coarse:min-h-9"
                onClick={() =>
                  onChange({ ...feedback, refDirection: selected ? undefined : direction })
                }
              >
                {REF_DIRECTION_LABELS[direction]}
              </Button>
            );
          })
        )}
        <Button
          type="button"
          variant={feedback.keyAction ? "lit" : "subtle"}
          size="sm"
          aria-pressed={!!feedback.keyAction}
          disabled={disabled}
          className="pointer-coarse:min-h-9"
          title="Align the narration with the action at this frame"
          onClick={() =>
            onChange({ ...feedback, keyAction: feedback.keyAction ? undefined : true })
          }
        >
          Key action
        </Button>
      </div>
    </div>
  );
}
