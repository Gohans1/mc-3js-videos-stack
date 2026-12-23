import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { buildCliInvocation } from "../../packages/live-studio/src/cli-catalog.ts";
import { applyStrips, groupProseBlocks, isAllowedComment } from "../lint/comment-rules.mjs";

const REPO_ROOT = resolve(import.meta.dir, "../..");
const COMMENTS_CLI = join(REPO_ROOT, "scripts/comments.mjs");
const NO_COMMENTS_PLUGIN = join(REPO_ROOT, "scripts/lint/oxlint-no-comments.mjs");
const OXLINT_CLI = join(REPO_ROOT, "node_modules/oxlint/dist/cli.js");

const runCli = (args, cwd = REPO_ROOT, env = {}) =>
  spawnSync(process.execPath, [COMMENTS_CLI, ...args], { cwd, env: { ...process.env, ...env }, encoding: "utf8", timeout: 150_000 });

const runOxlint = (configPath, targets, env = {}) =>
  spawnSync(process.execPath, [OXLINT_CLI, "-c", configPath, ...targets], { cwd: REPO_ROOT, env: { ...process.env, ...env }, encoding: "utf8", timeout: 30000 });

describe("comment-rules & oxlint plugin", () => {
  test("classifies directives, JS type-only JSDoc vs TS/smuggled comments, and safe token/ASI stripping", () => {
    expect(isAllowedComment({ type: "Line", value: " @ts-nocheck" }, "a.ts")).toBe(true);
    expect(isAllowedComment({ type: "Line", value: " oxlint-disable-fake smuggled" }, "a.ts")).toBe(false);
    expect(isAllowedComment({ type: "Block", value: "* @type {string[]} " }, "a.mjs")).toBe(true);
    expect(isAllowedComment({ type: "Block", value: "* @type {string[]} " }, "a.ts")).toBe(false);
    expect(isAllowedComment({ type: "Block", value: "* @type {string\n * smuggled" }, "a.mjs")).toBe(false);

    const src = "export function f() {\n  return /*\n  note\n  */ 42;\n}\nconst a = x +/*c*/+ 1/*d*/.toString();\n";
    const comments = [
      { type: "Block", value: "\n  note\n  ", start: src.indexOf("/*\n"), end: src.indexOf("*/") + 2 },
      { type: "Block", value: "c", start: src.indexOf("/*c*/"), end: src.indexOf("/*c*/") + 5 },
      { type: "Block", value: "d", start: src.indexOf("/*d*/"), end: src.indexOf("/*d*/") + 5 },
    ];
    expect(applyStrips(src, groupProseBlocks(src, comments, "asi.ts"))).toBe(
      "export function f() {\n  return \n 42;\n}\nconst a = x + + 1 .toString();\n",
    );
  });

  test("oxlint plugin enforces ratchet ceilings, flags stale ratchets, and fails closed on bad schemas", () => {
    const dir = mkdtempSync(join(tmpdir(), "mc-comments-lint-"));
    try {
      const target = join(dir, "sample.ts");
      const ratchetPath = join(dir, "ratchet.json");
      const cfgPath = join(dir, ".oxlintrc.json");
      writeFileSync(cfgPath, JSON.stringify({ jsPlugins: [NO_COMMENTS_PLUGIN.replaceAll("\\", "/")], rules: { "mc-comments/no-comments": "error" } }));
      const env = { MC_COMMENTS_RATCHET: ratchetPath, MC_COMMENTS_ROOT: dir };

      writeFileSync(target, "// old 1\n// old 2\nexport const x = 1;\n");
      writeFileSync(ratchetPath, JSON.stringify({ version: 1, files: { "sample.ts": 2 } }));
      expect(runOxlint(cfgPath, [target], env).status).toBe(0);

      writeFileSync(target, "// old 1\nexport const x = 1;\n");
      expect(runOxlint(cfgPath, [target], env).status).not.toBe(0);

      writeFileSync(ratchetPath, JSON.stringify({ version: 1, files: { "sample.ts": "1" } }));
      expect(runOxlint(cfgPath, [target], env).status).not.toBe(0);

      writeFileSync(join(dir, "empty-ratchet.json"), JSON.stringify({ version: 1, files: {} }));
      const studioRes = spawnSync(process.execPath, [OXLINT_CLI, "-c", join(REPO_ROOT, "packages/live-studio/.oxlintrc.json"), target], {
        cwd: join(REPO_ROOT, "packages/live-studio"),
        env: { ...process.env, MC_COMMENTS_RATCHET: join(dir, "empty-ratchet.json"), MC_COMMENTS_ROOT: dir },
        encoding: "utf8",
      });
      expect(studioRes.status).not.toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("comments CLI end-to-end & security", () => {
  test("list/strip/ratchet roundtrip with JSX, BOM, ignorePatterns, .d.ts, and fail-closed syntax checks", () => {
    const dir = mkdtempSync(join(tmpdir(), "mc-comments-cli-"));
    try {
      mkdirSync(join(dir, "packages/a/src"), { recursive: true });
      mkdirSync(join(dir, "films/myfilm"), { recursive: true });
      const tsPath = join(dir, "packages/a/src/a.tsx");
      const bomPath = join(dir, "packages/a/src/bom.d.ts");
      const ratchetPath = join(dir, "ratchet.json");
      const doomedPath = join(dir, "doomed.jsonl");
      const env = { MC_COMMENTS_RATCHET: ratchetPath, MC_COMMENTS_ROOT: dir };

      writeFileSync(tsPath, "export const View = () => <div>{/* one */ /* two */}<span>a</span></div>;\n");
      writeFileSync(bomPath, "\uFEFF// header\nexport const foo: string;\n");
      writeFileSync(join(dir, "films/myfilm/m.ts"), "// ignored film\nexport const m = 1;\n");

      expect(runCli(["ratchet", "--init", "packages", "films"], dir, env).status).toBe(0);
      expect(JSON.parse(readFileSync(ratchetPath, "utf8")).files).toEqual({
        "packages/a/src/a.tsx": 2,
        "packages/a/src/bom.d.ts": 1,
      });

      const listRes = runCli(["list", "--out", "out/blocks.jsonl", "packages", "films"], dir, env);
      expect(listRes.status).toBe(0);
      writeFileSync(doomedPath, readFileSync(join(dir, "out/blocks.jsonl")));
      expect(runCli(["strip", "--dry-run", doomedPath], dir, env).stdout).toContain("[dry-run]");
      expect(runCli(["strip", doomedPath], dir, env).stdout).toContain("stripped 2");
      expect(readFileSync(bomPath, "utf8")).toBe("\uFEFFexport const foo: string;\n");
      expect(runCli(["ratchet", "packages"], dir, env).status).toBe(0);
      expect(JSON.parse(readFileSync(ratchetPath, "utf8")).files).toEqual({});

      writeFileSync(tsPath, "export const broken = (;\n");
      expect(runCli(["ratchet", "packages"], dir, env).status).not.toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("handles Python/CSS comment stripping, CSS edge tokens, traversal/symlink confinement, and token-stream rejection", () => {
    const parent = mkdtempSync(join(tmpdir(), "mc-comments-sec-"));
    try {
      const root = join(parent, "repo");
      const outside = join(parent, "outside");
      mkdirSync(root, { recursive: true });
      mkdirSync(outside, { recursive: true });
      writeFileSync(join(outside, "escape.ts"), "// secret\nexport const s = 1;\n");
      writeFileSync(join(root, "jsx.tsx"), "export const X = () => <div>foo{/* sep */}bar</div>;\n");
      writeFileSync(join(root, "py.py"), "#!/usr/bin/env python3\n# prose\nx = 1  # inline\n");
      writeFileSync(join(root, "style.css"), '.foo/*c*/.bar { background: url(https://a/b/*keep*/c.png); }\n');

      const doomed = join(root, "doomed.jsonl");
      const env = { MC_COMMENTS_ROOT: root };
      writeFileSync(doomed, JSON.stringify({ file: "../outside/escape.ts", line: 1 }) + "\n");
      expect(runCli(["strip", doomed], root, env).status).toBe(2);
      writeFileSync(doomed, JSON.stringify({ file: "C:escape.ts", line: 1 }) + "\n");
      expect(runCli(["strip", doomed], root, env).status).toBe(2);

      symlinkSync(outside, join(root, "linked"), process.platform === "win32" ? "junction" : "dir");
      writeFileSync(doomed, JSON.stringify({ file: "linked/escape.ts", line: 1, text: "// secret" }) + "\n");
      expect(runCli(["strip", doomed], root, env).status).toBe(2);
      expect(readFileSync(join(outside, "escape.ts"), "utf8")).toContain("// secret");

      writeFileSync(doomed, JSON.stringify({ file: "jsx.tsx", line: 1, text: "/* sep */" }) + "\n");
      expect(runCli(["strip", doomed], root, env).stdout).toContain("rejected 1");

      const listPyCss = runCli(["list", "py.py", "style.css"], root, env);
      writeFileSync(doomed, listPyCss.stdout);
      expect(runCli(["strip", doomed], root, env).status).toBe(0);
      expect(readFileSync(join(root, "py.py"), "utf8")).toBe("#!/usr/bin/env python3\nx = 1\n");
      expect(readFileSync(join(root, "style.css"), "utf8")).toBe(".foo.bar { background: url(https://a/b/*keep*/c.png); }\n");

      writeFileSync(join(root, "py.py"), "def broken(:\n");
      expect(runCli(["ratchet", "--check", "py.py"], root, env).status).not.toBe(0);
    } finally {
      rmSync(parent, { recursive: true, force: true });
    }
  });

  test("live repo comment ratchet passes and cli-catalog splits comments paths dynamically", () => {
    const checkRes = runCli(["ratchet", "--check"], REPO_ROOT);
    expect(checkRes.status, `${checkRes.stdout}\n${checkRes.stderr}`).toBe(0);

    const ctx = { project: "root", filmDir: REPO_ROOT, repoRoot: REPO_ROOT, envPresent: [], shell: "powershell" };
    const dryInv = buildCliInvocation({ commandId: "comments", subcommandPath: ["strip"], args: { jsonl: "doomed.jsonl" }, flags: { "--dry-run": true }, targetFilm: "root" }, ctx);
    expect(dryInv.meta.effect).toBe("read");
    const initInv = buildCliInvocation({ commandId: "comments", subcommandPath: ["ratchet"], args: {}, flags: { "--init": true }, targetFilm: "root" }, ctx);
    expect(initInv.requiresConfirm).toBe(true);
  });
});
