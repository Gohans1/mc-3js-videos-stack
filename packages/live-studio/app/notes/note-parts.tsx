import { PreviewCard } from "@base-ui/react/preview-card";
import {
  Bookmark,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleDot,
  ClipboardCheck,
  Columns2,
  Crosshair,
  Image as ImageIcon,
  MessageCircleQuestion,
  MessageSquarePlus,
  PanelRightOpen,
  Pencil,
  PenLine,
  RotateCcw,
  Send,
  Sparkles,
  Star,
  Timer,
  Trash2,
  Video,
  X,
  ZoomIn,
} from "lucide-react";
import {
  type ComponentProps,
  type PointerEvent,
  type ReactElement,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Empty as UiEmpty, EmptyDescription, EmptyHeader } from "@/components/ui/empty";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

import { REVIEW_PASS_SCORE } from "../../src/note-review";
import { noteState } from "../../src/note-state.mjs";
import { EASE_OUT, prefersReduced } from "../components/Motion";
import { Tip } from "../components/Tip";
import { PHONE } from "../core/device";
import { DURATION } from "../core/filmMeta";
import { set, useDialogModal, useStudio } from "../core/store";
import { rangeText, stamp } from "../core/time";
import { noteCompareAspect } from "../picture/compare-video-model";
import { frameSize } from "../picture/frame";
import { compareVideoMetaOf } from "../picture/slice";
import { FixReviewForm } from "./FixReviewForm";
import { FixScores } from "./FixScores";
import { inkWords } from "./ink";
import { NoteExitingContext, type NoteMotionKind, usePlayNoteExit } from "./note-action-motion";
import { noteActionTarget, noteRangePill, pinShortLabel } from "./note-card-meta";
import {
  formatShortDate,
  formatShotOptionLabel,
  isFixAwaitingReview,
  NOTE_FACETS,
  type NotePriorEntry,
  shortDayFormat,
  type ShotFilterOption,
  summarizeNoteThread,
} from "./note-views-model";
import {
  answerNote,
  clearNoteFilters,
  editOldNote,
  goToNote,
  noteMedia,
  noteNum,
  openNoteInCompareVideo,
  originOf,
  rateNoteFix,
  releaseNote,
  removeNote,
  reopenNote,
  reviewNote,
  setReplyDraft,
} from "./notes";
import { NoteTimelinePosition } from "./NoteTimelinePosition";
import { NoteFixingTimer, NoteWorkDuration } from "./NoteWorkTime";
import { PROOF_HOVER_DELAY } from "./proof-hover-model";
import { ProofHoverPopup } from "./ProofHoverPopup";
import type { Fix, Mark, Note, NoteState } from "./slice";

export const cardBase =
  "group/card relative rounded-lg border p-3 transition-colors duration-150 ease-out motion-reduce:transition-none";

export const noteSurfaceClass = (
  state: NoteState,
  opts?: {
    near?: boolean;
    editing?: boolean;
    compact?: boolean;
    dense?: boolean;
    asking?: boolean;
  },
): string => {
  const base =
    state === "check" && opts?.asking
      ? "border-ai/35 bg-ai/8"
      : state === "check"
        ? "border-warn/40 bg-warn-card/80"
        : state === "done"
          ? "border-hairline-subtle bg-surface-subtle/50 text-foreground/78"
          : state === "fixing"
            ? "border-note-fixing/45 bg-note-fixing/8"
            : "border-primary/35 bg-tint";
  const ring = opts?.editing
    ? "border-warn/85 ring-1 ring-warn/35"
    : state !== "done"
      ? opts?.near
        ? "border-hairline-strong ring-hairline-strong ring-1"
        : "data-near:border-hairline-strong data-near:ring-hairline-strong data-near:ring-1"
      : "";
  return cn(
    opts?.dense
      ? "group/card relative rounded-md border px-2 py-1.5 transition-colors duration-150 motion-reduce:transition-none"
      : opts?.compact
        ? "group/card rounded-md border px-2.5 py-2 transition-colors duration-150 motion-reduce:transition-none"
        : cardBase,
    base,
    ring,
  );
};

export const day = shortDayFormat;
export { formatShortDate };

const cleanCheckpoint = (cp?: string) => (cp && cp !== "no git" ? cp : "");

export const Empty = ({ children }: { children: ReactNode }) => (
  <UiEmpty>
    <EmptyHeader>
      <EmptyDescription>{children}</EmptyDescription>
    </EmptyHeader>
  </UiEmpty>
);

const STATUS_LABEL: Record<NoteState, string> = {
  check: "To check",
  fixing: "Fixing",
  open: "To fix",
  done: "Done",
};

export const noteStatusLabel = (
  state: NoteState,
  asking = false,
  needsWork = false,
  reference = false,
): string => {
  if (reference) return "Reference focus";
  if (state === "check" && asking) return "AI asks";
  if (state === "open" && needsWork) return "Needs work";
  return STATUS_LABEL[state];
};

export const noteStatusTextClass = (state: NoteState, asking = false, needsWork = false): string =>
  state === "check"
    ? asking
      ? "text-ai-text"
      : "text-warn-text"
    : state === "done"
      ? "text-ok-text"
      : state === "fixing"
        ? "text-note-fixing"
        : needsWork
          ? "text-primary-text font-semibold"
          : "text-primary-text";

export function NoteCardStatus({
  state,
  asking = false,
  needsWork = false,
  dense = false,
  reference = false,
}: {
  state: NoteState;
  asking?: boolean;
  needsWork?: boolean;
  dense?: boolean;
  reference?: boolean;
}) {
  const label = noteStatusLabel(state, asking, needsWork, reference);
  const badgeRef = useRef<HTMLSpanElement>(null);
  const toneKey = `${state}:${asking}:${needsWork}`;
  const prevTone = useRef(toneKey);

  useLayoutEffect(() => {
    if (prevTone.current === toneKey) return;
    prevTone.current = toneKey;
    const el = badgeRef.current;
    if (!el || typeof el.animate !== "function") return;
    const a = prefersReduced()
      ? el.animate([{ opacity: 0.4 }, { opacity: 1 }], { duration: 100, easing: EASE_OUT })
      : el.animate(
          [
            { opacity: 0.4, transform: "scale(0.92)" },
            { opacity: 1, transform: "scale(1)" },
          ],
          { duration: 180, easing: EASE_OUT },
        );
    return () => a.cancel();
  }, [toneKey]);

  return (
    <span ref={badgeRef} className="inline-flex shrink-0 items-center gap-1">
      <NoteStatusGlyph state={state} asking={asking} needsWork={needsWork} />
      <span
        className={cn(
          "font-medium whitespace-nowrap",
          dense ? "text-xs" : "text-ui",
          noteStatusTextClass(state, asking, needsWork),
        )}
      >
        {label}
      </span>
    </span>
  );
}

export function NoteLitBadge({
  lit,
  state,
  asking,
}: {
  lit: boolean;
  state: NoteState;
  asking: boolean;
}) {
  if (!lit || state === "done") return null;
  const variant = asking ? "ai" : state;
  return <Badge variant={variant}>Updated</Badge>;
}

export function NoteCardHeader({
  note,
  t,
  state,
  asking = false,
  needsWork = false,
  shotPrimary,
  shotSecondary,
  shotFull,
  lit = false,
  trailing,
  showTime = true,
  hideShot = false,
  dense = false,
  className,
}: {
  note: Note;
  t: number;
  state: NoteState;
  asking?: boolean;
  needsWork?: boolean;
  shotPrimary: string;
  shotSecondary?: string | null;
  shotFull: string;
  lit?: boolean;
  trailing?: ReactNode;
  showTime?: boolean;
  hideShot?: boolean;
  dense?: boolean;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex items-center",
        dense ? "min-h-5 flex-nowrap gap-1" : "min-h-6 flex-wrap gap-1.5",
        className,
      )}
    >
      <NoteNumber id={note.id} className="shrink-0" />
      <NoteCardStatus
        state={state}
        asking={asking}
        needsWork={needsWork}
        dense={dense}
        reference={note.purpose === "reference"}
      />
      {state === "fixing" && <NoteFixingTimer startedAt={note.claimedAt} />}
      {showTime && <NoteTimeChip note={note} t={t} dense={dense} />}
      {hideShot ? (
        <span className="min-w-0 flex-1" />
      ) : (
        <span
          className={cn(
            "me-auto min-w-0",
            dense ? "flex-1 truncate text-xs" : "text-ui max-w-full wrap-anywhere",
            state === "done" ? "text-muted-foreground" : "text-label",
          )}
          title={shotFull}
        >
          <span
            className={cn("font-medium", state === "done" ? "text-muted-foreground" : "text-label")}
          >
            {shotPrimary}
          </span>
          {shotSecondary && <span className="text-muted-foreground"> · {shotSecondary}</span>}
        </span>
      )}
      <NoteLitBadge lit={lit} state={state} asking={asking} />
      {trailing}
    </div>
  );
}

export function NoteStatusGlyph({
  state,
  asking = false,
  needsWork = false,
  className,
}: {
  state: NoteState;
  asking?: boolean;
  needsWork?: boolean;
  className?: string;
}) {
  const Icon =
    state === "check"
      ? asking
        ? MessageCircleQuestion
        : ClipboardCheck
      : state === "done"
        ? CheckCircle2
        : state === "fixing"
          ? Timer
          : needsWork
            ? MessageSquarePlus
            : CircleDot;
  const color = noteStatusTextClass(state, asking, needsWork);
  return <Icon aria-hidden className={cn("size-3.5 shrink-0", color, className)} />;
}

export function StatusPill({
  state,
  compact = false,
  asking = false,
  needsWork = false,
  className,
}: {
  state: NoteState;
  compact?: boolean;
  asking?: boolean;
  needsWork?: boolean;
  className?: string;
}) {
  const Icon =
    state === "check"
      ? asking
        ? MessageCircleQuestion
        : ClipboardCheck
      : state === "done"
        ? CheckCircle2
        : state === "fixing"
          ? Timer
          : needsWork
            ? MessageSquarePlus
            : CircleDot;
  const label =
    state === "check" && asking
      ? "AI asks"
      : state === "open" && needsWork
        ? "Needs work"
        : STATUS_LABEL[state];
  const badgeVariant = state === "check" && asking ? "ai" : state;
  return (
    <Badge variant={badgeVariant} className={className}>
      <Icon aria-hidden />
      {!compact && <span>{label}</span>}
    </Badge>
  );
}

export function NoteNumber({ id, className }: { id: string; className?: string }) {
  const num = noteNum(id);
  if (num == null) return null;
  return (
    <span
      className={cn(
        "text-label font-mono text-xs leading-none font-medium tabular-nums",
        className,
      )}
    >
      #{num}
    </span>
  );
}

export function StudioNoteTimelinePosition({
  note,
  t,
  children,
}: {
  note: Note;
  t: number;
  children: ReactNode;
}) {
  const filmDuration = useStudio(() => DURATION);
  const videoDuration = useStudio((s) => {
    const meta = compareVideoMetaOf(s);
    return meta && meta.path === note.compareVideo?.path ? meta.duration : undefined;
  });
  return (
    <NoteTimelinePosition
      note={note}
      filmTime={t}
      filmDuration={filmDuration}
      videoDuration={videoDuration}
    >
      {children}
    </NoteTimelinePosition>
  );
}

export function NoteTimeChip({
  note,
  t,
  dense = false,
  className,
}: {
  note: Note;
  t: number;
  dense?: boolean;
  className?: string;
}) {
  const target = noteActionTarget(noteNum(note.id), stamp(t));
  return (
    <StudioNoteTimelinePosition note={note} t={t}>
      <Tip label="Jump here">
        <button
          type="button"
          aria-label={`Jump to ${target}`}
          onClick={(e) => {
            e.stopPropagation();
            goToNote(note, undefined, "before");
          }}
          className={cn(
            "text-label hover:bg-tint hover:text-primary-text hover:border-primary/45 focus-visible:ring-ring border-hairline bg-surface-subtle inline-flex shrink-0 cursor-pointer items-center justify-center rounded border font-mono leading-none font-medium tracking-tight tabular-nums transition-colors outline-none focus-visible:ring-2 motion-reduce:transition-none",
            dense
              ? "text-tag relative h-6 min-h-6 min-w-6 px-1 after:absolute after:-inset-x-0.5 after:-inset-y-px"
              : "text-ui h-6 min-h-6 min-w-6 px-1.5 py-0.5 pointer-coarse:h-10 pointer-coarse:min-h-10",
            className,
          )}
        >
          {stamp(t)}
        </button>
      </Tip>
    </StudioNoteTimelinePosition>
  );
}

export const hasSelectedText = () => Boolean(window.getSelection()?.toString());

export function NoteOpenButton({
  label,
  title = "Open note",
  onClick,
  reveal = "always",
  dense = false,
  className,
}: {
  label: string;
  title?: string;
  onClick: (el: HTMLElement) => void;
  reveal?: "hover" | "card" | "row" | "always";
  dense?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      data-note-open=""
      aria-label={label}
      title={title}
      onClick={(e) => {
        e.stopPropagation();
        onClick(e.currentTarget);
      }}
      className={cn(
        "text-muted-foreground hover:bg-surface-subtle hover:text-foreground focus-visible:ring-ring inline-flex min-h-6 min-w-6 shrink-0 cursor-pointer items-center justify-center rounded-sm transition-opacity outline-none focus-visible:opacity-100 focus-visible:ring-2 motion-reduce:transition-none",
        dense
          ? "relative after:absolute after:-inset-0.5"
          : "pointer-coarse:min-h-10 pointer-coarse:min-w-10 pointer-coarse:opacity-100",
        reveal === "hover" && "opacity-0 group-hover/open:opacity-100",
        reveal === "card" && "opacity-0 group-hover/card:opacity-100",
        reveal === "row" && "opacity-0 group-hover/row:opacity-100",
        className,
      )}
    >
      <ChevronRight aria-hidden className="size-3.5" />
    </button>
  );
}

const CLAMP_LINE_CLASS: Record<1 | 2 | 3, string> = {
  1: "line-clamp-1",
  2: "line-clamp-2",
  3: "line-clamp-3",
};

const canSkipClampMeasure = (text: string, clampLines: 1 | 2 | 3) =>
  !text.includes("\n") &&
  text.length <= (clampLines === 1 ? 6 : clampLines * 10) &&
  !/[^\u0020-\u024F\u1E00-\u1EFF]/.test(text);

const clampCallbacks = new Map<HTMLElement, (clipped: boolean) => void>();
const pendingClampEls = new Set<HTMLElement>();
let clampRaf = 0;
let sharedClampRo: ResizeObserver | null = null;

const flushClampMeasurements = () => {
  clampRaf = 0;
  if (pendingClampEls.size === 0) return;
  const batch = [...pendingClampEls];
  pendingClampEls.clear();
  const results: Array<[(clipped: boolean) => void, boolean]> = [];
  for (const el of batch) {
    const cb = clampCallbacks.get(el);
    if (!cb || !el.isConnected) continue;
    if (el.clientHeight === 0 && el.clientWidth === 0) continue;
    results.push([cb, el.scrollHeight > el.clientHeight + 1]);
  }
  for (const [cb, nextClipped] of results) {
    cb(nextClipped);
  }
};

const scheduleClampFlush = () => {
  if (clampRaf || pendingClampEls.size === 0) return;
  if (typeof requestAnimationFrame === "function") {
    clampRaf = requestAnimationFrame(flushClampMeasurements);
  } else {
    flushClampMeasurements();
  }
};

const getSharedClampRo = () => {
  if (sharedClampRo || typeof ResizeObserver === "undefined") return sharedClampRo;
  sharedClampRo = new ResizeObserver((entries) => {
    for (const entry of entries) {
      const box = entry.borderBoxSize?.[0];
      if (box && box.blockSize === 0 && box.inlineSize === 0) continue;
      const target = entry.target as HTMLElement;
      if (clampCallbacks.has(target)) pendingClampEls.add(target);
    }
    scheduleClampFlush();
  });
  return sharedClampRo;
};

export function ExpandableNoteText({
  text,
  clampLines,
  compact = false,
  dense = false,
  showOpenButton = true,
  className,
  onOpen,
  openLabel,
  openTitle,
}: {
  text: string;
  clampLines?: 1 | 2 | 3;
  compact?: boolean;
  dense?: boolean;
  showOpenButton?: boolean;
  className?: string;
  onOpen?: (el: HTMLElement) => void;
  openLabel?: string;
  openTitle?: string;
}) {
  const key = `${clampLines ?? ""}:${text}`;
  const [prevKey, setPrevKey] = useState(key);
  const [expanded, setExpanded] = useState(false);
  const [clipped, setClipped] = useState(false);
  const [el, setEl] = useState<HTMLElement | null>(null);
  if (prevKey !== key) {
    setPrevKey(key);
    setExpanded(false);
    setClipped(false);
  }

  useEffect(() => {
    if (!el || !text || clampLines == null || expanded || canSkipClampMeasure(text, clampLines))
      return;
    clampCallbacks.set(el, setClipped);
    pendingClampEls.add(el);
    scheduleClampFlush();
    const ro = getSharedClampRo();
    ro?.observe(el);
    return () => {
      clampCallbacks.delete(el);
      pendingClampEls.delete(el);
      ro?.unobserve(el);
    };
  }, [el, text, clampLines, expanded]);

  if (!text) {
    if (onOpen) {
      return (
        <div className="has-[>[data-note-open]:focus-visible]:ring-ring group/open flex w-fit max-w-full min-w-0 items-center gap-1 rounded-sm has-[>[data-note-open]:focus-visible]:ring-2">
          <p
            onClick={(e) => {
              if (!hasSelectedText()) onOpen(e.currentTarget);
            }}
            className={cn(
              "text-label hover:bg-surface-subtle hover:text-foreground inline-flex cursor-text items-center rounded-sm italic transition-colors select-text motion-reduce:transition-none",
              dense ? "text-ui/[1.35] min-h-5" : "min-h-6 pointer-coarse:min-h-10",
              !dense && (compact ? "text-sm/[1.5]" : "text-title/[1.55]"),
              className,
            )}
          >
            (no words)
          </p>
          {showOpenButton && (
            <NoteOpenButton
              label={openLabel ?? "Open untitled note"}
              title={openTitle}
              onClick={onOpen}
              dense={dense}
            />
          )}
        </div>
      );
    }
    return (
      <p
        className={cn(
          "text-label italic select-text",
          dense ? "text-ui/[1.35]" : compact ? "text-sm/[1.5]" : "text-title/[1.55]",
          className,
        )}
      >
        (no words)
      </p>
    );
  }

  const textCls = cn(
    "block font-normal wrap-anywhere whitespace-pre-wrap",
    !onOpen && "text-pretty",
    dense ? "text-ui/[1.35]" : compact ? "text-sm/[1.5]" : "text-title/[1.55]",
    clampLines != null && !expanded && CLAMP_LINE_CLASS[clampLines],
    className,
  );

  return (
    <div className="max-w-[65ch] min-w-0">
      {onOpen ? (
        <div className="has-[>[data-note-open]:focus-visible]:ring-ring group/open flex w-fit max-w-full min-w-0 items-start gap-1 rounded-sm has-[>[data-note-open]:focus-visible]:ring-2">
          <p
            ref={setEl}
            title={text}
            onClick={(e) => {
              if (!hasSelectedText()) onOpen(e.currentTarget);
            }}
            className={cn(
              "hover:bg-surface-subtle hover:text-foreground min-w-0 cursor-text rounded-sm text-current transition-colors select-text motion-reduce:transition-none",
              textCls,
            )}
          >
            {text}
          </p>
          {showOpenButton && (
            <NoteOpenButton
              label={openLabel ?? "Open note"}
              title={openTitle}
              onClick={onOpen}
              dense={dense}
              className="mt-0.5"
            />
          )}
        </div>
      ) : (
        <p ref={setEl} className={cn("text-current select-text", textCls)}>
          {text}
        </p>
      )}
      {clampLines != null && (clipped || expanded) && (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={(e) => {
            e.stopPropagation();
            setExpanded((v) => !v);
          }}
          className={cn(
            "text-label hover:text-primary-text focus-visible:ring-ring inline-flex cursor-pointer items-center rounded-sm font-medium transition-colors outline-none focus-visible:ring-2 motion-reduce:transition-none",
            dense
              ? "relative mt-1 min-h-6 text-xs after:absolute after:inset-x-0 after:-inset-y-px"
              : "text-ui mt-0.5 min-h-6 pointer-coarse:min-h-10",
          )}
        >
          {expanded ? "Show less" : "Show more"}
        </button>
      )}
    </div>
  );
}

export function RememberChip({ note }: { note: Note }) {
  if (!note.remember) return null;
  const scopeLabel = note.remember.scope === "all" ? "every film" : "this film";
  return (
    <Badge variant="tag" title={`Marked to remember for ${scopeLabel}`} className="max-w-full">
      <Bookmark aria-hidden className="text-ok-text" />
      <span>Remember · {scopeLabel}</span>
    </Badge>
  );
}

export function LearnedCallout({ note, compact = false }: { note: Note; compact?: boolean }) {
  if (!note.learned?.what) return null;
  const scopeLabel = note.learned.scope === "all" ? "every film" : "this film";
  const dateLabel = formatShortDate(note.learned.at);
  if (compact) {
    return (
      <p className="text-ui text-foreground/70 mt-0.5 max-w-[65ch] leading-normal text-pretty wrap-anywhere select-text">
        <span className="text-ok-text font-medium">Learned ({scopeLabel}): </span>
        <span className="text-foreground/75">{note.learned.what}</span>
        {dateLabel && (
          <span className="text-muted-foreground ms-1.5 inline-block font-mono text-xs whitespace-nowrap tabular-nums">
            {dateLabel}
          </span>
        )}
      </p>
    );
  }
  return (
    <Alert variant="ok" role={undefined} className="mt-2 max-w-[65ch] select-text">
      <Sparkles aria-hidden />
      <AlertDescription size="prose" className="min-w-0 wrap-anywhere">
        <span className="text-ok-text font-medium">Learned ({scopeLabel}): </span>
        <span>{note.learned.what}</span>
        {dateLabel && (
          <span className="text-muted-foreground ms-1.5 inline-block font-mono text-xs whitespace-nowrap tabular-nums">
            {dateLabel}
          </span>
        )}
      </AlertDescription>
    </Alert>
  );
}

export function NoteHistoryDisclosure({
  note,
  state,
  prior: providedPrior,
}: {
  note: Note;
  state: NoteState;
  prior?: readonly NotePriorEntry[];
}) {
  const [open, setOpen] = useState(false);
  const prior = providedPrior ?? summarizeNoteThread(note, state).prior;
  if (prior.length === 0) return null;
  return (
    <div className="mt-1.5 max-w-[65ch]">
      <button
        type="button"
        aria-expanded={open}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        className="text-label hover:text-foreground text-ui focus-visible:ring-ring inline-flex min-h-6 cursor-pointer items-center gap-1 rounded px-1 py-0.5 font-medium transition-colors outline-none focus-visible:ring-2 motion-reduce:transition-none pointer-coarse:min-h-10"
      >
        <ChevronDown
          aria-hidden
          className={cn(
            "size-3 transition-transform duration-150 motion-reduce:transition-none",
            open && "rotate-180",
          )}
        />
        <span className="tabular-nums">
          History ({prior.length} prior {prior.length === 1 ? "entry" : "entries"})
        </span>
      </button>
      {open && (
        <div className="border-border/60 mt-1 flex flex-col gap-1.5 border-s ps-2.5">
          {prior.map((item, i) => {
            const cp = cleanCheckpoint(item.checkpoint);
            const role =
              item.by === "ai"
                ? item.ask
                  ? "AI asked"
                  : cp
                    ? `Earlier fix · ${cp}`
                    : "Earlier fix"
                : item.reworded
                  ? "Previous wording"
                  : "Creator follow-up";
            const dateLabel = formatShortDate(item.at);
            return (
              <div
                key={`${item.at}-${i}`}
                className="text-ui leading-normal text-pretty wrap-anywhere"
              >
                <div className="text-label flex items-center gap-1.5 text-xs">
                  <span
                    className={cn(
                      "font-medium",
                      item.by === "ai"
                        ? item.ask
                          ? "text-ai-text"
                          : "text-label"
                        : "text-foreground/85",
                    )}
                  >
                    {role}
                  </span>
                  {dateLabel && <span className="font-mono tabular-nums">{dateLabel}</span>}
                  <NoteWorkDuration work={item.work} />
                </div>
                <p
                  className={cn(
                    "text-foreground/90 mt-0.5 whitespace-pre-wrap select-text",
                    item.reworded && "text-foreground/65 line-through",
                  )}
                >
                  {item.rating === undefined ? (
                    item.text || <span className="text-label italic">(no words)</span>
                  ) : (
                    <FixScores initial={note.rating} self={item.rating} />
                  )}
                </p>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function AskCallout({
  ask,
  compact = false,
}: {
  ask: { text: string; at?: string };
  compact?: boolean;
}) {
  const dateLabel = formatShortDate(ask.at);
  if (compact) {
    return (
      <p className="text-ui mt-1 max-w-[65ch] leading-normal text-pretty wrap-anywhere select-text">
        <span className="text-primary-text font-medium">Needs work: </span>
        <span className="text-foreground/90">{ask.text || "(no words)"}</span>
        {dateLabel && (
          <>
            {" "}
            <span className="text-muted-foreground font-mono text-xs whitespace-nowrap tabular-nums">
              {dateLabel}
            </span>
          </>
        )}
      </p>
    );
  }
  return (
    <Alert variant="open" role={undefined} className="mt-2 max-w-[65ch] select-text">
      <MessageSquarePlus aria-hidden />
      <AlertDescription size="prose" className="min-w-0 wrap-anywhere">
        <span className="text-primary-text font-medium">Needs work: </span>
        <span>{ask.text || "(no words)"}</span>
        {dateLabel && (
          <>
            {" "}
            <span className="text-muted-foreground font-mono text-xs whitespace-nowrap tabular-nums">
              {dateLabel}
            </span>
          </>
        )}
      </AlertDescription>
    </Alert>
  );
}

export function FixCallout({
  fix,
  state,
  note,
  compact = false,
}: {
  fix: Fix;
  state: NoteState;
  note?: Note;
  compact?: boolean;
}) {
  const dateLabel = formatShortDate(fix.at);
  const cp = cleanCheckpoint(fix.checkpoint);
  const variant =
    state === "check" ? (fix.ask ? "ai" : "warn") : state === "done" ? "ok" : "default";
  const prefix =
    state === "open"
      ? fix.ask
        ? "Previous AI question: "
        : "Previous AI fix: "
      : state === "check"
        ? fix.ask
          ? "AI asks: "
          : "AI says fixed: "
        : fix.ask
          ? "AI asked: "
          : "AI fixed: ";
  const labelCls =
    state === "open"
      ? "text-label"
      : fix.ask
        ? "text-ai-text"
        : state === "check"
          ? "text-warn-text"
          : "text-ok-text";
  const summary =
    fix.rating === undefined ? (
      <>
        <span className={cn("font-medium", labelCls)}>{prefix}</span>
        <span className="text-foreground/90">{fix.what}</span>
      </>
    ) : (
      <FixScores initial={note?.rating} self={fix.rating} />
    );
  const hasCustomAfter = Boolean(fix.cam || typeof fix.t === "number");
  const afterJump =
    note && hasCustomAfter ? (
      <Button
        type="button"
        variant="lit"
        size="xs"
        className="ms-1"
        onClick={(e) => {
          e.stopPropagation();
          goToNote(note, undefined, "after");
        }}
      >
        <Crosshair aria-hidden data-icon="inline-start" />
        After view
      </Button>
    ) : null;
  if (compact) {
    return (
      <p className="text-ui mt-1 max-w-[65ch] leading-normal text-pretty wrap-anywhere select-text">
        {summary}
        {fix.work && (
          <>
            {" "}
            <NoteWorkDuration work={fix.work} />
          </>
        )}
        {(cp || dateLabel) && (
          <>
            {" "}
            <span className="text-muted-foreground font-mono text-xs whitespace-nowrap tabular-nums">
              {cp && dateLabel ? `· ${cp} · ${dateLabel}` : cp ? `· ${cp}` : dateLabel}
            </span>
          </>
        )}
        {fix.noAfterReason && (
          <span className="text-muted-foreground mt-0.5 block text-xs">
            No after image: {fix.noAfterReason}
          </span>
        )}
        {afterJump}
      </p>
    );
  }
  return (
    <Alert variant={variant} role={undefined} className="mt-2 max-w-[65ch] select-text">
      {fix.ask ? (
        <MessageCircleQuestion aria-hidden />
      ) : state === "check" ? (
        <ClipboardCheck aria-hidden />
      ) : state === "done" ? (
        <CheckCircle2 aria-hidden />
      ) : (
        <CircleDot aria-hidden className="text-label" />
      )}
      <AlertDescription size="prose" className="min-w-0 wrap-anywhere">
        {summary}
        {fix.work && (
          <>
            {" "}
            <NoteWorkDuration work={fix.work} />
          </>
        )}
        {(cp || dateLabel) && (
          <>
            {" "}
            <span className="text-muted-foreground font-mono text-xs whitespace-nowrap tabular-nums">
              {cp && dateLabel ? `· ${cp} · ${dateLabel}` : cp ? `· ${cp}` : dateLabel}
            </span>
          </>
        )}
        {fix.noAfterReason && (
          <span className="text-muted-foreground mt-0.5 block text-xs">
            No after image: {fix.noAfterReason}
          </span>
        )}
        {afterJump}
      </AlertDescription>
    </Alert>
  );
}

export function NoteFollowups({
  note,
  state,
  compact = false,
}: {
  note: Note;
  state: NoteState;
  compact?: boolean;
}) {
  const { activeAsk, activeFix, prior } = summarizeNoteThread(note, state);
  return (
    <>
      <NoteHistoryDisclosure note={note} state={state} prior={prior} />
      {activeAsk && <AskCallout ask={activeAsk} compact={compact} />}
      {activeFix && <FixCallout fix={activeFix} state={state} note={note} compact={compact} />}
      <LearnedCallout note={note} compact={compact} />
    </>
  );
}

export function RefsChip({
  note,
  count,
  dense = false,
}: {
  note: Note;
  count: number;
  dense?: boolean;
}) {
  const [open, setOpen] = useState(false),
    refs = open ? noteMedia(note).refs : [];
  useDialogModal("noteRefs", open);
  return (
    <>
      <Badge
        variant={dense ? "refs-dense" : "refs"}
        render={
          <button
            type="button"
            aria-label={`Open the ${count === 1 ? "picture" : `${count} pictures`} you pasted`}
          />
        }
        onClick={(e) => {
          e.stopPropagation();
          setOpen(true);
        }}
      >
        <ImageIcon aria-hidden className="text-label" />
        {count} picture{count > 1 ? "s" : ""}
      </Badge>
      {open && (
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogContent
            font="md"
            className="max-h-[94vh] overflow-y-auto overscroll-contain sm:max-w-[min(92vw,1400px)]"
          >
            <DialogTitle>Your pictures on the note at {note.time}</DialogTitle>
            {refs.map((src, i) => (
              <img
                key={src}
                src={src}
                alt={`Reference ${i + 1}, as you sent it`}
                className="note-image-outline block h-auto max-h-[78vh] w-full object-contain"
              />
            ))}
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}

export function CompareVideoBadge({
  note,
  dense = false,
  className = "max-w-44",
  stopPropagation = false,
}: {
  note: Note;
  dense?: boolean;
  className?: string;
  stopPropagation?: boolean;
}) {
  if (!note.compareVideo) return null;
  const compareFile = note.compareVideo.path.split("/").pop() ?? note.compareVideo.path;
  if (PHONE) {
    return (
      <Badge variant={dense ? "refs-dense" : "refs"} className={className}>
        <Columns2 aria-hidden className="text-label" />
        <span className="truncate">{compareFile}</span>
      </Badge>
    );
  }
  return (
    <Badge
      variant={dense ? "refs-dense" : "refs"}
      className={className}
      render={
        <button
          type="button"
          aria-label={`Open ${compareFile} in Compare video`}
          title={`Open ${note.compareVideo.path} in Compare video`}
        />
      }
      onClick={(e) => {
        if (stopPropagation) e.stopPropagation();
        openNoteInCompareVideo(note);
      }}
    >
      <Columns2 aria-hidden className="text-label" />
      <span className="truncate">{compareFile}</span>
    </Badge>
  );
}

export function NoteTags({
  note,
  dense = false,
  className,
}: {
  note: Note;
  dense?: boolean;
  className?: string;
}) {
  const pinName = pinShortLabel(note.pin?.what);
  const latestReview = note.fixes?.findLast((fix) => !!fix.review)?.review;
  const range = noteRangePill(note);
  const marks = note.marks as Mark[] | undefined;
  const hasMarks = Boolean(marks?.length);
  const refs = Array.isArray(note.refs) ? note.refs.length : 0;
  const compareFile = note.compareVideo?.path
    ? note.compareVideo.path.split("/").pop() || note.compareVideo.path
    : null;
  const showRemember = Boolean(
    note.remember && !(note.learned?.what && note.remember.scope === note.learned.scope),
  );
  if (
    !latestReview &&
    !pinName &&
    !range &&
    !note.freeCam &&
    !compareFile &&
    !hasMarks &&
    !refs &&
    !showRemember
  )
    return null;
  return (
    <div
      className={cn(
        "flex flex-wrap items-center gap-1",
        dense ? "[&_[data-slot=badge]]:text-tag mt-1 [&_[data-slot=badge]]:py-0" : "mt-1.5",
        className,
      )}
    >
      {latestReview && (
        <Badge variant={latestReview.rating >= REVIEW_PASS_SCORE ? "done" : "tag"}>
          Last review {latestReview.rating}/10
        </Badge>
      )}
      {showRemember && <RememberChip note={note} />}
      <CompareVideoBadge note={note} dense={dense} stopPropagation />
      {pinName && (
        <Badge variant="tag" title={note.pin!.what} className="max-w-44">
          <Crosshair aria-hidden className="text-label" />
          <span className="truncate">{pinName}</span>
        </Badge>
      )}
      {range && <Badge variant="inOut">{rangeText(range)}</Badge>}
      {note.freeCam && (
        <Badge variant="tag">
          <Video aria-hidden className="text-label" />
          Free cam
        </Badge>
      )}
      {refs > 0 && <RefsChip note={note} count={refs} dense={dense} />}
      {hasMarks && (
        <Badge variant="ink">
          <PenLine aria-hidden />
          <span className="wrap-anywhere">{inkWords(marks!)}</span>
        </Badge>
      )}
    </div>
  );
}

export function NotePreviewTile({
  src,
  alt,
  ariaLabel,
  badge,
  subBadge,
  crop,
  cropWhat,
  width,
  height,
  onClick,
}: {
  src: string;
  alt: string;
  ariaLabel: string;
  badge?: string;
  subBadge?: string | null;
  crop?: string | null;
  cropWhat?: string;
  width: number;
  height: number;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={ariaLabel}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      className="bg-backdrop hover:ring-primary/80 focus-visible:ring-ring note-image-outline pointer-events-auto relative block w-full cursor-pointer overflow-hidden rounded-lg text-start transition-shadow outline-none hover:ring-2 focus-visible:ring-2 motion-reduce:transition-none"
    >
      <img
        src={src}
        width={width}
        height={height}
        alt={alt}
        decoding="async"
        className="block max-h-[80dvh] w-full object-contain"
      />
      {crop && (
        <img
          src={crop}
          width={480}
          height={480}
          alt={cropWhat ? `Pinned detail: ${cropWhat}` : "Pinned detail"}
          className="border-primary/75 bg-backdrop note-image-outline pointer-events-none absolute bottom-1.5 left-1.5 size-12 rounded-md border object-cover shadow-md"
        />
      )}
      {badge && (
        <Badge variant="frame" className="pointer-events-none absolute top-1.5 left-1.5">
          {badge}
        </Badge>
      )}
      {subBadge && (
        <Badge variant="snapshot" className="pointer-events-none absolute top-1.5 right-1.5">
          {subBadge}
        </Badge>
      )}
    </button>
  );
}

const noteThumbUrl = (src: string, width = 240) =>
  src.startsWith("/api/note-img/") && !src.includes("?") ? `${src}?w=${width}` : src;

const PREVIEW_CLOSE_DELAY = 300;

function useLazyPreviewHover<T extends HTMLElement>(noteId: string) {
  const [armed, setArmed] = useState(false);
  const [open, setOpen] = useState(false);
  const [lazyHover, setLazyHover] = useState(false);
  const triggerRef = useRef<T>(null);
  const timerRef = useRef<number | null>(null);
  const closeTimerRef = useRef<number | null>(null);
  const pointerTypeRef = useRef("");
  const pointerDownRef = useRef(false);
  const restoreFocusRef = useRef<"self" | number | null>(null);

  const cancel = () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  const cancelClose = () => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  const schedule = (fromFocus: boolean) => {
    if (timerRef.current !== null) return;
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      const el = triggerRef.current;
      if (!el?.isConnected) return;
      const active = document.activeElement;
      if (fromFocus && active instanceof HTMLElement && el.contains(active)) {
        if (active === el) {
          restoreFocusRef.current = "self";
        } else {
          const idx = [...el.querySelectorAll("button")].indexOf(active as HTMLButtonElement);
          if (idx >= 0) restoreFocusRef.current = idx;
        }
      }
      setArmed(true);
      setOpen(true);
      setLazyHover(!fromFocus);
    }, PROOF_HOVER_DELAY);
  };

  useEffect(
    () => () => {
      cancel();
      cancelClose();
    },
    [],
  );

  useLayoutEffect(() => {
    if (!armed || restoreFocusRef.current === null) return;
    const target = restoreFocusRef.current;
    restoreFocusRef.current = null;
    if (target === "self") {
      triggerRef.current?.focus({ preventScroll: true });
    } else {
      triggerRef.current?.querySelectorAll("button")[target]?.focus({ preventScroll: true });
    }
  }, [armed]);

  useEffect(() => {
    if (!lazyHover || !open) {
      cancelClose();
      return;
    }
    const isInside = (target: EventTarget | null) => {
      if (!target || typeof target !== "object") return false;
      const node = target as Node;
      if (triggerRef.current?.contains(node)) return true;
      const el =
        typeof Element !== "undefined" && target instanceof Element
          ? target
          : (node as { parentElement?: Element | null }).parentElement;
      return el?.closest?.("[data-note-preview]")?.getAttribute("data-note-preview") === noteId;
    };
    const scheduleClose = () => {
      if (closeTimerRef.current !== null) return;
      closeTimerRef.current = window.setTimeout(() => {
        closeTimerRef.current = null;
        setLazyHover(false);
        setOpen(false);
      }, PREVIEW_CLOSE_DELAY);
    };
    const onMove = (e: Event) => {
      if (isInside(e.target)) cancelClose();
      else scheduleClose();
    };
    const onOut = (e: MouseEvent) => {
      if (isInside(e.relatedTarget)) cancelClose();
      else scheduleClose();
    };
    const onLeaveDoc = () => scheduleClose();
    const trigger = triggerRef.current;
    document.addEventListener("pointermove", onMove, { passive: true });
    document.addEventListener("mousemove", onMove, { passive: true });
    document.addEventListener("mouseout", onOut, { passive: true });
    document.documentElement?.addEventListener("mouseleave", onLeaveDoc);
    trigger?.addEventListener("mouseleave", onOut);
    return () => {
      cancelClose();
      document.removeEventListener("pointermove", onMove);
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseout", onOut);
      document.documentElement?.removeEventListener("mouseleave", onLeaveDoc);
      trigger?.removeEventListener("mouseleave", onOut);
    };
  }, [lazyHover, open, noteId]);

  const onOpenChange = (next: boolean) => {
    cancelClose();
    if (!next) setLazyHover(false);
    setOpen(next);
  };

  return {
    armed,
    open,
    onOpenChange,
    triggerRef,
    cancel,
    idleProps: {
      onPointerEnter: (e: PointerEvent<T>) => {
        pointerTypeRef.current = e.pointerType;
        if (e.pointerType === "mouse") schedule(false);
      },
      onMouseEnter: () => {
        if (pointerTypeRef.current !== "touch" && pointerTypeRef.current !== "pen") {
          schedule(false);
        }
      },
      onPointerLeave: () => {
        pointerDownRef.current = false;
        cancel();
      },
      onMouseLeave: cancel,
      onPointerDown: () => {
        pointerDownRef.current = true;
        cancel();
      },
      onPointerCancel: () => {
        pointerDownRef.current = false;
      },
      onFocus: () => {
        if (!pointerDownRef.current) schedule(true);
      },
      onBlur: () => {
        pointerDownRef.current = false;
        cancel();
      },
    },
  };
}

export function BeforeAfterPair({
  note,
  t,
  media,
  compact = false,
  mutedDone = false,
  className,
}: {
  note: Note;
  t: number;
  media: ReturnType<typeof noteMedia>;
  compact?: boolean;
  mutedDone?: boolean;
  className?: string;
}) {
  const ratio = useStudio((s) => s.ratio);
  const hover = useRef<PreviewCard.Root.Actions>(null);
  const { armed, open, onOpenChange, triggerRef, cancel, idleProps } =
    useLazyPreviewHover<HTMLDivElement>(note.id);
  if (!media.after) return null;
  const hasBefore = Boolean(media.thumb);
  const compareAspect = noteCompareAspect(note, ratio);
  const compareBefore = Boolean(compareAspect);
  const [w, h] = compareAspect ?? frameSize(960);
  const afterLabel =
    media.afterTime !== null && Math.abs(media.afterTime - t) >= 0.01
      ? `After (${stamp(media.afterTime)})`
      : "After";
  const gridClass = cn(
    "grid gap-1",
    hasBefore ? "grid-cols-2" : "grid-cols-1",
    compact ? "h-full w-full" : "w-full",
    className,
  );
  const tiles = (
    <>
      {media.thumb && (
        <button
          type="button"
          aria-label={`Jump to before frame at ${stamp(t)}${note.freeCam ? " in free cam" : ""}`}
          onClick={(e) => {
            e.stopPropagation();
            cancel();
            goToNote(note, undefined, "before");
          }}
          className="bg-backdrop hover:ring-primary/80 focus-visible:ring-ring relative block size-full cursor-pointer overflow-hidden text-start outline-none hover:ring-2 focus-visible:ring-2 focus-visible:ring-inset"
        >
          <img
            src={noteThumbUrl(media.thumb)}
            loading="lazy"
            decoding="async"
            alt={`Before frame at ${stamp(t)}`}
            className={cn(
              "note-image-outline block size-full",
              compareBefore ? "object-contain" : "object-cover",
              mutedDone && "opacity-75 group-hover/card:opacity-100",
            )}
          />
          <span className="text-picture bg-scrim-strong text-tag pointer-events-none absolute top-1 left-1 rounded px-1 py-0.5 leading-none font-medium">
            Before
          </span>
        </button>
      )}
      <button
        type="button"
        aria-label={`Jump to after frame${media.afterCam ? " in custom camera" : ""}`}
        onClick={(e) => {
          e.stopPropagation();
          cancel();
          goToNote(note, undefined, "after");
        }}
        className="bg-backdrop hover:ring-primary/80 focus-visible:ring-ring relative block size-full cursor-pointer overflow-hidden text-start outline-none hover:ring-2 focus-visible:ring-2 focus-visible:ring-inset"
      >
        <img
          src={noteThumbUrl(media.after)}
          loading="lazy"
          decoding="async"
          alt={`After proof at ${stamp(media.afterTime ?? t)}`}
          className="note-image-outline block size-full object-cover"
        />
        <span className="text-picture bg-scrim-strong text-tag pointer-events-none absolute top-1 left-1 rounded px-1 py-0.5 leading-none font-medium">
          {afterLabel}
        </span>
      </button>
    </>
  );
  if (!armed) {
    return (
      <div ref={triggerRef} className={gridClass} {...idleProps}>
        {tiles}
      </div>
    );
  }
  return (
    <PreviewCard.Root open={open} onOpenChange={onOpenChange} actionsRef={hover}>
      <PreviewCard.Trigger
        delay={PROOF_HOVER_DELAY}
        render={<div ref={triggerRef} />}
        className={gridClass}
      >
        {tiles}
      </PreviewCard.Trigger>
      <ProofHoverPopup noteId={note.id} paired={hasBefore} portrait={h > w}>
        <div className={cn("grid gap-1.5", hasBefore && "grid-cols-2")}>
          {media.thumb && (
            <NotePreviewTile
              src={media.thumb}
              alt={`Before frame at ${stamp(t)}`}
              ariaLabel={`Jump to before frame at ${stamp(t)}`}
              badge="Before"
              width={w}
              height={h}
              onClick={() => {
                goToNote(note, undefined, "before");
                hover.current?.close();
              }}
            />
          )}
          <NotePreviewTile
            src={media.after}
            alt={`After proof at ${stamp(media.afterTime ?? t)}`}
            ariaLabel={`Jump to after frame at ${stamp(media.afterTime ?? t)}`}
            badge={afterLabel}
            width={w}
            height={h}
            onClick={() => {
              goToNote(note, undefined, "after");
              hover.current?.close();
            }}
          />
        </div>
      </ProofHoverPopup>
    </PreviewCard.Root>
  );
}

export function NoteThumb({
  note,
  t,
  shotFull,
  size = "md",
  dense = false,
  muted = false,
}: {
  note: Note;
  t: number;
  shotFull: string;
  size?: "sm" | "md";
  dense?: boolean;
  muted?: boolean;
}) {
  const ratio = useStudio((s) => s.ratio);
  const hover = useRef<PreviewCard.Root.Actions>(null);
  const { armed, open, onOpenChange, triggerRef, cancel, idleProps } =
    useLazyPreviewHover<HTMLButtonElement>(note.id);
  const media = noteMedia(note);
  const cover = media.thumb ?? media.after;
  if (!cover) return null;
  const hasBoth = Boolean(media.thumb && media.after);
  const hasAfterTarget = Boolean(media.afterCam || media.afterTime !== null);
  const usesAfterOnThumbClick =
    noteState(note) !== "open" && (hasAfterTarget || (!media.thumb && !!media.after));
  const compareAspect = noteCompareAspect(note, ratio);
  const isStackedCompare = Boolean(compareAspect);
  const [w, h] = compareAspect
    ? (() => {
        const [cw, ch] = compareAspect;
        const s = 960 / Math.max(cw, ch);
        return [Math.round(cw * s), Math.round(ch * s)] as const;
      })()
    : frameSize(960);
  const portrait = h > w;
  const pinName = pinShortLabel(note.pin?.what);
  const timeText = stamp(t);
  const afterSubBadge = media.afterCam
    ? "Custom cam"
    : media.afterTime !== null && Math.abs(media.afterTime - t) >= 0.01
      ? stamp(media.afterTime)
      : null;
  const jump = (mode: "before" | "after") => {
    cancel();
    goToNote(note, undefined, mode);
    hover.current?.close();
  };
  const buttonLabel = `Preview frame at ${timeText}${hasBoth ? " (Before and After; click to jump" : " (click to jump"}${usesAfterOnThumbClick && media.afterCam ? " to custom camera" : note.freeCam ? " in free cam" : ""})`;
  const buttonClass = cn(
    "group/thumb bg-backdrop hover:outline-primary/85 focus-visible:ring-ring relative flex-none cursor-pointer overflow-hidden rounded-md shadow-xs outline-1 -outline-offset-1 outline-transparent transition-opacity duration-150 ease-out focus-visible:ring-2 motion-reduce:transition-none",
    muted && "opacity-75 group-hover/card:opacity-100 hover:opacity-100",
    size === "sm" || dense
      ? portrait
        ? dense
          ? "flex h-8 min-w-6.5 items-center justify-center"
          : "h-11 w-auto"
        : dense
          ? "aspect-video w-12"
          : "aspect-video w-16 pointer-coarse:w-20"
      : portrait
        ? "h-16 w-auto"
        : "aspect-video w-16 sm:w-21 pointer-coarse:w-20",
  );
  const thumbContent = (
    <>
      <img
        src={noteThumbUrl(cover)}
        loading="lazy"
        decoding="async"
        width={w}
        height={h}
        alt=""
        className={cn(
          "note-image-outline block size-full",
          isStackedCompare || (dense && portrait) ? "object-contain" : "object-cover",
        )}
      />
      {hasBoth && (
        <span
          aria-hidden
          className="text-picture bg-scrim-strong text-tag pointer-events-none absolute bottom-1 left-1 rounded-sm px-1 py-px leading-none font-semibold"
        >
          B/A
        </span>
      )}
      <span
        aria-hidden
        className="text-picture/85 group-hover/thumb:text-primary-text bg-scrim group-hover/thumb:bg-scrim-strong pointer-events-none absolute right-1 bottom-1 flex size-4 items-center justify-center rounded-sm transition-colors duration-150 motion-reduce:transition-none"
      >
        <ZoomIn className="size-2.5" />
      </span>
    </>
  );
  if (!armed) {
    return (
      <button
        ref={triggerRef}
        type="button"
        aria-label={buttonLabel}
        onClick={(e) => {
          e.stopPropagation();
          jump(usesAfterOnThumbClick ? "after" : "before");
        }}
        className={buttonClass}
        {...idleProps}
      >
        {thumbContent}
      </button>
    );
  }
  return (
    <PreviewCard.Root open={open} onOpenChange={onOpenChange} actionsRef={hover}>
      <PreviewCard.Trigger
        delay={PROOF_HOVER_DELAY}
        render={
          <button
            ref={triggerRef}
            type="button"
            aria-label={buttonLabel}
            onClick={(e) => {
              e.stopPropagation();
              jump(usesAfterOnThumbClick ? "after" : "before");
            }}
            className={buttonClass}
          />
        }
      >
        {thumbContent}
      </PreviewCard.Trigger>
      <ProofHoverPopup noteId={note.id} paired={hasBoth} portrait={portrait}>
        {hasBoth && media.thumb && media.after ? (
          <div className="grid grid-cols-2 gap-1.5">
            <NotePreviewTile
              src={media.thumb}
              alt={`Before frame at ${timeText}`}
              ariaLabel={`Jump to before frame at ${timeText}${note.freeCam ? " in free cam" : ""}`}
              badge="Before"
              crop={note.pin ? media.crop : null}
              cropWhat={note.pin?.what}
              width={w}
              height={h}
              onClick={() => jump("before")}
            />
            <NotePreviewTile
              src={media.after}
              alt={`After proof frame at ${stamp(media.afterTime ?? t)}`}
              ariaLabel={`Jump to after frame${media.afterCam ? " in custom camera" : ""}`}
              badge="After"
              subBadge={afterSubBadge}
              width={w}
              height={h}
              onClick={() => jump("after")}
            />
          </div>
        ) : media.thumb ? (
          <NotePreviewTile
            src={media.thumb}
            alt={`Frame at ${timeText}`}
            ariaLabel={`Jump to preview frame at ${timeText}${note.freeCam ? " in free cam" : ""}`}
            badge={media.noAfterReason ? "Before" : undefined}
            crop={note.pin ? media.crop : null}
            cropWhat={note.pin?.what}
            width={w}
            height={h}
            onClick={() => jump("before")}
          />
        ) : (
          media.after && (
            <NotePreviewTile
              src={media.after}
              alt={`After proof frame at ${stamp(media.afterTime ?? t)}`}
              ariaLabel={`Jump to after frame${media.afterCam ? " in custom camera" : ""}`}
              badge="After"
              subBadge={afterSubBadge}
              width={w}
              height={h}
              onClick={() => jump("after")}
            />
          )
        )}
        <div className="text-ui mt-1.5 flex items-center gap-1.5 px-1 pb-0.5">
          <span className="text-primary-text font-mono font-semibold tabular-nums">
            {timeText}
            {media.afterTime !== null && Math.abs(media.afterTime - t) >= 0.01
              ? ` -> ${stamp(media.afterTime)}`
              : ""}
          </span>
          <span className="text-label min-w-0 flex-1 truncate" title={shotFull}>
            {shotFull}
          </span>
          {pinName && (
            <Badge variant="tag" className="max-w-32 shrink-0">
              <span className="truncate">{pinName}</span>
            </Badge>
          )}
        </div>
        {media.noAfterReason && (
          <p className="text-muted-foreground px-1 pb-0.5 text-xs leading-snug text-pretty">
            No after image: {media.noAfterReason}
          </p>
        )}
      </ProofHoverPopup>
    </PreviewCard.Root>
  );
}

export function InlineFeedbackBox({
  note,
  ask,
  onDone,
  showQuestion = true,
}: {
  note: Note;
  ask: boolean;
  showQuestion?: boolean;
  onDone: () => void;
}) {
  const words = useStudio((s) => s.replyDrafts.get(note.id) ?? "");
  const box = useRef<HTMLTextAreaElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const active = document.activeElement;
    if (active instanceof HTMLElement) returnFocusRef.current = active;
    box.current?.focus();
  }, []);
  const cancel = () => {
    const prev = returnFocusRef.current;
    setReplyDraft(note.id, "");
    onDone();
    if (prev?.isConnected) requestAnimationFrame(() => prev.focus({ preventScroll: true }));
  };
  const submit = () => {
    const trimmed = words.trim();
    if (!trimmed || !answerNote(note, trimmed)) return;
    setReplyDraft(note.id, "");
    onDone();
  };
  const label = ask ? "Your answer to the AI" : "What still needs work";
  const askPrompt = ask && showQuestion ? note.fixes?.at(-1)?.what : undefined;
  return (
    <div
      className="border-border/70 bg-background/75 mt-2 rounded-lg border p-2"
      onClick={(e) => e.stopPropagation()}
    >
      {askPrompt && (
        <p className="text-ai-text mb-1.5 max-w-[65ch] text-sm leading-normal text-pretty wrap-anywhere">
          <span className="font-medium">AI asks: </span>
          {askPrompt}
        </p>
      )}
      <Textarea
        ref={box}
        variant="note"
        name={`feedback-${note.id}`}
        aria-label={label}
        placeholder={ask ? "Answer the AI…" : "Say what’s still wrong or add detail…"}
        value={words}
        onChange={(e) => setReplyDraft(note.id, e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            submit();
          } else if (e.key === "Escape") {
            cancel();
          }
        }}
        className="min-h-14 max-w-[65ch]"
      />
      <div className="mt-1.5 flex items-center justify-end gap-1.5">
        <Button type="button" variant="subtle" size="sm" onClick={cancel}>
          Cancel
        </Button>
        <Button type="button" variant="default" size="sm" disabled={!words.trim()} onClick={submit}>
          <Send aria-hidden data-icon="inline-start" />
          Send to AI
        </Button>
      </div>
    </div>
  );
}

const withTip = (showTip: boolean, label: string, node: ReactElement) =>
  showTip ? <Tip label={label}>{node}</Tip> : node;

export function CheckResponseForm({
  note,
  onDone,
  inline = false,
  showQuestion = false,
}: {
  note: Note;
  onDone: () => void;
  inline?: boolean;
  showQuestion?: boolean;
}) {
  if (noteState(note) !== "check") return null;
  const fix = note.fixes?.at(-1);
  if (!fix) return null;
  if (fix.ask) {
    return <InlineFeedbackBox note={note} ask showQuestion={showQuestion} onDone={onDone} />;
  }
  if (fix.review) return null;
  return (
    <div className="border-hairline-subtle mt-2 border-t pt-2">
      <FixReviewForm
        key={fix.at}
        fixAt={fix.at}
        onCancel={inline ? undefined : onDone}
        onSubmit={(review) => {
          if (!rateNoteFix(note, review)) return false;
          onDone();
          return true;
        }}
      />
    </div>
  );
}

export function CheckResponseButton({
  note,
  expanded,
  onToggle,
  iconOnly = false,
  size = "sm",
}: {
  note: Note;
  expanded: boolean;
  onToggle: () => void;
  iconOnly?: boolean;
  size?: ComponentProps<typeof Button>["size"];
}) {
  const fix = note.fixes?.at(-1);
  if (!fix || fix.review) return null;
  const ask = fix.ask;
  const label = ask ? "Answer AI question" : "Rate fix";
  const Icon = ask ? MessageCircleQuestion : Star;
  const target = noteActionTarget(noteNum(note.id), stamp(note.t));
  return withTip(
    iconOnly,
    label,
    <Button
      variant={expanded ? "lit" : ask ? "ai" : "subtle"}
      size={size}
      aria-label={`${label} ${target}`}
      aria-expanded={expanded}
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
      }}
    >
      <Icon aria-hidden data-icon={iconOnly ? undefined : "inline-start"} />
      {!iconOnly && (ask ? "Answer" : "Rate fix")}
    </Button>,
  );
}

export function CheckActions({
  note,
  ask,
  replying,
  onToggleReply,
  compact = false,
  dense = false,
  iconOnly = false,
  showEdit = false,
  inlineRating = false,
}: {
  note: Note;
  ask: boolean;
  replying: boolean;
  onToggleReply: () => void;
  compact?: boolean;
  dense?: boolean;
  iconOnly?: boolean;
  showEdit?: boolean;
  inlineRating?: boolean;
}) {
  const size = dense ? "phone-xs" : compact ? "sm" : "md";
  const iconSize = dense ? "phone-icon" : "icon-sm";
  const target = noteActionTarget(noteNum(note.id), stamp(note.t));
  const compactReview = iconOnly || compact || dense;
  return (
    <div
      className={cn(
        "border-hairline-subtle @container/actions flex items-center border-t",
        dense ? "mt-1 pt-1" : "mt-2 pt-2",
        iconOnly
          ? "flex-nowrap gap-1"
          : dense
            ? "flex-wrap gap-x-1.5 gap-y-2.5"
            : "flex-wrap gap-1.5",
      )}
    >
      {(ask || (!inlineRating && isFixAwaitingReview(note, "check"))) && (
        <CheckResponseButton
          note={note}
          expanded={replying}
          onToggle={onToggleReply}
          iconOnly={iconOnly}
          size={iconOnly ? iconSize : size}
        />
      )}
      {(showEdit || !PHONE) && (
        <div
          className={cn(
            "flex items-center",
            dense ? "gap-1.5" : "gap-1",
            compactReview ? "ms-auto" : "@[220px]/actions:ms-auto",
          )}
        >
          {!PHONE &&
            withTip(
              compactReview,
              "Review in big view",
              <Button
                variant="subtle"
                size={compactReview ? iconSize : size}
                aria-label={`Review note ${target}`}
                onClick={(e) => {
                  e.stopPropagation();
                  reviewNote(note, e.currentTarget);
                }}
              >
                <PanelRightOpen
                  aria-hidden
                  data-icon={compactReview ? undefined : "inline-start"}
                />
                {!compactReview && "Review"}
              </Button>,
            )}
          {showEdit && (
            <Tip label="Edit note">
              <Button
                variant="subtle"
                size={iconSize}
                aria-label={`Edit note ${target}`}
                onClick={(e) => {
                  e.stopPropagation();
                  editOldNote(note, originOf(e.currentTarget));
                }}
              >
                <Pencil aria-hidden />
              </Button>
            </Tip>
          )}
        </div>
      )}
    </div>
  );
}

export function NoteOpenActions({
  note,
  t,
  compact = false,
  iconOnly = false,
  showEdit = true,
}: {
  note: Note;
  t: number;
  compact?: boolean;
  iconOnly?: boolean;
  showEdit?: boolean;
}) {
  const target = noteActionTarget(noteNum(note.id), stamp(t));
  const size = compact ? "sm" : "md";
  const iconSize = "icon-sm";
  const compactReview = iconOnly || compact;
  return (
    <div
      className={cn(
        "border-hairline-subtle mt-2 flex items-center border-t pt-2",
        iconOnly ? "flex-nowrap gap-1" : "flex-wrap gap-1.5",
      )}
    >
      {showEdit &&
        withTip(
          iconOnly,
          "Edit note",
          <Button
            variant="subtle"
            size={iconOnly ? iconSize : size}
            aria-label={`Edit note ${target}`}
            onClick={(e) => {
              e.stopPropagation();
              editOldNote(note, originOf(e.currentTarget));
            }}
          >
            <Pencil aria-hidden data-icon={iconOnly ? undefined : "inline-start"} />
            {!iconOnly && "Edit"}
          </Button>,
        )}
      {noteState(note) === "fixing" && (
        <Button
          variant="subtle"
          size={iconOnly ? iconSize : size}
          title="Release claim"
          aria-label={`Release note ${target}`}
          onClick={(e) => {
            e.stopPropagation();
            releaseNote(note);
          }}
        >
          <RotateCcw aria-hidden data-icon={iconOnly ? undefined : "inline-start"} />
          {!iconOnly && "Release"}
        </Button>
      )}
      <div className="ms-auto flex items-center gap-1">
        {!PHONE &&
          withTip(
            compactReview,
            "Review in big view",
            <Button
              variant="subtle"
              size={compactReview ? iconSize : size}
              aria-label={`Review note ${target}`}
              onClick={(e) => {
                e.stopPropagation();
                reviewNote(note, e.currentTarget);
              }}
            >
              <PanelRightOpen aria-hidden data-icon={compactReview ? undefined : "inline-start"} />
              {!compactReview && "Review"}
            </Button>,
          )}
        <Tip label="Delete note">
          <Button
            variant="remove"
            size="icon-sm"
            aria-label={`Delete note ${target}`}
            onClick={(e) => {
              e.stopPropagation();
              removeNote(note);
            }}
          >
            <Trash2 aria-hidden />
          </Button>
        </Tip>
      </div>
    </div>
  );
}

export function NoteDoneActions({
  note,
  t,
  approved,
  showDate = true,
  compact = false,
  iconOnly = false,
  showEdit = true,
}: {
  note: Note;
  t: number;
  approved?: string;
  showDate?: boolean;
  compact?: boolean;
  iconOnly?: boolean;
  showEdit?: boolean;
}) {
  const target = noteActionTarget(noteNum(note.id), stamp(t));
  const doneDate = formatShortDate(approved);
  const compactReview = iconOnly || compact;
  return (
    <div
      className={cn(
        "border-hairline-subtle mt-2 flex items-center border-t pt-2",
        iconOnly ? "flex-nowrap gap-1" : "flex-wrap gap-1.5",
      )}
    >
      {showDate && (
        <span className="text-muted-foreground truncate font-mono text-xs tabular-nums">
          {doneDate ? `Approved ${doneDate}` : "Done"}
        </span>
      )}
      <div className="ms-auto flex items-center gap-1.5">
        {showEdit && (
          <Tip label="Edit note">
            <Button
              variant="subtle"
              size="icon-sm"
              aria-label={`Edit note ${target}`}
              onClick={(e) => {
                e.stopPropagation();
                editOldNote(note, originOf(e.currentTarget));
              }}
            >
              <Pencil aria-hidden />
            </Button>
          </Tip>
        )}
        {!PHONE &&
          withTip(
            compactReview,
            "Review in big view",
            <Button
              variant="subtle"
              size={compactReview ? "icon-sm" : "md"}
              aria-label={`Review note ${target}`}
              onClick={(e) => {
                e.stopPropagation();
                reviewNote(note, e.currentTarget);
              }}
            >
              <PanelRightOpen aria-hidden data-icon={compactReview ? undefined : "inline-start"} />
              {!compactReview && "Review"}
            </Button>,
          )}
        {withTip(
          iconOnly,
          "Reopen note",
          <Button
            variant="subtle"
            size={iconOnly ? "icon-sm" : compact ? "sm" : "md"}
            aria-label={`Reopen note ${target}`}
            onClick={(e) => {
              e.stopPropagation();
              reopenNote(note);
            }}
          >
            <RotateCcw aria-hidden data-icon={iconOnly ? undefined : "inline-start"} />
            {!iconOnly && "Reopen"}
          </Button>,
        )}
      </div>
    </div>
  );
}

export function NoteCardActions({
  note,
  t,
  state,
  replying,
  onToggleReply,
  onDoneReply,
  compact = false,
  iconOnly = false,
  showEdit = false,
  showApprovedDate = true,
}: {
  note: Note;
  t: number;
  state: NoteState;
  replying: boolean;
  onToggleReply: () => void;
  onDoneReply: () => void;
  compact?: boolean;
  iconOnly?: boolean;
  showEdit?: boolean;
  showApprovedDate?: boolean;
}) {
  const ask = !!note.fixes?.at(-1)?.ask;
  if (state === "check") {
    return (
      <>
        <CheckActions
          note={note}
          ask={ask}
          replying={replying}
          onToggleReply={onToggleReply}
          compact={compact}
          iconOnly={iconOnly}
          showEdit={showEdit}
        />
        {replying && <CheckResponseForm note={note} onDone={onDoneReply} />}
      </>
    );
  }
  if (state === "done") {
    return (
      <NoteDoneActions
        note={note}
        t={t}
        approved={note.approved}
        showDate={showApprovedDate}
        showEdit={showEdit}
        compact={compact}
        iconOnly={iconOnly}
      />
    );
  }
  return (
    <NoteOpenActions note={note} t={t} showEdit={showEdit} compact={compact} iconOnly={iconOnly} />
  );
}

export const openNoteRow = (n: Note, state: NoteState, el: Element) => {
  if (state === "open") editOldNote(n, originOf(el));
  else if (!PHONE) reviewNote(n, el);
  else goToNote(n);
};

export function ActiveFilterChips({
  includeSearch = false,
  shotOptions = [],
  className,
}: {
  includeSearch?: boolean;
  shotOptions?: readonly ShotFilterOption[];
  className?: string;
}) {
  const q = useStudio((s) => s.noteSearch);
  const scope = useStudio((s) => s.noteScope);
  const shot = useStudio((s) => s.noteShot);
  const facets = useStudio((s) => s.noteFacets);
  const notes = useStudio((s) => s.notes);

  const hasSearch = includeSearch && Boolean(q.trim());
  if (!hasSearch && scope !== "shot" && shot === null && facets.length === 0) return null;

  const shotLabel =
    shot === null
      ? null
      : (shotOptions.find((o) => o.shot === shot)?.label ??
        formatShotOptionLabel(shot, notes.find((n) => n.shot === shot)?.shotName));

  return (
    <div className={cn("flex flex-wrap items-center gap-1 pt-0.5", className)}>
      {hasSearch && (
        <Button
          variant="secondary"
          size="pill"
          aria-label="Clear search filter"
          onClick={() => set({ noteSearch: "" })}
        >
          <span>“{q.trim()}”</span>
          <X aria-hidden />
        </Button>
      )}
      {scope === "shot" && (
        <Button
          variant="secondary"
          size="pill"
          aria-label="Clear current shot scope"
          onClick={() => set({ noteScope: "all" })}
        >
          <span>Current shot</span>
          <X aria-hidden />
        </Button>
      )}
      {shot !== null && shotLabel && (
        <Button
          variant="secondary"
          size="pill"
          aria-label="Clear shot filter"
          onClick={() => set({ noteShot: null })}
        >
          <span>{shotLabel}</span>
          <X aria-hidden />
        </Button>
      )}
      {facets.map((fid) => {
        const meta = NOTE_FACETS.find((m) => m.id === fid);
        if (!meta) return null;
        return (
          <Button
            key={fid}
            variant="secondary"
            size="pill"
            aria-label={`Remove ${meta.label} filter`}
            onClick={() => set({ noteFacets: facets.filter((f) => f !== fid) })}
          >
            <span>{meta.label}</span>
            <X aria-hidden />
          </Button>
        );
      })}
      <Button variant="link" size="sm" onClick={clearNoteFilters} className="ms-1">
        Reset all
      </Button>
    </div>
  );
}

export function useNoteFilterScopeKey() {
  const status = useStudio((s) => s.noteStatus);
  const scope = useStudio((s) => s.noteScope);
  const shot = useStudio((s) => s.noteShot);
  const facets = useStudio((s) => s.noteFacets);
  const q = useStudio((s) => s.noteSearch);
  return `${status}|${scope}|${shot ?? ""}|${facets.join(",")}|${q}`;
}

export function NoteExitSlot({
  id,
  kind,
  collapseHeight = true,
  className,
  children,
}: {
  id: string;
  kind: NoteMotionKind;
  collapseHeight?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  usePlayNoteExit(wrapRef, cardRef, kind, collapseHeight);
  return (
    <div
      ref={wrapRef}
      aria-hidden="true"
      inert
      data-exiting-note={id}
      className={cn("pointer-events-none select-none", className)}
    >
      <div ref={cardRef}>
        <NoteExitingContext.Provider value={true}>{children}</NoteExitingContext.Provider>
      </div>
    </div>
  );
}
