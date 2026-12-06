import { ChevronDown, Send } from "lucide-react";
import { useId, useLayoutEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";

import {
  type NoteReviewInput,
  REVIEW_PASS_SCORE,
  REVIEW_TEMPLATE_LABELS,
  type ReviewTemplate,
} from "../../src/note-review";
import { feedbackShortcut } from "./feedback";

const templates = Object.entries(REVIEW_TEMPLATE_LABELS) as [ReviewTemplate, string][];
const scores = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
const idleSelectTriggerClass =
  "group/select-trigger border-input bg-backdrop/75 hover:border-control-border hover:bg-backdrop data-popup-open:border-ring/70 data-popup-open:bg-backdrop text-ui/relaxed focus-visible:border-ring focus-visible:ring-ring/30 aria-invalid:border-destructive/50 aria-invalid:ring-destructive/40 data-placeholder:text-muted-foreground flex w-fit max-w-full items-center justify-between gap-1.5 rounded-md border px-2 py-1.5 whitespace-nowrap transition-colors duration-150 outline-none focus-visible:ring-2 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:ring-2 data-[size=default]:h-7 data-[size=sm]:h-6 *:data-[slot=select-value]:line-clamp-1 *:data-[slot=select-value]:flex *:data-[slot=select-value]:items-center *:data-[slot=select-value]:gap-1.5 motion-reduce:transition-none pointer-coarse:min-h-10 pointer-coarse:data-[size=default]:h-10 pointer-coarse:data-[size=sm]:h-10 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-3.5";

export function FixReviewForm({
  fixAt,
  onSubmit,
  disabled,
  onCancel,
}: {
  fixAt: string;
  onSubmit: (review: NoteReviewInput) => boolean | void | Promise<boolean | void>;
  disabled?: boolean;
  onCancel?: () => void;
}) {
  const [rating, setRating] = useState<number | null>(null);
  const [template, setTemplate] = useState<ReviewTemplate | "">("");
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(false);
  const [selectActive, setSelectActive] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [contentMounted, setContentMounted] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const pointerDownRef = useRef(false);
  const pendingFocusRef = useRef(false);
  const label = useId();
  const locked = disabled || sending;

  useLayoutEffect(() => {
    if (!selectActive || !pendingFocusRef.current) return;
    pendingFocusRef.current = false;
    triggerRef.current?.focus({ preventScroll: true });
  }, [selectActive]);

  const send = async () => {
    if (rating === null || locked) return;
    setError(false);
    setSending(true);
    try {
      const words = text.trim();
      const sent = await onSubmit({
        fixAt,
        rating,
        ...(template ? { template } : {}),
        ...(words ? { text: words } : {}),
      });
      if (sent === false) setError(true);
    } catch {
      setError(true);
    } finally {
      setSending(false);
    }
  };

  return (
    <form
      aria-labelledby={label}
      data-fix-review
      className="@container/fix-review flex min-w-0 flex-col gap-1.5 text-start"
      onClick={(e) => e.stopPropagation()}
      onSubmit={(e) => {
        e.preventDefault();
        e.stopPropagation();
        void send();
      }}
      onKeyDown={(e) => {
        if (!e.currentTarget.contains(e.target as Node) || e.defaultPrevented) return;
        if (e.key !== "Escape") e.stopPropagation();
        if (locked) return;
        const target = e.target as HTMLElement;
        if (target.closest("textarea,input,[role='combobox'],[data-slot='select-trigger'],[contenteditable]"))
          return;
        const shortcut = feedbackShortcut(e.nativeEvent);
        if (shortcut?.kind !== "rating") return;
        e.preventDefault();
        if (!e.repeat) setRating(shortcut.rating);
      }}
    >
      <div role="group" aria-labelledby={label} className="flex flex-col gap-1">
        <span id={label} className="text-label text-xs font-medium">
          Rate fix
        </span>
        <div className="grid grid-cols-5 gap-0.5 @[265px]/fix-review:grid-cols-10">
          {scores.map((score) => (
            <Button
              key={score}
              type="button"
              variant={score === rating ? "lit" : "subtle"}
              size="icon-sm"
              className="w-full min-w-0 pointer-coarse:min-h-9 pointer-coarse:w-full"
              aria-label={`${score} out of 10`}
              aria-keyshortcuts={String(score % 10)}
              aria-pressed={score === rating}
              disabled={locked}
              onClick={() => setRating(score)}
            >
              {score}
            </Button>
          ))}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {selectActive ? (
          <Select
            value={template}
            open={menuOpen}
            disabled={locked}
            onOpenChange={(next) => {
              setMenuOpen(next);
              if (next) setContentMounted(true);
            }}
            onOpenChangeComplete={(next) => {
              if (!next) setContentMounted(false);
            }}
            onValueChange={(value) => setTemplate(value ?? "")}
          >
            <SelectTrigger ref={triggerRef} aria-label="Review template" className="max-w-full">
              <SelectValue>
                {template ? REVIEW_TEMPLATE_LABELS[template] : "Template (optional)"}
              </SelectValue>
            </SelectTrigger>
            {contentMounted && (
              <SelectContent
                alignItemWithTrigger={false}
                align="start"
                fitContent
                onKeyDown={(e) => e.stopPropagation()}
              >
                <SelectItem value="">No template</SelectItem>
                {templates.map(([id, name]) => (
                  <SelectItem key={id} value={id}>
                    {name}
                  </SelectItem>
                ))}
              </SelectContent>
            )}
          </Select>
        ) : (
          <button
            type="button"
            aria-haspopup="listbox"
            aria-expanded={false}
            aria-label="Review template"
            data-slot="select-trigger"
            data-size="default"
            data-placeholder={template ? undefined : ""}
            disabled={locked}
            className={idleSelectTriggerClass}
            onPointerEnter={(e) => {
              if (e.pointerType === "mouse" && !locked) setSelectActive(true);
            }}
            onPointerDown={() => {
              pointerDownRef.current = true;
            }}
            onPointerCancel={() => {
              pointerDownRef.current = false;
            }}
            onPointerLeave={() => {
              pointerDownRef.current = false;
            }}
            onFocus={() => {
              if (pointerDownRef.current || locked) return;
              pendingFocusRef.current = true;
              setSelectActive(true);
            }}
            onBlur={() => {
              pointerDownRef.current = false;
            }}
            onClick={() => {
              pointerDownRef.current = false;
              if (locked) return;
              setSelectActive(true);
              setMenuOpen(true);
              setContentMounted(true);
            }}
          >
            <span data-slot="select-value" className="flex flex-1 text-left">
              {template ? REVIEW_TEMPLATE_LABELS[template] : "Template (optional)"}
            </span>
            <ChevronDown
              aria-hidden
              className="text-muted-foreground ease-studio-out group-hover/select-trigger:text-foreground pointer-events-none size-3.5 transition-transform duration-160 motion-reduce:transition-none"
            />
          </button>
        )}
        {rating !== null && (
          <span aria-live="polite" className="text-muted-foreground text-xs">
            {rating >= REVIEW_PASS_SCORE ? "Moves to Done" : "Sends back to AI"}
          </span>
        )}
        <div className="ms-auto flex items-center gap-1">
          {onCancel && (
            <Button type="button" variant="quiet" size="sm" disabled={locked} onClick={onCancel}>
              Cancel
            </Button>
          )}
          <Button
            type="submit"
            size="sm"
            aria-label="Send fix review"
            disabled={locked || rating === null}
          >
            <Send aria-hidden data-icon="inline-start" />
            {sending ? "Sending…" : "Send"}
          </Button>
        </div>
      </div>
      <details
        className="text-muted-foreground text-xs"
        open={detailsOpen}
        onToggle={(e) => setDetailsOpen(e.currentTarget.open)}
      >
        <summary className="cursor-pointer">Add details</summary>
        {detailsOpen && (
          <Textarea
            variant="note"
            aria-label="Fix review details"
            value={text}
            disabled={locked}
            className="mt-1"
            onChange={(e) => setText(e.currentTarget.value)}
          />
        )}
      </details>
      {error && (
        <p role="alert" className="text-warn-text text-xs">
          Could not send the review. Try again.
        </p>
      )}
    </form>
  );
}
