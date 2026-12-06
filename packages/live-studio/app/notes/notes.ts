import { EDIT, fromSource, toSource } from "film/edit";

import { showUndo, toast } from "@/components/ui/toast";

import { filmNoteTime } from "../../src/compare-video-meta.ts";
import { remapOutputTime } from "../../src/layer-timing.mjs";
import type { NoteFeedback } from "../../src/note-feedback";
import {
  identifyNoteOperation as identifyOp,
  NOTE_OPERATION_HEADER,
} from "../../src/note-operation.ts";
import type { NoteReviewInput } from "../../src/note-review";
import { applyChange, type NoteChange, noteState, WORD_NEAR } from "../../src/note-state.mjs";
import { timingClock } from "../../src/timing-state.mjs";
import { frameAt, visibleOutputAt } from "../../src/timing.mjs";
import { activityNotice, lightNotes } from "../activity/activity";
import { playActivityChime } from "../activity/chime";
import { camLine } from "../camera/camline";
import { PHONE } from "../core/device";
import { onDocMutated } from "../core/doc";
import { engine, type FreeView } from "../core/engine";
import { shotEnd, shotIndex } from "../core/film";
import { DURATION, SHOTS_OUT as SHOTS } from "../core/filmMeta";
import { getFile, postJson } from "../core/net";
import { matchesWords, words } from "../core/search";
import { S } from "../core/state";
import { stored } from "../core/storage";
import { get, invalidatePictures, say, set, studio, ui } from "../core/store";
import { FPS, stamp } from "../core/time";
import { captionAt } from "../picture/captions";
import {
  activeCompareNoteSource,
  activeCompareVideo,
  checkCompareFeedbackRange,
  compareLayoutForSize,
  compareSelectionRevision,
  compareVideoDimensions,
  loadCompareVideos,
  seekRecordedCompareTime,
  setCompareVideoMode,
  withCompareVideoSession,
} from "../picture/compare-video";
import {
  compareHitForPoint,
  composeMatchesStageSpace,
  noteMatchesStageSpace,
} from "../picture/compare-video-model";
import { readLiveFreeView } from "../picture/freecam";
import { seek, setPlaying } from "../playback/transport";
import { inOutAt } from "../timeline/inout";
import { wordNear } from "../timeline/timeline";
import {
  composeExitReason,
  composeExitSnapshot,
  type ComposeOrigin,
  composeOrigin,
  isStageAnchoredCompose,
  originOf,
  pointOrigin,
  recordComposeExit,
  setComposeOrigin,
} from "./compose-motion";
import { feedbackForSave, feedbackText, hasFeedback, restoreFeedback } from "./feedback";
import {
  clearInk,
  drawInk,
  inkHooks,
  inkMarks,
  inkSpan,
  inkTimes,
  inkWords,
  markHits,
  restoreInk,
  setInk,
} from "./ink";
import { signalNoteAction } from "./note-action-motion";
import { noteFreeView, noteNumberMap, noteSecond, resolveNoteMedia } from "./note-card-meta";
import {
  awaitingNoteReview,
  matchesNoteMetadata,
  matchesOverlayStatus,
  noteMatchesOverlayVideo,
  type NoteMetadataFilter,
  notePurpose,
  noteTimelineColor,
} from "./note-filter";
import { matchesNoteFilters, sortPlacedNotes } from "./note-views-model";
import { momentStrip, pinCrop, snapshot } from "./pictures";
import {
  type ActiveFrameNote,
  type ActivePinNote,
  activeStageNotes,
  resolvePinLayout,
  StageReviewClock,
} from "./pinfade";
import { refHooks, restoreRefs, setRefs } from "./refs";
import { stepReviewPickId } from "./review-nav";
import {
  type Compose,
  type ComposeCreate,
  isComposeDirty,
  type Mark,
  normalizeStoredCompose,
  type Note,
  noteComposeOf,
  noteDraftOf,
  noteFeedbackOf,
  noteRefsOf,
  noteSavingOf,
  type Pin,
  type RefPic,
  type ReviewTab,
  type StageAnchor,
} from "./slice";
import { createNoteReviewDot, setStageNoteLabel } from "./stage-review";

const noteShots = () =>
  SHOTS.map((s, i) => ({ t: frameAt(timingClock, s.t), name: S.comments[i] }));

export const noteAt = (n: Note) => noteSecond(n, fromSource, timingClock, noteShots());
const whereText = (n: Note) => {
  const shotTag = n.shot == null ? "" : ` | shot ${n.shot} (${n.shotName ?? ""})`;
  const videoTag = n.compareVideo?.path ? ` | ${n.compareVideo.path.split("/").pop()}` : "";
  return `${stamp(n.t)}${shotTag}${videoTag}${n.pin ? ` | ${n.pin.what}` : ""}${(n.marks as Mark[] | undefined)?.length ? ` | drawn: ${inkWords(n.marks as Mark[])}` : ""}`;
};
const lastFixAt = (n: Note) => n.fixes?.at(-1)?.at ?? n.at;

export interface Placed {
  n: Note;
  t: number;
  span: [number, number] | null;
  words: string;
  searchWords: string[];
}
interface Index {
  notes: Note[];
  rev: number;
  open: Placed[];
  fixing: Placed[];
  check: Placed[];
  done: Placed[];
  marks: { t: number; to?: number; done: boolean; check: boolean; asking: boolean }[];
}
let index: Index | null = null;
const indexed = () => {
  const notes = get().notes;
  if (index?.notes === notes && index.rev === S.timesRev) return index;
  const shots = noteShots();
  const all = notes.map((n): Placed => {
    const t = noteSecond(n, fromSource, timingClock, shots),
      marks = n.marks as Mark[] | undefined,
      num = noteNum(n.id),
      fixesText = n.fixes?.map((f) => f.what).join(" ") ?? "",
      asksText = n.asks?.map((a) => a.text).join(" ") ?? "";
    const searchText = `${num != null ? `#${num} ` : ""}${n.text} ${n.pin?.what ?? ""} ${n.compareVideo?.path ?? ""} shot ${n.shot} ${n.shotName ?? ""} ${stamp(t)} ${fixesText} ${asksText} ${n.learned?.what ?? ""}`;
    return {
      n,
      t,
      span: marks?.length ? inkSpan(marks) : null,
      words: searchText,
      searchWords: words(searchText),
    };
  });
  const open = all.filter((p) => noteState(p.n) === "open").sort((a, b) => a.t - b.t);
  const fixing = all.filter((p) => noteState(p.n) === "fixing").sort((a, b) => a.t - b.t);
  const check = all.filter((p) => noteState(p.n) === "check").sort((a, b) => a.t - b.t);
  const done = all
    .filter((p) => noteState(p.n) === "done")
    .sort((a, b) => (lastFixAt(a.n) < lastFixAt(b.n) ? 1 : -1));
  const marks = all
    .toSorted((a, b) => a.t - b.t)
    .map(({ n, t, span }) => {
      const s = noteState(n);
      return {
        t,
        to: span && span[1] - span[0] > 1 / FPS ? t + span[1] - span[0] : undefined,
        done: s === "done",
        check: s === "check",
        asking: s === "check" && Boolean(n.fixes?.at(-1)?.ask),
      };
    });
  return (index = {
    notes,
    rev: S.timesRev,
    open,
    fixing,
    check,
    done,
    marks,
  });
};
const pendingNotes = (ix: Index) => [...ix.open, ...ix.fixing].sort((a, b) => a.t - b.t);
export const openNotes = () => pendingNotes(indexed()).map((p) => p.n);
export const noteMarks = () => indexed().marks;
export const drawnNotes = () => overlayNotes().drawn;
export const nextNoteTime = (t: number, d: -1 | 1) => {
  const ts = pendingNotes(indexed()).map((p) => p.t);
  return d > 0 ? ts.find((x) => x > t + 0.02) : ts.findLast((x) => x < t - 0.02);
};

let shown: {
  ix: Index;
  key: string;
  metadata: NoteMetadataFilter;
  open: Placed[];
  fixing: Placed[];
  byTime: Placed[];
  check: Placed[];
  done: Placed[];
} | null = null;
export const shownNotes = () => {
  const ix = indexed(),
    {
      noteSearch: q,
      noteScope: scope,
      noteShot: shot,
      noteFacets: facets,
      noteSort: sort,
      noteMetadataFilter: metadata,
    } = get(),
    here = scope === "shot" ? shotIndex(S.t) : -1;
  const key = `${q}\n${scope}\n${shot ?? ""}\n${facets.join(",")}\n${sort}\n${here}`;
  if (shown?.ix === ix && shown.key === key && shown.metadata === metadata) return shown;
  const idMatch = /^#(\d+)$/.exec(q.trim()),
    targetNum = idMatch ? Number(idMatch[1]) : null,
    want = targetNum !== null ? null : words(q),
    filterOpts = {
      scope,
      currentShot: here,
      shot,
      facets,
      shotOf: (p: Placed) => shotIndex(p.t),
    },
    keep = (state: ReturnType<typeof noteState>) => (p: Placed) =>
      matchesNoteFilters({ ...p, state }, filterOpts) &&
      matchesNoteMetadata(p.n, metadata) &&
      (targetNum !== null ? noteNum(p.n.id) === targetNum : matchesWords(p.searchWords, want!));
  const openFiltered = ix.open.filter(keep("open"));
  const fixingFiltered = ix.fixing.filter(keep("fixing"));
  const byTime = [...openFiltered, ...fixingFiltered].sort((a, b) => a.t - b.t);
  const checkFiltered = ix.check.filter(keep("check"));
  const doneFiltered = ix.done.filter(keep("done"));
  const open = sortPlacedNotes(openFiltered, sort);
  const fixing = sortPlacedNotes(fixingFiltered, sort);
  const check = sort === "film" ? checkFiltered : sortPlacedNotes(checkFiltered, sort);
  const done = sort === "film" ? doneFiltered : sortPlacedNotes(doneFiltered, sort);
  return (shown = {
    ix,
    key,
    metadata,
    open,
    fixing,
    byTime,
    check,
    done,
  });
};

export const clearNoteFilters = () =>
  set({
    noteSearch: "",
    noteStatus: "all",
    noteScope: "all",
    noteShot: null,
    noteFacets: [],
    noteMetadataFilter: {},
  });

let overlays:
  | {
      filtered: ReturnType<typeof shownNotes>;
      status: ReturnType<typeof get>["noteStatus"];
      path: string | undefined;
      staged: Placed[];
      drawn: Placed[];
      marks: {
        id: string;
        t: number;
        to?: number;
        done: boolean;
        check: boolean;
        asking: boolean;
        color?: string;
      }[];
    }
  | undefined;
const overlayNotes = () => {
  const filtered = shownNotes();
  const { noteStatus: status } = get();
  const path = get().compareVideoMode ? activeCompareNoteSource()?.path : undefined;
  if (overlays?.filtered === filtered && overlays.status === status && overlays.path === path)
    return overlays;
  const placed = [...filtered.byTime, ...filtered.check, ...filtered.done].filter(
    ({ n }) => matchesOverlayStatus(n, status) && noteMatchesOverlayVideo(n, path),
  );
  const byTime = path ? notesAtCompareSourceTime(placed, path) : placed.sort((a, b) => a.t - b.t);
  return (overlays = {
    filtered,
    status,
    path,
    staged: byTime.filter(
      ({ n }) => noteState(n) !== "done" && (noteState(n) !== "check" || awaitingNoteReview(n)),
    ),
    drawn: byTime.filter(
      ({ n, span }) => (noteState(n) === "open" || noteState(n) === "fixing") && span && !n.freeCam,
    ),
    marks: byTime.map(({ n, t, span }) => ({
      id: n.id,
      t,
      to: span && span[1] - span[0] > 1 / FPS ? t + span[1] - span[0] : undefined,
      done: noteState(n) === "done",
      check: noteState(n) === "check",
      asking: Boolean(n.fixes?.at(-1)?.ask),
      color: noteTimelineColor(n, filtered.metadata.topics),
    })),
  });
};

export const visibleNoteMarks = () => overlayNotes().marks;

let searchDirtyTimer = 0;
const markNoteFilterDirty = () => {
  S.overlayDirty = true;
  S.timelineDirty = true;
  S.tracksDirty = true;
};

studio.subscribe((next, previous) => {
  const nonSearchChanged =
    next.noteMetadataFilter !== previous.noteMetadataFilter ||
    next.noteStatus !== previous.noteStatus ||
    next.noteScope !== previous.noteScope ||
    next.noteShot !== previous.noteShot ||
    next.noteFacets !== previous.noteFacets;
  if (nonSearchChanged) {
    clearTimeout(searchDirtyTimer);
    searchDirtyTimer = 0;
    markNoteFilterDirty();
  } else if (next.noteSearch !== previous.noteSearch) {
    clearTimeout(searchDirtyTimer);
    if (!next.noteSearch) {
      searchDirtyTimer = 0;
      markNoteFilterDirty();
    } else {
      searchDirtyTimer = window.setTimeout(() => {
        searchDirtyTimer = 0;
        markNoteFilterDirty();
      }, 120);
    }
  }
});

const spread = <T>(xs: T[], n: number) =>
  xs.length <= n
    ? xs
    : Array.from({ length: n }, (_, i) => xs[Math.round((i * (xs.length - 1)) / (n - 1))]);
const noteContext = (c: ComposeCreate) => {
  const { voiceOut } = S,
    audio = S.el.audio;
  const playback = {
    playing: !!c.wasPlaying,
    rate: audio.playbackRate,
    muted: audio.muted || undefined,
    volume: audio.volume !== 1 ? audio.volume : undefined,
    view: {
      phone: PHONE,
      ...(c.compareVideo
        ? (() => {
            const dims = compareVideoDimensions(c.compareVideo.path);
            return dims ? { canvas: dims } : {};
          })()
        : { canvas: [S.el.canvas.width, S.el.canvas.height] as [number, number] }),
      screen: [innerWidth, innerHeight],
    },
  };
  if (c.shot === null) return playback;
  const near = (from: number, to: number, within: number) =>
    c.t >= from - within && c.t <= to + within;
  const here = voiceOut.findIndex((l) => c.t >= l.s && c.t <= l.e + 0.35);
  const after = voiceOut.findIndex((l) => l.s > c.t);
  const before =
    here >= 0 ? here - 1 : after > 0 ? after - 1 : after < 0 ? voiceOut.length - 1 : -1;
  const next = here >= 0 ? here + 1 : after;
  const all = voiceOut.flatMap((l) => l.words);
  const close = wordNear(c.t),
    word = close.gap <= WORD_NEAR ? close.word : null,
    wi = word ? all.indexOf(word) : -1;
  const beats = Object.entries(EDIT.beats)
    .map(([id, b]) => ({
      id,
      title: b.title,
      kind: b.kind,
      at: +fromSource(b.at).toFixed(3),
      dur: b.dur,
      sounds: b.sounds,
    }))
    .filter((b) => near(b.at, b.at + (b.dur ?? 0), 1.5));
  return {
    ...playback,
    shot: {
      from: +SHOTS[c.shot].t.toFixed(3),
      to: +shotEnd(c.shot).toFixed(3),
      into: +(c.t - SHOTS[c.shot].t).toFixed(3),
    },
    voice: {
      word: word?.w,
      wordAt: word ? +word.s.toFixed(3) : undefined,
      around:
        wi >= 0
          ? all
              .slice(Math.max(0, wi - 4), wi + 5)
              .map((w) => w.w)
              .join(" ")
          : undefined,
      line: voiceOut[here]?.text,
      before: voiceOut[before]?.text,
      next: voiceOut[next]?.text,
      silence: here < 0 || undefined,
    },
    beats,
  };
};

interface Outgoing {
  note: Note;
  img?: string | null;
  crop?: string | null;
  strip?: string | null;
  frames?: { t: number; img: string }[];
  refs?: string[];
  rejectedStatus?: number;
}
type Op = (NoteChange | { remove: true } | { restore: true; text?: string }) & {
  rejectedStatus?: number;
  operationId?: string;
};
let heldNotes: Outgoing[] | null = null,
  heldOps: Record<string, Op[]> | null = null,
  cachedNotes: Outgoing[] | null = null,
  cachedOps: Record<string, Op[]> | null = null;
const readQueue = <T>(key: string, empty: T): T => {
  try {
    return JSON.parse(stored.get(key) ?? "null") ?? empty;
  } catch {
    return empty;
  }
};
const cloneOps = (all: Record<string, Op[]>): Record<string, Op[]> =>
  Object.fromEntries(Object.entries(all).map(([id, list]) => [id, list.slice()]));
const invalidateQueueCache = () => {
  cachedNotes = null;
  cachedOps = null;
};
if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener("storage", (event) => {
    if (event.key === null || event.key === "unsentNotes") cachedNotes = null;
    if (event.key === null || event.key === "unsentEdits") cachedOps = null;
  });
}
const unsent = (): Outgoing[] => {
  if (heldNotes) return heldNotes;
  return (cachedNotes ??= readQueue("unsentNotes", []));
};
export const noteMedia = (n: Note) => resolveNoteMedia(n, unsent());
const keepUnsent = (list: Outgoing[]) => {
  for (const slim of [
    (x: Outgoing) => x,
    (x: Outgoing) => ({ note: x.note, refs: x.refs, img: x.img, frames: x.frames }),
    (x: Outgoing) => ({ note: x.note, refs: x.refs, img: x.img }),
    (x: Outgoing) => ({ note: x.note, refs: x.refs }),
    (x: Outgoing) => ({ note: x.note }),
  ]) {
    const payload = list.map((x) => ({
      ...slim(x),
      ...(x.rejectedStatus !== undefined ? { rejectedStatus: x.rejectedStatus } : {}),
    }));
    if (stored.set("unsentNotes", JSON.stringify(payload))) {
      heldNotes = null;
      cachedNotes = payload;
      return;
    }
  }
  heldNotes = list;
  cachedNotes = null;
};
const unsentOps = (): Record<string, Op[]> => {
  if (heldOps) return cloneOps(heldOps);
  cachedOps ??= Object.fromEntries(
    Object.entries(readQueue<Record<string, Op | Op[]>>("unsentEdits", {})).map(([id, o]) => [
      id,
      Array.isArray(o) ? o : [o],
    ]),
  );
  return cloneOps(cachedOps);
};
const keepOps = (all: Record<string, Op[]>) => {
  const snapshot = cloneOps(all);
  if (stored.set("unsentEdits", JSON.stringify(snapshot))) {
    heldOps = null;
    cachedOps = snapshot;
  } else {
    heldOps = snapshot;
    cachedOps = null;
  }
};
const isTextEdit = (op: Op | undefined): op is { text: string; rejectedStatus?: number } =>
  !!op && "text" in op && !("restore" in op);
const replacesRejected = (earlier: Op, later: Op) =>
  (isTextEdit(earlier) && isTextEdit(later)) || ("again" in earlier && "again" in later);
const queueOp = (id: string, change: Op) => {
  const op = identifyOp(change);
  const all = unsentOps();
  const queued = all[id] ?? [];
  const head = queued[0];
  const list = head?.rejectedStatus && replacesRejected(head, op) ? queued.slice(1) : queued;
  const combine =
    isTextEdit(list.at(-1)) && isTextEdit(op) && !list.some((entry) => "restore" in entry);
  keepOps({
    ...all,
    [id]: combine ? [...list.slice(0, -1), op] : [...list, op],
  });
};
const settleOp = (id: string, op: Op, rejectedStatus?: number) => {
  const now = unsentOps(),
    queued = now[id] ?? [];
  const at = queued.findIndex((entry) => entry.operationId === op.operationId);
  if (at < 0) return;
  const tail = queued.slice(at + 1);
  const superseded = tail.some((later) => replacesRejected(op, later));
  const rest = [
    ...queued.slice(0, at),
    ...(rejectedStatus && !superseded ? [{ ...op, rejectedStatus }] : []),
    ...tail,
  ];
  if (rest.length) now[id] = rest;
  else delete now[id];
  keepOps(now);
};

type NotesFlushState =
  | { status: "idle" }
  | { status: "rejected" }
  | { status: "debouncing"; timer: ReturnType<typeof setTimeout> }
  | { status: "flushing" }
  | { status: "backoff"; timer: ReturnType<typeof setTimeout>; wake: () => void };

let flushState: NotesFlushState = { status: "idle" };
let acknowledgedNotes = 0;
let sendingEdit: { id: string; op: Op; replay?: Op | null } | null = null;
const savedForFlush = (state: NotesFlushState) => {
  switch (state.status) {
    case "idle":
      return null;
    case "rejected":
      return "pending";
    case "backoff":
      return "fail";
    default:
      return "busy";
  }
};
const setFlushState = (next: NotesFlushState) => {
  flushState = next;
  set({ saved: savedForFlush(next) });
};
const waitBackoff = (ms: number) =>
  new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    const timer = setTimeout(finish, ms);
    setFlushState({
      status: "backoff",
      timer,
      wake: () => {
        clearTimeout(timer);
        finish();
      },
    });
  });

const isNoteRejection = (status: number) => [400, 404, 410, 413, 422].includes(status);

const sendQueuedEdit = async (id: string, queued: Op) => {
  const op = identifyOp(queued);
  if (!queued.operationId) {
    const all = unsentOps();
    all[id][0] = op;
    keepOps(all);
  }
  const attempt: NonNullable<typeof sendingEdit> = { id, op };
  sendingEdit = attempt;
  let replay: Op | null = op;
  try {
    const { operationId, rejectedStatus: _, ...change } = op;
    const r = await postJson(`/api/notes/${id}`, change, {
      [NOTE_OPERATION_HEADER]: JSON.stringify(operationId),
    });
    if (r.status === 409) {
      replay = null;
      settleOp(id, op);
      const words =
        "again" in op
          ? op.again
          : "text" in op
            ? op.text
            : "review" in op
              ? op.review.text
              : undefined;
      if (words) {
        toast.add({
          title: "Note update wasn’t sent. Copy your text before closing.",
          description: words,
          type: "error",
          timeout: 0,
        });
      } else {
        say(
          "The note changed before this update was sent. Check the latest version and try again.",
          6000,
        );
      }
      await loadNotes();
    } else if (isNoteRejection(r.status)) {
      replay = { ...op, rejectedStatus: r.status };
      settleOp(id, op, r.status);
    } else {
      if (!r.ok) throw new Error(String(r.status));
      replay = null;
      acknowledgedNotes++;
      settleOp(id, op);
    }
  } finally {
    attempt.replay = replay;
    sendingEdit = null;
  }
};

export const flushNotes = async () => {
  if (flushState.status === "flushing") return;
  invalidateQueueCache();
  if (flushState.status === "backoff") {
    flushState.wake();
    return;
  }
  if (flushState.status === "debouncing") {
    clearTimeout(flushState.timer);
  }
  for (;;) {
    const list = unsent(),
      ops = Object.entries(unsentOps());
    const item = list.find((x) => !x.rejectedStatus);
    const pending = item
      ? undefined
      : ops.find(([id, [op]]) => op && !op.rejectedStatus && !list.some((x) => x.note.id === id));
    if (!item && !pending) {
      setFlushState({ status: list.length || ops.length ? "rejected" : "idle" });
      return;
    }
    setFlushState({ status: "flushing" });
    try {
      if (item) {
        const r = await postJson("/api/notes", item);
        if (isNoteRejection(r.status)) {
          const text = unsentOps()[item.note.id]?.findLast(isTextEdit)?.text;
          keepUnsent(
            unsent().map((x) =>
              x.note.id === item.note.id && !x.rejectedStatus
                ? text !== undefined && text !== item.note.text
                  ? { ...x, note: { ...x.note, text } }
                  : { ...x, rejectedStatus: r.status }
                : x,
            ),
          );
          continue;
        }
        if (!r.ok) throw new Error(String(r.status));
        acknowledgedNotes++;
        keepUnsent(unsent().filter((x) => x.note.id !== item.note.id));
        if (item.img || item.crop || item.refs?.length) {
          set({
            notes: get().notes.map((x) =>
              x.id === item.note.id
                ? {
                    ...x,
                    ...(item.img ? { img: `notes/img/${x.id}.jpg` } : {}),
                    ...(item.crop ? { crop: `notes/img/${x.id}_crop.jpg` } : {}),
                    ...(item.refs?.length
                      ? { refs: item.refs.map((_, i) => `notes/img/${x.id}_r${i}.jpg`) }
                      : {}),
                  }
                : x,
            ),
          });
        }
      } else if (pending) {
        const [id, [op]] = pending;
        await sendQueuedEdit(id, op);
      }
    } catch {
      await waitBackoff(3000);
    }
  }
};

const changed = (notes: Note[]) => {
  set({ notes });
  S.overlayDirty = true;
  S.timelineDirty = true;
  S.tracksDirty = true;
};
const applied = (n: Note, op: NoteChange) => {
  const x = structuredClone(n),
    r = applyChange(x, op);
  return r.ok ? x : r.why;
};
let noteNumById: Record<string, number> = {};
export const noteNum = (id: string): number | null => noteNumById[id] ?? null;

const announceNoteChanges = (previous: Note[], notes: Note[]) => {
  const byId = new Map(previous.map((n) => [n.id, n]));
  const updates = notes.flatMap((note) => {
    const before = byId.get(note.id);
    if (!before) return [];
    const state = noteState(note),
      was = noteState(before);
    if (state === "done" && was !== "done")
      return [{ note, status: note.approved ? "approved" : "marked done" }];
    if (state !== "check") return [];
    const reply = note.fixes?.at(-1),
      prior = before.fixes?.at(-1);
    if (
      was === state &&
      note.fixes?.length === before.fixes?.length &&
      reply?.at === prior?.at &&
      reply?.what === prior?.what &&
      reply?.ask === prior?.ask
    )
      return [];
    return [{ note, status: reply?.ask ? "has a question" : "ready to check" }];
  });
  if (!updates.length) return;
  for (const { note } of updates) {
    signalNoteAction(note.id, noteState(note) === "done" ? "done" : "reply");
  }
  lightNotes(updates.map(({ note }) => note.id));
  if (!get().noteNotify) return;
  const notices = activityNotice();
  playActivityChime();
  if (updates.length > 1) {
    const id = notices.add({
      title: `${updates.length} notes updated`,
      type: "info",
      timeout: 8000,
      actionProps: {
        children: "Open Notes",
        onClick: () => {
          notices.close(id);
          setReview(false);
          set({ lib: "notes", side: "notes" });
        },
      },
    });
    return;
  }
  const [{ note, status }] = updates;
  const number = noteNum(note.id);
  const id = notices.add({
    title: `Note${number === null ? "" : ` #${number}`} ${status}`,
    description: note.text.trim().replace(/\s+/g, " ").slice(0, 120),
    type: noteState(note) === "done" ? "success" : "info",
    timeout: 8000,
    actionProps: {
      children: PHONE ? "View note" : "Jump to frame",
      onClick: () => {
        notices.close(id);
        const current = get().notes.find((n) => n.id === note.id);
        if (!current) return;
        const preview = S.el?.view;
        if (PHONE || get().review || (preview && !preview.getClientRects().length))
          reviewNote(current);
        else goToNote(current);
      },
    },
  });
};

let notesRequest = 0,
  appliedNotesRequest = 0;
export const loadNotes = async ({ notify = false } = {}): Promise<void> => {
  const request = ++notesRequest;
  const acknowledgedAtStart = acknowledgedNotes;
  const res = await getFile("/api/notes");
  if (!res.ok) throw new Error(`Couldn't load notes (HTTP ${res.status})`);
  const numHeader = res.headers.get("x-note-numbers");
  const have: Note[] = await res.json();
  if (request < appliedNotesRequest) return;
  if (acknowledgedAtStart !== acknowledgedNotes) {
    if (request === notesRequest) return loadNotes({ notify });
    return;
  }
  appliedNotesRequest = request;
  noteNumById = noteNumberMap(have, numHeader);
  invalidateQueueCache();
  const ops = unsentOps(),
    mine = get().notes;
  const pendingOps = (n: Note) =>
    (ops[n.id] ?? []).filter(
      (op) => !op.operationId || !n._appliedOperations?.includes(op.operationId),
    );
  const gone = (n: Note) => {
    const l = pendingOps(n);
    return l.findLastIndex((o) => "remove" in o) > l.findLastIndex((o) => "restore" in o);
  };
  const byId = new Map(have.map((note) => [note.id, note]));
  for (const { note } of unsent()) if (!byId.has(note.id)) byId.set(note.id, note);
  for (const note of mine)
    if (!byId.has(note.id) && ops[note.id]?.some((op) => "restore" in op)) byId.set(note.id, note);
  const notes = [...byId.values()]
    .filter((n) => !gone(n))
    .map((n) =>
      pendingOps(n).reduce<Note>((x, o) => {
        if ("remove" in o || "restore" in o) return x;
        const { rejectedStatus: _, operationId: _id, ...change } = o;
        const y = applied(x, change);
        return typeof y === "string" ? x : y;
      }, n),
    );
  changed(notes);
  if (notify) announceNoteChanges(mine, notes);
  if (flushState.status !== "idle") set({ saved: savedForFlush(flushState) });
};

export const changeNote = (id: string, op: NoteChange, said?: string) => {
  const was = get().notes.find((x) => x.id === id);
  if (!was) return false;
  const n = applied(was, op);
  if (typeof n === "string") {
    say(n);
    return false;
  }
  const motionKind =
    "review" in op
      ? noteState(n) === "done"
        ? "approve"
        : "reply"
      : "approve" in op
        ? "approve"
        : "done" in op
          ? op.done
            ? "done"
            : "reopen"
          : "again" in op
            ? "reply"
            : null;
  if (motionKind) signalNoteAction(id, motionKind);
  changed(get().notes.map((x) => (x.id === id ? n : x)));
  queueOp(id, op);
  flushNotes();
  if (said) say(said);
  return true;
};

const editNote = (id: string, words: string) => {
  const was = get().notes.find((x) => x.id === id);
  if (!was || !words || words === was.text) return;
  const n = applied(was, { text: words });
  if (typeof n === "string") return;
  if (noteState(was) !== noteState(n) && noteState(n) === "open") signalNoteAction(id, "reopen");
  changed(get().notes.map((x) => (x.id === id ? n : x)));
  const queued = unsent();
  if (queued.some((item) => item.note.id === id && item.rejectedStatus)) {
    keepUnsent(
      queued.map((item) =>
        item.note.id === id
          ? { ...item, note: { ...item.note, text: words }, rejectedStatus: undefined }
          : item,
      ),
    );
    if (unsentOps()[id]?.length) queueOp(id, { text: words });
  } else queueOp(id, { text: words });
  if (flushState.status === "flushing" || flushState.status === "backoff") return;
  if (flushState.status === "debouncing") clearTimeout(flushState.timer);
  const timer = setTimeout(() => {
    if (flushState.status === "debouncing" && flushState.timer === timer) {
      void flushNotes();
    }
  }, 400);
  setFlushState({ status: "debouncing", timer });
};

export const setDraft = (words: string) => {
  const cs = get().composeState;
  if (cs.status !== "create-editing" && cs.status !== "edit-editing") return;
  set({ composeState: { ...cs, draft: words } });
  drawPins();
  drawInk(drawnNotes);
  persistDraft(cs.compose, words);
};
export const setNoteFeedback = (feedback: NoteFeedback) => {
  const cs = get().composeState;
  if (cs.status !== "create-editing") return;
  set({ composeState: { ...cs, feedback } });
  persistDraft(cs.compose, cs.draft);
};
const persistDraft = (compose: Compose, words: string) => {
  if (isComposeDirty(compose, words, more()))
    stored.set("noteDraft", JSON.stringify({ compose, words, feedback: noteFeedbackOf(get()) }));
  else stored.remove("noteDraft");
};
const more = () =>
  inkMarks.length > 0 || noteRefsOf(get()).length > 0 || hasFeedback(noteFeedbackOf(get()));
export {
  type ComposeOrigin,
  composeExitReason,
  composeExitSnapshot,
  composeOrigin,
  originOf,
  pointOrigin,
};

let composeReturnEl: HTMLElement | null = null;
let composeReturnNoteId: string | null = null;

const restoreComposeFocus = () => {
  const el = composeReturnEl;
  const noteId = composeReturnNoteId;
  composeReturnEl = null;
  composeReturnNoteId = null;
  if (!el && !noteId) return;
  const run = () => {
    if (get().composeState.status !== "closed" || get().review || typeof document === "undefined")
      return;
    const active = document.activeElement;
    if (active && active !== document.body && active !== document.documentElement) return;
    if (el?.isConnected && !el.closest("[hidden],[inert]")) {
      el.focus({ preventScroll: true });
      return;
    }
    const notesPanel = document.querySelector<HTMLElement>("[aria-label='Notes']");
    if (!notesPanel) return;
    const byId = noteId
      ? notesPanel.querySelector<HTMLElement>(
          `[data-note="${CSS.escape(noteId)}"] button[aria-label^="Edit note"], [data-note="${CSS.escape(noteId)}"] button:not([disabled])`,
        )
      : null;
    (byId ?? notesPanel.querySelector<HTMLElement>("button[aria-label='New note']"))?.focus({
      preventScroll: true,
    });
  };
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(run);
  else run();
};

const openBox = (
  compose: Compose,
  words = "",
  focus = true,
  origin?: ComposeOrigin,
  initialRefs?: RefPic[],
  initialFeedback?: NoteFeedback,
) => {
  if (origin) setComposeOrigin(compose, origin);
  const prevCs = get().composeState;
  if (prevCs.status === "closed" && typeof document !== "undefined") {
    const active = document.activeElement;
    const inNotes =
      typeof HTMLElement !== "undefined" &&
      active instanceof HTMLElement &&
      !!active.closest("[aria-label='Notes'], [data-review-row]");
    composeReturnEl = inNotes ? active : null;
    composeReturnNoteId =
      compose.kind === "edit"
        ? compose.id
        : inNotes
          ? (active.closest<HTMLElement>("[data-note]")?.dataset.note ?? null)
          : null;
  }
  if (compose.kind === "edit" && get().ink) setInk(null);
  const nextRefs =
    compose.kind === "create"
      ? (initialRefs ?? (prevCs.status === "create-editing" ? prevCs.refs : []))
      : [];
  const nextComposeState =
    compose.kind === "create"
      ? ({
          status: "create-editing",
          compose,
          draft: words,
          refs: nextRefs,
          feedback: initialFeedback ?? noteFeedbackOf({ composeState: prevCs }),
        } as const)
      : ({
          status: "edit-editing",
          compose,
          draft: words,
        } as const);
  if (isStageAnchoredCompose(compose, PHONE)) {
    set({ composeState: nextComposeState, settingsOpen: false });
  } else {
    set({ composeState: nextComposeState, settingsOpen: false, side: "notes", lib: "notes" });
  }
  if (compose.kind === "create" && initialRefs) setRefs(initialRefs);
  setDraft(words);
  drawPins();
  if (focus) ui.focusNote();
  else ui.cancelNoteFocus();
};
export const openNote = async (
  pin: Pin | null,
  focus = true,
  origin?: ComposeOrigin,
  anchor?: StageAnchor,
) => {
  if (noteSaveState.status === "saving") await noteSaveState.promise;
  const s0 = get();
  const compose = noteComposeOf(s0);
  const draft = noteDraftOf(s0);
  if (compose?.kind === "edit") {
    ui.focusNote();
    return;
  }
  if (get().compareVideoMode && (!activeCompareVideo() || get().compareVideo.status === "error")) {
    say("Load a compare video or click Compare to return to Live 3D before adding a note", 3500);
    return;
  }
  if (!checkCompareFeedbackRange()) return;
  const wasPlaying = compose ? compose.wasPlaying : S.playing;
  const { compareVideoMode, compareVideo } = get();
  const compareVideoPath = compareVideo.status === "none" ? null : compareVideo.path;
  const spaceMismatch = Boolean(
    compose && !composeMatchesStageSpace(compose, compareVideoMode, compareVideoPath),
  );
  if (
    compose &&
    (spaceMismatch ||
      ((draft.trim() || hasFeedback(noteFeedbackOf(s0))) &&
        Math.abs(S.t - compose.t) > 0.01 &&
        !inkMarks.length))
  ) {
    if (isComposeDirty(compose, draft, more())) {
      const curCs = get().composeState;
      if (curCs.status === "create-editing") {
        set({
          composeState: { ...curCs, compose: { ...curCs.compose, resume: false } },
        });
      }
      await saveNote();
      if (get().composeState.status !== "closed") return;
    } else {
      const curCs = get().composeState;
      if (curCs.status === "create-editing") {
        set({
          composeState: { ...curCs, compose: { ...curCs.compose, resume: false } },
        });
      }
      closeNote("cancel", { keepInk: true });
    }
  }
  if (S.playing) setPlaying(false);
  const compareSource = get().compareVideoMode ? activeCompareNoteSource() : null;
  if (!get().compareVideoMode) void engine.render(S.t);
  const i = filmNoteTime(S.t, DURATION, compareSource) ? shotIndex(S.t) : null;
  const resolvedAnchor = anchor ?? (pin ? { x: pin.x, y: pin.y } : undefined);
  openBox(
    {
      kind: "create",
      t: S.t,
      shot: i,
      shotName: i == null ? "" : (S.comments[i] ?? ""),
      pin,
      ...(resolvedAnchor ? { anchor: resolvedAnchor } : {}),
      ...(compareSource ? { compareVideo: compareSource } : {}),
      resume: !!wasPlaying,
      wasPlaying,
      spoken: i == null ? undefined : (captionAt(S.t) ?? undefined),
    },
    noteDraftOf(get()),
    focus,
    origin,
  );
};
export const setComposeAnchor = (anchor: StageAnchor) => {
  const cs = get().composeState;
  if (cs.status !== "create-editing") return;
  const compose = cs.compose;
  if (compose.anchor?.x === anchor.x && compose.anchor?.y === anchor.y) return;
  const next = { ...compose, anchor };
  const orig = composeOrigin(compose);
  if (orig) setComposeOrigin(next, orig);
  set({ composeState: { ...cs, compose: next } });
};
export const mergeVoiceNoteDraft = (draft: string, voiceName: string, voiceId: string): string => {
  const line = `Use voice: ${voiceName} (${voiceId})`;
  const cur = draft.trim();
  if (!cur) return line;
  return cur.split(/[\s()]+/).includes(voiceId) ? draft : `${cur}\n${line}`;
};
export const openVoiceNote = async (voiceName: string, voiceId: string, origin?: ComposeOrigin) => {
  const cs = get().composeState;
  if (cs.status === "edit-editing" || cs.status === "edit-saving") {
    set({ settingsOpen: false, side: "notes", lib: "notes" });
    ui.focusNote();
    say("Save or cancel the note edit before adding a voice to a new note");
    return;
  }
  await openNote(null, true, origin);
  const nowCs = get().composeState;
  if (nowCs.status !== "create-editing") return;
  const next = mergeVoiceNoteDraft(nowCs.draft, voiceName, voiceId);
  if (next !== nowCs.draft) setDraft(next);
};
export const ensureNote = (origin?: ComposeOrigin, anchor?: StageAnchor) => {
  const { composeState, compareVideoMode, compareVideo } = get();
  if (composeState.status === "create-saving" || composeState.status === "edit-saving") return;
  const compareVideoPath = compareVideo.status === "none" ? null : compareVideo.path;
  if (composeState.status === "closed") {
    void openNote(null, false, origin, anchor);
    return;
  }
  if (
    composeState.status === "create-editing" &&
    !composeState.compose.pin &&
    !inkMarks.length &&
    !composeState.draft.trim() &&
    !composeState.refs.length &&
    !composeMatchesStageSpace(composeState.compose, compareVideoMode, compareVideoPath)
  ) {
    const compareSource = compareVideoMode ? activeCompareNoteSource() : null;
    const i = filmNoteTime(S.t, DURATION, compareSource) ? shotIndex(S.t) : null;
    const next: ComposeCreate = {
      ...composeState.compose,
      t: S.t,
      shot: i,
      shotName: i == null ? "" : (S.comments[i] ?? ""),
      spoken: i == null ? undefined : (captionAt(S.t) ?? undefined),
      ...(anchor ? { anchor } : {}),
      compareVideo: compareSource ?? undefined,
    };
    const orig = origin ?? composeOrigin(composeState.compose);
    if (orig) setComposeOrigin(next, orig);
    set({ composeState: { ...composeState, compose: next } });
  }
};
inkHooks.changed = () => {
  const cs = get().composeState;
  if (cs.status === "create-editing" || cs.status === "edit-editing") setDraft(cs.draft);
};
inkHooks.anchor = (anchor) => setComposeAnchor(anchor);
inkHooks.cancelEmpty = () => {
  const cs = get().composeState;
  if (
    cs.status === "create-editing" &&
    !cs.compose.pin &&
    !cs.draft.trim() &&
    !hasFeedback(noteFeedbackOf({ composeState: cs })) &&
    !cs.refs.length &&
    !inkMarks.length
  )
    closeNote("cancel", { keepInk: true });
};
refHooks.changed = () => {
  const cs = get().composeState;
  if (cs.status === "create-editing") setDraft(cs.draft);
};
export const restoreDraft = () => {
  restoreInk();
  const restoredRefs = restoreRefs();
  let raw: { compose?: unknown; words?: string; feedback?: unknown } | null = null;
  try {
    raw = JSON.parse(stored.get("noteDraft") ?? "null");
  } catch {}
  const compose = normalizeStoredCompose(raw?.compose),
    words = typeof raw?.words === "string" ? raw.words : "";
  const feedback = restoreFeedback(raw?.feedback);
  const hasRestoredMedia =
    inkMarks.length > 0 || (compose?.kind === "create" && restoredRefs.length > 0);
  if (!compose || !isComposeDirty(compose, words, hasRestoredMedia || hasFeedback(feedback))) {
    clearInk();
    setRefs([]);
    return;
  }
  if (compose.kind === "create" && compose.compareVideo?.path) {
    setCompareVideoMode(true, compose.compareVideo.path);
    seekRecordedCompareTime(compose.compareVideo.path, compose.t);
  } else {
    if (compose.kind === "create" && get().compareVideoMode) setCompareVideoMode(false);
    seek(compose.t);
  }
  openBox(
    compose,
    words,
    true,
    undefined,
    compose.kind === "create" ? restoredRefs : undefined,
    feedback,
  );
};
export const editOldNote = async (n: Note, origin?: ComposeOrigin) => {
  if (noteSaveState.status === "saving") await noteSaveState.promise;
  const s0 = get();
  const compose = noteComposeOf(s0);
  const draft = noteDraftOf(s0);
  if (compose?.kind === "edit" && compose.id === n.id) {
    ui.focusNote();
    return;
  }
  const wasPlaying = compose ? compose.resume : S.playing;
  const at = noteAt(n);
  if (compose && isComposeDirty(compose, draft, more())) {
    const curCs = get().composeState;
    if (curCs.status === "create-editing") {
      set({ composeState: { ...curCs, compose: { ...curCs.compose, resume: false } } });
    } else if (curCs.status === "edit-editing") {
      set({ composeState: { ...curCs, compose: { ...curCs.compose, resume: false } } });
    }
    await saveNote();
  } else if (compose) closeNote();
  if (S.playing) setPlaying(false);
  openBox(
    {
      kind: "edit",
      id: n.id,
      time: stamp(at),
      original: n.text,
      t: at,
      shot: n.shot,
      shotName: n.shotName ?? "",
      pin: null,
      resume: wasPlaying,
    },
    n.text,
    true,
    origin,
  );
};
const finishCloseNote = (
  reason: "save" | "cancel" = "cancel",
  opts: { keepInk?: boolean } = {},
) => {
  const s = get();
  const current = noteComposeOf(s);
  if (current) {
    recordComposeExit(current, reason, {
      draft: noteDraftOf(s),
      drawn: s.inkSaid,
      refs: [...noteRefsOf(s)],
    });
  }
  const resume = current?.resume;
  noteSaveState = { status: "idle" };
  stored.remove("noteDraft");
  set({ composeState: { status: "closed" } });
  if (get().composeState.status === "closed") {
    clearInk();
    if (!opts.keepInk && get().ink) setInk(null);
    setRefs([]);
    ui.blurNote();
  }
  drawPins();
  drawInk(drawnNotes);
  restoreComposeFocus();
  if (resume) setPlaying(true);
};
export const closeNote = (
  reason: "save" | "cancel" = "cancel",
  opts: { keepInk?: boolean } = {},
) => {
  if (noteSavingOf(get())) return;
  finishCloseNote(reason, opts);
};
export const cancelNote = () => {
  const cs = get().composeState;
  if (cs.status !== "create-editing" && cs.status !== "edit-editing") return;
  const was = cs.compose;
  const words = cs.draft;
  const strokes = cs.status === "create-editing" ? inkMarks.slice() : [];
  const refs = cs.status === "create-editing" ? cs.refs.slice() : [];
  const feedback = noteFeedbackOf({ composeState: cs });
  const lost = isComposeDirty(
    was,
    words,
    strokes.length > 0 || refs.length > 0 || hasFeedback(feedback),
  );
  closeNote();
  if (lost)
    showUndo(was.kind === "edit" ? `Edit at ${was.time} discarded` : "Note discarded", async () => {
      const curCs = get().composeState;
      if (curCs.status === "create-editing") {
        set({ composeState: { ...curCs, compose: { ...curCs.compose, resume: false } } });
        await saveNote();
      } else if (curCs.status === "edit-editing") {
        set({ composeState: { ...curCs, compose: { ...curCs.compose, resume: false } } });
        await saveNote();
      } else if (curCs.status === "create-saving" || curCs.status === "edit-saving") {
        if (noteSaveState.status === "saving") await noteSaveState.promise;
      }
      if (S.playing) setPlaying(false);
      if (was.kind === "create" && was.compareVideo?.path) {
        setCompareVideoMode(true, was.compareVideo.path);
      } else if (was.kind === "create" && get().compareVideoMode) {
        setCompareVideoMode(false);
      }
      if (was.kind === "create") {
        if (was.compareVideo?.path) seekRecordedCompareTime(was.compareVideo.path, was.t);
        else seek(was.t);
        inkMarks.push(...strokes);
        openBox({ ...was, resume: false }, words, true, undefined, refs, feedback);
      } else {
        openBox({ ...was, resume: false }, words);
      }
    });
};
const restoreEditingAfterSaveAbort = () => {
  const cs = get().composeState;
  if (cs.status === "create-saving") {
    set({ composeState: { ...cs, status: "create-editing" } });
  } else if (cs.status === "edit-saving") {
    set({ composeState: { ...cs, status: "edit-editing" } });
  }
};
const saveNoteNow = async () => {
  const s = get();
  const cs = s.composeState;
  if (cs.status !== "create-saving" && cs.status !== "edit-saving") return;
  const draftFeedback = noteFeedbackOf(s);
  const feedback = feedbackForSave(
    draftFeedback,
    cs.compose.kind === "create" ? cs.compose.compareVideo?.category : undefined,
  );
  const body = cs.draft.trim() || (hasFeedback(draftFeedback) ? feedbackText(feedback) : "");
  if (cs.status === "edit-saving") {
    const { id, original: before, time: at } = cs.compose,
      was = s.notes.find((x) => x.id === id);
    if (!body || body === before.trim()) {
      finishCloseNote();
      return;
    }
    if (was) editNote(id, body);
    else {
      queueOp(id, { restore: true, text: body });
      flushNotes();
    }
    finishCloseNote("save");
    showUndo(`Note at ${at} updated`, () => editNote(id, before));
    return;
  }
  const compose = cs.compose;
  const strokes = inkMarks.slice(),
    refs = cs.refs.map((r) => r.url);
  if (!body) {
    restoreEditingAfterSaveAbort();
    say("Write a note or select a field");
    return;
  }
  const tools = S.tools;
  const rawCompareSource = compose.compareVideo ?? undefined;
  const compareDims = rawCompareSource ? compareVideoDimensions(rawCompareSource.path) : null;
  if (!tools && !rawCompareSource) {
    restoreEditingAfterSaveAbort();
    say("Your note draft is kept. Save once the preview loads.");
    return;
  }
  const sp = inkSpan(strokes);
  const range = strokes.length
    ? sp && sp[1] - sp[0] > 1 / FPS
      ? sp
      : undefined
    : compose.shot === null
      ? undefined
      : inOutAt(compose.t);
  let noteMarks: Mark[] = strokes.map((m) => ({
    ...m,
    pts: m.pts.slice(),
    ...(m.ts ? { ts: m.ts.slice() } : {}),
    ...(m.hits ? { hits: m.hits.slice() } : {}),
  }));
  const n: Note = {
    id: Date.now().toString(36),
    at: new Date().toISOString(),
    t: +compose.t.toFixed(3),
    time: stamp(compose.t),
    frame: Math.round(compose.t * FPS),
    shot: compose.shot,
    ...(compose.shot === null
      ? {}
      : {
          shotName: compose.shotName,
          srcT: +toSource(compose.t).toFixed(3),
          scene: +frameAt(timingClock, compose.t).toFixed(3),
          spoken: compose.spoken,
        }),
    pin: compose.pin,
    ...(rawCompareSource ? { compareVideo: rawCompareSource } : { cam: camLine() }),
    freeCam: rawCompareSource ? undefined : s.free || undefined,
    finalLook: rawCompareSource ? undefined : get().final || undefined,
    ...(get().newBuild ? { staleBuild: true } : {}),
    context: noteContext(compose),
    text: body,
    ...feedback,
    done: false,
    marks: noteMarks.length ? noteMarks : undefined,
    range,
  };
  let appliedCompareLayout = rawCompareSource?.layout ?? null;
  const applyCompareLayout = (nextLayout: NonNullable<Note["compareVideo"]>["layout"]) => {
    if (!n.compareVideo || nextLayout === appliedCompareLayout) return;
    const category = n.compareVideo.category;
    n.compareVideo = { ...n.compareVideo, layout: nextLayout };
    if (n.pin) {
      n.pin = {
        ...n.pin,
        ...compareHitForPoint(n.pin.x, n.pin.y, category, nextLayout),
      };
    }
    if (noteMarks.length) {
      const look = (x: number, y: number) => compareHitForPoint(x, y, category, nextLayout);
      noteMarks = noteMarks.map((m) => {
        const copy: Mark = { ...m, pts: m.pts.slice(), ...(m.ts ? { ts: m.ts.slice() } : {}) };
        if (copy.kind === "path") copy.hits = copy.pts.map(([x, y]) => look(x, y));
        else markHits(copy, { look, plane: () => null });
        return copy;
      });
      n.marks = noteMarks;
    }
    appliedCompareLayout = nextLayout;
  };
  if (rawCompareSource && compareDims) {
    applyCompareLayout(compareLayoutForSize(rawCompareSource, compareDims[0], compareDims[1]));
  }
  const compareTarget = n.compareVideo ?? null;
  let img: string | null = null,
    crop: string | null = null,
    strip: string | null = null,
    frames: { t: number; img: string }[] = [];
  const captureAll = async (
    target: typeof compareTarget | Parameters<Parameters<typeof withCompareVideoSession>[1]>[0],
  ) => {
    try {
      strip = await momentStrip(compose.t, target);
    } catch {}
    if (noteMarks.length)
      try {
        for (const t of spread(inkTimes(noteMarks), 8)) {
          const frameImg = await snapshot(null, t, noteMarks, true, target);
          if (frameImg) frames.push({ t: +t.toFixed(3), img: frameImg });
        }
      } catch {}
    try {
      img = await snapshot(n.pin, compose.t, noteMarks, true, target);
      if (n.pin) crop = await pinCrop(n.pin, compose.t, target);
    } catch {}
  };
  if (compareTarget) {
    await withCompareVideoSession(compareTarget, async (session) => {
      if (session.duration > 0 && n.compareVideo) {
        n.compareVideo = { ...n.compareVideo, duration: session.duration };
      }
      if (session.dimensions && n.compareVideo) {
        applyCompareLayout(
          compareLayoutForSize(n.compareVideo, session.dimensions[0], session.dimensions[1]),
        );
        const ctx = n.context as { view?: { canvas?: [number, number] } } | undefined;
        if (ctx?.view) ctx.view.canvas = session.dimensions;
      }
      await captureAll(session);
    });
  } else {
    await captureAll(null);
  }
  if (!get().compareVideoMode && S.render) await engine.render(S.t);
  S.dirty = true;
  signalNoteAction(n.id, "save");
  changed([...get().notes, n]);
  keepUnsent([
    ...unsent(),
    { note: n, img, crop, strip, frames, ...(refs.length ? { refs } : {}) },
  ]);
  flushNotes();
  finishCloseNote("save");
};

type NoteSaveState = { status: "idle" } | { status: "saving"; promise: Promise<void> };

let noteSaveState: NoteSaveState = { status: "idle" };
export const saveNote = () => {
  if (noteSaveState.status === "saving") return noteSaveState.promise;
  const cs = get().composeState;
  if (cs.status !== "create-editing" && cs.status !== "edit-editing") return Promise.resolve();
  let resolve!: () => void;
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  noteSaveState = { status: "saving", promise };
  set({
    composeState:
      cs.status === "create-editing"
        ? { ...cs, status: "create-saving" }
        : { ...cs, status: "edit-saving" },
  });
  void saveNoteNow()
    .catch(() => {
      if (noteSaveState.status === "saving" && noteSaveState.promise === promise) {
        noteSaveState = { status: "idle" };
        restoreEditingAfterSaveAbort();
      }
      toast.add({
        title: "Couldn’t save the note",
        description: "Try saving it again.",
        type: "error",
      });
    })
    .finally(() => {
      if (noteSaveState.status === "saving" && noteSaveState.promise === promise) {
        noteSaveState = { status: "idle" };
        restoreEditingAfterSaveAbort();
      }
      resolve();
    });
  return promise;
};

export const removeNote = (n: Note) => {
  const waiting = unsent().find((x) => x.note.id === n.id);
  if (waiting) keepUnsent(unsent().filter((x) => x.note.id !== n.id));
  const ops = unsentOps();
  const savedOps = ops[n.id] ?? [];
  const currentSend =
    sendingEdit?.id === n.id && sendingEdit.op.operationId === savedOps[0]?.operationId
      ? sendingEdit
      : null;
  const rejectedCreation = Boolean(waiting?.rejectedStatus);
  if (rejectedCreation) delete ops[n.id];
  else ops[n.id] = [identifyOp({ remove: true })];
  keepOps(ops);
  signalNoteAction(n.id, "delete");
  changed(get().notes.filter((x) => x.id !== n.id));
  flushNotes();
  const cs = get().composeState;
  if (cs.status === "edit-editing" && cs.compose.id === n.id) closeNote();
  showUndo(`Note at ${n.time} deleted`, () => {
    const ops = unsentOps();
    const replay = [...savedOps];
    if (currentSend?.replay !== undefined) {
      if (currentSend.replay) replay[0] = currentSend.replay;
      else replay.shift();
    }
    const restored = [
      ...(ops[n.id] ?? []),
      ...(rejectedCreation ? [] : [identifyOp({ restore: true })]),
      ...replay.filter(
        (op, index) =>
          !op.rejectedStatus ||
          !replay.slice(index + 1).some((later) => replacesRejected(op, later)),
      ),
    ];
    if (restored.length) keepOps({ ...ops, [n.id]: restored });
    if (waiting) keepUnsent([...unsent(), waiting]);
    signalNoteAction(n.id, "restore");
    changed([...get().notes, n]);
    flushNotes();
  });
};
export const reopenNote = (n: Note) =>
  changeNote(n.id, { done: false }, `Note at ${stamp(noteAt(n))} moved back to To fix`);
export const releaseNote = (n: Note) =>
  changeNote(n.id, { release: true }, `Note at ${stamp(noteAt(n))} moved back to To fix`);
export const rateNoteFix = (n: Note, review: NoteReviewInput) =>
  changeNote(n.id, { review }, `Rated ${review.rating}/10: note at ${stamp(noteAt(n))}`);
export const setReplyDraft = (id: string, words: string) => {
  const replyDrafts = new Map(get().replyDrafts);
  if (words) replyDrafts.set(id, words);
  else replyDrafts.delete(id);
  set({ replyDrafts });
};

export const answerNote = (n: Note, words: string) =>
  changeNote(n.id, { again: words }, `Back to the AI with your words: note at ${stamp(noteAt(n))}`);
export const rememberNote = (n: Note, scope: "film" | "all" | null) =>
  changeNote(
    n.id,
    { remember: scope },
    scope
      ? `The AI will keep what this note teaches, for ${scope === "all" ? "every film" : "this film"}`
      : "No longer to remember",
  );
const sameFreeView = (a: FreeView | undefined, b: FreeView | undefined) => {
  if (!a || !b) return false;
  const near = (x: number, y: number) => Math.abs(x - y) <= 1e-3;
  return (
    a.p.every((v, idx) => near(v, b.p[idx] ?? Number.NaN)) &&
    a.l.every((v, idx) => near(v, b.l[idx] ?? Number.NaN)) &&
    (b.fov === undefined || near(a.fov ?? b.fov, b.fov)) &&
    near(a.roll ?? 0, b.roll ?? 0) &&
    near(a.wave ?? 0, b.wave ?? 0) &&
    near(a.bob ?? 0, b.bob ?? 0) &&
    near(a.fstop ?? 0, b.fstop ?? 0) &&
    JSON.stringify(a.focus ?? null) === JSON.stringify(b.focus ?? null) &&
    JSON.stringify(a.handheld ?? false) === JSON.stringify(b.handheld ?? false)
  );
};

export type NoteJumpMode = "auto" | "before" | "after";
let noteJumpSeq = 0;

export const goToNote = (n: Note, newVisit = !get().review, mode: NoteJumpMode = "auto") => {
  const jumpSeq = ++noteJumpSeq;
  const media = noteMedia(n);
  const hasAfterTarget = media.afterCam !== null || media.afterTime !== null;
  const useAfter =
    mode === "after" || (mode === "auto" && noteState(n) !== "open" && hasAfterTarget);
  const proof = mode !== "auto";
  const afterCam = useAfter ? media.afterCam : null;
  const recordedPath = proof && !afterCam ? n.compareVideo?.path : undefined;
  const state = get();
  if (recordedPath && !state.compareCatalog.videos.some((v) => v.path === recordedPath)) {
    if (state.compareCatalog.status !== "ready") {
      const selection = compareSelectionRevision();
      void loadCompareVideos().then((catalog) => {
        if (jumpSeq !== noteJumpSeq || selection !== compareSelectionRevision()) return;
        if (catalog?.videos.some((v) => v.path === recordedPath)) goToNote(n, newVisit, mode);
        else say("Recorded video is unavailable. Refresh videos and try again.");
      });
      return;
    }
    say("Recorded video is unavailable. Refresh videos and try again.");
    return;
  }
  const at = (useAfter ? media.afterTime : null) ?? (recordedPath ? n.t : noteAt(n));
  if (!Number.isFinite(at) || at < 0 || (!recordedPath && at > DURATION)) {
    say("This note is outside the current preview");
    return;
  }
  const wasView = readLiveFreeView();
  const wasFree = wasView !== undefined;
  const curCompareVideo = get().compareVideo;
  const wasCompare = {
    on: get().compareVideoMode,
    path: curCompareVideo.status === "none" ? null : curCompareVideo.path,
  };
  const wantsFree = !recordedPath && (afterCam !== null || Boolean(n.freeCam));
  const targetView = afterCam ?? (n.freeCam ? noteFreeView(n) : null);
  const willChangeTime = Math.abs(S.t - at) >= 0.5 / FPS;
  const willChangeCam = wantsFree
    ? !wasFree || (targetView !== null && !sameFreeView(wasView, targetView))
    : wasFree;
  const willChangeCompare = recordedPath
    ? !wasCompare.on || wasCompare.path !== recordedPath
    : (proof || wantsFree) && wasCompare.on;
  const priorProof = state.noteReturn?.proof;
  const sameProofVisit =
    proof &&
    priorProof?.noteId === n.id &&
    !willChangeCompare &&
    !S.playing &&
    Math.abs(S.t - priorProof.at) < 0.5 / FPS;
  if (
    !PHONE &&
    ((proof ? !sameProofVisit : newVisit) || !state.noteReturn) &&
    (willChangeTime || willChangeCam || willChangeCompare)
  ) {
    set({
      noteReturn: {
        at: S.t,
        clock: timingClock,
        ...(proof ? { proof: { noteId: n.id, at } } : {}),
        ...(wasFree ? { free: true, view: wasView } : { free: false }),
        compareVideo: wasCompare,
      },
    });
  } else if (sameProofVisit && state.noteReturn && priorProof.at !== at) {
    set({ noteReturn: { ...state.noteReturn, proof: { noteId: n.id, at } } });
  }
  if (S.playing) setPlaying(false);
  if (recordedPath) {
    if (willChangeCompare || curCompareVideo.status === "error")
      setCompareVideoMode(true, recordedPath);
    seekRecordedCompareTime(recordedPath, at);
    return;
  }
  if (proof && wasCompare.on) setCompareVideoMode(false);
  if (wantsFree) {
    if (targetView) engine.flyFree(targetView);
    else if (!wasFree) engine.setFree(true, true);
  } else if (wasFree) {
    engine.setFree(false);
  }
  seek(at);
};

const noteReturnTime = ({ clock, at }: NonNullable<ReturnType<typeof get>["noteReturn"]>) => {
  if (clock === timingClock) return at;
  const placement = clock.placements?.find((item) => item.from <= at && at < item.to);
  const moved = placement && timingClock.placements?.find((item) => item.id === placement.id);
  if (placement?.kind === "clip" && moved?.kind === "clip") {
    const segments = timingClock.segments.filter((s) => s.from >= moved.from && s.to <= moved.to);
    return visibleOutputAt({ ...timingClock, segments }, clock.sourceAt(at)) ?? moved.from;
  }
  if (placement?.kind === "gap" && moved?.kind === "gap")
    return (
      moved.from +
      ((at - placement.from) / (placement.to - placement.from)) * (moved.to - moved.from)
    );
  return remapOutputTime(clock, timingClock, at);
};

export const returnFromNote = () => {
  noteJumpSeq++;
  const state = get();
  const position = state.noteReturn;
  if (!position) return false;
  if (
    position.compareVideo?.on &&
    position.compareVideo.path &&
    !state.compareCatalog.videos.some((v) => v.path === position.compareVideo?.path)
  ) {
    say("Previous video is unavailable. Refresh videos and try again.");
    return true;
  }
  set({ noteReturn: null });
  if (S.playing) setPlaying(false);
  if (position.compareVideo) {
    setCompareVideoMode(position.compareVideo.on, position.compareVideo.path ?? undefined);
  } else if (get().compareVideoMode) {
    setCompareVideoMode(false);
  }
  if (position.free) {
    if (position.view) engine.flyFree(position.view);
    else if (!get().free) engine.setFree(true, true);
  } else if (position.free === false && get().free) {
    engine.setFree(false);
  }
  if (position.compareVideo?.on && position.compareVideo.path) {
    seekRecordedCompareTime(position.compareVideo.path, position.at);
  } else seek(noteReturnTime(position));
  setReview(false);
  return true;
};
export const openNoteInCompareVideo = (n: Note) => {
  if (!n.compareVideo) return;
  noteJumpSeq++;
  const at = n.t;
  const inReview = get().review;
  const wasView = readLiveFreeView();
  const wasFree = get().free;
  const curCompare = get().compareVideo;
  const wasCompare = {
    on: get().compareVideoMode,
    path: curCompare.status === "none" ? null : curCompare.path,
  };
  const willChange =
    !wasCompare.on ||
    wasCompare.path !== n.compareVideo.path ||
    (Number.isFinite(at) && Math.abs(S.t - at) > 0.01);
  if (!PHONE && (!inReview || !get().noteReturn) && willChange) {
    set({
      noteReturn: {
        at: S.t,
        clock: timingClock,
        ...(wasFree ? { free: true, view: wasView } : { free: false }),
        compareVideo: wasCompare,
      },
    });
  }
  if (inReview) setReview(false);
  if (S.playing) setPlaying(false);
  setCompareVideoMode(true, n.compareVideo.path);
  seekRecordedCompareTime(n.compareVideo.path, at);
};
export const playNote = (n: Note) => {
  seek(Math.max(0, noteAt(n) - 2));
  setPlaying(true);
};
let nowPictureEpoch = 0;
const nowPictures = new Map<string, { key: string; url: string }>();
let nowPictureQueue = Promise.resolve();
studio.subscribe((next, previous) => {
  if (next.pictureRev !== previous.pictureRev || (previous.review && !next.review)) {
    nowPictureEpoch++;
    nowPictures.clear();
  }
});
onDocMutated(invalidatePictures);
export const nowPicture = (n: Note): Promise<string | null> => {
  const epoch = nowPictureEpoch;
  const run = nowPictureQueue.then(async () => {
    if (epoch !== nowPictureEpoch) return null;
    const marks = (n.marks as Mark[] | undefined) ?? [];
    if (n.compareVideo) {
      const s = get();
      const item = activeCompareVideo();
      const target = activeCompareNoteSource();
      if (
        !s.compareVideoMode ||
        s.compareVideo.status === "error" ||
        !item ||
        !target ||
        !noteMatchesStageSpace(n, s.compareVideoMode, target)
      )
        return null;
      const at = target.path === n.compareVideo.path ? n.t : noteAt(n);
      const key = JSON.stringify([
        at,
        n.pin ?? null,
        marks,
        "compare",
        item.path,
        item.size,
        item.mtimeMs,
      ]);
      const cached = nowPictures.get(n.id);
      if (!cached || cached.key !== key) {
        const url = await snapshot(n.pin, at, marks, false, target).catch(() => null);
        if (epoch !== nowPictureEpoch) return null;
        if (url !== null) nowPictures.set(n.id, { key, url });
      }
      return nowPictures.get(n.id)?.url ?? null;
    }
    if (!S.render) return null;
    const at = noteAt(n);
    const wantFree = Boolean(n.freeCam);
    const wantView = wantFree ? noteFreeView(n) : null;
    const liveView = readLiveFreeView();
    const matchesLiveView = wantFree
      ? Boolean(liveView && (!wantView || sameFreeView(liveView, wantView)))
      : !liveView;
    const finalOn = Boolean(get().final);
    const key = JSON.stringify([at, n.pin ?? null, marks, wantFree, wantView, finalOn]);
    const cached = nowPictures.get(n.id);
    if (!cached || cached.key !== key) {
      let url: string | null = null;
      try {
        const recordedView = wantFree ? (wantView ?? undefined) : null;
        url = await snapshot(n.pin, at, marks, matchesLiveView, null, recordedView);
      } catch {
      } finally {
        try {
          await engine.render(S.t);
        } catch {}
        S.dirty = true;
      }
      if (epoch !== nowPictureEpoch) return null;
      if (url !== null) nowPictures.set(n.id, { key, url });
    }
    return nowPictures.get(n.id)?.url ?? null;
  });
  nowPictureQueue = run.then(
    () => {},
    () => {},
  );
  return run;
};

export const focusReviewRow = (id: string | null) => {
  if (!id || typeof document === "undefined") return;
  const tryFocus = (retries: number) => {
    const el = document.querySelector<HTMLElement>(`[data-review-row="${CSS.escape(id)}"]`);
    if (el) el.focus({ preventScroll: true });
    else if (retries > 0) requestAnimationFrame(() => tryFocus(retries - 1));
  };
  requestAnimationFrame(() => tryFocus(2));
};

export const reviewList = (tab: ReviewTab) => {
  const state = tab === "asking" ? "check" : tab;
  const matchesTab = ({ n }: Placed) =>
    state !== "check" || Boolean(n.fixes?.at(-1)?.ask) === (tab === "asking");
  const rows = shownNotes()[state];
  const group = state === "open" ? rows.filter(({ n }) => notePurpose(n) !== "reference") : rows;
  const visible = state === "check" ? group.filter(matchesTab) : group;
  const targetId = get().reviewTarget;
  if (!targetId || visible.some(({ n }) => n.id === targetId)) return visible;
  const target = indexed()[state].find((row) => row.n.id === targetId && matchesTab(row));
  return target ? [target, ...visible] : visible;
};

export const stepReview = (delta: -1 | 1) => {
  const { review, reviewTab, reviewPick } = get();
  if (!review) return false;
  const list = reviewList(reviewTab);
  const nextId = stepReviewPickId(
    list.map((x) => x.n.id),
    reviewPick,
    delta,
  );
  const to = nextId ? list.find((x) => x.n.id === nextId) : undefined;
  if (!to) return false;
  set({ reviewPick: to.n.id });
  goToNote(to.n);
  focusReviewRow(to.n.id);
  return true;
};

let reviewReturnEl: HTMLElement | null = null;
let reviewReturnNoteId: string | null = null;

const restoreReviewFocus = () => {
  const el = reviewReturnEl;
  const noteId = reviewReturnNoteId;
  reviewReturnEl = null;
  reviewReturnNoteId = null;
  const run = () => {
    if (get().review || typeof document === "undefined") return;
    if (el?.isConnected && !el.closest("[hidden],[inert]")) {
      el.focus({ preventScroll: true });
      return;
    }
    const notesPanel = document.querySelector<HTMLElement>("[aria-label='Notes']");
    if (!notesPanel) return;
    const byId = noteId
      ? notesPanel.querySelector<HTMLElement>(
          `[data-note="${CSS.escape(noteId)}"] button[aria-label^="Review note"], [data-note="${CSS.escape(noteId)}"] button:not([disabled])`,
        )
      : null;
    const fallback = notesPanel.querySelector<HTMLElement>("button[aria-label^='Review room']");
    (byId ?? fallback)?.focus({ preventScroll: true });
  };
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(run);
  else run();
};

export const setReview = (
  on: boolean,
  opener?: Element | null,
  noteId?: string,
  navigate = true,
) => {
  if (!on) {
    if (get().review) {
      set({ review: false, reviewTarget: null });
      restoreReviewFocus();
    }
    return;
  }
  const opening = !get().review;
  if (opening) {
    const active = opener ?? (typeof document !== "undefined" ? document.activeElement : null);
    reviewReturnEl =
      active instanceof HTMLElement &&
      active !== document.body &&
      active !== document.documentElement
        ? active
        : null;
    reviewReturnNoteId =
      noteId ??
      (active instanceof HTMLElement
        ? (active.closest<HTMLElement>("[data-note]")?.dataset.note ?? null)
        : null);
  }
  invalidatePictures();
  if (get().composeState.status !== "closed") cancelNote();
  const { reviewPick, reviewTab } = get();
  const readyCheck = reviewList("check"),
    asking = reviewList("asking"),
    fixing = reviewList("fixing"),
    open = reviewList("open");
  const curList = reviewList(reviewTab);
  const keep = Boolean(reviewPick && curList.some((x) => x.n.id === reviewPick));
  const tab = keep
    ? reviewTab
    : readyCheck.length
      ? "check"
      : asking.length
        ? "asking"
        : fixing.length
          ? "fixing"
          : open.length
            ? "open"
            : reviewTab;
  const targetList = reviewList(tab);
  const pickId = keep ? reviewPick : (targetList[0]?.n.id ?? null);
  set({ review: true, reviewTab: tab, reviewPick: pickId });
  const first = pickId ? get().notes.find((x) => x.id === pickId) : undefined;
  if (first && navigate) goToNote(first, opening);
  if (pickId) focusReviewRow(pickId);
};
export const reviewNote = (n: Note, opener?: Element | null) => {
  const st = noteState(n);
  set({
    reviewTarget: n.id,
    reviewPick: n.id,
    reviewTab: st === "check" && n.fixes?.at(-1)?.ask ? "asking" : st,
  });
  setReview(true, opener, n.id);
};
export const copyNoteLink = async (note: Note) => {
  const url = new URL(location.pathname, location.origin);
  url.hash = new URLSearchParams({ note: note.id }).toString();
  try {
    await navigator.clipboard.writeText(url.href);
    say("Note link copied");
  } catch {
    say("Could not copy the note link");
  }
};

export const followNoteLinks = () => {
  const open = () => {
    const url = new URL(location.href);
    const params = new URLSearchParams(url.hash.slice(1));
    const id = params.get("note");
    if (id === null) return;
    params.delete("note");
    url.hash = params.toString();
    history.replaceState(history.state, "", url);
    const note = get().notes.find((n) => n.id === id);
    if (!note) {
      say("This note is no longer available in this film");
      return;
    }
    if (get().composeState.status === "closed" && !S.playing) {
      reviewNote(note);
      return;
    }
    const notices = activityNotice();
    const toastId = notices.add({
      title: "Linked note ready to open",
      timeout: 8000,
      actionProps: {
        children: "Open Review",
        onClick: () => {
          notices.close(toastId);
          const current = get().notes.find((n) => n.id === id);
          if (current) reviewNote(current);
        },
      },
    });
  };
  addEventListener("hashchange", open);
  open();
};

export const copyAll = () => {
  navigator.clipboard?.writeText(
    openNotes()
      .map((n) => `${whereText(n)}: ${n.text}`)
      .join("\n"),
  );
  say("Copied");
};
const firstFrom = (list: Placed[], t: number) => {
  let lo = 0,
    hi = list.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (list[m].t < t) lo = m + 1;
    else hi = m;
  }
  return lo;
};
let currentNearNote: string | null = null;
const nearNoteListeners = new Set<(id: string | null) => void>();
export const getNearNote = () => currentNearNote;
export const onNearNote = (fn: (id: string | null) => void) => {
  nearNoteListeners.add(fn);
  return () => {
    nearNoteListeners.delete(fn);
  };
};

export const followNotes = () => {
  const list = shownNotes().byTime,
    i = firstFrom(list, S.t),
    a = list[i - 1],
    b = list[i];
  const near = (!b || (a && S.t - a.t <= b.t - S.t) ? a : b)?.n.id ?? null;
  if (near !== currentNearNote) {
    currentNearNote = near;
    for (const fn of nearNoteListeners) fn(near);
  }
};
const EMPTY_STAGE_NOTES = {
  pins: [] as ActivePinNote[],
  frame: [] as ActiveFrameNote[],
};
let compareStageNotes: { open: Placed[]; path: string; placed: Placed[] } | null = null;
const notesAtCompareSourceTime = (open: Placed[], path: string): Placed[] => {
  if (compareStageNotes?.open === open && compareStageNotes.path === path) {
    return compareStageNotes.placed;
  }
  const placed = open
    .map((p) => (p.n.compareVideo?.path === path ? { ...p, t: p.n.t } : p))
    .sort((a, b) => a.t - b.t);
  compareStageNotes = { open, path, placed };
  return placed;
};
const stageReviewClock = new StageReviewClock();
let stageReviewPath: string | undefined;
const stageNotesHere = () => {
  if (S.tools?.free.on) return EMPTY_STAGE_NOTES;
  const placed = overlayNotes().staged;
  const { rate, compareVideoMode, showReviewPins } = get();
  const source = compareVideoMode ? activeCompareNoteSource() : null;
  if (stageReviewPath !== source?.path) {
    stageReviewPath = source?.path;
    stageReviewClock.reset();
  }
  return activeStageNotes(
    placed,
    S.t,
    rate,
    (note) => noteMatchesStageSpace(note, compareVideoMode, source),
    stageReviewClock,
    showReviewPins,
  );
};

addEventListener("online", flushNotes);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) flushNotes();
});

const pinEls = new Map<string, HTMLDivElement>();
const frameEls = new Map<string, HTMLDivElement>();
let frameStackEl: HTMLDivElement | null = null;
let lastPinLayoutSig = "";
export const pinWordsUp = (y: number) => y > 0.88;
const stageReviewDot = (
  layer: HTMLElement,
  note: { id: string; text: string },
  className: string,
) => {
  const find = () => get().notes.find((row) => row.id === note.id);
  return createNoteReviewDot(
    className,
    note.text,
    layer,
    () => {
      const current = find();
      return current && noteMedia(current);
    },
    (button) => {
      const revealInReviewRoom = () => {
        set({ reviewTarget: note.id, reviewPick: note.id, reviewTab: "check" });
        setReview(true, button, note.id, false);
      };
      if (get().review) revealInReviewRoom();
      else {
        set({ side: "notes", lib: "notes", noteView: "cards", notePanelTarget: { id: note.id } });
        requestAnimationFrame(() => {
          const shown = [...document.querySelectorAll<HTMLElement>('[aria-label="Notes"]')].some(
            (panel) => panel.getClientRects().length > 0,
          );
          if (!shown) revealInReviewRoom();
        });
      }
    },
    { id: note.id, clock: stageReviewClock, now: () => S.t },
  );
};
export const drawPins = () => {
  const box = S.el?.pins;
  if (!box) return;
  const s = get();
  const compose = noteComposeOf(s);
  const { compareVideoMode, compareVideo } = s;
  const compareVideoPath = compareVideo.status === "none" ? null : compareVideo.path;
  const own =
    compose?.pin &&
    (compose.kind !== "create" ||
      composeMatchesStageSpace(compose, compareVideoMode, compareVideoPath))
      ? compose.pin
      : null;
  const { pins: here, frame: frameNotes } = stageNotesHere();
  if (!here.length && !frameNotes.length && !own) {
    lastPinLayoutSig = "";
    if (pinEls.size) {
      for (const d of pinEls.values()) d.remove();
      pinEls.clear();
    }
    if (frameEls.size) {
      for (const d of frameEls.values()) d.remove();
      frameEls.clear();
    }
    if (frameStackEl) {
      frameStackEl.remove();
      frameStackEl = null;
    }
    return;
  }

  if (frameNotes.length) {
    if (!frameStackEl || frameStackEl.parentElement !== box) {
      frameStackEl = document.createElement("div");
      frameStackEl.className = "pin-stack";
      box.append(frameStackEl);
    }
    const nowFrame = new Set<string>();
    for (const f of frameNotes) {
      const key = `${f.id}|${Boolean(f.review)}|${f.text}`;
      nowFrame.add(key);
      let el = frameEls.get(key);
      if (!el) {
        el = document.createElement("div");
        el.className = "pin-frame";
        const dot = f.review
          ? stageReviewDot(box, f, "pin-frame-dot note-review-frame-dot")
          : document.createElement("span");
        if (f.review) el.dataset.review = "";
        else dot.className = "pin-frame-dot";
        const span = document.createElement("span");
        setStageNoteLabel(span, f);
        el.append(dot, span);
        frameEls.set(key, el);
        frameStackEl.append(el);
      }
      const fade = f.fade < 1 ? String(f.fade) : "";
      if (el.style.opacity !== fade) el.style.opacity = fade;
    }
    for (const [key, el] of frameEls)
      if (!nowFrame.has(key)) {
        el.remove();
        frameEls.delete(key);
      }
  } else if (frameEls.size || frameStackEl) {
    for (const d of frameEls.values()) d.remove();
    frameEls.clear();
    frameStackEl?.remove();
    frameStackEl = null;
  }

  const want: (ActivePinNote & { saved: boolean })[] = here.map((p) => ({
    ...p,
    saved: true,
  }));
  if (own)
    want.push({
      id: "",
      pin: own,
      text: noteDraftOf(get()).trim() || own.what,
      fade: 1,
      saved: false,
    });

  const now = new Set<string>();
  const items: {
    key: string;
    d: HTMLDivElement;
    p: (typeof want)[number];
    px: number;
    py: number;
    words: HTMLElement | null;
  }[] = [];

  for (const p of want) {
    const px = Number.isFinite(p.pin.x) ? Math.max(0.02, Math.min(0.98, p.pin.x)) : 0.04;
    const py = Number.isFinite(p.pin.y) ? Math.max(0.03, Math.min(0.97, p.pin.y)) : 0.06;
    const key = `${p.id}|${px}|${py}|${Boolean(p.review)}|${p.text}`;
    now.add(key);
    let d = pinEls.get(key);
    if (!d) {
      d = document.createElement("div");
      d.className = p.saved ? "pin saved" : "pin";
      d.style.left = `${px * 100}%`;
      d.style.top = `${py * 100}%`;
      if (p.text) {
        const i = document.createElement("i");
        setStageNoteLabel(i, p);
        if (pinWordsUp(py)) i.className = "up";
        d.append(i);
      }
      if (p.review) {
        d.dataset.review = "";
        d.append(stageReviewDot(box, p, "note-review-dot"));
      }
      pinEls.set(key, d);
      box.append(d);
    }
    const fade = p.fade < 1 ? String(p.fade) : "";
    if (d.style.opacity !== fade) d.style.opacity = fade;
    if (!p.saved && d !== box.lastChild) box.append(d);
    items.push({ key, d, p, px, py, words: d.querySelector("i") });
  }
  for (const [key, d] of pinEls)
    if (!now.has(key)) {
      d.remove();
      pinEls.delete(key);
    }

  if (!items.length) {
    lastPinLayoutSig = "";
    return;
  }
  const bw = box.clientWidth;
  const bh = box.clientHeight;
  const sig = `${bw}x${bh}|${items.map((it) => it.key).join("\n")}`;
  if (bw > 0 && bh > 0 && sig !== lastPinLayoutSig) {
    lastPinLayoutSig = sig;
    const layout = resolvePinLayout(
      items.map(({ p, px, py, words }) => ({
        x: px,
        y: py,
        labelWidth: words?.offsetWidth ?? 0,
        labelHeight: words?.offsetHeight ?? 0,
        dotRadius: p.saved ? 8 : 11,
      })),
      bw,
      bh,
    );
    items.forEach(({ d, words }, idx) => {
      const l = layout[idx];
      const dotT = l.dotDx || l.dotDy ? `${l.dotDx}px ${l.dotDy}px` : "";
      if (d.style.translate !== dotT) d.style.translate = dotT;
      if (words) {
        words.classList.remove("up");
        words.style.top = "50%";
        words.style.bottom = "auto";
        const wordT = `${l.labelX}px ${l.labelY}px`;
        if (words.style.translate !== wordT) words.style.translate = wordT;
      }
    });
  }
};
