import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { cliArgs, needFilm, numberArg } from "./src/cli.mjs";
import { draftFrame, soundOnlyChange } from "./src/draft-after.mjs";
import { markDone, resolveNote, sendChange } from "./src/note-cli.mjs";
import { formattedNoteWork, noteFeedbackTags } from "./src/note-feedback-format.mjs";
import { REVIEW_PASS_SCORE } from "./src/note-review.ts";
import { fixIssue, noteState } from "./src/note-state.mjs";
import { createNotes, noteNumbers, readDeletedNotes, readNoteRows } from "./src/notes.mjs";
import { tell } from "./src/tell.mjs";

const NOTES_CLI = fileURLToPath(new URL("./notes.mjs", import.meta.url));

const HELP = `Work on a creator's note inside the film. ID: the id or number listed by bun run notes.
  bun run note list [args...]               alias for bun run notes (list/filter notes)
  bun run note claim ID [ID ...]            claim before working; starts the fixing timer (supports multiple IDs)
  bun run note release ID [ID ...]          return unfinished fixes to open (supports multiple IDs)
  bun run note done ID [ID ...] --rating <0–10>
                                            self-score the fix. The After picture is the frame of renders/draft_video.mp4,
                                            or of the newest current renders/span_*.mp4 when the draft cannot give it,
                                            at the note's heard second (bun run at '#N'): open the printed file to check
                                            the fix. Refused, with the span to render, when neither shows your latest
                                            edits, and when only sound changed since the claim (pass --no-after).
                                            Supports multiple IDs (space- or comma-separated).
  bun run note done ID [ID ...] --rating <0–10> --after <image>
                                            your own After picture (.png, .jpg, .webp): for a free-camera note or when
                                            the target moved. If the note's original angle no longer shows it,
                                            capture from a custom pose (bun run render stills --inspect px,py,pz,lx,ly,lz,fov --at <s>)
                                            and pass --cam px,py,pz,lx,ly,lz[,fov] --t <s> so clicking After flies straight there.
  bun run note done ID [ID ...] --rating <0–10> --no-after "<reason>"
                                            fixed without an After image (e.g. sound-only or non-visual change): must state why.
                                            done stops the timer; never pass both --after and --no-after.
                                            An optional description follows ID.
                                            On a note whose fix still waits for the check, done replaces that fix
                                            (new score, text and picture); the earlier one stays in the history.
  bun run note edit ID [options] [text]     change a pending fix while it waits for the check (same as done --amend):
                                            what you do not name carries over; the earlier one stays in the history
                                            and the creator can no longer score it
  bun run note ask ID "your question"       not sure what they want: the question waits for their answer the same way
  bun run note learned ID "the rule, where" for a note they asked you to remember (bun run notes lists those): the
                                            lasting rule you drew and where you kept it (this film: src or lessons/,
                                            every film: ../../lessons/, nested .md ok), shown on their note
  bun run note restore NOTE_ID              recover a deleted note using its stable ID from bun run notes --deleted
Options for done / edit (ask also accepts --after, --cam, --t):
  --rating <0–10>                           required for done (optional for edit/--amend): AI self-score (whole number)
  --after <path>                            After proof picture copied into notes/img/ alongside the note's Before shot
                                            (done without it takes the draft's or a span's frame)
  --no-after "<reason>"                     done/edit: explain why no visual After image fits
  --amend                                   done only: amend the latest pending fix while in check state
  --cam px,py,pz,lx,ly,lz[,fov[,roll]]      Custom FreeCam pose for clicking After when the fixed view shifted
  --t <seconds|mm:ss>                       Custom playback second for After when timing/position shifted
The creator's review score of ${REVIEW_PASS_SCORE}–10 approves a fix. A score of 1–${REVIEW_PASS_SCORE - 1} reopens it.
Read creator notes with bun run notes (one in detail: bun run notes ID; lesson matches return file names and headings by line).`;
const rawArgs = cliArgs(HELP, null);
const project = needFilm(process.env.LIVE_PROJECT || process.cwd());

if (rawArgs[0] === "list" || rawArgs[0] === "ls") {
  const res = spawnSync(process.execPath, [NOTES_CLI, ...rawArgs.slice(1)], {
    cwd: process.cwd(),
    env: process.env,
    stdio: "inherit",
    windowsHide: true,
  });
  process.exit(res.status ?? (res.error ? 1 : 0));
}

const VALUE_OPTS = new Set(["--rating", "--after", "--no-after", "--cam", "--t"]);
const BOOL_OPTS = new Set(["--amend"]);
const opts = {};
const positional = [];
for (let i = 0; i < rawArgs.length; i++) {
  const a = rawArgs[i];
  if (/^--?[a-z]/i.test(a)) {
    if (a.includes("=")) {
      console.error(`write ${a.replace("=", " ")}: a space between an option and its value, not =`);
      process.exit(2);
    }
    if (BOOL_OPTS.has(a)) {
      if (a in opts) {
        console.error(`${a} passed more than once`);
        process.exit(2);
      }
      opts[a] = true;
      continue;
    }
    if (!VALUE_OPTS.has(a)) {
      console.error(
        `unknown option ${a}: supported options are ${[...VALUE_OPTS, ...BOOL_OPTS].join(", ")} (--help for all)`,
      );
      process.exit(2);
    }
    if (i + 1 >= rawArgs.length) {
      console.error(`${a} needs a value (--help for all)`);
      process.exit(2);
    }
    const next = rawArgs[i + 1];
    if (/^--[a-z]/i.test(next)) {
      console.error(`${a} needs a value before ${next} (--help for all)`);
      process.exit(2);
    }
    if (a in opts) {
      console.error(`${a} passed more than once`);
      process.exit(2);
    }
    opts[a] = next;
    i++;
    continue;
  }
  positional.push(a);
}

const [cmd, key, ...words] = positional;
const what = words.join(" ").trim();
const HOW = {
  studio: "sent through the running studio",
  file: "written to notes/notes.jsonl",
};
if (cmd === "restore") {
  if (!key || words.length || Object.keys(opts).length || !/^[a-z0-9]+$/.test(key)) {
    console.error(
      "Use the note ID shown by bun run notes --deleted (restore takes no --after/--cam options)",
    );
    process.exit(2);
  }
  try {
    const pending = readDeletedNotes(project).some((n) => n?.id === key);
    if (!pending && !readNoteRows(project).some((n) => n?.id === key))
      throw new Error("Use the note ID shown by bun run notes --deleted");
    const action = pending ? HOW[await sendChange(project, key, { restore: true })] : null;
    console.log(`${key}: ${action ? `restored (${action})` : "already in Notes"}`);
  } catch (e) {
    console.error(e.message);
    process.exit(2);
  }
  process.exit(0);
}
if (cmd === "claim" || cmd === "release") {
  const keys = [key, ...words]
    .filter(Boolean)
    .flatMap((part) => part.split(",").map((s) => s.trim()).filter(Boolean));
  if (!keys.length || Object.keys(opts).length) {
    console.error(`Usage: bun run note ${cmd} ID [ID ...] (takes note IDs or numbers only)`);
    process.exit(2);
  }
  let failed = false;
  for (const rawKey of keys) {
    try {
      const id = resolveNote(project, rawKey);
      await sendChange(project, id, { [cmd]: true });
      const number = noteNumbers(project).get(id)?.n;
      const action = cmd === "claim" ? "fixing (timer started)" : "released to open";
      console.log(`${number == null ? "" : `#${number} `}${id}: ${action}`);
    } catch (e) {
      console.error(`${keys.length > 1 ? `${rawKey}: ` : ""}${e.message}`);
      failed = true;
    }
  }
  process.exit(failed ? 2 : 0);
}
if (cmd === "learned" && Object.keys(opts).length) {
  console.error("learned takes no options");
  process.exit(2);
}
if (
  cmd === "ask" &&
  (opts["--no-after"] !== undefined || opts["--rating"] !== undefined || opts["--amend"])
) {
  console.error("ask takes only --after, --cam and --t options");
  process.exit(2);
}
const isAmend = cmd === "edit" || (cmd === "done" && Boolean(opts["--amend"]));
const rating =
  (cmd === "done" || cmd === "edit") && opts["--rating"] !== undefined
    ? numberArg("--rating", opts["--rating"], { min: 0, max: 10, int: true })
    : undefined;

const looksLikeKeyToken = (token, numbers) => {
  const parts = token.split(",").map((s) => s.trim()).filter(Boolean);
  if (!parts.length) return false;
  return parts.every((part) => /^#?\d+$/.test(part) || numbers.has(part));
};

const parseDoneTargets = () => {
  if (!key) return { keys: [], text: "" };
  const numbers = noteNumbers(project);
  const rawKeys = [key];
  let descStart = 0;
  while (descStart < words.length && looksLikeKeyToken(words[descStart], numbers)) {
    rawKeys.push(words[descStart]);
    descStart += 1;
  }
  const keys = rawKeys.flatMap((part) => part.split(",").map((s) => s.trim()).filter(Boolean));
  const text = words.slice(descStart).join(" ").trim();
  return { keys, text };
};

const formatLabel = (id) => {
  const n = createNotes(project)
    .read()
    .find((x) => x.id === id);
  const num = noteNumbers(project).get(id)?.n;
  const tags = noteFeedbackTags(n);
  const cleanWords = n.text.trim().split(/\s+/).join(" ");
  const label = `#${num} ${id}${tags.length ? ` [${tags.join(", ")}]` : ""} "${cleanWords.length > 60 ? `${cleanWords.slice(0, 59)}…` : cleanWords}"`;
  return { num, label };
};

async function takeAfter(id, out) {
  const note = readNoteRows(project).find((n) => n?.id === id);
  const own = 'or pass --after <image> or --no-after "<reason>"';
  if (note?.freeCam)
    throw new Error(
      `written through the free camera, which the draft does not show: take that view (bun run notes ${id}, bun run render stills --inspect ...) and pass --after <image> --cam ... --t ...`,
    );
  const claimed = note?.claimedAt ?? note?.fixes?.findLast((fix) => fix.work)?.work.startedAt;
  const sounds = claimed && soundOnlyChange(project, claimed);
  if (sounds)
    throw new Error(
      `only sound changed since the claim (${sounds}), which a picture cannot show: pass --no-after "<reason>", or --after <image>`,
    );
  const { noteMoment } = await import("../../scripts/at.ts");
  const second = noteMoment(project, id)?.heard;
  if (!Number.isFinite(second) || second < 0)
    throw new Error(`the note has no second to take a frame at: pass --after <image>`);
  try {
    return { out, source: draftFrame(project, second, out) };
  } catch (e) {
    throw new Error(`${e.message}; ${own}`);
  }
}

if (cmd === "done" || cmd === "edit") {
  const { keys, text } = parseDoneTargets();
  if (!keys.length) {
    console.error(
      `which note? its id or number: bun run note ${cmd} ID ${isAmend ? "[--rating <0–10>]" : '--rating <0–10> [--after <image> | --no-after "<reason>"]'} (--help for all)`,
    );
    process.exit(2);
  }
  if (!isAmend && rating === undefined) {
    console.error(
      'enter an AI self-score from 0 to 10 with --rating: bun run note done ID --rating <0–10> [--after <image> | --no-after "<reason>"] (ID as bun run notes lists it: mw6hr1fm, or 3; --help for all)',
    );
    process.exit(2);
  }
  const fromDraft =
    !isAmend && opts["--after"] === undefined && opts["--no-after"] === undefined;
  if (fromDraft && (opts["--cam"] !== undefined || opts["--t"] !== undefined)) {
    console.error("--cam and --t describe your own picture: pass it with --after <image>");
    process.exit(2);
  }
  const shots = fromDraft ? mkdtempSync(join(tmpdir(), "note-after-")) : null;
  let failed = false;
  let succeeded = 0;
  for (const rawKey of keys) {
    let id;
    try {
      id = resolveNote(project, rawKey);
    } catch (e) {
      console.error(`${keys.length > 1 ? `${rawKey}: ` : ""}${e.message}`);
      failed = true;
      continue;
    }
    const { num, label } = formatLabel(id);
    const row = readNoteRows(project).find((note) => note?.id === id);
    const replaces = !isAmend && noteState(row) === "check";
    try {
      const refusal = !isAmend && fixIssue(row, { rating });
      if (refusal) throw new Error(refusal);
      const taken = shots ? await takeAfter(id, join(shots, `${id}.jpg`)) : null;
      const after = taken ? taken.out : opts["--after"];
      const via = await markDone(project, id, text, {
        amend: isAmend,
        rating,
        after,
        noAfterReason: opts["--no-after"],
        cam: opts["--cam"],
        t: opts["--t"],
      });
      if (isAmend) {
        console.log(`${label}: amended pending fix (${HOW[via]})`);
      } else {
        const fix = readNoteRows(project)
          .find((note) => note?.id === id)
          ?.fixes?.at(-1);
        const proof =
          opts["--no-after"] === undefined
            ? "with after picture"
            : `no after picture (${opts["--no-after"].trim()})`;
        const custom = opts["--cam"] || opts["--t"] ? "; custom after view saved" : "";
        const work = formattedNoteWork(fix?.work);
        console.log(
          `${label}: ${replaces ? "replaced the pending fix (the earlier one stays in the history); " : ""}self-score ${rating}/10, waits for the creator's check (${HOW[via]}; ${proof}${custom}${work ? `; work ${work}` : ""}): creator review ${REVIEW_PASS_SCORE}–10 approves, 1–${REVIEW_PASS_SCORE - 1} reopens`,
        );
        if (taken && fix?.after)
          console.log(
            `After picture from ${taken.source}: ${resolve(project, fix.after)} (open it to check the fix)`,
          );
      }
      await tell(project, {
        say: `${isAmend ? "Amended" : "Fixed"} note #${num}: ${rating === undefined ? text || "updated fix" : `AI self-score ${rating}/10`}`,
        notes: [id],
      });
      succeeded += 1;
    } catch (e) {
      const suffix = /^(this note is done|no such note|note #\d+)/.test(e.message)
        ? ". The notes yours to answer: bun run notes"
        : "";
      console.error(`${keys.length > 1 ? `${rawKey}: ` : ""}${e.message}${suffix}`);
      failed = true;
    }
  }
  if (shots) rmSync(shots, { recursive: true, force: true });
  if (succeeded > 0 && !isAmend) {
    const remainingOpen = createNotes(project)
      .read()
      .filter((row) => row?.purpose !== "reference" && noteState(row) === "open").length;
    if (remainingOpen > 0) {
      console.error(
        `note: ${remainingOpen} open note${remainingOpen === 1 ? "" : "s"} remaining (run "bun run notes --state open")`,
      );
    }
  }
  process.exit(failed ? 2 : 0);
}

const DO = {
  ask: async (id) =>
    `your question waits for the creator's answer (${HOW[await markDone(project, id, what, { ask: true, after: opts["--after"], cam: opts["--cam"], t: opts["--t"] })]}); it comes back in bun run notes with it`,
  learned: async (id) =>
    `kept as learned (${HOW[await sendChange(project, id, { learned: { what } })]}); the creator sees it on the note`,
};
const SAID = { ask: "Asked about", learned: "Learned from" };
const ARG = { ask: "your question", learned: "the rule, where you kept it" };
if (DO[cmd] && key && what) {
  let id;
  try {
    id = resolveNote(project, key);
  } catch (e) {
    console.error(e.message);
    process.exit(2);
  }
  const { num, label } = formatLabel(id);
  try {
    console.log(`${label}: ${await DO[cmd](id)}`);
    await tell(project, {
      say: `${SAID[cmd]} note #${num}: ${what}`,
      notes: [id],
    });
  } catch (e) {
    const suffix = /^(this note is done|no such note|note #\d+)/.test(e.message)
      ? ". The notes yours to answer: bun run notes"
      : "";
    console.error(`${e.message}${suffix}`);
    process.exit(2);
  }
} else {
  const why = !DO[cmd]
    ? cmd
      ? `"${cmd}" is no command here: list, claim, release, done, edit, ask, learned or restore`
      : "say list, claim, release, done, edit, ask or learned"
    : !key
      ? "which note? its id or number"
      : `${ARG[cmd]}? a few words after the id, not empty`;
  const answer = !DO[cmd] ? '--rating <0–10> [--after <image> | --no-after "<reason>"]' : `"${ARG[cmd]}"`;
  console.error(
    `${why}: bun run note ${DO[cmd] ? cmd : "done"} ID ${answer} (ID as bun run notes lists it: mw6hr1fm, or 3; --help for all)`,
  );
  process.exit(2);
}
