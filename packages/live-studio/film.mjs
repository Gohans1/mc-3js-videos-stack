#!/usr/bin/env bun
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  EXIT_ERROR,
  EXIT_OK,
  EXIT_USAGE,
  parseArgv,
  parseParams,
  stripBom,
  UsageError,
  writeJson,
  writeStdout,
} from "./src/film-engine/args.mjs";
import { registerCamShotsCommands } from "./src/film-engine/cam-shots.mjs";
import { registerInspectCommands } from "./src/film-engine/inspect.mjs";
import { registerR2AlgebraHygieneCommands } from "./src/film-engine/r2-algebra-hygiene.mjs";
import { registerR2AudioExtrasCommands } from "./src/film-engine/r2-audio-extras.mjs";
import { registerR2ColorLutCommands } from "./src/film-engine/r2-color-luts.mjs";
import { registerR2CurvesCameraCommands } from "./src/film-engine/r2-curves-camera.mjs";
import { registerR2GraphicsTextCommands } from "./src/film-engine/r2-graphics-text.mjs";
import { registerR2MarkersProjectCommands } from "./src/film-engine/r2-markers-project.mjs";
import { registerR2VoiceScriptCommands } from "./src/film-engine/r2-voice-script.mjs";
import {
  CommandRegistry,
  createEngineContext,
  readPackageConfig,
  runBatch,
} from "./src/film-engine/registry.mjs";
import { registerSceneLanesCommands } from "./src/film-engine/scene-lanes.mjs";
import { registerTimingAlgebraCommands } from "./src/film-engine/timing-algebra.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));

const HELP = `AI-first film timeline engine & CLI. Works inside a film folder or with --film <dir>.

Usage:
  bun run film commands [filter] [--json]
  bun run film describe <id> [--film P] [--json]
  bun run film exec <id> [JSON | key=value ...] [--film P] [--input file|-] [--dry-run] [--diff] [--expected-revision SHA] [--no-wait] [--offline] [--compact]
  bun run film run <script.jsonl|-> [--film P] [--dry-run] [--diff] [--atomic] [--keep-going] [--expected-revision SHA] [--no-wait] [--offline] [--compact]

Domain shortcuts:
  bun run film inspect [summary|all|<doc>|clocks|locks|health|gaps|overlaps|flashFrames|schema|revision] [--from T --to T --shot N --track ID --id ID --search Q --allow-offline]
  bun run film diff [doc] [--base <version|recoveryId>]
  bun run film events [list|clear] [--since N]
  bun run film recover [list|snapshot|restore <id>|undo|prune]
  bun run film scopes [read|consistency] <image|video> [--at T --crop x,y,w,h --cols 32 --compare <ref>]
  bun run film <cam|shots|timing|edit|clip|timeline|trim|sequence|audio|voice|script|text|lights|adjust|openfilm|keys|markers|presets|project|metadata|colors|perf|jobs|export> <action> [key=value ... | '{...}']
  A command's own parameters also work as flags (--t 3 is t=3).

Global options (accepted anywhere):
  --film <dir>               Film project directory (default: LIVE_PROJECT or cwd)
  --input <file|->           Read base JSON params from file or stdin
  --dry-run                  Validate, stage, and preview changes without writing to disk
  --diff                     Include structural diffs in output
  --atomic                   Stage all JSONL batch commands in memory and commit in one atomic writeMany
  --keep-going               Continue batch execution after a line fails (ignored on commit in --atomic)
  --expected-revision <sha>  Optimistic CAS revision guard (rejects stale writes with REVISION_CONFLICT)
  --no-wait                  Do not wait for async background operations where supported
  --offline                  Bypass running Studio HTTP bridge and operate directly on locked files
  --allow-offline            Permit missing/offline media in inspect.health
  --compact                  Single-line compact JSON output
  --json                     Structured JSON output
  -h, --help                 Show help; after a command, its parameters (same as describe)`;

const isFilmDir = (dir) => {
  if (existsSync(join(dir, "src/scene.ts"))) return true;
  const conf = readPackageConfig(dir);
  return Boolean(
    conf.camTimeline ||
      conf.soundTimeline ||
      conf.shotsTimeline ||
      conf.timingTimeline ||
      conf.textTimeline ||
      conf.lightsTimeline,
  );
};

const requireFilmDir = (flags) => {
  const candidate = resolve(flags.film ?? process.env.LIVE_PROJECT ?? process.cwd());
  if (!isFilmDir(candidate)) {
    throw new UsageError(
      `${candidate} is not a film directory (no src/scene.ts or live-studio config): pass --film <dir> or cd into a film`,
    );
  }
  return candidate;
};

const loadOptionalPlugin = async (relPath, exportName, registry) => {
  const full = join(HERE, relPath);
  if (!existsSync(full)) return;
  const mod = await import(pathToFileURL(full).href);
  if (typeof mod?.[exportName] === "function") {
    mod[exportName](registry);
  }
};

export const buildFilmRegistry = async () => {
  const registry = new CommandRegistry();
  registerInspectCommands(registry);
  registerCamShotsCommands(registry);
  registerTimingAlgebraCommands(registry);
  registerSceneLanesCommands(registry);
  await loadOptionalPlugin("src/film-engine/audio.mjs", "registerAudioCommands", registry);
  await loadOptionalPlugin("src/film-engine/scopes.mjs", "registerScopesCommands", registry);
  registerR2AlgebraHygieneCommands(registry);
  registerR2AudioExtrasCommands(registry);
  registerR2VoiceScriptCommands(registry);
  registerR2ColorLutCommands(registry);
  registerR2CurvesCameraCommands(registry);
  registerR2GraphicsTextCommands(registry);
  registerR2MarkersProjectCommands(registry);
  return registry;
};

const isParamToken = (tok) =>
  typeof tok === "string" && (tok.startsWith("{") || tok.includes("="));

const resolveShortcut = (registry, positionals) => {
  const [domain, ...rest] = positionals;
  if (!domain) return null;

  if (domain === "inspect") {
    const first = rest[0];
    if (!first || isParamToken(first)) {
      return { id: "inspect.summary", tokens: rest, presetParams: {} };
    }
    const sub = `inspect.${first}`;
    if (registry.has(sub)) {
      return { id: sub, tokens: rest.slice(1), presetParams: {} };
    }
    return { id: "inspect.doc", tokens: rest.slice(1), presetParams: { doc: first } };
  }

  if (domain === "diff") {
    const first = rest[0];
    if (first && !isParamToken(first)) {
      return { id: "diff.doc", tokens: rest.slice(1), presetParams: { doc: first } };
    }
    return { id: "diff.doc", tokens: rest, presetParams: {} };
  }

  if (domain === "events") {
    const first = rest[0];
    if (!first || isParamToken(first)) {
      return { id: "events.list", tokens: rest, presetParams: {} };
    }
    if (registry.has(`events.${first}`)) {
      return { id: `events.${first}`, tokens: rest.slice(1), presetParams: {} };
    }
    throw new UsageError(`Unknown events subcommand "${first}". Expected: list, clear`);
  }

  if (domain === "recover") {
    const first = rest[0];
    if (!first || isParamToken(first)) {
      return { id: "recover.list", tokens: rest, presetParams: {} };
    }
    if (first === "restore") {
      const target = rest[1];
      const hasPosId = target && !isParamToken(target);
      return {
        id: "recover.restore",
        tokens: hasPosId ? rest.slice(2) : rest.slice(1),
        presetParams: hasPosId ? { id: target } : {},
      };
    }
    if (registry.has(`recover.${first}`)) {
      return { id: `recover.${first}`, tokens: rest.slice(1), presetParams: {} };
    }
    throw new UsageError(
      `Unknown recover subcommand "${first}". Expected: list, snapshot, restore, undo, prune`,
    );
  }

  if (domain === "scopes") {
    if (!registry.has("scopes.read")) {
      throw new UsageError("scopes.read is not available in this build");
    }
    const first = rest[0];
    if (first === "consistency") {
      if (!registry.has("scopes.consistency")) {
        throw new UsageError("scopes.consistency is not available in this build");
      }
      const p = rest[1];
      const hasPath = p && !isParamToken(p);
      return {
        id: "scopes.consistency",
        tokens: hasPath ? rest.slice(2) : rest.slice(1),
        presetParams: hasPath ? { path: p } : {},
      };
    }
    if (first === "read") {
      const p = rest[1];
      const hasPath = p && !isParamToken(p);
      return {
        id: "scopes.read",
        tokens: hasPath ? rest.slice(2) : rest.slice(1),
        presetParams: hasPath ? { path: p } : {},
      };
    }
    if (first && !isParamToken(first)) {
      return { id: "scopes.read", tokens: rest.slice(1), presetParams: { path: first } };
    }
    return { id: "scopes.read", tokens: rest, presetParams: {} };
  }

  if (domain === "perf" && (!rest[0] || isParamToken(rest[0]))) {
    return { id: "perf.stats", tokens: rest, presetParams: {} };
  }

  if (domain === "jobs" && (!rest[0] || isParamToken(rest[0]))) {
    return { id: "jobs.list", tokens: rest, presetParams: {} };
  }

  if (domain === "colors" && (!rest[0] || isParamToken(rest[0]))) {
    return { id: "colors.list", tokens: rest, presetParams: {} };
  }

  if (domain === "keys" && rest.length >= 2 && !isParamToken(rest[0]) && !isParamToken(rest[1])) {
    const maybeByAction = `keys.${rest[0]}`;
    const maybeSwapped = `keys.${rest[1]}`;
    if (!registry.has(maybeByAction) && registry.has(maybeSwapped)) {
      return {
        id: maybeSwapped,
        tokens: rest.slice(2),
        presetParams: { doc: rest[0] },
      };
    }
  }

  for (let depth = Math.min(3, rest.length); depth >= 1; depth--) {
    const segs = rest.slice(0, depth);
    if (segs.some(isParamToken)) continue;
    const candidate = [domain, ...segs].join(".");
    if (registry.has(candidate)) {
      return { id: candidate, tokens: rest.slice(depth), presetParams: {} };
    }
  }

  return null;
};

const formatCommandsText = (list) =>
  list.map((c) => `${c.id.padEnd(24)} [${c.effect}] ${c.summary}`).join("\n");

const commandOf = (registry, positionals) => {
  const [head, second] = positionals;
  if (!head || ["help", "commands", "describe", "run"].includes(head)) return null;
  const id = head === "exec" ? second : (resolveShortcut(registry, positionals)?.id ?? head);
  return id && registry.has(id) ? registry.get(id) : null;
};

export const runFilmCli = async (
  argv = process.argv.slice(2),
  { registry: injectedRegistry = null, readStdin = () => readFileSync(0, "utf8") } = {},
) => {
  const registry = injectedRegistry ?? (await buildFilmRegistry());
  let { flags, positionals, flagParams } = parseArgv(argv);

  const describeCommand = async (id) => {
    let ctx = null;
    const candidate = resolve(flags.film ?? process.env.LIVE_PROJECT ?? process.cwd());
    if (flags.film || isFilmDir(candidate)) {
      const projectDir = requireFilmDir(flags);
      ctx = await createEngineContext({ projectDir, offline: flags.offline });
    }
    const info = await registry.describe(id, ctx);
    writeJson({ ok: true, ...info }, { compact: flags.compact });
    return EXIT_OK;
  };

  if (flags.help) {
    if (positionals.length === 1) {
      const cmds = registry.list(positionals[0]);
      if (cmds.length) {
        if (flags.json) writeJson({ commands: cmds }, { compact: flags.compact });
        else writeStdout(`${formatCommandsText(cmds)}\n`);
        return EXIT_OK;
      }
    }
    const command = commandOf(registry, positionals);
    if (command) return describeCommand(command.id);
    writeStdout(`${HELP}\n`);
    return EXIT_OK;
  }

  const command = commandOf(registry, positionals);
  if (command) ({ flags, positionals, flagParams } = parseArgv(argv, command));

  if (!positionals.length) {
    writeStdout(`${HELP}\n`, process.stderr);
    return EXIT_USAGE;
  }

  const head = positionals[0];

  if (head === "help") {
    if (positionals.length === 2) {
      const cmds = registry.list(positionals[1]);
      if (cmds.length) {
        if (flags.json) writeJson({ commands: cmds }, { compact: flags.compact });
        else writeStdout(`${formatCommandsText(cmds)}\n`);
        return EXIT_OK;
      }
    }
    writeStdout(`${HELP}\n`);
    return EXIT_OK;
  }

  if (head === "commands") {
    const filter = positionals[1] ?? "";
    const list = registry.list(filter);
    if (flags.json) {
      writeJson({ ok: true, count: list.length, commands: list }, { compact: flags.compact });
    } else {
      writeStdout(`${formatCommandsText(list)}\n`);
    }
    return EXIT_OK;
  }

  if (head === "describe") {
    const id = positionals[1];
    if (!id) throw new UsageError("Usage: bun run film describe <command-id>");
    return describeCommand(id);
  }

  const isStandaloneScopeCmd = (id) => id === "scopes.read" || id === "scopes.consistency";

  const runSingleCommand = async (id, tokens, presetParams = {}) => {
    const projectDir = isStandaloneScopeCmd(id)
      ? resolve(flags.film ?? process.env.LIVE_PROJECT ?? process.cwd())
      : requireFilmDir(flags);
    const parsedTokens = parseParams(tokens, {
      inputFile: flags.input,
      readStdin,
      flagParams,
    });
    const params = { ...presetParams, ...parsedTokens };
    const ctx = await createEngineContext({
      projectDir,
      offline: flags.offline || (isStandaloneScopeCmd(id) && !isFilmDir(projectDir)),
      dryRun: flags.dryRun,
      wantDiff: flags.diff,
      allowOffline: flags.allowOffline,
      expectedRevision: flags.expectedRevision,
      noWait: Boolean(flags.noWait),
    });
    const out = await registry.execute(id, params, ctx);
    writeJson(out, { compact: flags.compact });
    return out.ok ? EXIT_OK : (out.exitCode ?? EXIT_ERROR);
  };

  if (head === "exec") {
    const id = positionals[1];
    if (!id) throw new UsageError("Usage: bun run film exec <command-id> [params...]");
    return runSingleCommand(id, positionals.slice(2));
  }

  if (head === "run") {
    const fileArg = positionals[1];
    if (!fileArg) throw new UsageError("Usage: bun run film run <script.jsonl|->");
    const projectDir = requireFilmDir(flags);
    const raw =
      fileArg === "-" ? readStdin() : readFileSync(resolve(fileArg), "utf8");
    const ctx = await createEngineContext({
      projectDir,
      offline: flags.offline,
      dryRun: flags.dryRun,
      wantDiff: flags.diff,
      allowOffline: flags.allowOffline,
      expectedRevision: flags.expectedRevision,
      noWait: Boolean(flags.noWait),
    });
    const out = await runBatch(registry, stripBom(raw), ctx, {
      atomic: flags.atomic,
      keepGoing: flags.keepGoing,
      expectedRevision: flags.expectedRevision,
      noWait: Boolean(flags.noWait),
    });
    writeJson(out, { compact: flags.compact });
    return out.ok ? EXIT_OK : EXIT_ERROR;
  }

  const shortcut = resolveShortcut(registry, positionals);
  if (!shortcut) {
    if (registry.has(head)) {
      return runSingleCommand(head, positionals.slice(1));
    }
    throw new UsageError(
      `Unknown command or domain "${head}". Run "bun run film commands" or "bun run film --help".`,
    );
  }

  return runSingleCommand(shortcut.id, shortcut.tokens, shortcut.presetParams);
};

if (import.meta.main) {
  runFilmCli(process.argv.slice(2))
    .then((code) => process.exit(code))
    .catch((err) => {
      const code = err instanceof UsageError ? EXIT_USAGE : (err?.exitCode ?? EXIT_ERROR);
      if (process.argv.includes("--json")) {
        writeJson({
          ok: false,
          error: err?.message ?? String(err),
          code: err?.code ?? (code === EXIT_USAGE ? "USAGE_ERROR" : "ERROR"),
        });
      } else {
        console.error(`film: ${err?.message ?? String(err)}`);
      }
      process.exit(code);
    });
}
