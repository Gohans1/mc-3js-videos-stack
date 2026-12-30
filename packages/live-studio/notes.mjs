import { existsSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";

import { cliArgs, needFilm, numberArg, secondArg } from "./src/cli.mjs";
import { parseFileJson } from "./src/file-json.ts";
import { filmVersion } from "./src/film-version.mjs";
import { readLessonConfig } from "./src/lesson-settings.mjs";
import { LESSONS, lessonsFor } from "./src/lessons.mjs";
import { noteDetailFormat } from "./src/note-detail.mjs";
import {
  activeNoteWorkElapsedMs,
  approvalReviewLine,
  formattedNoteWork,
  noteFeedbackTags,
} from "./src/note-feedback-format.mjs";
import { NOTE_TYPES, noteTypes, REF_TEMPLATE_LABELS } from "./src/note-feedback.ts";
import { noteLessonFormat, toLearn } from "./src/note-format.mjs";
import { lastAiRating, lastReview } from "./src/note-review.ts";
import {
  isChoosing,
  lastRound,
  noteState,
  noteThread,
  STATES,
  wantedOptions,
  wholeNote,
} from "./src/note-state.mjs";
import { formatNoteWorkTime } from "./src/note-work.ts";
import { waitForNotes } from "./src/notes-wait.mjs";
import {
  deletedSaid,
  findNote,
  noteForRead,
  noteNumbers,
  readDeletedNotes,
  readNoteRows,
} from "./src/notes.mjs";
import { tell } from "./src/tell.mjs";

let ROOT = resolve(process.env.LIVE_PROJECT || process.cwd());
const reportAt = Date.now();

const loadNotes = (archived) => {
  const path = archived ? "notes/deleted.jsonl" : "notes/notes.jsonl";
  const active = readNoteRows(ROOT);
  const notes = archived ? readDeletedNotes(ROOT) : active;
  let whole = archived ? notes.filter(Boolean) : notes.filter(wholeNote);
  if (whole.length !== notes.length)
    console.error(`${notes.length - whole.length} malformed notes skipped: see ${path}`);
  const numbers = noteNumbers(ROOT);
  if (archived) {
    const activeIds = new Set(active.map((n) => n?.id));
    whole = [...new Map(whole.filter((n) => !activeIds.has(n.id)).map((n) => [n.id, n])).values()];
  }
  for (const n of whole) n.n = numbers.get(n.id)?.n ?? null;
  const deleted = [...numbers.values()].filter((x) => x.gone).length;
  return { notes: whole.map(noteForRead), deleted };
};

const DEFAULT_LIMIT = 15;
const MAX_LIMIT = 50;
const DEFAULT_WITHIN = 2;
const matchesType = (n, types) => {
  const topics = noteTypes(n);
  return types.every((type) => (type === "normal" ? topics.length === 0 : topics.includes(type)));
};
const matchesGrep = (n, needle) => {
  const hay = [
    n.id,
    n.n == null ? "" : `#${n.n}`,
    n.text,
    n.shotName,
    n.pin?.what,
    n.learned?.what,
    ...noteTypes(n),
    ...noteFeedbackTags(n),
    ...noteThread(n, { rewordings: true }).map((m) => m.text),
    ...(n.fixes ?? []).flatMap((f) => [
      f.what,
      f.noAfterReason,
      f.review?.text,
      f.review?.note,
      f.review?.template,
    ]),
    ...(n.asks ?? []).map((a) => a.text),
  ];
  return hay.some((part) => typeof part === "string" && part.toLowerCase().includes(needle));
};
const isOpen = (n) => noteState(n) === "open";
const isToFix = (n) => n.purpose !== "reference" && isOpen(n);
const wantsOptions = (n) => wantedOptions(n) !== undefined && (isOpen(n) || isFixing(n));
const isFixing = (n) => noteState(n) === "fixing";
const isBack = (n) => isOpen(n) && Boolean(n.fixes?.length);
const backKind = (n, thread = noteThread(n, { rewordings: true })) => {
  const last = thread.slice(thread.findLastIndex((m) => m.by === "ai") + 1).at(-1);
  return !last ? "plain" : last.reworded ? "reworded" : "answered";
};
const SORT_RANK = { back: 0, fixing: 1, open: 2, check: 3, done: 4 };
const rankOf = (n) => SORT_RANK[isBack(n) ? "back" : noteState(n)];
const byNumber = (a, b) => (a.n ?? 0) - (b.n ?? 0);
const writtenAt = (n) => (typeof n.at === "number" ? n.at : Date.parse(n.at));
const sortableWrittenAt = (n) => {
  const at = writtenAt(n);
  return Number.isFinite(at) ? at : -Infinity;
};
const byWritten = (a, b) => sortableWrittenAt(a) - sortableWrittenAt(b) || byNumber(a, b);
const SORT = {
  written: { label: "oldest first", cmp: byWritten },
  back: {
    label: "back-to-you first, then order written",
    cmp: (a, b) => rankOf(a) - rankOf(b) || byWritten(a, b),
  },
  film: { label: "earliest recorded second first", cmp: (a, b) => a.t - b.t || byWritten(a, b) },
  "film-reverse": {
    label: "latest recorded second first",
    cmp: (a, b) => b.t - a.t || byWritten(a, b),
  },
  newest: { label: "newest first", cmp: (a, b) => byWritten(b, a) },
};

const listEntry = (n) => {
  const tags = noteFeedbackTags(n);
  if (n.staleBuild === true) tags.push("older build");
  if (n.compareVideo?.path) {
    const file = n.compareVideo.path.split("/").pop() || n.compareVideo.path;
    tags.push(`compare ${file}`);
  }
  if (n.pin) tags.push(`tap ${n.pin.what ?? "?"}`);
  if (n.marks?.length)
    tags.push(`drew ${n.marks.length}${n.range ? ` over ${n.range[0]}-${n.range[1]}s` : ""}`);
  if (n.refs?.length)
    tags.push(`${n.refs.length} reference picture${n.refs.length > 1 ? "s" : ""}`);
  if (n.context?.playing) tags.push("while playing");
  const asked = (n.fixes ?? []).filter((f) => f.ask).length,
    tried = (n.fixes?.length ?? 0) - asked;
  if (tried) tags.push(`tried ${tried}x`);
  if (asked) tags.push(`asked ${asked}x`);
  if (n.asks?.length) tags.push(`creator answered ${n.asks.length}x`);
  if (n.remember) tags.push("remember");
  const state = noteState(n);
  if (isBack(n)) tags.push(backKind(n) === "reworded" ? "back to you: reworded" : "back to you");
  else if (state === "fixing") {
    const elapsedMs = activeNoteWorkElapsedMs(n, reportAt);
    tags.push(elapsedMs === undefined ? "fixing" : `fixing · ${formatNoteWorkTime(elapsedMs)}`);
  } else if (state !== "open")
    tags.push(
      state === "done"
        ? "done"
        : isChoosing(n)
          ? `waits for the creator's choice among ${lastRound(n).options.length} options`
          : "waits for the creator's answer",
    );
  if (wantsOptions(n)) tags.push(`wants ${wantedOptions(n) || "several"} options to choose from`);
  const number = n.n == null ? "" : `#${n.n} `;
  const time = n.time ?? `${n.t}s`;
  const shot = n.shot == null ? "" : ` shot ${n.shot}`;
  const at = n.at ? ` · written ${n.at}` : "";
  const lines = [
    `${number}${n.id} ${time}${shot}${at}${tags.length ? ` [${tags.join(", ")}]` : ""} ${n.text}`,
  ];
  for (const message of noteThread(n, { rewordings: true }).slice(1)) {
    const label = message.reworded
      ? "creator reworded it, it was"
      : message.by === "creator"
        ? "creator answered"
        : message.ask
          ? "you asked"
          : "tried";
    const words =
      message.by === "ai" && !message.ask && message.rating !== undefined
        ? `AI ${message.rating}/10${message.text ? ` · ${message.text}` : ""}`
        : message.text;
    const work = formattedNoteWork(message.work);
    lines.push(`  ${label}: ${words}${work ? ` · work ${work}` : ""}`);
    const approval = approvalReviewLine(message.review);
    if (approval) lines.push(`  ${approval}`);
  }
  if (n.learned) lines.push(`  learned (${SCOPE[n.learned.scope]}): ${n.learned.what}`);
  return lines.join("\n");
};

const noteNoun = (count) => `note${count === 1 ? "" : "s"}`;
const SCOPE = { film: "this film", all: "every film" };
const HELP_LESSONS_HERE = relative(ROOT, LESSONS).replaceAll("\\", "/");
const helpHasProjectLessons = resolve(join(ROOT, "lessons")) !== resolve(LESSONS);
const MAX_WAIT_MINUTES = 60;
const HELP = `The creator's notes from the studio, for the AI about to act on them. Run inside the film.
  bun run notes                 all states, oldest first; full text and replies, ${DEFAULT_LIMIT} notes per page
  bun run notes ID [ID ...]     everything about those notes (ID: the id, as mw6hr1fm, or the number, as 3 or #3): where
                                they tapped, the words, the actions, the version, pictures, and the parts of
                                ${helpHasProjectLessons ? `lessons/ (this film) and ${HELP_LESSONS_HERE}/ (every film), including nested .md folders,` : `${HELP_LESSONS_HERE}/ (including nested .md folders)`} Jev says the note needs — returning only file names and headings by line
                                (read those files directly for full details)
  --shot N                      only notes for this shot, with full detail
  --type TYPE                   ${NOTE_TYPES.slice(0, 6).join(", ")},
                                ${NOTE_TYPES.slice(6).join(", ")}; repeat to require all selected topics
  --rating SCORE                exact original feedback rating or reference priority (integer 1–10)
  --ai-rating SCORE             exact AI self-rating of an older note (integer 0–10)
  --purpose feedback|reference  repair feedback or reference focus
  --ref-template NAME           reference template (${Object.keys(REF_TEMPLATE_LABELS).join(", ")})
  --video PATH                  exact recorded video path, as shown in JSON compareVideo.path
  --review-rating SCORE         exact creator's score of an older note (integer 1–10)
  --ref-direction more|less|none  closer to ref, further from ref, or unset
  --key-action yes|no           filter narration timing markers
  --state open|fixing|check|done  to claim, being fixed (alias: claimed; includes elapsed time), waiting for the creator's choice or answer, or done
  --grep TEXT                   case-insensitive search across note text, replies/asks/fixes, id, and tags
  --from TIME / --to TIME      inclusive recorded playback bounds (seconds or mm:ss)
  --near TIME [--within SEC]    within SEC seconds of recorded playback TIME (default ±${DEFAULT_WITHIN}s)
  --since DATE / --until DATE   inclusive creation bounds (YYYY-MM-DD in UTC or ISO timestamp with timezone)
  --sort MODE                   written (default) or newest by creation; film or film-reverse by recorded second;
                                back puts reopened notes first
  --page N                      page number (default 1)
  --limit N                     notes per page (1–${MAX_LIMIT}, default ${DEFAULT_LIMIT})
  --wait MINUTES                block until the creator writes a note or gives one back (reopened, answered, or
                                options picked), then name them; gives up after MINUTES (at most ${MAX_WAIT_MINUTES}). Run it in the background after handing over a
                                draft, so new notes reach you without the creator typing "note"
  --deleted                     list recoverable deleted notes (restore with bun run note restore ID)
  --json                        return notes, total and page metadata without lesson lookup
  --no-lessons                  skip Jev lesson lookups when reading note details in text mode
  --done                        compatibility flag; all states are already included
  --cam                         include the film camera line in detail (always shown for free-camera notes)
For Reference focus, higher priority means closer matching. At 10/10, match the marked detail as faithfully as possible.
Lessons > AI Inspector previews the shared inputs/output without API calls; Run Jev is a manual opt-in.
Save writes notes/lessons-config.json (prompts, selection, output and CLI enable switch); matching results are cached.
A note may want pictures to choose from before any fix: send them with bun run options ID <list.json> (see bun run options --help).
Claim before working: bun run note claim ID. Submit the fix with bun run note done (see bun run note --help).`;
const fail = (message) => {
  console.error(`${message} (--help for more)`);
  process.exit(2);
};
const choice = (flag, value, choices) => {
  if (!choices.includes(value))
    fail(`unknown ${flag} ${JSON.stringify(value)}: expected ${choices.join(", ")}`);
  return value;
};
const dateArg = (flag, value) => {
  const date = Date.parse(value);
  const calendarDate = new Date(`${value.slice(0, 10)}T00:00:00Z`);
  if (
    !/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2}))?$/.test(
      value,
    ) ||
    !Number.isFinite(date) ||
    calendarDate.getUTCDate() !== Number(value.slice(8, 10))
  )
    fail(
      `${flag} takes YYYY-MM-DD or an ISO timestamp with timezone, got ${JSON.stringify(value)}`,
    );
  return flag === "--until" && value.length === 10 ? date + 86_399_999 : date;
};
const FILTER_FLAGS = [
  "--shot N",
  "--type TYPE",
  "--rating SCORE",
  "--ai-rating SCORE",
  "--purpose MODE",
  "--ref-template NAME",
  "--video PATH",
  "--review-rating SCORE",
  "--ref-direction MODE",
  "--key-action yes|no",
  "--state STATE",
  "--grep TEXT",
  "--from TIME",
  "--to TIME",
  "--near TIME",
  "--within SEC",
  "--since DATE",
  "--until DATE",
  "--page N",
  "--limit N",
];
const args = cliArgs(HELP, [
  ...FILTER_FLAGS,
  "--sort MODE",
  "--done",
  "--cam",
  "--json",
  "--no-lessons",
  "--deleted",
  "--wait MINUTES",
]);
ROOT = resolve(process.env.LIVE_PROJECT || process.cwd());
const PROJECT_LESSONS = join(ROOT, "lessons");
const hasProjectLessons = resolve(PROJECT_LESSONS) !== resolve(LESSONS);
const filters = {};
let sort = "written";
let cam = false;
let json = false;
let noLessons = false;
let archived = false;
let wait;
const ids = [];
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === "--done") continue;
  else if (a === "--cam") cam = true;
  else if (a === "--json") json = true;
  else if (a === "--no-lessons") noLessons = true;
  else if (a === "--deleted") archived = true;
  else if (a === "--wait") wait = numberArg(a, args[++i], { min: 0.1, max: MAX_WAIT_MINUTES });
  else if (a === "--shot" || a === "--limit" || a === "--page")
    filters[a.slice(2)] = numberArg(a, args[++i], {
      min: a === "--shot" ? 0 : 1,
      max: a === "--limit" ? MAX_LIMIT : Number.MAX_SAFE_INTEGER,
      int: true,
    });
  else if (a === "--type") (filters.type ??= []).push(choice(a, args[++i], NOTE_TYPES));
  else if (a === "--rating" || a === "--review-rating" || a === "--ai-rating")
    filters[a.slice(2)] = numberArg(a, args[++i], {
      min: a === "--ai-rating" ? 0 : 1,
      max: 10,
      int: true,
    });
  else if (a === "--purpose") filters.purpose = choice(a, args[++i], ["feedback", "reference"]);
  else if (a === "--ref-template")
    filters["ref-template"] = choice(a, args[++i], Object.keys(REF_TEMPLATE_LABELS));
  else if (a === "--video") filters.video = args[++i].replaceAll("\\", "/");
  else if (a === "--ref-direction")
    filters["ref-direction"] = choice(a, args[++i], ["more", "less", "none"]);
  else if (a === "--key-action")
    filters["key-action"] = choice(a, args[++i], ["yes", "no"]) === "yes";
  else if (a === "--state") {
    const raw = args[++i];
    filters.state = raw === "claimed" ? "fixing" : choice(a, raw, STATES);
  } else if (a === "--grep") {
    const raw = args[++i];
    if (!raw.trim()) fail("--grep takes non-empty search text");
    filters.grep = raw.toLowerCase();
  } else if (a === "--from" || a === "--to" || a === "--near" || a === "--within")
    filters[a.slice(2)] = secondArg(a, args[++i], { max: Number.MAX_VALUE });
  else if (a === "--since" || a === "--until") filters[a.slice(2)] = dateArg(a, args[++i]);
  else if (a === "--sort") sort = choice(a, args[++i], Object.keys(SORT));
  else if (a.startsWith("-")) {
    fail(`unknown option ${a}: bun run notes [ID ...] [options]`);
  } else {
    for (const part of a
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)) {
      const range = /^#?(\d+)\s*-\s*#?(\d+)$/.exec(part);
      if (range) {
        const lo = Number(range[1]),
          hi = Number(range[2]);
        if (lo > hi || hi - lo > 500) {
          console.error(`invalid note range ${part}: expected low-high (e.g. 7-11)`);
          process.exit(2);
        }
        for (let k = lo; k <= hi; k++) ids.push({ id: String(k), range: part });
      } else ids.push({ id: part, range: null });
    }
  }
}
const activeFilter = FILTER_FLAGS.find((flag) =>
  Object.hasOwn(filters, flag.split(" ")[0].slice(2)),
);
if (ids.length && activeFilter) fail(`give note IDs or ${activeFilter}, not both`);
const {
  shot,
  type: types,
  rating,
  "ai-rating": aiRating,
  purpose,
  "ref-template": refTemplate,
  video,
  "review-rating": reviewRating,
  "ref-direction": refDirection,
  "key-action": keyAction,
  state,
  grep,
  from = -Infinity,
  to = Infinity,
  near,
  within = DEFAULT_WITHIN,
  since,
  until,
  page = 1,
  limit = DEFAULT_LIMIT,
} = filters;
if (filters.within !== undefined && near === undefined) fail("--within requires --near");
if (types?.includes("normal") && types.some((type) => type !== "normal"))
  fail("--type normal means no topic, so it cannot be combined with another type");
if (from > to) fail("--from must be at or before --to");
if (since > until) fail("--since must be at or before --until");
if (!existsSync(join(ROOT, "notes/notes.jsonl"))) needFilm(ROOT);
if (wait !== undefined) {
  const fresh = await waitForNotes(() => readNoteRows(ROOT).filter(wholeNote), { minutes: wait });
  const numbers = noteNumbers(ROOT);
  const named = (list) =>
    list
      .map((n) => `#${numbers.get(n.id)?.n ?? n.id} "${String(n.text).trim().slice(0, 60)}"`)
      .join("; ");
  const kept = fresh.filter((n) => noteState(n) === "done");
  const toDo = fresh.filter((n) => noteState(n) !== "done");
  if (kept.length)
    console.log(`the creator kept option 1, so nothing is left to do: ${named(kept)}`);
  if (toDo.length)
    console.log(`${toDo.length} note${toDo.length > 1 ? "s" : ""} to answer: ${named(toDo)}`);
  if (!fresh.length) console.log(`no new or reopened note in ${wait} min`);
  console.log(
    toDo.length
      ? "next: bun run notes --state open"
      : `next: bun run notes --wait ${wait} waits ${fresh.length ? "for more" : "again"}`,
  );
  process.exit(0);
}
const { notes, deleted } = loadNotes(archived);
let pick;
if (ids.length) {
  const byKey = new Map(
    notes.flatMap((n) => [
      [n.id, n],
      ...(n.n === null
        ? []
        : [
            [`#${n.n}`, n],
            [String(n.n), n],
          ]),
    ]),
  );
  if (archived) for (const n of notes) byKey.set(n.id, n);
  const resolveId = (raw) => {
    if (byKey.has(raw)) return { note: byKey.get(raw) };
    if (raw.length >= 4 && !/^#?\d+$/.test(raw)) {
      const matches = notes.filter((n) => n.id.startsWith(raw));
      if (matches.length === 1) return { note: matches[0] };
      if (matches.length > 1) return { ambiguous: matches.map((n) => n.id) };
    }
    return { missing: true };
  };
  const resolved = ids.map(({ id, range }) => ({ id, range, ...resolveId(id) }));
  const rangeHits = new Set(resolved.filter((r) => r.range && r.note).map((r) => r.range));
  const emptyRanges = new Set();
  const bad = resolved.filter((r) => {
    if (r.note) return false;
    if (r.range) {
      if (rangeHits.has(r.range)) return false;
      if (emptyRanges.has(r.range)) return false;
      emptyRanges.add(r.range);
      return true;
    }
    return true;
  });
  if (bad.length) {
    const none = [];
    for (const r of bad) {
      if (r.range) {
        none.push(r.range);
        continue;
      }
      if (r.ambiguous) {
        console.error(
          `ambiguous note prefix "${r.id}": matches ${r.ambiguous.slice(0, 6).join(", ")}${r.ambiguous.length > 6 ? ` (+${r.ambiguous.length - 6} more)` : ""}`,
        );
        continue;
      }
      const x = findNote(ROOT, r.id);
      if (x?.gone && !archived) console.error(deletedSaid(x));
      else none.push(r.id);
    }
    if (none.length) console.error(`no such note: ${none.join(", ")} (the ids: bun run notes)`);
    process.exit(2);
  }
  const want = new Set(resolved.filter((r) => r.note).map((r) => r.note));
  pick = notes.filter((n) => want.has(n));
} else {
  pick = notes.filter(
    (n) =>
      (shot === undefined || n.shot === shot) &&
      (!types || matchesType(n, types)) &&
      (rating === undefined || n.rating === rating) &&
      (aiRating === undefined || lastAiRating(n) === aiRating) &&
      (!purpose || (n.purpose ?? "feedback") === purpose) &&
      (!refTemplate || n.refTemplate === refTemplate) &&
      (video === undefined || n.compareVideo?.path === video) &&
      (reviewRating === undefined || lastReview(n)?.rating === reviewRating) &&
      (refDirection === undefined || (n.refDirection ?? "none") === refDirection) &&
      (keyAction === undefined || (n.keyAction === true) === keyAction) &&
      (!state || noteState(n) === state) &&
      (!grep || matchesGrep(n, grep)) &&
      n.t >= from &&
      n.t <= to &&
      (near === undefined ||
        Math.abs(n.t - near) <= within + Number.EPSILON * Math.max(near, within)) &&
      (since === undefined || writtenAt(n) >= since) &&
      (until === undefined || writtenAt(n) <= until),
  );
}
const shotCount = () => {
  try {
    const rel = parseFileJson(readFileSync(join(ROOT, "package.json"), "utf8"))["live-studio"]
      ?.shotsTimeline;
    return rel ? parseFileJson(readFileSync(join(ROOT, rel), "utf8")).length : null;
  } catch {
    return null;
  }
};
const ordered = pick.toSorted(SORT[sort].cmp);
const paginated = ids.length === 0;
const pages = paginated ? Math.max(1, Math.ceil(ordered.length / limit)) : 1;
const start = (page - 1) * limit;
const shown = paginated ? ordered.slice(start, start + limit) : ordered;
const nextPage = page < pages ? page + 1 : null;
const previousPage = page > 1 ? Math.min(page - 1, pages) : null;
const pageInfo = `Page ${page}/${pages}, ${shown.length} of ${ordered.length} matching ${noteNoun(ordered.length)}`;
const printPages = () => {
  const pageArgs = args.filter((arg, index) => arg !== "--page" && args[index - 1] !== "--page");
  const quoted = pageArgs.map((arg) =>
    /^[\w./:+-]+$/.test(arg)
      ? arg
      : `'${arg.replaceAll("'", process.platform === "win32" ? "''" : "'\\''")}'`,
  );
  const cmd = (number) => ["bun run notes", ...quoted, "--page", number].join(" ");
  if (previousPage) console.log(`Previous page: ${cmd(previousPage)}`);
  if (nextPage) console.log(`Next page: ${cmd(nextPage)}`);
};
if (json) {
  const rows = shown.map((n) => {
    const { n: number, t: recordedTime, time: recordedTimecode, cam: camera, ...note } = n;
    const topics = noteTypes(n);
    const elapsedMs = archived ? undefined : activeNoteWorkElapsedMs(n, reportAt);
    return {
      ...note,
      number,
      type: topics[0] ?? "normal",
      types: topics,
      state: noteState(n),
      recordedTime,
      recordedTimecode,
      ...(elapsedMs === undefined ? {} : { elapsedMs }),
      ...(camera && (cam || n.freeCam) ? { cam: camera } : {}),
    };
  });
  const pagination = paginated ? { page, limit, pages, nextPage, previousPage } : {};
  await Bun.write(
    Bun.stdout,
    JSON.stringify({ notes: rows, total: ordered.length, ...pagination }) + "\n",
  );
  process.exit(0);
}
if (archived) {
  console.log(`${ordered.length} deleted notes. Restore one: bun run note restore ID`);
  if (paginated) console.log(pageInfo);
  for (const note of shown) console.log(listEntry(note));
  if (paginated) printPages();
  process.exit(0);
}
const lessonConfig = readLessonConfig(ROOT);
const { learnPrompt } = noteLessonFormat({
  root: ROOT,
  dir: LESSONS,
  projectDir: PROJECT_LESSONS,
  config: lessonConfig,
});

const currentVersion = filmVersion(ROOT);
const formatDetail = noteDetailFormat({
  root: ROOT,
  dir: LESSONS,
  projectDir: PROJECT_LESSONS,
  config: lessonConfig,
  currentVersion,
  reportAt,
});
const detail = (n, showCam, lessons) => console.log(formatDetail(n, showCam, lessons).join("\n"));

if (shot !== undefined && !pick.length) {
  const count = shotCount();
  console.log(
    `no matching notes on shot ${shot}${count !== null && shot >= count ? `; the film has shots 0-${count - 1}` : ""}`,
  );
}
if (ids.length || shot !== undefined) {
  if (paginated) console.log(pageInfo);
  const lessons = noLessons
    ? new Map()
    : await lessonsFor(
        shown.filter((n) => isOpen(n) || isFixing(n) || toLearn(n)),
        {
          dir: LESSONS,
          ...(hasProjectLessons ? { projectDir: PROJECT_LESSONS } : {}),
          cache: join(ROOT, "notes/lessons-cache.json"),
          config: lessonConfig,
        },
      );
  for (const n of shown) detail(n, cam, lessons.get(n.id));
  if (paginated) printPages();
  const nums = shown.map((n) => `#${n.n}`);
  if (shown.length)
    await tell(ROOT, {
      say:
        shot !== undefined
          ? `Reading the notes on shot ${shot} (${shown.length} of ${ordered.length}): ${nums.join(", ")}`
          : shown.length === 1
            ? `Reading note ${nums[0]}: "${shown[0].text}"`
            : `Reading notes ${nums.join(", ")}`,
      notes: shown.map((n) => n.id),
    });
  const pickedPicks = [...lessons.values()].flatMap((l) => l.picks ?? []);
  const picked = [
    ...new Set(
      pickedPicks.map((p) =>
        hasProjectLessons && p.scope && p.rel
          ? `${p.scope}:${p.rel}`
          : relative(LESSONS, join(LESSONS, "..", p.path)).replaceAll("\\", "/"),
      ),
    ),
  ];
  if (picked.length) {
    const pickedNames = [
      ...new Set(
        pickedPicks.map((p) =>
          hasProjectLessons && p.scope && p.rel
            ? `${p.rel} (${p.scope === "film" ? "this film" : "every film"})`
            : relative(LESSONS, join(LESSONS, "..", p.path)).replaceAll("\\", "/"),
        ),
      ),
    ];
    await tell(ROOT, {
      say: `Jev picked the lessons ${pickedNames.join(", ")}`,
      lessons: picked,
      notes: shown.filter((n) => lessons.get(n.id)?.picks?.length).map((n) => n.id),
    });
  }
  const todo = shown.find((n) => isToFix(n) || isFixing(n)),
    learn = shown.find(toLearn);
  const hasCheck = shown.some((n) => noteState(n) === "check");
  const afterTheFix = async (note) => {
    const done = `bun run note done ${note.id}`;
    const { noteMoment } = await import("../../scripts/at.ts");
    const { spanAround } = await import("./src/draft-after.mjs");
    let second, span;
    try {
      second = noteMoment(ROOT, note.id)?.heard;
      span = second >= 0 && !note.freeCam && spanAround(ROOT, second);
    } catch (error) {
      return `bun run check, then bun run notes ${note.id} again for the span to render: the film does not read now (${error.message})`;
    }
    if (span)
      return `bun run render clip --span ${span}, then ${done} (the After picture comes from the draft or that span; a sound-only fix needs no render, add --no-after "<reason>")`;
    const why = note.freeCam
      ? "it was written through the free camera, which no render shows"
      : second >= 0
        ? `its ${second.toFixed(2)} s is past the film's end`
        : "it has no second";
    return `${done} --after <a picture you draw> or --no-after "<reason>", since ${why}`;
  };
  if (shown.length)
    console.log(
      todo
        ? isFixing(todo)
          ? wantsOptions(todo)
            ? `\nnext: make the pictures (bun run at ${todo.id} locates the feedback), then bun run options ${todo.id} <list.json>. Option 1 is the one you would take: build it into the film first.`
            : `\nnext: bun run at ${todo.id} locates the feedback. After the fix, ${await afterTheFix(todo)}.`
          : `\nnext: bun run note claim ${todo.id} before working. bun run at ${todo.id} locates the feedback.`
        : learn
          ? `\nnext: keep the rule as said above, then bun run note learned ${learn.id} "the rule, where"`
          : `\nnext: ${hasCheck ? "these notes wait for the creator; " : shown.every((n) => n.purpose === "reference") ? "these notes describe the reference; " : "these notes are done; "}to-fix notes: bun run notes --purpose feedback --state open`,
    );
} else {
  console.log(
    `${ordered.length} ${noteNoun(ordered.length)} of ${notes.length}${deleted ? ` (#N counts the ${deleted} the creator deleted too, so a number never moves to another note)` : ""}, ${SORT[sort].label}. Film now: ${currentVersion}. Detail: bun run notes ID ...\n${pageInfo}\n`,
  );
  for (const n of shown) console.log(listEntry(n));
  printPages();
  await tell(ROOT, {
    say: `Reading notes: ${shown.length} of ${ordered.length} matching`,
  });
  const learn = shown.filter(toLearn);
  if (learn.length) {
    console.log(
      `\nThe creator asked you to remember these: ${learnPrompt()} bun run note learned ID "the rule, where"`,
    );
    for (const n of learn)
      console.log(`${n.n == null ? n.id : `#${n.n}`} (${SCOPE[n.remember.scope]})`);
  }
  const first = shown.find((n) => isToFix(n) || isFixing(n));
  if (shown.length)
    console.log(
      first
        ? `\nnext: bun run notes ${first.id} (#${first.n} in full: where they tapped, the words, what was tried, and the matching lesson file names + headings — read those lesson files directly for full details)`
        : learn.length
          ? `\nnext: keep the rule as said above, then bun run note learned ${learn[0].id} "the rule, where"`
          : "\nnext: no notes to fix on this page",
    );
}
