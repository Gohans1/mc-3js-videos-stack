import { ImagePlus, Pencil, TriangleAlert, X } from "lucide-react";
import { type KeyboardEvent, type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { textareaVariants } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

import { stamp } from "../core/time.ts";
import { computeStageComposerPos } from "../notes/compose-motion.ts";
import {
  feedbackShortcut,
  feedbackText,
  hasFeedback,
  withFeedbackShortcut,
} from "../notes/feedback.ts";
import { FeedbackFields } from "../notes/FeedbackFields.tsx";
import { REFS_MAX } from "./capture.ts";
import { formatShortDate, noteShotTitle } from "./model.ts";
import { playback } from "./playback.ts";
import {
  lite,
  liteComposeOf,
  liteDraftOf,
  liteFeedbackOf,
  liteInkSaidOf,
  liteInkToolOf,
  liteNoteSavingOf,
  liteRefsOf,
  liteVideoPathOf,
  useLite,
} from "./store.ts";
import type { Pin } from "./types.ts";

export function PinnedCompose({
  pin,
  viewRef,
  stageRef,
}: {
  pin: Pin;
  viewRef: RefObject<HTMLDivElement | null>;
  stageRef: RefObject<HTMLDivElement | null>;
}) {
  const cardRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const view = viewRef.current;
    const stage = stageRef.current;
    const card = cardRef.current;
    if (!view || !stage || !card) return;

    const place = () => {
      if (!stage.offsetWidth || !stage.offsetHeight) return;
      const { left, top } = computeStageComposerPos({
        anchor: pin,
        stageRect: {
          left: stage.offsetLeft,
          top: stage.offsetTop,
          width: stage.offsetWidth,
          height: stage.offsetHeight,
        },
        viewSize: { width: view.clientWidth, height: view.clientHeight },
        cardSize: { width: card.offsetWidth, height: card.offsetHeight },
        pinGap: 16,
        preferGutter: false,
      });
      card.style.left = `${left}px`;
      card.style.top = `${top}px`;
      card.style.visibility = "visible";
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(view);
    observer.observe(stage);
    observer.observe(card);
    return () => observer.disconnect();
  }, [pin, stageRef, viewRef]);

  return (
    <div
      ref={cardRef}
      data-lite-pinned-compose
      className="invisible absolute z-10 flex max-h-[calc(100%-1rem)] w-[min(24rem,calc(100%-1rem))] min-h-0 flex-col"
    >
      <ComposeDock floating />
    </div>
  );
}

export function ComposeDock({ floating = false }: { floating?: boolean } = {}) {
  const compose = useLite(liteComposeOf);
  const draft = useLite(liteDraftOf);
  const feedback = useLite(liteFeedbackOf);
  const noteSaving = useLite(liteNoteSavingOf);
  const refs = useLite(liteRefsOf);
  const notes = useLite((s) => s.notes);
  const inkTool = useLite(liteInkToolOf);
  const inkSaid = useLite(liteInkSaidOf);
  const activeVideoPath = useLite(liteVideoPathOf);

  const textRef = useRef<HTMLTextAreaElement>(null);
  const clickedFor = useRef<typeof compose>(null);
  const pickerRef = useRef<HTMLInputElement>(null);
  const allowLineBreakRef = useRef(false);
  const [draggingFiles, setDraggingFiles] = useState(false);

  const open = compose !== null;
  const isEdit = compose?.kind === "edit";

  const handleSave = () => {
    void lite.saveCompose({ videoEl: playback.element }).then((resume) => {
      if (resume) playback.play();
    });
  };

  const handleCancel = () => {
    const resume = lite.cancelCompose();
    if (resume) playback.play();
  };

  useEffect(() => {
    if (!open) return;
    const box = textRef.current;
    if (!box) return;
    const onBeforeInput = (e: InputEvent) => {
      if (e.inputType === "insertLineBreak") {
        if (allowLineBreakRef.current) {
          allowLineBreakRef.current = false;
          return;
        }
        e.preventDefault();
        handleSave();
      }
    };
    box.addEventListener("beforeinput", onBeforeInput);
    return () => box.removeEventListener("beforeinput", onBeforeInput);
  }, [open]);

  const composeKey = !compose
    ? null
    : compose.kind === "edit"
      ? `edit:${compose.id}`
      : `create:${Math.round(compose.t * 100)}:${compose.pin?.x ?? -1}:${compose.pin?.y ?? -1}`;

  const shouldAutoFocus =
    compose !== null &&
    !(compose.kind === "create" && (compose.autoFocus === false || inkTool !== null));

  useEffect(() => {
    if (!composeKey || !shouldAutoFocus) return;
    const raf = requestAnimationFrame(() => {
      textRef.current?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(raf);
  }, [composeKey, shouldAutoFocus]);

  if (!compose) {
    return (
      <div className="safe-bottom-compact flex-none px-2.5 pt-1">
        <Button
          type="button"
          size="phone-cta"
          className="w-full"
          disabled={!activeVideoPath}
          onClick={() => {
            const wasPlaying = playback.isPlaying;
            if (wasPlaying) playback.pause();
            lite.openCreateNote(null, playback.t, wasPlaying);
          }}
        >
          <Pencil data-icon="inline-start" aria-hidden />
          Note
        </Button>
      </div>
    );
  }

  const editNote = isEdit ? notes.find((n) => n.id === compose.id) : undefined;
  const editAsk = editNote?.asks?.at(-1);
  const editFeedback = editNote ? feedbackText(editNote) : "";
  const st = noteShotTitle(compose.shot, compose.shotName);
  const shotText = st.secondary ? `${st.primary} · ${st.secondary}` : st.primary;
  const compareVideoName =
    compose.kind === "create" && compose.compareVideo?.path
      ? compose.compareVideo.path.split("/").pop()
      : null;
  const where = isEdit
    ? `Editing note · ${compose.time} · ${shotText}`
    : `${stamp(compose.t)} · ${shotText}${compareVideoName ? ` · ${compareVideoName}` : ""}${
        compose.pin ? ` · ${compose.pin.what}` : ""
      }`;

  const sourceCategory = compose.kind === "create" ? compose.compareVideo?.category : undefined;
  const canSave = !noteSaving && Boolean(draft.trim() || hasFeedback(feedback));
  const applyFeedbackKey = (e: KeyboardEvent) => {
    if (isEdit || noteSaving || e.defaultPrevented) return false;
    const shortcut = feedbackShortcut(e.nativeEvent);
    if (!shortcut) return false;
    e.preventDefault();
    e.stopPropagation();
    if (!e.repeat) lite.setFeedback(withFeedbackShortcut(feedback, shortcut, sourceCategory));
    return true;
  };

  return (
    <div
      data-lite-compose={compose.kind}
      className="font-md relative z-20 flex max-h-full min-h-0 flex-initial flex-col"
    >
      <div
        onKeyDown={(e) => {
          if (applyFeedbackKey(e)) return;
          if (e.key !== "Escape" || e.defaultPrevented) return;
          e.preventDefault();
          e.stopPropagation();
          handleCancel();
        }}
        onDragOver={(e) => {
          if (isEdit || noteSaving) return;
          if (e.dataTransfer?.types?.includes("Files")) {
            e.preventDefault();
            e.dataTransfer.dropEffect = "copy";
            if (!draggingFiles) setDraggingFiles(true);
          }
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            setDraggingFiles(false);
          }
        }}
        onDrop={(e) => {
          setDraggingFiles(false);
          if (isEdit || noteSaving) return;
          const files = [...(e.dataTransfer?.files ?? [])].filter((f) =>
            f.type.startsWith("image/"),
          );
          if (files.length) {
            e.preventDefault();
            void lite.addRefs(files);
          }
        }}
        className={cn(
          "bg-card border-hairline-subtle flex min-h-0 flex-1 flex-col overflow-hidden px-3 pt-2",
          floating ? "rounded-lg border pb-2 shadow-xl" : "safe-bottom border-t",
          draggingFiles && "ring-primary/65 ring-1 ring-inset",
        )}
      >
        <div className="text-foreground/90 text-ui mb-1.5 flex flex-none items-center justify-between gap-2 leading-normal font-medium tabular-nums">
          <span className="min-w-0 truncate">{where}</span>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          {!isEdit && (
            <FeedbackFields
              feedback={feedback}
              onChange={lite.setFeedback}
              disabled={noteSaving}
              sourceCategory={sourceCategory}
            />
          )}
          {editFeedback && <p className="text-muted-foreground mb-1.5 text-xs">{editFeedback}</p>}

          {inkSaid && <div className="text-ui text-ink-text mb-1 tabular-nums">{inkSaid}</div>}

          {isEdit && editAsk && (
            <p className="text-ui mb-1.5 leading-normal wrap-anywhere">
              <span className="text-primary-text font-medium">Needs work: </span>
              <span className="text-foreground/90">{editAsk.text || "(no words)"}</span>
              {editAsk.at && (
                <span className="text-muted-foreground ms-1 font-mono text-xs tabular-nums">
                  {formatShortDate(editAsk.at)}
                </span>
              )}
            </p>
          )}

          {isEdit && (
            <p
              role="note"
              className="text-warn-text text-ui mb-1.5 flex items-center gap-1 leading-normal"
            >
              <TriangleAlert aria-hidden className="size-3.5 shrink-0" />
              <span>Saving replaces the note’s old text.</span>
            </p>
          )}

          <textarea
            ref={textRef}
            data-slot="textarea"
            name="note"
            aria-label="Note"
            disabled={noteSaving}
            aria-required={!isEdit && !hasFeedback(feedback)}
            placeholder={
              isEdit
                ? "Type…"
                : hasFeedback(feedback)
                  ? "Add details (optional)"
                  : "Write a note or select a field"
            }
            enterKeyHint="done"
            autoComplete="off"
            value={draft}
            onChange={(e) => lite.setDraft(e.target.value)}
            onFocus={(e) => {
              if (e.relatedTarget?.closest("[data-lite-compose]")) clickedFor.current = compose;
            }}
            onPointerDown={() => {
              clickedFor.current = compose;
            }}
            onPaste={(e) => {
              if (isEdit || noteSaving) return;
              const files = [...(e.clipboardData?.files ?? [])].filter((f) =>
                f.type.startsWith("image/"),
              );
              if (files.length) {
                e.preventDefault();
                void lite.addRefs(files);
              }
            }}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key !== "Shift") allowLineBreakRef.current = false;
              if (compose.pin && !draft && clickedFor.current !== compose && applyFeedbackKey(e))
                return;
              if (e.key === "Enter" && e.shiftKey) {
                allowLineBreakRef.current = true;
                return;
              }
              if (
                e.key === "Enter" &&
                (e.ctrlKey || e.metaKey || (!e.shiftKey && !e.nativeEvent.isComposing))
              ) {
                e.preventDefault();
                handleSave();
              } else if (e.key === "Escape") {
                e.preventDefault();
                handleCancel();
              }
            }}
            className={cn(
              textareaVariants({ variant: "note" }),
              "h-14 max-h-[26vh] min-h-10 max-w-[65ch] resize-y [@media(max-height:520px)]:h-10",
            )}
          />

          {!isEdit && (
            <>
              {refs.length > 0 && (
                <div className="mt-1.5 flex gap-1.5 overflow-x-auto overscroll-x-contain">
                  {refs.map((r, i) => (
                    <div
                      key={r.id}
                      className="border-border/80 bg-backdrop/70 flex flex-none items-stretch overflow-hidden rounded-md border"
                    >
                      <img
                        src={r.url}
                        alt={`Attachment ${i + 1}`}
                        decoding="async"
                        className="note-image-outline block h-11 w-auto max-w-28 object-cover"
                      />
                      <Button
                        type="button"
                        variant="remove-chip"
                        size="icon-sm"
                        aria-label={`Remove picture ${i + 1}`}
                        disabled={noteSaving}
                        className="h-auto w-7 self-stretch"
                        onClick={() => lite.removeRef(r.id)}
                      >
                        <X aria-hidden />
                      </Button>
                    </div>
                  ))}
                  {refs.length < REFS_MAX && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={noteSaving}
                      className="h-11 flex-none"
                      onClick={() => pickerRef.current?.click()}
                    >
                      <ImagePlus data-icon="inline-start" aria-hidden />
                      Add
                    </Button>
                  )}
                </div>
              )}
              <input
                ref={pickerRef}
                type="file"
                accept="image/*"
                multiple
                hidden
                onChange={(e) => {
                  void lite.addRefs(e.target.files ?? []);
                  e.target.value = "";
                }}
              />
            </>
          )}
        </div>

        <div className="mt-1.5 flex max-w-[65ch] flex-none items-center gap-1.5">
          <Button
            type="button"
            size="phone-cta"
            className="flex-1"
            disabled={!canSave}
            onClick={() => handleSave()}
          >
            {noteSaving ? "Saving…" : isEdit ? "Save" : "Add note"}
          </Button>
          {!isEdit && refs.length === 0 && (
            <Button
              type="button"
              variant="subtle"
              size="phone-cta"
              aria-label="Add a picture"
              disabled={noteSaving}
              onClick={() => pickerRef.current?.click()}
            >
              <ImagePlus data-icon="inline-start" aria-hidden />
              <span className="hidden min-[360px]:inline">Picture</span>
            </Button>
          )}
          <Button
            type="button"
            variant="quiet"
            size="phone-cta"
            disabled={noteSaving}
            onClick={handleCancel}
          >
            Cancel
          </Button>
        </div>
      </div>
    </div>
  );
}
