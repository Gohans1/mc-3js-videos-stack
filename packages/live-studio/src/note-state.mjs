import { MAX_FOV, MIN_FOV } from "film-kit/lens";

import { noteWorkElapsedMs } from "./note-work.ts";

export const STATES = ["open", "fixing", "check", "done"];
export const FEWEST_OPTIONS = 1;
export const MOST_OPTIONS = 20;
const lastFix = (n) => n.fixes?.at(-1);
export const lastRound = (n) => n.rounds?.at(-1);

export const isChoosing = (n) =>
  n.state === "check" && Boolean(lastRound(n)) && lastRound(n).answeredAt === undefined;
export const isAsking = (n) => n.state === "check" && !isChoosing(n) && Boolean(lastFix(n)?.ask);

export const stands = (n) => n.purpose === "always" || n.purpose === "rule";

const waitedForAScore = (n) => n.state === "check" && !isChoosing(n) && !isAsking(n);

export const noteState = (n) => {
  if (waitedForAScore(n)) return "done";
  return STATES.includes(n.state) ? n.state : n.done ? "done" : "open";
};
export const wantedOptions = (n) => (n.wantsOptions >= 0 ? n.wantsOptions : undefined);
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
  delete n.tookBackAt;
  if (state !== "fixing") delete n.claimedAt;
};
const referenceFixIssue =
  "this reference cue guides matching the source and cannot be marked fixed";
const STANDS = "this says what must always be so: there is nothing to fix, only to keep in mind";
const WAITS = "this note waits for the creator: it is yours again when they answered";
const TOOK_BACK =
  "the creator took back what you work from: read this note again (bun run notes ID)";
const REPAIR_STEPS = ["claim", "fix", "done", "options", "pick", "wantsOptions"];

export const fixIssue = (n, fix) => {
  if (stands(n)) return STANDS;
  if (n.purpose === "reference") return referenceFixIssue;
  const state = noteState(n);
  if (fix?.amend) {
    if (fix.ask) return "cannot amend a fix as an AI question";
    if (state !== "done" || !lastFix(n))
      return "only a fix you handed in, of a note that is done, can be amended";
    return;
  }
  if (n.tookBackAt) return TOOK_BACK;
  if (fix?.ask && !fix.what?.trim?.()) return "a question needs words";
  if (state === "done")
    return "this note is done: it is yours again when the creator reopens it (bun run note edit ID changes the fix you handed in)";
  if (isAsking(n) || isChoosing(n)) return WAITS;
  if (fix?.ask) return;
  if (wantedOptions(n) !== undefined)
    return "the creator wants pictures to choose from first: bun run options ID <list.json> (bun run options --help)";
  if (state !== "fixing" || noteWorkElapsedMs(n.claimedAt) === undefined)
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
  to(n, fix.ask ? "check" : "done");
};

const amendLastFix = (n, fix, at) => {
  const prev = lastFix(n);
  if (!prev) return;
  const after = fix.after?.trim();
  const reason = fix.noAfterReason?.trim();
  appendFix(
    n,
    {
      what: fix.what || prev.what,
      checkpoint: fix.checkpoint ?? prev.checkpoint,
      after: after || (reason ? undefined : prev.after),
      noAfterReason: reason || (after ? undefined : prev.noAfterReason),
      t: Number.isFinite(fix.t) && fix.t >= 0 ? fix.t : prev.t,
      cam: cleanFixCam(fix.cam) ?? prev.cam,
    },
    at,
  );
  if (!prev.work) return;
  n.fixes.at(-1).work = prev.work;
  delete prev.work;
};

const OPTION_WORDS = ["name", "picture", "why", "make", "did"];

const sendOptions = (n, sent, at) => {
  if (n.purpose === "reference") return referenceFixIssue;
  if (n.tookBackAt) return TOOK_BACK;
  if (noteState(n) === "done")
    return "this note is done: it is yours again when the creator reopens it";
  const against = sent?.against ?? [];
  const options = [];
  for (const item of sent?.options ?? []) {
    const option = {};
    for (const key of OPTION_WORDS) {
      const text = typeof item?.[key] === "string" ? item[key].trim() : "";
      if (text) option[key] = text;
    }
    if (!option.name) return `option ${options.length + 1} needs its name`;
    if (!options.length && !option.did)
      return "option 1 is the one you would take: build it into the film first, then say what you changed in its did";
    if (options.length && option.did)
      return `option ${options.length + 1} has a did, but only option 1 is in the film`;
    if (item.breaks) {
      if (!against.length)
        return `option ${options.length + 1} breaks something: name what in against`;
      option.breaks = true;
    }
    options.push(option);
  }
  if (!options.length || options.length > MOST_OPTIONS)
    return `a note takes 1 to ${MOST_OPTIONS} options at a time, got ${options.length}`;
  n.rounds = [
    ...(n.rounds ?? []),
    {
      at,
      ...(sent.text?.trim() ? { text: sent.text.trim() } : {}),
      ...(against.length ? { against } : {}),
      options,
    },
  ];
  to(n, "check");
};

const withPictures = (said, from) => {
  for (const key of ["refs", "drawn"]) if (from?.[key]?.length) said[key] = from[key];
  return said;
};

const keepsFilm = (round, picked, pick) =>
  round.answeredAt === undefined &&
  Boolean(round.options[0].did) &&
  picked.length === 1 &&
  picked[0] === 1 &&
  !pick.text?.trim() &&
  pick.wantsOptions === undefined &&
  !pick.refs?.length &&
  !pick.drawn?.length;

const pickOptions = (n, pick, at) => {
  const round = lastRound(n);
  if (!round) return "this note has no options to choose from";
  if (round.at !== pick?.round) return "the AI sent new options since: choose from those";
  const picked = pick.picked ?? [];
  const count = round.options.length;
  if (
    new Set(picked).size !== picked.length ||
    !picked.every((k) => Number.isInteger(k) && k >= 1 && k <= count)
  )
    return `a choice is the number of an option, from 1 to ${count}, once`;
  const words = pick.text?.trim() ?? "";
  const adds = Boolean(pick.refs?.length || pick.drawn?.length);
  if (!picked.length && !words && pick.wantsOptions === undefined && !adds)
    return "choose an option, or say what you want";
  const { words: _before, ...rest } = round;
  n.rounds = [
    ...n.rounds.slice(0, -1),
    { ...rest, picked, answeredAt: at, ...(words ? { words } : {}) },
  ];
  const names = picked.map((k) => `${k} (${round.options[k - 1].name})`).join(", ");
  const said = names ? `Picked ${names}` : "None of these";
  const alone = names ? `${said}.` : "No option picked: see what they drew or added.";
  const answer = { text: words ? `${said}: ${words}` : alone, at };
  n.asks = [...(n.asks ?? []), withPictures(answer, pick)];
  if (pick.wantsOptions === undefined) delete n.wantsOptions;
  else n.wantsOptions = pick.wantsOptions;
  if (keepsFilm(round, picked, pick))
    appendFix(n, { what: round.options[0].did, after: round.options[0].picture, t: n.t }, at);
  else to(n, "open");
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
    if (state === "check") return WAITS;
    appendFix(n, { what: "marked done" }, at);
  },
  options: sendOptions,
  pick: pickOptions,
  wantsOptions: (n, count) => {
    if (count === null) delete n.wantsOptions;
    else if (count === 0 || (Number.isInteger(count) && count >= FEWEST_OPTIONS && count <= MOST_OPTIONS))
      n.wantsOptions = count;
    else
      return `wantsOptions takes ${FEWEST_OPTIONS} to ${MOST_OPTIONS}, 0 for as many as make sense, or null`;
  },
  again: (n, said, at) => {
    const text = typeof said === "string" ? said : said?.text;
    if (typeof text !== "string" || !text.trim()) return "again takes the creator's words";
    n.asks = [...(n.asks ?? []), withPictures({ text, at }, said)];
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
  if (stands(n) && REPAIR_STEPS.includes(keys[0])) return { ok: false, why: STANDS };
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
