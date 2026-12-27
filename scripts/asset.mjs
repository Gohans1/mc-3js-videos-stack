import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

import { parseFileJson } from "../packages/live-studio/src/file-json.ts";
import { resolveOpenFilmRecipe } from "../packages/film-stage/src/openfilm-recipes.ts";
import { resolveAsset } from "../packages/live-studio/src/asset-recipes.mjs";
import { ASSET_LANES, openAssets } from "../packages/live-studio/src/assets.mjs";
import { bloodProgram } from "../packages/live-studio/src/blood-program.mjs";
import { cliArgs, numberArg, secondArg } from "../packages/live-studio/src/cli.mjs";
import { AssetUsageError } from "../packages/live-studio/src/global-prop.mjs";

const HELP = `Usage: bun run asset <command> [id-or-target] [options]

Place and edit assets selected with find: 2D effects/text/cuts/grades/audio, and reusable Global props
(prop:global:<id> -> src/props/).
OpenFilm is a source filter. Operations run offline, without credits or downloads.
Start here: bun run skills get core; details: bun run skills get core --ref contract.

Discover -> inspect -> preview -> place -> inspect the saved lane -> render -> edit:
  bun run find chair --kind prop
  bun run find --show <id>
  bun run asset use prop:global:<id> --film films/<name>
  bun run asset use <effect-id> --film films/<name> --from 2 --to 4
  bun run asset timeline --film films/<name> --lane effects
  bun run asset edit effects:<id> --film films/<name> --props '{"opacity":0.6}'

plan <template-id>           Preview layers, original music and camera-slot timings; writes nothing.
use <id>                     Place 2D effect/cut/grade/audio in its lane, or copy prop:global:<id> to src/props/.
use /page.html               Place a local page from the film's public assets.
timeline                     Read one lane in heard/output seconds (effects default, or text/adjustment/transitions/audio).
edit <target>                Merge controls into one item; targets: effects:ID, text:ID, adjustment:ID,
                             transitions:N, audio:beds:ID or audio:sfx:ID.
remove <target>              Remove that item; transitions:N removes the transition, preserving the shot.
validate                     Validate configured lanes; does not render.

--film <path>                Film folder, default current folder. Required for film operations from root.
--duration <scene seconds>   Code-defined source DURATION; required for retiming/cuts without edit.end.
--kind <type>                Optional find kind/category to disambiguate (use/plan).
--source <source>            Optional source filter to disambiguate (use/plan).
--from <seconds> --to <seconds>   Heard/output seconds (65, 1:05 or 01:05.250).
--shot <N>                   Cut into shot N; 1 = second shot. use keeps the cut time, --to minus --from sets duration.
--lane <name>                effects, text, adjustment, transitions, audio (timeline).
--force                      With use prop:global:<id>: overwrite existing files in src/props/.
--dry-run                    With use/edit/remove: preview the action as JSON without writing files (alias --dry).
--props <JSON>               Creative controls.
--props-file <file>          UTF-8 JSON object, BOM accepted; recommended on PowerShell. Choose one props option.
--try <id1,id2,...>          Audio only (use/edit): attach any number of alternative sound IDs on this clip (optional) so the creator can audition and switch them in Studio; pass --try "" on edit to clear.
--json                       Accepted for automation; output is already JSON. Errors go to stderr.

Native text example: {"text":"Hello","x":0.5,"y":0.8,"size":56,"color":"#ffd86b"}.
HTML text example: {"text":{".t":"Hello"},"vars":{"--color":"#ffd86b"},"size":0.2}.
Positions x/y use 0-1. Native text/shape size uses pixels at a 1080px short side; HTML overlay size is a scale.
Native grades accept grade controls; text/shapes retain custom fields. Overlay controls include x/y, size,
rotate, opacity, rate, offset, loop, blend, track, fadeIn/fadeOut, text selectors and CSS vars (find --show lists them).
Audio defaults to music beds or one-shot SFX; {"bed":true} places ambience as a bed. Gain is dB.
Audio example with AI-curated alternatives: bun run asset use whoosh-1 --from 4.2 --try whoosh-2,whoosh-3,whoosh-4,whoosh-5.
An audio time inside a linked hold may not map to source time; the command rejects it before writing.
Use an independent audio/SFX clock in timing.json or a custom output-time mix for those cues.
edit uses heard seconds; transition edit's len is heard duration. Keep the target returned by use.
Templates add overlays and music; their camera slots guide your own 3D scene, not an automatic scene rewrite.

Create freely in src/scene.ts or edit source; this catalog is a starting kit, not a limit.
HTML/CSS/canvas recipes become Three.js textures; audio/cuts/grades keep their native lanes.
Imported source: vault/openfilm/library. Reload after HTML edits; restart Studio after _definitions/catalog edits.
Render checks changes to served picture files on resume. Force affected chunks after external URL or catalog definition changes.
Studio groups assets under Audio, Text, Transitions, Adjustment, Effects and Objects; OpenFilm is a source filter.
Pack/restore editable source, WAVs and licenses: bun run pack:sound; bun run setup --sound-zip <zip>.
Legacy list/info forward to find's text output; plan/use/timeline/edit/remove/validate return JSON.
Exit: 0 success, 1 operation/data error, 2 usage error. Verify visuals with a still/clip; validate is data-only.`;

const flags = [
  "film",
  "duration",
  "kind",
  "source",
  "query",
  "group",
  "limit",
  "offset",
  "from",
  "to",
  "shot",
  "lane",
  "props",
  "props-file",
  "try",
];
const entriesNamed = (id, kind, cwd, usage) => {
  const found = spawnSync(
    bloodProgram("mc"),
    ["find", "--json", "--show", id, ...(kind ? ["--kind", kind] : [])],
    { cwd, encoding: "utf8", timeout: 60000, windowsHide: true, maxBuffer: 2 ** 26 },
  );
  if (found.error) throw found.error;
  if (found.status !== 0) usage(found.stderr.trim());
  return JSON.parse(found.stdout);
};

export async function runAsset(input = process.argv.slice(2), defaultSource) {
  const argv = cliArgs(
    HELP,
    [
      ...flags.map((f) => `--${f} value`),
      "--json",
      "--force",
      "--dry-run",
      "--dry",
    ],
    2,
    input,
  );
  const usage = (message) => {
    console.error(`${message}; bun run asset --help`);
    process.exit(2);
  };
  let args, command, id;
  try {
    const parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        ...Object.fromEntries(flags.map((f) => [f, { type: "string" }])),
        json: { type: "boolean" },
        force: { type: "boolean" },
        "dry-run": { type: "boolean" },
        dry: { type: "boolean" },
      },
    });
    [command, id] = parsed.positionals;
    args = parsed.values;
  } catch (error) {
    usage(error.message);
  }
  if (!command) {
    console.log(HELP);
    process.exit(0);
  }
  const allowed = {
    list: ["kind", "source", "query", "group", "limit", "offset"],
    info: ["source", "kind"],
    plan: ["kind", "source", "from", "to"],
    use: [
      "kind",
      "source",
      "from",
      "to",
      "shot",
      "props",
      "props-file",
      "try",
      "duration",
      "force",
      "dry-run",
      "dry",
    ],
    timeline: ["lane", "duration"],
    edit: ["props", "props-file", "try", "duration", "dry-run", "dry"],
    remove: ["duration", "dry-run", "dry"],
    validate: [],
  };
  if (!Object.hasOwn(allowed, command)) usage(`Unknown command ${command}`);
  if (defaultSource && ["list", "info", "plan", "use"].includes(command))
    args.source ??= defaultSource;
  const takesId = ["info", "plan", "use", "edit", "remove"].includes(command);
  if (takesId !== Boolean(id))
    usage(takesId ? `${command} needs an asset ID or saved target` : `${command} takes no ID`);
  for (const flag of Object.keys(args))
    if (!["film", "json", ...allowed[command]].includes(flag))
      usage(`--${flag} does not apply to ${command}`);
  if (args.lane && !ASSET_LANES.includes(args.lane))
    usage(`Unknown lane ${args.lane}; lanes: ${ASSET_LANES.join(", ")}`);
  if (args.props && args["props-file"]) usage("Choose --props or --props-file");
  let props = {};
  try {
    props = args["props-file"]
      ? JSON.parse(readFileSync(resolve(args["props-file"]), "utf8").trimStart())
      : args.props
        ? JSON.parse(args.props)
        : {};
    if (!props || typeof props !== "object" || Array.isArray(props))
      usage("Creative controls must be a JSON object");
  } catch (error) {
    usage(`Cannot read creative controls: ${error.message}`);
  }
  if (args.try !== undefined) {
    if (props.try !== undefined) usage('Choose --try or "try" inside --props, not both');
    props = {
      ...props,
      try: args.try
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
    };
  }
  if (command === "edit" && !args.props && !args["props-file"] && args.try === undefined)
    usage("edit needs --props, --props-file, or --try");
  const times = Object.fromEntries(
    ["from", "to"]
      .filter((key) => args[key] !== undefined)
      .map((key) => [key, secondArg(`--${key}`, args[key])]),
  );
  if (times.to !== undefined && times.to <= (times.from ?? 0)) usage("--to must follow --from");
  const shot =
    args.shot === undefined ? undefined : numberArg("--shot", args.shot, { min: 1, int: true });
  const limit =
    args.limit === undefined
      ? 40
      : numberArg("--limit", args.limit, { min: 1, max: 200, int: true });
  const offset =
    args.offset === undefined ? 0 : numberArg("--offset", args.offset, { min: 0, int: true });
  try {
    const project = resolve(args.film ?? process.cwd()),
      pkgFile = join(project, "package.json");
    const conf = existsSync(pkgFile)
      ? (parseFileJson(readFileSync(pkgFile, "utf8"))["live-studio"] ?? {})
      : {};
    const writesFilm = ["use", "timeline", "edit", "remove", "validate"].includes(command);
    if (writesFilm && !existsSync(join(project, "src/scene.ts")))
      usage("Choose a film with --film films/<name>, or run inside it");
    const duration =
      args.duration === undefined
        ? undefined
        : numberArg("--duration", args.duration, { min: Number.MIN_VALUE });
    if (command === "list" || command === "info") {
      if (args.json)
        usage("Discovery aliases use find's text output; drop --json and use bun run find");
      const forwarded =
        command === "info"
          ? ["--show", id]
          : ["--kind", args.kind ?? "transition,look,text,shape,asset"];
      if (command === "info" && args.kind) forwarded.push("--kind", args.kind);
      if (args.source) forwarded.push("--source", args.source);
      if (args.query) forwarded.push(args.query);
      if (args.group) forwarded.push("--group", args.group);
      if (args.limit) forwarded.push("-n", String(limit));
      if (args.offset) forwarded.push("--offset", String(offset));
      console.error(
        `asset ${command} is a compatibility alias; use bun run find${command === "info" ? " --show <id>" : " <words> [filters]"}. Discovery follows find's text output.`,
      );
      const result = spawnSync(
        bloodProgram("mc"),
        ["find", ...forwarded],
        { cwd: project, stdio: "inherit", timeout: 30000, windowsHide: true },
      );
      if (result.error) throw result.error;
      process.exitCode = result.status ?? 1;
      return;
    }
    const dryRun = Boolean(args["dry-run"] || args.dry);
    const api = openAssets(project, conf, { duration });
    let result;
    if (command === "plan" || command === "use") {
      const prop = /^prop:global:(.+)$/i.exec(id);
      if (command === "use" && prop) {
        if (Object.keys(times).length || shot !== undefined || args.source || Object.keys(props).length)
          usage("prop:global:<id> only copies files into src/props/; only --force and --dry-run apply");
        result = dryRun
          ? { dryRun: true, command, id, force: Boolean(args.force) }
          : api.copyProp(prop[1], Boolean(args.force));
      } else {
        if (args.force) {
          usage("--force applies only to prop:global:<id>");
        }
        if (args.kind === "prop") usage(`a prop is written prop:global:${id}`);
        const page =
          command === "use" && (!args.source || args.source === "openfilm")
            ? resolveOpenFilmRecipe(id, [])
            : undefined;
        const recipe = page
          ? { source: "openfilm", kind: "asset", upstreamId: page.id }
          : resolveAsset(id, entriesNamed(id, args.kind, project, usage), args.source);
        if (command === "use" && args.try !== undefined && recipe.render !== "audio") {
          usage("--try applies to audio clips only");
        }
        result =
          command === "plan"
            ? api.plan(recipe, times.from ?? 0, times.to)
            : dryRun
              ? {
                  dryRun: true,
                  command,
                  id,
                  plan: api.plan(recipe, times.from ?? 0, times.to),
                  props,
                  ...times,
                  ...(shot !== undefined && { shot }),
                }
              : await api.use(recipe, { ...props, ...times, ...(shot !== undefined && { shot }) });
      }
    } else if (command === "timeline") result = await api.timeline(args.lane);
    else if (command === "validate") result = api.validate();
    else {
      if (command === "edit" && args.try !== undefined && !id.startsWith("audio:")) {
        usage("--try applies to audio clips only (audio:sfx:ID or audio:beds:ID)");
      }
      result = dryRun
        ? {
            dryRun: true,
            command,
            target: id,
            props,
            ...times,
          }
        : await api.change(id, props, command === "remove");
    }
    console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = error instanceof AssetUsageError ? error.code : 1;
  }
}

if (import.meta.main) await runAsset();
