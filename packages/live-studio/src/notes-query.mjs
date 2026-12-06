import { createBrotliJsonSlot } from "./json-slot.mjs";
import { noteForRead, noteNumbers } from "./notes.mjs";

const SUMMARY_KEYS = [
  "id",
  "at",
  "time",
  "srcT",
  "frame",
  "text",
  "done",
  "approved",
  "rating",
  "state",
  "shot",
  "shotName",
  "img",
  "crop",
  "strip",
  "types",
  "asks",
  "refDirection",
  "staleBuild",
];

const summarizeNote = (note) => {
  const out = {};
  for (const k of SUMMARY_KEYS) {
    if (note[k] !== undefined) out[k] = note[k];
  }
  return out;
};

export const countNotesByDone = (rows) => {
  let done = 0;
  for (const row of rows) if (row?.done) done++;
  return { open: rows.length - done, done, total: rows.length };
};

export const projectNotesForQuery = (
  rows,
  { view = "all", fields = "full", offset = 0, limit = null } = {},
) => {
  let filtered = rows;
  if (view === "open") filtered = rows.filter((n) => !n.done);
  else if (view === "done") filtered = rows.filter((n) => Boolean(n.done));
  if (offset > 0 || (limit !== null && limit >= 0)) {
    const end = limit !== null && limit >= 0 ? offset + limit : undefined;
    filtered = filtered.slice(offset, end);
  }
  return fields === "summary"
    ? filtered.map((row) => summarizeNote(noteForRead(row)))
    : filtered.map((row) => noteForRead(row));
};

export const parseNotesQuery = (c) => {
  const rawView = c.req.query("view");
  const view = rawView === "open" || rawView === "done" ? rawView : "all";
  const fields = c.req.query("fields") === "summary" ? "summary" : "full";
  const rawOffset = c.req.query("offset");
  const rawLimit = c.req.query("limit");
  const offset = rawOffset !== undefined ? Math.max(0, Number.parseInt(rawOffset, 10) || 0) : 0;
  const parsedLimit = rawLimit !== undefined ? Number.parseInt(rawLimit, 10) : NaN;
  const limit = Number.isFinite(parsedLimit) && parsedLimit >= 0 ? parsedLimit : null;
  return { view, fields, offset, limit, key: `${view}:${fields}:${offset}:${limit ?? ""}` };
};

const MAX_QUERY_SLOTS = 32;

export const createNotesGetHandler = ({ getDir, readNotes, getStamp }) => {
  const slots = new Map();
  let countsCache = null;

  return (c) => {
    const dir = getDir();
    let numsJson = null;
    if (dir) {
      const nums = {};
      for (const [id, v] of noteNumbers(dir)) if (!v.gone) nums[id] = v.n;
      numsJson = JSON.stringify(nums);
    }
    const q = parseNotesQuery(c);
    let slot = slots.get(q.key);
    if (slot) {
      slots.delete(q.key);
      slots.set(q.key, slot);
    } else {
      if (slots.size >= MAX_QUERY_SLOTS) {
        const oldest = slots.keys().next().value;
        if (oldest !== undefined) slots.delete(oldest);
      }
      slot = createBrotliJsonSlot({ noStore: true });
      slots.set(q.key, slot);
    }
    const stamp = typeof getStamp === "function" ? getStamp() : null;
    if (stamp === null) {
      const rows = readNotes();
      const countsJson = JSON.stringify(countNotesByDone(rows));
      const rawStr = JSON.stringify(projectNotesForQuery(rows, q));
      return slot(
        c,
        (entry) =>
          entry.rawStr === rawStr &&
          entry.numsJson === numsJson &&
          entry.countsJson === countsJson,
        () => Buffer.from(rawStr),
        { rawStr, numsJson, countsJson },
        {
          ...(numsJson !== null ? { "x-note-numbers": numsJson } : {}),
          "x-note-counts": countsJson,
        },
      );
    }
    if (countsCache?.stamp !== stamp) {
      countsCache = { stamp, json: JSON.stringify(countNotesByDone(readNotes())) };
    }
    const countsJson = countsCache.json;
    return slot(
      c,
      (entry) =>
        entry.stamp === stamp && entry.numsJson === numsJson && entry.countsJson === countsJson,
      () => Buffer.from(JSON.stringify(projectNotesForQuery(readNotes(), q))),
      { stamp, numsJson, countsJson },
      {
        ...(numsJson !== null ? { "x-note-numbers": numsJson } : {}),
        "x-note-counts": countsJson,
      },
    );
  };
};
