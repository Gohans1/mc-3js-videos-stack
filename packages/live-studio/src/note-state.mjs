import { MAX_FOV, MIN_FOV } from "film-kit/lens";

import { applyNoteReview } from "./note-review.ts";
import { noteWorkElapsedMs } from "./note-work.ts";

export const STATES = ["open", "fixing", "check", "done"];
export const noteState = (n) => (STATES.includes(n.state) ? n.state : n.done ? "done" : "open");
export const wholeNote = (n) =>
  n !== null &&
  typeof n === "object" &&
  "id" in n &&
  "t" in n &&
  "text" in n &&
  "shot" in n &&
  "time" in n;

const to = (n, state) => {
  n.state = state;
  n.done = state === "check" || state === "done";
  if (state !== "fixing") delete n.claimedAt;
};
const lastFix = (n) => n.fixes?.at(-1);
const referenceFixIssue =
  "this reference cue guides matching the source and cannot be marked fixed";

export const fixIssue = (n, fix) => {
  if (n.purpose === "reference") return referenceFixIssue;
  const rating = fix?.rating;
  const state = noteState(n);
  if (fix?.amend) {
    if (fix?.ask) return "cannot amend a fix as an AI question";
    if (rating !== undefined && (!Number.isInteger(rating) || rating < 0 || rating > 10)) {
      return "the AI self-score must be a whole number from 0 to 10";
    }
    if (state !== "check") return "only a fix waiting for the creator's check can be amended";
    const prev = lastFix(n);
    if (!prev || prev.ask) return "no pending fix to amend";
    return;
  }
  if (fix?.ask) {
    if (rating !== undefined) return "an AI question takes no self-score";
    if (typeof fix.what !== "string" || !fix.what.trim()) return "a question needs words";
  } else if (rating === undefined) {
    return "a fix needs an AI self-score (use --rating 0–10)";
  } else if (!Number.isInteger(rating) || rating < 0 || rating > 10) {
    return "the AI self-score must be a whole number from 0 to 10";
  }
  if (state === "done")
    return "this note is done, closed by the creator: it is yours again only when they reopen it";
  if (state === "check") {
    if (lastFix(n)?.ask)
      return "this note waits for the creator's answer to your question: it is yours again when they answer";
    if (fix?.ask) return "this note's fix waits for the creator's check: ask if they reopen it";
  } else if (!fix?.ask && (state !== "fixing" || noteWorkElapsedMs(n.claimedAt) === undefined))
    return "claim this note first (bun run note claim ID)";
  if (fix?.claimedAt !== undefined && fix.claimedAt !== n.claimedAt)
    return "this note's claim changed; read it again";
};

const cleanFixCam = (cam) => {
  if (!cam || typeof cam !== "object" || !Array.isArray(cam.p) || !Array.isArray(cam.l))
    return null;
  if (cam.p.length < 3 || cam.l.length < 3) return null;
  const p = cam.p.slice(0, 3).map(Number);
  const l = cam.l.slice(0, 3).map(Number);
  if (!p.every(Number.isFinite) || !l.every(Number.isFinite)) return null;
  const out = { p, l };
  if (
    typeof cam.fov === "number" &&
    Number.isFinite(cam.fov) &&
    cam.fov >= MIN_FOV &&
    cam.fov <= MAX_FOV
  )
    out.fov = +cam.fov.toFixed(2);
  if (
    typeof cam.roll === "number" &&
    Number.isFinite(cam.roll) &&
    Math.abs(cam.roll) <= Math.PI + 1e-4
  )
    out.roll = +cam.roll.toFixed(4);
  if (typeof cam.wave === "number" && Number.isFinite(cam.wave) && cam.wave >= 0)
    out.wave = +cam.wave.toFixed(3);
  return out;
};

const appendFix = (n, fix, at) => {
  const entry = { what: typeof fix.what === "string" ? fix.what : "", at };
  if (fix.rating !== undefined) entry.rating = fix.rating;
  if (fix.checkpoint !== undefined) entry.checkpoint = fix.checkpoint;
  if (fix.ask) entry.ask = true;
  if (!fix.ask && noteState(n) === "fixing") {
    const elapsedMs = noteWorkElapsedMs(n.claimedAt, Date.parse(at));
    if (elapsedMs !== undefined) entry.work = { startedAt: n.claimedAt, elapsedMs };
  }
  if (typeof fix.after === "string" && fix.after.trim()) entry.after = fix.after.trim();
  if (typeof fix.noAfterReason === "string" && fix.noAfterReason.trim())
    entry.noAfterReason = fix.noAfterReason.trim();
  if (typeof fix.t === "number" && Number.isFinite(fix.t) && fix.t >= 0)
    entry.t = +fix.t.toFixed(3);
  const cam = cleanFixCam(fix.cam);
  if (cam) entry.cam = cam;
  n.fixes = [...(n.fixes ?? []), entry];
  to(n, "check");
};

const amendLastFix = (n, fix, at) => {
  const prev = lastFix(n);
  if (!prev) return;
  if (typeof fix.what === "string" && fix.what.length > 0) prev.what = fix.what;
  if (fix.rating !== undefined) prev.rating = fix.rating;
  if (fix.checkpoint !== undefined) prev.checkpoint = fix.checkpoint;
  if (typeof fix.after === "string" && fix.after.trim()) {
    prev.after = fix.after.trim();
    delete prev.noAfterReason;
  }
  if (typeof fix.noAfterReason === "string" && fix.noAfterReason.trim()) {
    prev.noAfterReason = fix.noAfterReason.trim();
    delete prev.after;
  }
  if (typeof fix.t === "number" && Number.isFinite(fix.t) && fix.t >= 0) {
    prev.t = +fix.t.toFixed(3);
  }
  const cam = cleanFixCam(fix.cam);
  if (cam) prev.cam = cam;
  prev.amendedAt = at;
};

const STEPS = {
  claim: (n, claim, at) => {
    if (claim !== true) return "claim must be true";
    if (n.purpose === "reference") return "a reference cue cannot be claimed for repair";
    const state = noteState(n);
    if (state === "fixing") return "this note is already being fixed";
    if (state !== "open") return "only an open note can be claimed";
    n.claimedAt = at;
    to(n, "fixing");
  },
  release: (n, release) => {
    if (release !== true) return "release must be true";
    if (noteState(n) !== "fixing") return "this note has no active claim";
    to(n, "open");
  },
  fix: (n, fix, at) => {
    const why = fixIssue(n, fix);
    if (why) return why;
    if (fix?.amend) amendLastFix(n, fix, at);
    else appendFix(n, fix, at);
  },
  done: (n, done, at) => {
    if (!done) return to(n, "open");
    const state = noteState(n);
    if (state === "done") return;
    if (n.purpose === "reference") return referenceFixIssue;
    if (state === "check") return "this note waits for the creator's check or answer";
    appendFix(n, { what: "marked done" }, at);
  },
  approve: (n, _, at) => {
    if (noteState(n) !== "check") return "nothing to approve: the AI has not answered this note";
    if (lastFix(n)?.ask) return "the AI asked a question here: answer it (again) instead";
    n.approved = at;
    to(n, "done");
  },
  review: applyNoteReview,
  again: (n, text, at) => {
    if (typeof text !== "string" || !text.trim()) return "again takes the creator's words";
    n.asks = [...(n.asks ?? []), { text, at }];
    to(n, "open");
  },
  text: (n, text, at) => {
    if (typeof text !== "string") return "text takes the note's new words";
    if (text !== n.text) n.edits = [...(n.edits ?? []), { at, was: n.text }];
    n.text = text;
    to(n, "open");
  },
  remember: (n, scope, at) => {
    if (scope === null) delete n.remember;
    else if (scope === "film" || scope === "all") n.remember = { scope, at };
    else return 'remember takes "film", "all" or null';
  },
  learned: (n, learned, at) => {
    if (!n.remember) return "the creator never asked to remember this note";
    if (typeof learned?.what !== "string" || !learned.what.trim())
      return "learned says what was kept and where";
    n.learned = { what: learned.what, scope: n.remember.scope, at };
  },
};

export const applyChange = (n, change, at = new Date().toISOString()) => {
  const keys = Object.keys(change);
  if (keys.length !== 1 || !STEPS[keys[0]])
    return { ok: false, why: `one of ${Object.keys(STEPS).join(", ")}, got ${keys.join(", ")}` };
  const why = STEPS[keys[0]](n, change[keys[0]], at);
  return why ? { ok: false, why } : { ok: true };
};

export const noteThread = (n, { rewordings = false } = {}) => [
  { by: "creator", text: n.text, at: n.at ?? "" },
  ...[
    ...(n.fixes ?? []).map((f) => ({
      by: "ai",
      text: f.what,
      at: f.at ?? "",
      ask: !!f.ask,
      checkpoint: f.checkpoint,
      ...(f.rating !== undefined ? { rating: f.rating } : {}),
      ...(f.after ? { after: f.after } : {}),
      ...(f.noAfterReason ? { noAfterReason: f.noAfterReason } : {}),
      ...(typeof f.t === "number" ? { t: f.t } : {}),
      ...(f.cam ? { cam: f.cam } : {}),
      ...(f.review ? { review: f.review } : {}),
      ...(f.work ? { work: f.work } : {}),
    })),
    ...(n.asks ?? []).map((a) => ({ by: "creator", text: a.text, at: a.at })),
    ...(rewordings
      ? (n.edits ?? []).map((e) => ({ by: "creator", text: e.was, at: e.at ?? "", reworded: true }))
      : []),
  ].toSorted((a, b) => (a.at > b.at) - (a.at < b.at)),
];

export const WORD_NEAR = 1.5;
