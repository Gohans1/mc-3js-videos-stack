import {
  ArrowUpDown,
  Check,
  ChevronRight,
  ListFilter,
  MessageCircleQuestion,
  Pencil,
  RotateCcw,
  Trash2,
} from "lucide-react";
import { type ComponentProps, memo, useCallback, useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

import { VirtualList } from "../components/VirtualList.tsx";

import { stamp } from "../core/time.ts";
import { FixReviewForm } from "../notes/FixReviewForm.tsx";
import {
  awaitingNoteReview,
  matchesNoteMetadata,
  metadataFilterCount,
  notePurpose,
  noteVideoOptions,
  orderNoteGroup,
} from "../notes/note-filter.ts";
import { NoteFilterFields } from "../notes/NoteFilterFields.tsx";
import { filterAndGroupNotes, isCreatorNeedsWork, noteActionTarget, noteState } from "./model.ts";
import {
  EmptyState,
  ExpandableText,
  GroupHeading,
  InlineAnswerBox,
  jumpToNote,
  LiteCardMetaProvider,
  NoteCardHeader,
  NoteFollowups,
  NoteTags,
  NoteThumb,
  RememberButton,
  StatusGlyph,
  surfaceClass,
} from "./NoteCardParts.tsx";
import { playback } from "./playback.ts";
import { lite, liteNoteSavingOf, useLite } from "./store.ts";
import type { Note, NoteStatusFilter } from "./types.ts";

const STATUS_TABS: { id: NoteStatusFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "check", label: "To check" },
  { id: "asking", label: "AI asks" },
  { id: "fixing", label: "Fixing" },
  { id: "open", label: "To fix" },
  { id: "done", label: "Done" },
];

const NOTE_SORT_LABELS = {
  "created-asc": "Oldest first",
  "created-desc": "Newest first",
  "timeline-asc": "Timeline earliest",
  "timeline-desc": "Timeline latest",
} as const;

const OpenNoteCard = memo(function OpenNoteCard({
  note,
  num,
  editing,
  noteSaving,
}: {
  note: Note;
  num: number | null;
  editing: boolean;
  noteSaving: boolean;
}) {
  const target = noteActionTarget(num, stamp(note.t));
  const reference = notePurpose(note) === "reference";
  const state = noteState(note);
  const needsWork = isCreatorNeedsWork(note, state);
  return (
    <article data-note={note.id} data-tone={state} className={surfaceClass(state, { editing })}>
      <NoteCardHeader note={note} num={num} state={state} needsWork={needsWork} />
      <div className="mt-1 flex items-center gap-1.5">
        <div className="min-w-0 flex-1">
          <ExpandableText text={note.text} clampLines={2} onTap={() => jumpToNote(note, false)} />
          <NoteTags note={note} />
        </div>
        <div className="flex shrink-0 items-center gap-1 empty:hidden">
          <NoteThumb note={note} />
        </div>
      </div>
      <NoteFollowups note={note} state={state} />
      <div className="border-hairline-subtle mt-1 flex flex-wrap items-center gap-1 border-t pt-1">
        {state === "fixing" ? (
          <Button
            type="button"
            variant="subtle"
            size="phone-xs"
            aria-label={`Release note ${target}`}
            onClick={(e) => {
              e.stopPropagation();
              lite.releaseNote(note);
            }}
          >
            <RotateCcw aria-hidden data-icon="inline-start" />
            Release
          </Button>
        ) : (
          !reference && (
            <Button
              type="button"
              variant="subtle"
              size="phone-xs"
              aria-label={`Mark done note ${target}`}
              onClick={(e) => {
                e.stopPropagation();
                lite.markNoteDone(note);
              }}
            >
              <Check aria-hidden data-icon="inline-start" />
              Done
            </Button>
          )
        )}
        <div className="ms-auto flex items-center gap-1">
          <RememberButton note={note} target={target} />
          <Button
            type="button"
            variant="subtle"
            size="phone-icon"
            aria-label={`Edit note ${target}`}
            disabled={noteSaving}
            onClick={(e) => {
              e.stopPropagation();
              const wasPlaying = playback.isPlaying;
              if (wasPlaying) playback.pause();
              lite.openEditNote(note, wasPlaying);
            }}
          >
            <Pencil aria-hidden />
          </Button>
          <Button
            type="button"
            variant="remove"
            size="phone-icon"
            aria-label={`Delete note ${target}`}
            onClick={(e) => {
              e.stopPropagation();
              lite.removeNote(note);
            }}
          >
            <Trash2 aria-hidden />
          </Button>
        </div>
      </div>
    </article>
  );
});

const CheckNoteCard = memo(function CheckNoteCard({
  note,
  num,
  editing,
  noteSaving,
  sideActions = true,
  onJump,
}: {
  note: Note;
  num: number | null;
  editing: boolean;
  noteSaving: boolean;
  sideActions?: boolean;
  onJump?: () => void;
}) {
  const [replying, setReplying] = useState(false);
  const fix = note.fixes?.at(-1);
  const asking = Boolean(fix?.ask);
  const target = noteActionTarget(num, stamp(note.t));
  return (
    <article
      data-note={note.id}
      data-tone={asking ? "ai" : "check"}
      className={surfaceClass("check", { editing, asking })}
    >
      <NoteCardHeader note={note} num={num} state="check" asking={asking} onJump={onJump} />
      <div className="mt-1 flex items-center gap-1.5">
        <div className="min-w-0 flex-1">
          <ExpandableText
            text={note.text}
            clampLines={2}
            onTap={() => {
              if (jumpToNote(note, true)) onJump?.();
            }}
          />
          <NoteTags note={note} onJump={onJump} />
        </div>
        <div className="flex shrink-0 items-center gap-1 empty:hidden">
          <NoteThumb note={note} onJump={onJump} />
        </div>
      </div>
      <NoteFollowups note={note} state="check" />
      {fix?.at && !asking && (
        <div className="border-hairline-subtle mt-1 border-t pt-1.5">
          <FixReviewForm
            key={fix.at}
            fixAt={fix.at}
            disabled={noteSaving}
            onSubmit={(review) => lite.reviewNote(note, review)}
          />
        </div>
      )}
      {(asking || sideActions) && (
        <div className="border-hairline-subtle mt-1 flex flex-wrap items-center gap-1 border-t pt-1">
          {asking && (
            <Button
              type="button"
              variant={replying ? "lit" : "ai"}
              size="phone-xs"
              aria-label={`Answer AI question ${target}`}
              aria-expanded={replying}
              onClick={(e) => {
                e.stopPropagation();
                setReplying((r) => !r);
              }}
            >
              <MessageCircleQuestion aria-hidden data-icon="inline-start" />
              Answer
            </Button>
          )}
          <div className="ms-auto flex items-center gap-1">
            <RememberButton note={note} target={target} />
            <Button
              type="button"
              variant="subtle"
              size="phone-icon"
              aria-label={`Edit note ${target}`}
              disabled={noteSaving}
              onClick={(e) => {
                e.stopPropagation();
                const wasPlaying = playback.isPlaying;
                if (wasPlaying) playback.pause();
                lite.openEditNote(note, wasPlaying);
              }}
            >
              <Pencil aria-hidden />
            </Button>
            <Button
              type="button"
              variant="remove"
              size="phone-icon"
              aria-label={`Delete note ${target}`}
              onClick={(e) => {
                e.stopPropagation();
                lite.removeNote(note);
              }}
            >
              <Trash2 aria-hidden />
            </Button>
          </div>
        </div>
      )}
      {asking && replying && <InlineAnswerBox note={note} onDone={() => setReplying(false)} />}
    </article>
  );
});

const DoneNoteCard = memo(function DoneNoteCard({
  note,
  num,
  editing,
  noteSaving,
}: {
  note: Note;
  num: number | null;
  editing: boolean;
  noteSaving: boolean;
}) {
  const target = noteActionTarget(num, stamp(note.t));
  return (
    <article data-note={note.id} data-tone="done" className={surfaceClass("done", { editing })}>
      <NoteCardHeader note={note} num={num} state="done" />
      <div className="mt-1 flex items-center gap-1.5">
        <div className="min-w-0 flex-1">
          <ExpandableText text={note.text} clampLines={1} onTap={() => jumpToNote(note, true)} />
          <NoteTags note={note} />
        </div>
        <div className="flex shrink-0 items-center gap-1 empty:hidden">
          <NoteThumb note={note} muted />
        </div>
      </div>
      <NoteFollowups note={note} state="done" />
      <div className="border-hairline-subtle mt-1 flex flex-wrap items-center gap-1 border-t pt-1">
        <div className="ms-auto flex items-center gap-1">
          <RememberButton note={note} target={target} />
          <Button
            type="button"
            variant="subtle"
            size="phone-icon"
            aria-label={`Edit note ${target}`}
            disabled={noteSaving}
            onClick={(e) => {
              e.stopPropagation();
              const wasPlaying = playback.isPlaying;
              if (wasPlaying) playback.pause();
              lite.openEditNote(note, wasPlaying);
            }}
          >
            <Pencil aria-hidden />
          </Button>
          <Button
            type="button"
            variant="subtle"
            size="phone-icon"
            aria-label={`Reopen note ${target}`}
            onClick={(e) => {
              e.stopPropagation();
              lite.reopenNote(note);
            }}
          >
            <RotateCcw aria-hidden />
          </Button>
          <Button
            type="button"
            variant="remove"
            size="phone-icon"
            aria-label={`Delete note ${target}`}
            onClick={(e) => {
              e.stopPropagation();
              lite.removeNote(note);
            }}
          >
            <Trash2 aria-hidden />
          </Button>
        </div>
      </div>
    </article>
  );
});

export function NoteReviewDialog({ id, close }: { id: string | null; close: () => void }) {
  const note = useLite((s) => s.notes.find((item) => item.id === id));
  const num = useLite((s) => (id ? (s.noteNumbers[id] ?? null) : null));
  const saving = useLite(liteNoteSavingOf);
  const open = note && awaitingNoteReview(note);
  return (
    <Dialog
      open={Boolean(open)}
      onOpenChange={(next) => {
        if (!next) close();
      }}
    >
      <DialogContent font="md" className="max-h-[85dvh] overflow-y-auto">
        <DialogTitle>Review fix</DialogTitle>
        {open && (
          <CheckNoteCard
            note={note}
            num={num}
            editing={false}
            noteSaving={saving}
            sideActions={false}
            onJump={close}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

type LiteRow =
  | {
      key: string;
      kind: "heading";
      label: string;
      count: number;
      tone: string;
      state: "check" | "fixing" | "open" | "done";
      asking?: boolean;
    }
  | { key: string; kind: "card"; note: Note; state: "open" | "check" | "done" }
  | { key: string; kind: "empty"; text: string }
  | { key: string; kind: "doneToggle" };

const LITE_ROW_ESTIMATE: Record<LiteRow["kind"], number> = {
  heading: 24,
  card: 128,
  empty: 56,
  doneToggle: 34,
};

const liteRowKey = (row: LiteRow) => row.key;

const LiteFilterSortMenus = memo(function LiteFilterSortMenus({
  activeFilters,
  metadata,
  videos,
  order,
  sortLabel,
}: {
  activeFilters: number;
  metadata: ComponentProps<typeof NoteFilterFields>["filter"];
  videos: ReturnType<typeof noteVideoOptions>;
  order: keyof typeof NOTE_SORT_LABELS;
  sortLabel: string;
}) {
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant={activeFilters ? "lit" : "subtle"}
              size="sm"
              aria-label={
                activeFilters ? `Filter notes (${activeFilters} active)` : "Filter notes"
              }
            />
          }
        >
          <ListFilter aria-hidden data-icon="inline-start" />
          Filter{activeFilters > 0 && ` (${activeFilters})`}
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" motion="none" font="md" className="min-w-52">
          <NoteFilterFields
            filter={metadata}
            videos={videos}
            onChange={lite.setNoteMetadataFilter}
          />
          {activeFilters > 0 && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onClick={() => lite.setNoteMetadataFilter({ order: metadata.order })}
              >
                Reset filters
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant={order === "created-asc" ? "subtle" : "lit"}
              size="sm"
              aria-label={`Sort notes: ${sortLabel}`}
              className="shrink-0"
            />
          }
        >
          <ArrowUpDown aria-hidden data-icon="inline-start" />
          {order === "created-asc" ? "Sort" : sortLabel}
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" motion="none" font="md" className="min-w-40">
          <DropdownMenuRadioGroup
            value={order}
            onValueChange={(next) =>
              lite.setNoteMetadataFilter({ ...metadata, order: next as typeof order })
            }
          >
            {Object.entries(NOTE_SORT_LABELS).map(([value, label]) => (
              <DropdownMenuRadioItem key={value} value={value} closeOnClick>
                {label}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
});

export function NoteList() {
  const notes = useLite((s) => s.notes);
  const noteNumbers = useLite((s) => s.noteNumbers);
  const flushStatus = useLite((s) => s.flushStatus);
  const noteSaving = useLite(liteNoteSavingOf);
  const statusFilter = useLite((s) => s.noteStatus);
  const metadata = useLite((s) => s.noteMetadataFilter);
  const editingId = useLite((s) =>
    s.composeState.status === "edit" ? s.composeState.compose.id : undefined,
  );
  const [doneOpen, setDoneOpen] = useState(false);

  const activeFilters = metadataFilterCount(metadata);
  const order = metadata.order ?? "created-asc";
  const sortLabel = NOTE_SORT_LABELS[order];
  const videos = useMemo(() => noteVideoOptions(notes), [notes]);
  const grouped = useMemo(() => {
    const matching = notes.filter((note) => matchesNoteMetadata(note, metadata));
    const next = filterAndGroupNotes(matching);
    const open = orderNoteGroup(next.open, order);
    const reference = open.filter((note) => notePurpose(note) === "reference");
    return {
      check: orderNoteGroup(next.check, order),
      asking: orderNoteGroup(next.asking, order),
      fixing: orderNoteGroup(next.fixing, order),
      open: open.filter((note) => notePurpose(note) !== "reference"),
      done: orderNoteGroup(next.done, order),
      reference,
      sortedAll: order === "created-asc" ? null : orderNoteGroup(matching, order),
      counts: { ...next.counts, open: open.length - reference.length },
    };
  }, [notes, metadata, order]);
  const doneLearnedCount = useMemo(
    () => grouped.done.filter((n) => Boolean(n.learned?.what)).length,
    [grouped.done],
  );

  const rows = useMemo<LiteRow[]>(() => {
    const cardRow = (note: Note): LiteRow => {
      const st = noteState(note);
      return {
        key: `card:${note.id}`,
        kind: "card",
        note,
        state: st === "done" ? "done" : st === "check" ? "check" : "open",
      };
    };

    if (statusFilter === "check") {
      return grouped.check.length
        ? grouped.check.map(cardRow)
        : [{ key: "empty:check", kind: "empty", text: "Nothing waiting to check." }];
    }
    if (statusFilter === "asking") {
      return grouped.asking.length
        ? grouped.asking.map(cardRow)
        : [{ key: "empty:asking", kind: "empty", text: "No AI questions waiting." }];
    }
    if (statusFilter === "open") {
      return grouped.open.length
        ? grouped.open.map(cardRow)
        : [{ key: "empty:open", kind: "empty", text: "Nothing left to fix." }];
    }
    if (statusFilter === "fixing") {
      return grouped.fixing.length
        ? grouped.fixing.map(cardRow)
        : [{ key: "empty:fixing", kind: "empty", text: "No fixes in progress." }];
    }
    if (statusFilter === "done") {
      return grouped.done.length
        ? grouped.done.map(cardRow)
        : [{ key: "empty:done", kind: "empty", text: "Notes you approve land here." }];
    }
    if (grouped.sortedAll) {
      return grouped.sortedAll.length
        ? grouped.sortedAll.map(cardRow)
        : [{ key: "empty:sorted", kind: "empty", text: "No notes match these filters." }];
    }

    const out: LiteRow[] = [];
    if (grouped.check.length > 0) {
      out.push({
        key: "head:check",
        kind: "heading",
        label: "To check",
        count: grouped.check.length,
        tone: "text-warn-text",
        state: "check",
      });
      for (const n of grouped.check) out.push(cardRow(n));
    }
    if (grouped.asking.length > 0) {
      out.push({
        key: "head:asking",
        kind: "heading",
        label: "AI asks",
        count: grouped.asking.length,
        tone: "text-ai-text",
        state: "check",
        asking: true,
      });
      for (const n of grouped.asking) out.push(cardRow(n));
    }
    if (grouped.fixing.length > 0) {
      out.push({
        key: "head:fixing",
        kind: "heading",
        label: "Fixing",
        count: grouped.fixing.length,
        tone: "text-note-fixing",
        state: "fixing",
      });
      for (const n of grouped.fixing) out.push(cardRow(n));
    }
    if (grouped.reference.length > 0) {
      out.push({
        key: "head:ref",
        kind: "heading",
        label: "Reference focus",
        count: grouped.reference.length,
        tone: "text-ai-text",
        state: "open",
      });
      for (const n of grouped.reference) out.push(cardRow(n));
    }
    if (grouped.open.length > 0) {
      out.push({
        key: "head:open",
        kind: "heading",
        label: "To fix",
        count: grouped.open.length,
        tone: "text-primary-text",
        state: "open",
      });
      for (const n of grouped.open) out.push(cardRow(n));
    } else if (
      grouped.check.length === 0 &&
      grouped.fixing.length === 0 &&
      grouped.reference.length === 0 &&
      grouped.asking.length === 0
    ) {
      out.push({
        key: "empty:all",
        kind: "empty",
        text:
          activeFilters && !grouped.done.length
            ? "No notes match these filters."
            : grouped.done.length
              ? "Nothing left to fix"
              : "No notes yet. Tap the video or Note to add one",
      });
    }

    if (notes.length > 0) {
      out.push({ key: "doneToggle", kind: "doneToggle" });
      if (doneOpen) {
        if (grouped.done.length > 0) {
          for (const n of grouped.done) out.push(cardRow(n));
        } else {
          out.push({ key: "empty:doneFold", kind: "empty", text: "Notes you approve land here." });
        }
      }
    }
    return out;
  }, [statusFilter, grouped, activeFilters, notes.length, doneOpen]);

  const estimateRowSize = useCallback(
    (index: number) => {
      const r = rows[index];
      if (!r) return 180;
      if (r.kind === "card") {
        const n = r.note;
        const hasFollowup = Boolean(n.fixes?.length);
        const hasTags = Boolean(
          n.pin || n.marks?.length || n.range || n.compareVideo || n.refs?.length,
        );
        const tagH = hasTags ? 48 : 0;
        if (r.state === "check") {
          const hasReview = Boolean(n.fixes?.at(-1)?.at && !n.fixes?.at(-1)?.ask);
          return (hasReview ? 308 : 210) + tagH;
        }
        if (r.state === "done") return (hasFollowup || n.learned?.what ? 216 : 192) + (hasTags ? 22 : 0);
        return (hasFollowup ? 196 : 160) + (hasTags ? 22 : 0);
      }
      return LITE_ROW_ESTIMATE[r.kind];
    },
    [rows],
  );

  const renderRow = useCallback(
    (row: LiteRow) => {
      if (row.kind === "heading") {
        return (
          <GroupHeading
            label={row.label}
            count={row.count}
            tone={row.tone}
            state={row.state}
            asking={row.asking}
          />
        );
      }
      if (row.kind === "empty") {
        return <EmptyState>{row.text}</EmptyState>;
      }
      if (row.kind === "doneToggle") {
        return (
          <div className="pt-0.5">
            <button
              type="button"
              aria-expanded={doneOpen}
              onClick={() => setDoneOpen((v) => !v)}
              className="text-label hover:text-foreground focus-visible:ring-ring border-hairline-subtle bg-surface-subtle hover:bg-hairline flex min-h-7.5 w-full cursor-pointer items-center gap-1.5 rounded-md border px-2 text-xs leading-tight font-semibold transition-colors outline-none focus-visible:ring-2"
            >
              <ChevronRight
                aria-hidden
                className={cn(
                  "size-3.5 transition-transform duration-150",
                  doneOpen && "rotate-90",
                )}
              />
              <StatusGlyph state="done" />
              <span>Done</span>
              <span className="text-muted-foreground text-tag font-mono font-medium tabular-nums">
                {grouped.done.length}
              </span>
              {!doneOpen && doneLearnedCount > 0 && (
                <span className="text-ok-text text-xs font-medium">
                  · {doneLearnedCount} learned
                </span>
              )}
            </button>
          </div>
        );
      }
      const { note, state } = row;
      const num = noteNumbers[note.id] ?? null;
      const editing = note.id === editingId;
      if (state === "done") {
        return (
          <DoneNoteCard note={note} num={num} editing={editing} noteSaving={noteSaving} />
        );
      }
      if (state === "check") {
        return (
          <CheckNoteCard note={note} num={num} editing={editing} noteSaving={noteSaving} />
        );
      }
      return <OpenNoteCard note={note} num={num} editing={editing} noteSaving={noteSaving} />;
    },
    [doneOpen, grouped.done.length, doneLearnedCount, noteNumbers, editingId, noteSaving],
  );

  const saveText =
    flushStatus === "flushing"
      ? "Saving…"
      : flushStatus === "backoff"
        ? "Not sent. Retrying…"
        : notes.length
          ? "Saved"
          : "";

  return (
    <section
      aria-label="Notes"
      className="font-md relative flex min-h-0 w-full flex-1 flex-col overflow-hidden"
    >
      <div className="flex flex-none flex-col">
        <div className="flex flex-none items-center gap-1.5 px-2.5 pt-1 pb-0.5">
          <h2 className="flex min-h-5 shrink-0 items-center px-0.5 text-sm leading-tight font-semibold tracking-tight whitespace-nowrap tabular-nums">
            <span>Notes</span>
            {notes.length > 0 && (
              <span className="text-label ms-1 font-mono text-xs font-medium tabular-nums">
                ({notes.length})
              </span>
            )}
          </h2>
          {notes.length > 0 && (
            <LiteFilterSortMenus
              activeFilters={activeFilters}
              metadata={metadata}
              videos={videos}
              order={order}
              sortLabel={sortLabel}
            />
          )}
          {saveText && (
            <span
              role="status"
              className={cn(
                "text-ui ms-auto text-end leading-snug tabular-nums",
                flushStatus === "backoff"
                  ? "text-warn-text font-semibold"
                  : flushStatus === "flushing"
                    ? "text-label font-medium"
                    : "text-ok-text font-medium",
              )}
            >
              {saveText}
            </span>
          )}
        </div>

        {notes.length > 0 && (
          <div
            role="tablist"
            aria-label="Filter notes by status"
            className="flex flex-none flex-wrap items-center gap-0.5 px-2.5 pb-1"
          >
            {STATUS_TABS.map((tab) => {
              const count = grouped.counts[tab.id];
              const active = statusFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  data-status-filter={tab.id}
                  onClick={() => lite.setNoteStatus(tab.id)}
                  className={cn(
                    "focus-visible:ring-ring inline-flex h-6 shrink-0 cursor-pointer items-center gap-0.5 rounded-md px-1.5 text-xs font-medium whitespace-nowrap outline-none focus-visible:ring-2",
                    active
                      ? tab.id === "check"
                        ? "bg-warn/16 text-warn-text ring-warn/45 font-semibold ring-1"
                        : tab.id === "asking"
                          ? "bg-ai/16 text-ai-text ring-ai/45 font-semibold ring-1"
                          : tab.id === "fixing"
                            ? "bg-note-fixing/16 text-note-fixing ring-note-fixing/45 font-semibold ring-1"
                            : tab.id === "open"
                              ? "bg-primary/16 text-primary-text ring-primary/45 font-semibold ring-1"
                              : tab.id === "done"
                                ? "bg-ok/16 text-ok-text ring-ok/45 font-semibold ring-1"
                                : "bg-secondary text-foreground ring-hairline-strong font-semibold ring-1"
                      : "text-label hover:bg-surface-subtle hover:text-foreground",
                  )}
                >
                  <span>{tab.label}</span>
                  <span className="text-tag font-mono tabular-nums opacity-85">{count}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      <div className="border-hairline-subtle flex min-h-0 w-full flex-1 flex-col border-t pt-1">
        <LiteCardMetaProvider>
          <VirtualList
            items={rows}
            getKey={liteRowKey}
            estimateSize={estimateRowSize}
            renderItem={renderRow}
            gap={6}
            overscan={1}
            resetKey={order}
            className="px-2.5 pb-2"
          />
        </LiteCardMetaProvider>
      </div>
    </section>
  );
}
