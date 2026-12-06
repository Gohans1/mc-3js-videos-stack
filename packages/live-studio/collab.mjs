import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { cliArgs, needFilm, numberArg } from "./src/cli.mjs";
import { stripFileBom } from "./src/file-json.ts";
import { openTimelineClient, TimelineClientError } from "./src/timeline-client.mjs";

const HELP = `Read and update Studio documents without undoing the creator's edits (uses running Studio or lock-protected offline fallback).
  bun run collab [--film films/name] read cam [--full] [--offline]
      current version, data, protected paths, humanDraftActive and lean notices (--full keeps raw incoming)
  bun run collab [--film films/name] write cam <file|-> [--quiet] [--dry-run] [--diff] [--offline]
      JSON payload {"base":"version from read","data":...}, or read's output with its data edited (--quiet/-q prints compact summary)
  bun run collab [--film films/name] write-many <file|-> [-q] [--dry-run] [--diff] [--offline]
      atomic multi-file write via /api/together (or transactional offline commit): {"writes":{"cam":{"base":"...","data":...},...}}
  bun run collab [--film films/name] status [--offline]
      bridge health, active human drafts, per-document versions/guards/notices and event count
  bun run collab [--film films/name] events [list|clear] [--since N] [--offline]
      read or clear the deduplicated collaboration event journal
--film is optional inside a film folder; pass - with write or write-many to read the JSON payload from stdin.
Use bun run --silent collab read cam when piping JSON stdout (omits Bun's script banner).
Names: sound (audio), cam, lights, shots (transitions), text, adjustment (adjust), timing, openfilm (effects), markers, keys/0, or a package.json keyFiles edit name (e.g. cast, placed, steve).
Direct filesystem writes cannot acknowledge protected units. Cam and shots merge by stable row ID.
Keep existing IDs when editing or moving rows. Use a new ID for each new row.
The notices preserve full rejected input in .studio/collaboration/notices.jsonl; read strips incoming by default unless --full is passed.
Exit codes: 0 ok, 1 operation/conflict/validation error, 2 usage error.`;

process.stdout.on("error", (err) => {
  if (err?.code === "EPIPE") process.exit(0);
  throw err;
});

const printOut = (line) => {
  try {
    process.stdout.write(`${line}\n`);
  } catch (err) {
    if (err?.code === "EPIPE") process.exit(0);
    throw err;
  }
};

const usageFail = (message) => {
  console.error(`collab: ${message}`);
  process.exit(2);
};

const readInputText = (input) =>
  stripFileBom(readFileSync(input === "-" ? 0 : resolve(input), "utf8"));

const parseWriteInput = (rawText) => {
  let body;
  try {
    body = JSON.parse(rawText);
  } catch (error) {
    usageFail(`write payload is not valid JSON: ${error.message}`);
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    usageFail('write expects {"base":"...","data":...} or read output with edited data');
  }
  const base =
    typeof body.base === "string"
      ? body.base
      : body.base === null
        ? null
        : typeof body.version === "string"
          ? body.version
          : body.version === null
            ? null
            : undefined;
  if (base === undefined || body.data === undefined) {
    usageFail('write expects {"base":"...","data":...} or read output with edited data');
  }
  return { base, data: body.data };
};

const parseWriteMany = (rawText, client) => {
  let payload;
  try {
    payload = JSON.parse(rawText);
  } catch (error) {
    usageFail(`write-many payload is not valid JSON: ${error.message}`);
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    usageFail(
      'write-many expects {"writes":{"cam":{"base":"...","data":...},...}} or {"files":[...]}',
    );
  }
  let entries;
  if (Array.isArray(payload.files)) {
    entries = payload.files.map((f) => ({ key: f?.name, base: f?.base, data: f?.data }));
  } else if (
    payload.writes &&
    typeof payload.writes === "object" &&
    !Array.isArray(payload.writes)
  ) {
    entries = Object.entries(payload.writes).map(([key, entry]) => ({
      key,
      base: entry?.base,
      data: entry?.data,
    }));
  } else {
    usageFail(
      'write-many expects {"writes":{"cam":{"base":"...","data":...},...}} or {"files":[...]}',
    );
  }
  if (!entries.length) usageFail("write-many needs at least one document");
  const seenTargets = new Set();
  return entries.map((entry) => {
    if (typeof entry.key !== "string" || !entry.key)
      usageFail("each write-many entry needs a document name");
    if ((typeof entry.base !== "string" && entry.base !== null) || entry.data === undefined)
      usageFail(`write-many entry "${entry.key}" needs string|null "base" and "data"`);
    let resolved;
    try {
      resolved = client.resolveDoc(entry.key);
    } catch (error) {
      usageFail(error.message);
    }
    if (seenTargets.has(resolved.name))
      usageFail(`duplicate target "${resolved.name}" in write-many`);
    seenTargets.add(resolved.name);
    return { doc: entry.key, base: entry.base, data: entry.data };
  });
};

const argv = cliArgs(
  HELP,
  [
    "--film PATH",
    "--full",
    "--quiet",
    "-q",
    "--offline",
    "--dry-run",
    "--diff",
    "--since N",
  ],
  3,
);

let projectArg = process.env.LIVE_PROJECT ?? process.cwd();
let full = false;
let quiet = false;
let offline = false;
let dryRun = false;
let showDiff = false;
let since = 0;
let sinceSet = false;
const pos = [];

for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === "--film") projectArg = argv[++i];
  else if (a === "--full") full = true;
  else if (a === "--quiet" || a === "-q") quiet = true;
  else if (a === "--offline") offline = true;
  else if (a === "--dry-run") dryRun = true;
  else if (a === "--diff") showDiff = true;
  else if (a === "--since") {
    since = numberArg("--since", argv[++i], { min: 0, int: true });
    sinceSet = true;
  } else pos.push(a);
}

const [action, arg1, arg2] = pos;
const validRead = action === "read" && pos.length === 2;
const validWrite = action === "write" && pos.length === 3;
const validWriteMany = action === "write-many" && pos.length === 2;
const validStatus = action === "status" && pos.length === 1;
const validEvents =
  action === "events" &&
  (pos.length === 1 || (pos.length === 2 && (arg1 === "list" || arg1 === "clear")));

if (!validRead && !validWrite && !validWriteMany && !validStatus && !validEvents) {
  console.error(HELP);
  process.exit(2);
}
if (full && action !== "read") usageFail("--full is only supported with read");
if (quiet && action !== "write" && action !== "write-many")
  usageFail("--quiet/-q is only supported with write and write-many");
if ((dryRun || showDiff) && action !== "write" && action !== "write-many")
  usageFail("--dry-run and --diff are only supported with write and write-many");
if (sinceSet && (action !== "events" || arg1 === "clear"))
  usageFail("--since is only supported with events list");

const project = resolve(needFilm(projectArg, { warnProtected: false }));
const client = openTimelineClient(project, { offline, actor: "agent" });

if (action === "read" || action === "write") {
  try {
    client.resolveDoc(arg1);
  } catch (error) {
    usageFail(error.message);
  }
}

let writePayload = null;
let manyPlan = null;
try {
  if (action === "write") writePayload = parseWriteInput(readInputText(arg2));
  else if (action === "write-many") manyPlan = parseWriteMany(readInputText(arg1), client);
} catch (error) {
  console.error(`collab: ${error.message}`);
  process.exit(1);
}

try {
  if (action === "status") {
    const info = await client.status();
    printOut(JSON.stringify({ mode: client.mode, ...info }));
  } else if (action === "events") {
    if (arg1 === "clear") {
      const res = await client.events.clear();
      printOut(JSON.stringify(res));
    } else {
      const res = await client.events.list(since);
      printOut(JSON.stringify(res));
    }
  } else if (action === "read") {
    const result = await client.read(arg1, { full });
    printOut(JSON.stringify(result));
  } else if (action === "write") {
    const result = await client.write(arg1, writePayload.base, writePayload.data, {
      dryRun,
      diff: showDiff,
    });
    if (quiet) {
      printOut(
        JSON.stringify({
          ok: true,
          ...(dryRun ? { dryRun: true } : {}),
          doc: arg1,
          version: result.version,
          retained: result.retained ?? [],
          ...(result.warnings?.length ? { warnings: result.warnings } : {}),
          ...(result.diff ? { diff: result.diff } : {}),
        }),
      );
    } else {
      printOut(JSON.stringify(result));
    }
  } else if (action === "write-many") {
    const result = await client.writeMany(manyPlan, {
      dryRun,
      diff: showDiff,
    });
    if (quiet) {
      printOut(
        JSON.stringify({
          ok: true,
          ...(dryRun ? { dryRun: true } : {}),
          versions: result.versions,
          retained: result.retained ?? [],
          ...(result.warnings?.length ? { warnings: result.warnings } : {}),
          ...(result.diff ? { diff: result.diff } : {}),
        }),
      );
    } else {
      printOut(JSON.stringify(result));
    }
  }
} catch (error) {
  if (error instanceof TimelineClientError) {
    if (error.conflict) {
      printOut(JSON.stringify({ conflict: true, error: error.message }));
    } else if (error.problems) {
      printOut(JSON.stringify({ problems: error.problems }));
    } else {
      console.error(`collab: ${error.message}`);
    }
    process.exitCode = 1;
  } else if (error?.code === "ENOENT" || error?.code === "ECONNREFUSED") {
    console.error(
      "collab: Studio is unavailable for this film. Run bun run studio --detach from the film directory.",
    );
    process.exitCode = 1;
  } else {
    console.error(`collab: ${error.message}`);
    process.exitCode = 1;
  }
}
