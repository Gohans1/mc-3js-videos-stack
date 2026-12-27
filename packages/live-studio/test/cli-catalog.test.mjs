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
  choices: { filmDirs: ["films/cell-break", "films/sealed-room"] },
  envStatus: {
    ELEVENLABS_API_KEY: true,
    GENVOICE_API_KEY: false,
    GEMINI_API_KEY: true,
    GOOGLE_API_KEY: false,
    OPENCODE_API_KEY: true,
    OPENROUTER_API_KEY: false,
  },
};

const inv = (spec, ctx = BASE_CONTEXT) => buildCliInvocation(spec, ctx);
const tok = (commandId, flags, args) =>
  inv({ commandId, flags, args }).argvTokens;

test("FFmpeg native argv preserves option boundary while rejecting hidden options in other commands", () => {
  for (const invocation of [
    ["probe", "--", "a clip.mp4"],
    ["export", "--minutes", "10", "--", "clip.mp4", "-o", "master.mov"],
  ]) {
    const r = inv({
      commandId: "media",
      subcommandPath: ["ffmpeg"],
      args: { invocation },
    });
    expect(r.validationErrors).toEqual([]);
    expect(r.argvTokens).toEqual(["ffmpeg", ...invocation]);
  }
  for (const [commandId, args, flags] of [
    ["voice:gen", { ids: ["--yes"] }],
    ["find", { words: "door --jev" }],
    ["find", { words: ["-h"] }],
    ["catalog:search", undefined, { "--jev": "--help" }],
    ["catalog:review", undefined, { "--fix": ["mixamo/X", "--yes"] }],
  ]) {
    const errList = inv({ commandId, args, flags }).validationErrors;
    expect(errList.some((e) => e.includes("looks like an option"))).toBe(true);
  }
  expect(tok("find", { "-n": "-2" })).toEqual(["-n", "-2"]);
  const ins = tok(
    "render",
    { "--inspect": "-5,2,3,0,1,0,50" },
    { target: "stills" },
  );
  expect(ins).toEqual(["stills", "--inspect", "-5,2,3,0,1,0,50"]);
  const vw = inv({
    commandId: "render",
    args: { target: "stills" },
    flags: { "--views": "@views.json" },
  });
  expect(vw.displayCommand).toEndWith('--views "@views.json"');
});

const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));

async function parseEarshotSubcommands(args) {
  const proc = Bun.spawn(["earshot", ...args], {
    stdout: "pipe",
    stderr: "pipe",
    windowsHide: true,
  });
  const [status, stdout] = await Promise.all([
    proc.exited,
    new Response(proc.stdout).text(),
  ]);
  expect(status).toBe(0);
  const out = [];
  let inPos = false;
  for (const line of stdout.split(/\r?\n/)) {
    if (/^positional arguments:/i.test(line)) {
      inPos = true;
      continue;
    }
    if (/^options:/i.test(line)) break;
    const m = inPos && /^ {4}([a-z][a-z0-9_-]*)(?:\s{2,}|$)/.exec(line);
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
        for (const val of rule.in)
          expect(target.options.includes(val)).toBe(true);
      }
      if (rule.and) checkRule(rule.and, defsByKey);
      if (rule.or) checkRule(rule.or, defsByKey);
    };

    const checkFields = (fields, subs, hasFlags) => {
      const defsByKey = new Map(fields.map((f) => [f.key, f]));
      for (const def of fields) {
        if (def.visibleWhen) checkRule(def.visibleWhen, defsByKey);
        if (def.requiredWhen) checkRule(def.requiredWhen, defsByKey);
      }
      if (hasFlags && subs?.length) {
        expect(subs.some((s) => s.inheritFlags)).toBe(true);
      }
    };

    const checkNode = (cmd, subPath, subNodes) => {
      if (!subNodes?.length) return;
      const seenSub = new Set();
      for (const sub of subNodes) {
        expect(seenSub.has(sub.id)).toBe(false);
        seenSub.add(sub.id);
        const nextPath = [...subPath, sub.id];
        const chain = resolveSubcommandChain(cmd, nextPath);
        checkFields(
          [...chain.argsDef, ...chain.flagsDef],
          sub.subcommands,
          Boolean(sub.subcommandRequired && chain.flagsDef.length),
        );
        checkNode(cmd, nextPath, sub.subcommands);
      }
    };

    for (const cmd of CLI_COMMANDS) {
      expect(seenCmdIds.has(cmd.id)).toBe(false);
      seenCmdIds.add(cmd.id);
      expect(categoryIds.has(cmd.category)).toBe(true);
      checkFields(
        [...(cmd.args ?? []), ...(cmd.flags ?? []), ...(cmd.env ?? [])],
        cmd.subcommands,
        Boolean(cmd.subcommandRequired && cmd.flags?.length),
      );
      checkNode(cmd, [], cmd.subcommands);
    }
  });

  test("bidirectional drift: root, film, workspace scripts, files on disk, and earshot subcommands", async () => {
    const pkgScripts = (rel) =>
      readJson(join(REPO_ROOT, rel, "package.json")).scripts ?? {};
    const rootScripts = pkgScripts(".");
    const filmsRoot = join(REPO_ROOT, "films");
    const filmDirs = existsSync(filmsRoot)
      ? readdirSync(filmsRoot, { withFileTypes: true })
          .filter((d) => d.isDirectory())
          .map((d) => d.name)
      : [];
    const templateScriptMaps = [
      pkgScripts("templates/film"),
      pkgScripts("templates/real-film"),
    ];
    const filmScriptMaps = [
      ...templateScriptMaps,
      ...filmDirs
        .filter((f) => existsSync(join(filmsRoot, f, "package.json")))
        .map((f) => pkgScripts(`films/${f}`)),
    ];
    const allKnownBunTargets = new Set([
      ...Object.keys(rootScripts),
      ...filmScriptMaps.flatMap((m) => Object.keys(m)),
    ]);
    const catalogBunTargets = new Set([
      ...CLI_COMMANDS.filter((c) => c.runner === "bun-script").map(
        (c) => c.target,
      ),
      ...CLI_COMMANDS.filter((c) => c.runner === "mc").map((c) => c.target),
      ...CLI_COMMANDS.filter(
        (c) =>
          c.runner === "bun-file" && rootScripts[c.id] === `bun ${c.target}`,
      ).map((c) => c.id),
    ]);
    const catalogPkgScripts = new Set(
      CLI_COMMANDS.filter((c) => c.runner === "package-script").map(
        (c) => `${c.packageDir}:${c.target}`,
      ),
    );

    for (const [skip, scripts] of [
      ["", rootScripts],
      ...templateScriptMaps.map((m) => ["postinstall", m]),
    ]) {
      for (const [name, cmd] of Object.entries(scripts)) {
        if (!String(cmd).includes("wrong-place.mjs") && name !== skip)
          expect(catalogBunTargets.has(name)).toBe(true);
      }
    }
    for (const entry of readdirSync(join(REPO_ROOT, "packages"), {
      withFileTypes: true,
    })) {
      const pkgDir = `packages/${entry.name}`;
      if (
        entry.isDirectory() &&
        existsSync(join(REPO_ROOT, pkgDir, "package.json"))
      ) {
        for (const s of Object.keys(pkgScripts(pkgDir)))
          expect(catalogPkgScripts.has(`${pkgDir}:${s}`)).toBe(true);
      }
    }

    const scriptRunFiles = new Set();
    const recordScriptBody = (scriptCmd, baseDir = "") => {
      for (const rawTok of String(scriptCmd).split(/\s+/)) {
        const t = rawTok.replace(/^['"]|['"]$/g, "");
        if (!/\.(?:[mc]?[jt]sx?|py|sh)$/.test(t)) continue;
        if (t.startsWith("node_modules/live-studio/"))
          scriptRunFiles.add(`packages/live-studio/${t.slice(25)}`);
        else if (t.startsWith("../../")) scriptRunFiles.add(t.slice(6));
        else
          scriptRunFiles.add(
            baseDir
              ? relative(REPO_ROOT, resolve(REPO_ROOT, baseDir, t)).replaceAll(
                  "\\",
                  "/",
                )
              : t,
          );
      }
    };

    for (const cmd of CLI_COMMANDS) {
      if (cmd.runner === "bun-script") {
        expect(allKnownBunTargets.has(cmd.target)).toBe(true);
        if (rootScripts[cmd.target]) recordScriptBody(rootScripts[cmd.target]);
        for (const m of filmScriptMaps)
          if (
            m[cmd.target] &&
            !String(m[cmd.target]).includes("wrong-place.mjs")
          )
            recordScriptBody(m[cmd.target]);
      } else if (cmd.runner === "package-script") {
        const pkg = readJson(join(REPO_ROOT, cmd.packageDir, "package.json"));
        expect(typeof pkg.scripts?.[cmd.target]).toBe("string");
        recordScriptBody(pkg.scripts[cmd.target], cmd.packageDir);
      } else if (cmd.runner === "mc") {
        expect(
          readFileSync(join(REPO_ROOT, "blood/cmd/mc/routes.blood"), "utf8"),
        ).toContain(`name: "${cmd.target}"`);
      } else if (
        cmd.runner === "bun-file" ||
        cmd.runner === "python-file" ||
        cmd.runner === "bash-file"
      ) {
        expect(existsSync(join(REPO_ROOT, cmd.target))).toBe(true);
        scriptRunFiles.add(cmd.target);
      }
    }
    expect(CLI_COMMANDS.some((c) => c.runner === "python-file" && c.target === "scripts/render_earshot_bank.py")).toBe(true);
    expect(findCliCommand("studio:init")?.args?.[0]?.choiceSource).toBe(
      "filmDirs",
    );

    const pList = (prefix, names, ext = ".py") =>
      names.split(" ").map((n) => `${prefix}${n}${ext}`);
    const INTERNAL_WORKER_OR_HELPER_FILES = new Set([
      ...pList(
        "packages/live-studio/",
        "qc wrong-place src/cli src/page-build-cli perf/edit-loop",
        ".mjs",
      ),
      "packages/mc-assets/vendor.mjs",
      "packages/clip-catalog/jev.py",
      ...pList("scripts/", "studio_tell seconds spawn"),
      ...pList(
        "scripts/",
        "evals/load/compare evals/load/frame review/reference_video",
        ".mjs",
      ),
      "packages/live-studio/perf/render-bench/job.py",
      "packages/live-studio/src/tool-write.ts",
      "packages/blood-studio/tools/export.ts",
      "scripts/find-presets.ts",
      "packages/blood-studio/tools/pictures/run.ts",
      ...pList("packages/blood-studio/viewer/", "build fixture/server", ".ts"),
      "scripts/voice/words.py",
      ...pList("scripts/tools/", "pose-hand rig-canine"),
      ...pList("packages/real-actor/scripts/", "lion-skin rig-canine"),
      ...pList(
        "scripts/review/",
        "frame_metrics sheet_view reference_inspect reference_source reference_transcript stale",
      ),
      ...pList(
        "scripts/media/",
        "ocr audio_sdk timeline tracking camera camera_solve shot_look",
      ),
      ...pList("scripts/sound/", "beats ears ir listen match_ref mix mix_cache process spatial"),
      "scripts/earshot_bank.py",
      "scripts/build_sound_vault.mjs",
      "scripts/fetch_mixkit.mjs",
      "scripts/fetch_sound_raw.mjs",
      "scripts/voice/fs_utils.py",
      ...pList("scripts/real-cast/", "build rocketbox tailor"),
      ...pList("scripts/", "real-asset/host real-cast/person tools/host", ".ts"),
      ...pList(
        "packages/real-actor/scripts/",
        "pack-fortnite-dance render-preview-dance save-preview-catalog use-preview-dance",
        ".ts",
      ),
    ]);
    const ignoredDirs = new Set(
      "node_modules .blood demo .vite test renders runs .git dist".split(" "),
    );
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
        if (entry.name.endsWith(".d.ts") || /^test_.*\.py$/.test(entry.name))
          continue;
        if (!/\.(?:ts|tsx|mjs|js|py|sh)$/.test(entry.name)) continue;
        const txt = readFileSync(join(REPO_ROOT, nextRel), "utf8");
        const isJsEntry =
          /\.(?:ts|tsx|mjs|js)$/.test(entry.name) &&
          /\bimport\.meta\.main\b|\b(?:const|let|var)\s+isMain\b|\bcliArgs\s*\(|\bprocess\.argv\b/.test(
            txt,
          );
        if (
          isJsEntry ||
          entry.name.endsWith(".py") ||
          entry.name.endsWith(".sh")
        )
          discoveredEntrypoints.push(nextRel);
      }
    };
    walkEntrypoints("scripts");
    walkEntrypoints("packages");

    expect(
      discoveredEntrypoints.filter(
        (f) =>
          !scriptRunFiles.has(f) && !INTERNAL_WORKER_OR_HELPER_FILES.has(f),
      ),
    ).toEqual([]);
    for (const f of INTERNAL_WORKER_OR_HELPER_FILES) {
      expect(existsSync(join(REPO_ROOT, f))).toBe(true);
      expect(
        CLI_COMMANDS.some(
          (c) =>
            ["bun-file", "python-file", "bash-file"].includes(c.runner) &&
            c.target === f,
        ),
      ).toBe(false);
    }

    const earshotCmd = findCliCommand("earshot");
    const sfxNode = earshotCmd?.subcommands?.find((s) => s.id === "sfx");
    const kitNode = earshotCmd?.subcommands?.find((s) => s.id === "kit");
    expect([earshotCmd, sfxNode, kitNode].every(Boolean)).toBe(true);
    const [liveTop, liveSfx, liveKit] = await Promise.all([
      parseEarshotSubcommands(["-h"]),
      parseEarshotSubcommands(["sfx", "-h"]),
      parseEarshotSubcommands(["kit", "-h"]),
    ]);
    const ids = (n) => (n.subcommands ?? []).map((s) => s.id);
    for (const [catalog, live] of [[ids(earshotCmd), liveTop], [ids(sfxNode), liveSfx], [ids(kitNode), liveKit]])
      expect(live.filter((id) => !catalog.includes(id))).toEqual([]);
  }, 60_000);
});

describe("cli-catalog resolver rules", () => {
  const errs = (commandId, subcommandPath, args, mode) =>
    inv({ commandId, subcommandPath, args, mode }).validationErrors;

  test("tokenizeWords & buildCliInvocation emit tokens, honor optionalValue, and enforce conflicts", () => {
    const words = tokenizeWords(
      "hello \"creaky wooden door\" 'soft thud'  plain",
    );
    expect(words).toEqual([
      "hello",
      "creaky wooden door",
      "soft thud",
      "plain",
    ]);
    const cases = [
      ["at", { "--json": true }, ["#52", "--json"], { secondOrNote: "#52" }],
      [
        "notes",
        { "--shot": "0", "--limit": "10", "--sort": "newest", "--done": true },
        ["--shot", "0", "--sort", "newest", "--limit", "10", "--done"],
      ],
      ["find", { "--source": true }, ["--source"]],
      [
        "find",
        { "--source": "mixkit", "-n": "15" },
        ["--source", "mixkit", "-n", "15"],
      ],
      ["deliver", { "--youtube": "9-15" }, ["--youtube", "9-15"]],
    ];
    for (const [c, f, exp, a] of cases) expect(tok(c, f, a)).toEqual(exp);
    const deliverBare = inv({
      commandId: "deliver",
      flags: { "--youtube": true },
    });
    expect(deliverBare.argvTokens).toEqual(["--youtube"]);
    expect(deliverBare.meta.effect).toBe("write");
    for (const [cmd, args, flags] of [
      ["render", { target: "clip" }, { "--span": "0,4", "--chunks": "0,1" }],
      ["find", undefined, { "--star": "kick", "--unstar": "snare" }],
      ["real-cast", undefined, { "--list": true, "--assets": "clothes" }],
      ["real-cast", undefined, { "--assets": "hair", "--wardrobe": "skins" }],
      ["real-cast", undefined, { "--list": true, "--setup": true }],
    ]) {
      expect(
        inv({ commandId: cmd, args, flags }).exclusiveConflicts.length,
      ).toBeGreaterThan(0);
    }
  });

  test("evaluates visibleWhen dynamically and drops stale hidden flags", () => {
    const hasFlag = (id, key) =>
      findCliCommand(id).flags.some((f) => f.key === key);
    const fromFlag = findCliCommand("find").flags.find(
      (f) => f.key === "--from",
    );
    for (const [ctx, vis] of [
      [{}, true],
      [{ "--kind": "mocap/hands" }, true],
      [{ "--kind": "sfx" }, false],
    ]) {
      expect(isFieldVisible(fromFlag.visibleWhen, ctx)).toBe(vis);
    }
    expect(tok("find", { "--kind": "sfx", "--from": "stand" })).toEqual([
      "--kind",
      "sfx",
    ]);
    const renderCmd = findCliCommand("render");
    const spanDef = renderCmd.flags.find((e) => e.key === "--span");
    const resDef = renderCmd.flags.find((e) => e.key === "--res");
    expect(resDef.label).toBe("Short Side (px)");
    expect(resDef.hint).toContain("1440");
    for (const [def, target, vis] of [
      [spanDef, "clip", true],
      [spanDef, "all", false],
      [resDef, "final", true],
      [resDef, "stills", true],
      [resDef, "clip", false],
    ]) {
      expect(isFieldVisible(def.visibleWhen, { target })).toBe(vis);
    }
    expect([
      hasFlag("render", "--keep"),
      hasFlag("notes", "--grep"),
      hasFlag("beats", "--from-dt"),
    ]).toEqual([true, true, true]);
    expect(findCliCommand("qc").subcommands.some((s) => s.id === "vs")).toBe(
      true,
    );
  });

  test("enforces subcommandRequired, helpMode: none, and monotonic optional positional args", () => {
    for (const args of [
      ["earshot"],
      ["earshot", ["sfx"]],
      ["note"],
      ["voice:genvoice", undefined, undefined, "help"],
    ]) {
      expect(errs(...args).length).toBeGreaterThan(0);
    }
    expect(errs("earshot", ["sfx", "list"])).toEqual([]);
    expect(errs("sfx:get")).toEqual([]);
    expect(
      errs("voice:genvoice", ["tts"], {
        voiceId: "v1",
        textFile: "a.txt",
        out: "o.mp3",
        speed: 1.1,
      }),
    ).toContain("Fill Model ID before setting Speed.");
    expect(errs("sheet", undefined, { target: "10,20,30" })).toContain(
      "Fill Video (Omit = Still JPGs) before setting Times / overview / frames / shots / cut.",
    );
  });

  test("gates envAnyOf dynamically, validates numbers/false booleans, and guards studio flags + collab stdin", () => {
    const noKeys = {
      ...BASE_CONTEXT,
      envStatus: Object.fromEntries(
        Object.keys(BASE_CONTEXT.envStatus).map((k) => [k, false]),
      ),
    };
    const envOf = (id, flags) =>
      inv({ commandId: id, flags }, noKeys).missingEnvGroups;
    const costOf = (id, flags) =>
      inv({ commandId: id, flags }, noKeys).meta.cost;
    expect(envOf("find")).toEqual([]);
    expect(envOf("find", { "--jev": true })).toEqual([
      ["OPENCODE_API_KEY", "OPENROUTER_API_KEY"],
    ]);
    expect(costOf("catalog:search", { "--jev": "search" })).toBe("paid");
    expect(envOf("catalog:search", { "--jev": "false" })).toEqual([]);
    expect(costOf("eval:find")).toBe("paid");
    expect(costOf("eval:find", { "--mode": "words" })).toBe("free");
    expect(
      inv({ commandId: "find", flags: { "-n": "abc" } }).validationErrors,
    ).toContain('Invalid number for Limit (-n): "abc"');
    expect(tok("find", { "-n": "12" })).toEqual(["-n", "12"]);
    expect(inv({ commandId: "catalog:sheet-clip" }).displayCommand).toBe(
      "python ../../packages/clip-catalog/sheet_clip.py",
    );
    expect(tok("studio", { "--detach": true, "--lan": true })).toEqual([
      "--lan",
      "--detach",
    ]);
    for (const flags of [
      { "--lan": true, "--status": true },
      { "--detach": true, "--stop": true },
      { "--status": true, "--stop": true },
    ]) {
      expect(
        inv({ commandId: "studio", flags }).validationErrors.length,
      ).toBeGreaterThan(0);
    }
    const cw = (input, flags) =>
      inv({
        commandId: "collab",
        subcommandPath: ["write"],
        args: { name: "cam", input },
        flags,
      });
    expect(cw("-").guardReason).toContain("stdin");
    expect(cw("p.json", { "--quiet": true }).guardReason).toBeNull();
  });
});
