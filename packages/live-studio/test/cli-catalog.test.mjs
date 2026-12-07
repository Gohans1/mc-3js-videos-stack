import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  buildCliInvocation,
  CLI_CATEGORIES,
  CLI_COMMANDS,
  findCliCommand,
  isFieldVisible,
  resolveSubcommandChain,
  tokenizeWords,
} from "../src/cli-catalog.ts";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

const BASE_CONTEXT = {
  activeFilm: "cell-break",
  isDemo: false,
  films: ["cell-break", "sealed-room"],
  runningFilms: [],
  choices: {
    filmDirs: ["films/cell-break", "films/sealed-room"],
  },
  envStatus: {
    ELEVENLABS_API_KEY: true,
    GENVOICE_API_KEY: false,
    GEMINI_API_KEY: true,
    GOOGLE_API_KEY: false,
    OPENCODE_API_KEY: true,
    OPENROUTER_API_KEY: false,
  },
};

test("FFmpeg native argv preserves option boundary while rejecting hidden options in other commands", () => {
  for (const invocation of [
    ["probe", "--", "a clip.mp4"],
    ["export", "--minutes", "10", "--", "clip.mp4", "-o", "master.mov"],
  ]) {
    const result = buildCliInvocation({
      commandId: "media",
      subcommandPath: ["ffmpeg"],
      args: { invocation },
    });
    expect(result.validationErrors).toEqual([]);
    expect(result.argvTokens).toEqual(["ffmpeg", ...invocation]);
  }
  for (const req of [
    { commandId: "voice:gen", args: { ids: ["--yes"] } },
    { commandId: "find", args: { words: "door --jev" } },
    { commandId: "find", args: { words: ["-h"] } },
    { commandId: "catalog:search", flags: { "--jev": "--help" } },
    { commandId: "catalog:review", flags: { "--fix": ["mixamo/X", "--yes"] } },
  ]) {
    expect(
      buildCliInvocation(req, BASE_CONTEXT).validationErrors.some((e) =>
        e.includes("looks like an option"),
      ),
    ).toBe(true);
  }
  expect(
    buildCliInvocation({ commandId: "find", flags: { "-n": "-2" } }, BASE_CONTEXT).argvTokens,
  ).toEqual(["-n", "-2"]);
  expect(
    buildCliInvocation(
      {
        commandId: "render",
        args: { target: "stills" },
        flags: { "--inspect": "-5,2,3,0,1,0,50" },
      },
      BASE_CONTEXT,
    ).argvTokens,
  ).toEqual(["stills", "--inspect", "-5,2,3,0,1,0,50"]);
  expect(
    buildCliInvocation(
      { commandId: "render", args: { target: "stills" }, flags: { "--views": "@views.json" } },
      BASE_CONTEXT,
    ).displayCommand,
  ).toEndWith('--views "@views.json"');
});

function readJson(file) {
  return JSON.parse(readFileSync(file, "utf8"));
}

async function parseEarshotSubcommands(args) {
  const proc = Bun.spawn(["earshot", ...args], {
    stdout: "pipe",
    stderr: "pipe",
    windowsHide: true,
  });
  const [status, stdout] = await Promise.all([proc.exited, new Response(proc.stdout).text()]);
  expect(status).toBe(0);
  const out = [];
  let inPositional = false;
  for (const rawLine of stdout.split(/\r?\n/)) {
    if (/^positional arguments:/i.test(rawLine)) {
      inPositional = true;
      continue;
    }
    if (/^options:/i.test(rawLine)) break;
    if (!inPositional) continue;
    const m = /^ {4}([a-z][a-z0-9_-]*)(?:\s{2,}|$)/.exec(rawLine);
    if (m) out.push(m[1]);
  }
  return out.toSorted();
}

describe("cli-catalog structure & bidirectional repo drift", () => {
  test("every command has unique id, valid category, unique subcommands, and valid visibleWhen refs", () => {
    const categoryIds = new Set(CLI_CATEGORIES.map((c) => c.id));
    const seenCmdIds = new Set();
    const checkRule = (rule, defsByKey) => {
      if (!rule) return;
      expect(defsByKey.has(rule.field)).toBe(true);
      const target = defsByKey.get(rule.field);
      if (target?.type === "enum" && target.options && rule.in) {
        for (const val of rule.in) expect(target.options.includes(val)).toBe(true);
      }
      if (rule.and) checkRule(rule.and, defsByKey);
      if (rule.or) checkRule(rule.or, defsByKey);
    };

    const checkNode = (cmd, subPath, subNodes) => {
      if (!subNodes?.length) return;
      const seenSub = new Set();
      for (const sub of subNodes) {
        expect(seenSub.has(sub.id)).toBe(false);
        seenSub.add(sub.id);
        const nextPath = [...subPath, sub.id];
        const chain = resolveSubcommandChain(cmd, nextPath);
        const visibleFields = [...chain.argsDef, ...chain.flagsDef];
        const defsByKey = new Map(visibleFields.map((f) => [f.key, f]));
        for (const def of visibleFields) {
          if (def.visibleWhen) checkRule(def.visibleWhen, defsByKey);
          if (def.requiredWhen) checkRule(def.requiredWhen, defsByKey);
        }
        if (sub.subcommandRequired && chain.flagsDef.length && sub.subcommands?.length) {
          expect(sub.subcommands.some((child) => child.inheritFlags)).toBe(true);
        }
        checkNode(cmd, nextPath, sub.subcommands);
      }
    };

    for (const cmd of CLI_COMMANDS) {
      expect(seenCmdIds.has(cmd.id)).toBe(false);
      seenCmdIds.add(cmd.id);
      expect(categoryIds.has(cmd.category)).toBe(true);
      const topFields = [...(cmd.args ?? []), ...(cmd.flags ?? []), ...(cmd.env ?? [])];
      const defsByKey = new Map(topFields.map((f) => [f.key, f]));
      for (const def of topFields) {
        if (def.visibleWhen) checkRule(def.visibleWhen, defsByKey);
        if (def.requiredWhen) checkRule(def.requiredWhen, defsByKey);
      }
      if (cmd.subcommandRequired && cmd.flags?.length && cmd.subcommands?.length) {
        expect(cmd.subcommands.some((s) => s.inheritFlags)).toBe(true);
      }
      checkNode(cmd, [], cmd.subcommands);
    }
  });

  test("bidirectional drift: root, film, workspace scripts, files on disk, and earshot subcommands", async () => {
    const rootPkg = readJson(join(REPO_ROOT, "package.json"));
    const templatePkg = readJson(join(REPO_ROOT, "templates/film/package.json"));
    const filmsRoot = join(REPO_ROOT, "films");
    const filmDirs = existsSync(filmsRoot)
      ? readdirSync(filmsRoot, { withFileTypes: true })
          .filter((d) => d.isDirectory())
          .map((d) => d.name)
      : [];
    const filmScriptMaps = [
      templatePkg.scripts ?? {},
      ...filmDirs
        .map((f) => join(REPO_ROOT, "films", f, "package.json"))
        .filter((p) => existsSync(p))
        .map((p) => readJson(p).scripts ?? {}),
    ];
    const allKnownBunTargets = new Set([
      ...Object.keys(rootPkg.scripts ?? {}),
      ...filmScriptMaps.flatMap((m) => Object.keys(m)),
    ]);
    const catalogBunTargets = new Set(
      CLI_COMMANDS.filter((c) => c.runner === "bun-script").map((c) => c.target),
    );
    for (const c of CLI_COMMANDS) {
      if (c.runner === "bun-file" && rootPkg.scripts?.[c.id] === `bun ${c.target}`)
        catalogBunTargets.add(c.id);
    }
    const catalogPkgScripts = new Set(
      CLI_COMMANDS.filter((c) => c.runner === "package-script").map(
        (c) => `${c.packageDir}:${c.target}`,
      ),
    );

    for (const [name, cmd] of Object.entries(rootPkg.scripts ?? {})) {
      if (!String(cmd).includes("wrong-place.mjs") && name !== "test:guard")
        expect(catalogBunTargets.has(name)).toBe(true);
    }
    for (const scripts of filmScriptMaps) {
      for (const [name, cmd] of Object.entries(scripts)) {
        if (!String(cmd).includes("wrong-place.mjs"))
          expect(catalogBunTargets.has(name)).toBe(true);
      }
    }
    for (const entry of readdirSync(join(REPO_ROOT, "packages"), { withFileTypes: true })) {
      const pkgFile = entry.isDirectory()
        ? join(REPO_ROOT, "packages", entry.name, "package.json")
        : "";
      if (pkgFile && existsSync(pkgFile)) {
        for (const s of Object.keys(readJson(pkgFile).scripts ?? {}))
          expect(catalogPkgScripts.has(`packages/${entry.name}:${s}`)).toBe(true);
      }
    }

    const scriptRunFiles = new Set();
    const recordScriptBody = (scriptCmd, baseDir = "") => {
      for (const rawTok of String(scriptCmd).split(/\s+/)) {
        const tok = rawTok.replace(/^['"]|['"]$/g, "");
        if (!/\.(?:[mc]?[jt]sx?|py|sh)$/.test(tok)) continue;
        if (tok.startsWith("node_modules/live-studio/"))
          scriptRunFiles.add(tok.replace(/^node_modules\/live-studio\//, "packages/live-studio/"));
        else if (tok.startsWith("../../")) scriptRunFiles.add(tok.slice(6));
        else
          scriptRunFiles.add(
            baseDir
              ? relative(REPO_ROOT, resolve(REPO_ROOT, baseDir, tok)).replaceAll("\\", "/")
              : tok,
          );
      }
    };

    for (const cmd of CLI_COMMANDS) {
      if (cmd.runner === "bun-script") {
        expect(allKnownBunTargets.has(cmd.target)).toBe(true);
        if (rootPkg.scripts?.[cmd.target]) recordScriptBody(rootPkg.scripts[cmd.target]);
        for (const m of filmScriptMaps)
          if (m[cmd.target] && !String(m[cmd.target]).includes("wrong-place.mjs"))
            recordScriptBody(m[cmd.target]);
      } else if (cmd.runner === "package-script") {
        const pkg = readJson(join(REPO_ROOT, cmd.packageDir, "package.json"));
        expect(typeof pkg.scripts?.[cmd.target]).toBe("string");
        recordScriptBody(pkg.scripts[cmd.target], cmd.packageDir);
      } else if (
        cmd.runner === "bun-file" ||
        cmd.runner === "python-file" ||
        cmd.runner === "bash-file"
      ) {
        expect(existsSync(join(REPO_ROOT, cmd.target))).toBe(true);
        scriptRunFiles.add(cmd.target);
      }
    }
    expect(
      CLI_COMMANDS.some(
        (c) => c.runner === "python-file" && c.target === "scripts/render_earshot_bank.py",
      ),
    ).toBe(true);
    expect(findCliCommand("studio:init")?.args?.[0]?.choiceSource).toBe("filmDirs");

    const INTERNAL_WORKER_OR_HELPER_FILES = new Set([
      "packages/live-studio/qc.mjs",
      "packages/live-studio/src/cli.mjs",
      "packages/live-studio/wrong-place.mjs",
      "packages/clip-catalog/jev.py",
      "scripts/studio_tell.py",
      "scripts/seconds.py",
      "scripts/evals/load/compare.mjs",
      "scripts/evals/load/frame.mjs",
      "scripts/evals/find/dual.ts",
      "scripts/review/frame_metrics.py",
      "scripts/review/sheet_view.py",
      "scripts/review/reference_inspect.py",
      "scripts/review/reference_source.py",
      "scripts/review/reference_transcript.py",
      "scripts/review/reference_video.mjs",
      "scripts/review/stale.py",
      "scripts/media/ocr.py",
      "scripts/media/qc.py",
      "scripts/media/ffmpeg.mjs",
      "scripts/media/native.py",
      "scripts/media/install.py",
      "scripts/media/sdk.py",
      "scripts/media/audio_sdk.py",
      "scripts/media/timeline.py",
      "scripts/media/tracking.py",
      "scripts/media/camera.py",
      "scripts/media/camera_solve.py",
      "scripts/media/shot_look.py",
      "scripts/media/library.py",
      "scripts/media/llama.py",
      "scripts/sound/beats.py",
      "scripts/sound/match_ref.py",
      "scripts/sound/ir.py",
      "scripts/sound/process.py",
      "scripts/sound/spatial.py",
      "scripts/voice/words.py",
    ]);
    const ignoredDirs = new Set([
      "node_modules",
      "demo",
      ".vite",
      "test",
      "renders",
      "runs",
      ".git",
      "dist",
    ]);
    const discoveredEntrypoints = [];
    const walkEntrypoints = (dirRel) => {
      const absDir = join(REPO_ROOT, dirRel);
      if (!existsSync(absDir)) return;
      for (const entry of readdirSync(absDir, { withFileTypes: true })) {
        if (ignoredDirs.has(entry.name)) continue;
        const nextRel = `${dirRel}/${entry.name}`;
        if (entry.isDirectory()) {
          walkEntrypoints(nextRel);
          continue;
        }
        if (entry.name.endsWith(".d.ts") || /^test_.*\.py$/.test(entry.name)) continue;
        if (!/\.(?:ts|tsx|mjs|js|py|sh)$/.test(entry.name)) continue;
        const txt = readFileSync(join(REPO_ROOT, nextRel), "utf8");
        const isJsEntry =
          /\.(?:ts|tsx|mjs|js)$/.test(entry.name) &&
          /\bimport\.meta\.main\b|\b(?:const|let|var)\s+isMain\b|\bcliArgs\s*\(|\bprocess\.argv\b/.test(
            txt,
          );
        if (isJsEntry || entry.name.endsWith(".py") || entry.name.endsWith(".sh"))
          discoveredEntrypoints.push(nextRel);
      }
    };
    walkEntrypoints("scripts");
    walkEntrypoints("packages");

    expect(
      discoveredEntrypoints.filter(
        (f) => !scriptRunFiles.has(f) && !INTERNAL_WORKER_OR_HELPER_FILES.has(f),
      ),
    ).toEqual([]);
    for (const internalFile of INTERNAL_WORKER_OR_HELPER_FILES) {
      expect(existsSync(join(REPO_ROOT, internalFile))).toBe(true);
      expect(
        CLI_COMMANDS.some(
          (c) =>
            (c.runner === "bun-file" || c.runner === "python-file" || c.runner === "bash-file") &&
            c.target === internalFile,
        ),
      ).toBe(false);
    }

    const earshotCmd = findCliCommand("earshot");
    expect(earshotCmd).toBeDefined();
    const sfxNode = earshotCmd.subcommands?.find((s) => s.id === "sfx");
    const kitNode = earshotCmd.subcommands?.find((s) => s.id === "kit");
    expect(sfxNode).toBeDefined();
    expect(kitNode).toBeDefined();

    const liveTop = await parseEarshotSubcommands(["-h"]);
    const [liveSfx, liveKit] = await Promise.all([
      parseEarshotSubcommands(["sfx", "-h"]),
      parseEarshotSubcommands(["kit", "-h"]),
    ]);
    const catalogTop = (earshotCmd.subcommands ?? []).map((s) => s.id).toSorted();
    expect(catalogTop).toEqual(liveTop);
    expect((sfxNode.subcommands ?? []).map((s) => s.id).toSorted()).toEqual(liveSfx);
    expect((kitNode.subcommands ?? []).map((s) => s.id).toSorted()).toEqual(liveKit);
  }, 60_000);
});

describe("cli-catalog resolver rules", () => {
  test("tokenizeWords & buildCliInvocation emit separate tokens, honor optionalValue, and enforce exclusiveGroup conflicts", () => {
    expect(tokenizeWords("hello \"creaky wooden door\" 'soft thud'  plain")).toEqual([
      "hello",
      "creaky wooden door",
      "soft thud",
      "plain",
    ]);

    expect(
      buildCliInvocation(
        { commandId: "at", args: { secondOrNote: "#52" }, flags: { "--json": true } },
        BASE_CONTEXT,
      ).argvTokens,
    ).toEqual(["#52", "--json"]);
    expect(
      buildCliInvocation(
        {
          commandId: "notes",
          flags: { "--shot": "0", "--limit": "10", "--sort": "newest", "--done": true },
        },
        BASE_CONTEXT,
      ).argvTokens,
    ).toEqual(["--shot", "0", "--sort", "newest", "--limit", "10", "--done"]);
    expect(
      buildCliInvocation({ commandId: "find", flags: { "--source": true } }, BASE_CONTEXT)
        .argvTokens,
    ).toEqual(["--source"]);
    expect(
      buildCliInvocation(
        { commandId: "find", flags: { "--source": "mixkit", "-n": "15" } },
        BASE_CONTEXT,
      ).argvTokens,
    ).toEqual(["--source", "mixkit", "-n", "15"]);

    const deliverBare = buildCliInvocation(
      { commandId: "deliver", flags: { "--youtube": true } },
      BASE_CONTEXT,
    );
    expect(deliverBare.argvTokens).toEqual(["--youtube"]);
    expect(deliverBare.meta.effect).toBe("write");
    expect(
      buildCliInvocation({ commandId: "deliver", flags: { "--youtube": "9-15" } }, BASE_CONTEXT)
        .argvTokens,
    ).toEqual(["--youtube", "9-15"]);

    const renderConflict = buildCliInvocation(
      {
        commandId: "render",
        args: { target: "clip" },
        flags: { "--span": "0,4", "--chunks": "0,1" },
      },
      BASE_CONTEXT,
    );
    expect(renderConflict.exclusiveConflicts.length).toBeGreaterThan(0);
    expect(
      buildCliInvocation(
        { commandId: "find", flags: { "--star": "kick", "--unstar": "snare" } },
        BASE_CONTEXT,
      ).exclusiveConflicts.length,
    ).toBeGreaterThan(0);
  });

  test("evaluates visibleWhen dynamically and drops stale hidden flags", () => {
    const fromFlag = findCliCommand("find").flags.find((f) => f.key === "--from");
    expect(isFieldVisible(fromFlag.visibleWhen, {})).toBe(true);
    expect(isFieldVisible(fromFlag.visibleWhen, { "--kind": "mocap/hands" })).toBe(true);
    expect(isFieldVisible(fromFlag.visibleWhen, { "--kind": "sfx" })).toBe(false);
    expect(
      buildCliInvocation(
        { commandId: "find", flags: { "--kind": "sfx", "--from": "stand" } },
        BASE_CONTEXT,
      ).argvTokens,
    ).toEqual(["--kind", "sfx"]);

    const renderCmd = findCliCommand("render");
    const spanDef = renderCmd.flags.find((e) => e.key === "--span");
    const resDef = renderCmd.flags.find((e) => e.key === "--res");
    expect(isFieldVisible(spanDef.visibleWhen, { target: "clip" })).toBe(true);
    expect(isFieldVisible(spanDef.visibleWhen, { target: "all" })).toBe(false);
    expect(isFieldVisible(resDef.visibleWhen, { target: "final" })).toBe(true);
    expect(isFieldVisible(resDef.visibleWhen, { target: "stills" })).toBe(false);
  });

  test("enforces subcommandRequired, helpMode: none, and monotonic optional positional args", () => {
    const inv = (spec, ctx = BASE_CONTEXT) => buildCliInvocation(spec, ctx);
    expect(inv({ commandId: "earshot" }).validationErrors.length).toBeGreaterThan(0);
    expect(
      inv({ commandId: "earshot", subcommandPath: ["sfx"] }).validationErrors.length,
    ).toBeGreaterThan(0);
    expect(inv({ commandId: "earshot", subcommandPath: ["sfx", "list"] }).validationErrors).toEqual(
      [],
    );
    expect(inv({ commandId: "note" }).validationErrors.length).toBeGreaterThan(0);
    expect(inv({ commandId: "sfx:get" }).validationErrors).toEqual([]);
    expect(
      inv({ commandId: "voice:genvoice", mode: "help" }).validationErrors.length,
    ).toBeGreaterThan(0);

    expect(
      inv({
        commandId: "voice:genvoice",
        subcommandPath: ["tts"],
        args: { voiceId: "v1", textFile: "a.txt", out: "o.mp3", speed: 1.1 },
      }).validationErrors,
    ).toContain("Fill Model ID before setting Speed.");
    expect(inv({ commandId: "sheet", args: { target: "10,20,30" } }).validationErrors).toContain(
      "Fill Video (Omit = Still PNGs) before setting Times / overview / frames / shots / cut.",
    );
  });

  test("gates envAnyOf dynamically, validates numbers/false booleans, and guards studio flags + collab stdin", () => {
    const inv = (spec, ctx = BASE_CONTEXT) => buildCliInvocation(spec, ctx);
    const noKeys = {
      ...BASE_CONTEXT,
      envStatus: Object.fromEntries(Object.keys(BASE_CONTEXT.envStatus).map((k) => [k, false])),
    };
    expect(inv({ commandId: "find" }, noKeys).missingEnvGroups).toEqual([]);
    expect(inv({ commandId: "find", flags: { "--jev": true } }, noKeys).missingEnvGroups).toEqual([
      ["OPENCODE_API_KEY", "OPENROUTER_API_KEY"],
    ]);
    expect(
      inv({ commandId: "catalog:search", flags: { "--jev": "search" } }, noKeys).meta.cost,
    ).toBe("paid");
    expect(
      inv({ commandId: "catalog:search", flags: { "--jev": "false" } }, noKeys).missingEnvGroups,
    ).toEqual([]);
    expect(inv({ commandId: "eval:find" }, noKeys).meta.cost).toBe("paid");
    expect(inv({ commandId: "eval:find", flags: { "--mode": "words" } }, noKeys).meta.cost).toBe(
      "free",
    );

    expect(inv({ commandId: "find", flags: { "-n": "abc" } }).validationErrors).toContain(
      'Invalid number for Limit (-n): "abc"',
    );
    expect(inv({ commandId: "find", flags: { "-n": "12" } }).argvTokens).toEqual(["-n", "12"]);
    expect(inv({ commandId: "catalog:sheet-clip" }).displayCommand).toBe(
      "python ../../packages/clip-catalog/sheet_clip.py",
    );

    expect(
      inv({ commandId: "studio", flags: { "--detach": true, "--lan": true } }).argvTokens,
    ).toEqual(["--lan", "--detach"]);
    for (const conflict of [
      { "--lan": true, "--status": true },
      { "--detach": true, "--stop": true },
      { "--status": true, "--stop": true },
    ]) {
      expect(inv({ commandId: "studio", flags: conflict }).validationErrors.length).toBeGreaterThan(
        0,
      );
    }

    expect(
      inv({ commandId: "collab", subcommandPath: ["write"], args: { name: "cam", input: "-" } })
        .guardReason,
    ).toContain("stdin");
    expect(
      inv({
        commandId: "collab",
        subcommandPath: ["write"],
        args: { name: "cam", input: "p.json" },
        flags: { "--quiet": true },
      }).guardReason,
    ).toBeNull();
  });

  test("builds commands for claiming, releasing, and listing active note work", () => {
    for (const subcommand of ["claim", "release"]) {
      const invocation = buildCliInvocation(
        { commandId: "note", subcommandPath: [subcommand], args: { id: "3" } },
        BASE_CONTEXT,
      );
      expect(invocation.validationErrors).toEqual([]);
      expect(invocation.argvTokens).toEqual([subcommand, "3"]);
    }
    const active = buildCliInvocation(
      { commandId: "notes", flags: { "--state": "fixing" } },
      BASE_CONTEXT,
    );
    expect(active.validationErrors).toEqual([]);
    expect(active.argvTokens).toEqual(["--state", "fixing"]);
  });
});
