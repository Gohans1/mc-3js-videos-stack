import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const REPO_ROOT = resolve(import.meta.dir, "../..");
const OXLINT_CLI = join(REPO_ROOT, "node_modules/oxlint/dist/cli.js");
const TEST_GUARD_PLUGIN = join(REPO_ROOT, "scripts/lint/oxlint-test-guard.mjs");
const COMMENT_GUARD_PLUGIN = join(REPO_ROOT, "scripts/lint/oxlint-comment-guard.mjs");
const TEST_GUARD_CLI = join(REPO_ROOT, "scripts/test-guard.mjs");

const runOxlint = (cfgPath, targets, env = {}) =>
  spawnSync(process.execPath, [OXLINT_CLI, "-c", cfgPath, "--disable-nested-config", ...targets], {
    cwd: REPO_ROOT,
    env: { ...process.env, ...env },
    encoding: "utf8",
    timeout: 30000,
  });

const runCli = (args, cwd = REPO_ROOT, env = {}) =>
  spawnSync(process.execPath, [TEST_GUARD_CLI, ...args], {
    cwd,
    env: { ...process.env, ...env },
    encoding: "utf8",
    timeout: 30000,
  });

describe("mc-test oxlint rules", () => {
  test("rejects source-grep, real-time-wait, tautological, skip, mock choreography, and test-in-loop", () => {
    const dir = mkdtempSync(join(tmpdir(), "mc-test-guard-bad-"));
    try {
      const cfgPath = join(dir, ".oxlintrc.json");
      const badFile = join(dir, "bad.test.ts");
      writeFileSync(
        cfgPath,
        JSON.stringify({
          plugins: [],
          jsPlugins: [TEST_GUARD_PLUGIN.replaceAll("\\", "/")],
          rules: {
            "mc-test/no-source-grep": "error",
            "mc-test/no-real-time-wait": "error",
            "mc-test/no-tautological-test": "error",
            "mc-test/no-unreasoned-skip": "error",
            "mc-test/no-mock-choreography": "error",
            "mc-test/no-test-in-loop": "error",
          },
        }),
      );
      writeFileSync(
        badFile,
        [
          `import { describe, expect, mock, test } from "bun:test";`,
          `import { readFileSync } from "node:fs";`,
          `import { join } from "node:path";`,
          `mock.module("./internal-dep", () => ({ x: 1 }));`,
          `describe("bad", () => {`,
          `  test("greps source", () => {`,
          `    const src = readFileSync(join(import.meta.dir, "../src/index.ts"), "utf8");`,
          `    expect(src).toContain("export");`,
          `  });`,
          `  test("sleeps", async () => {`,
          `    await Bun.sleep(20);`,
          `    await new Promise((r) => setTimeout(r, 10));`,
          `    expect(1 + 1).toBe(2);`,
          `  });`,
          `  test("empty", () => {});`,
          `  test("smoke", () => {`,
          `    expect(() => Math.abs(-1)).not.toThrow();`,
          `    expect(typeof Math.abs).toBe("function");`,
          `  });`,
          `  test.skip("dead skip", () => { expect(1).toBe(1); });`,
          `  test.only("focused", () => { expect(1).toBe(2); });`,
          `  test("mock mirror", () => {`,
          `    const fn = () => {};`,
          `    expect(fn).toHaveBeenCalledTimes(1);`,
          `    expect(fn).toHaveBeenCalledWith("a");`,
          `  });`,
          `  for (const x of [1, 2]) {`,
          `    test("loop " + x, () => { expect(x).toBeGreaterThan(0); });`,
          `  }`,
          `});`,
          ``,
        ].join("\n"),
      );

      const res = runOxlint(cfgPath, [badFile], {
        MC_TEST_ROOT: dir,
        MC_TEST_RATCHET: join(dir, "none.json"),
      });
      const out = res.stdout + res.stderr;
      expect(res.status).not.toBe(0);
      expect(out).toContain("mc-test(no-source-grep)");
      expect(out).toContain("mc-test(no-real-time-wait)");
      expect(out).toContain("mc-test(no-tautological-test)");
      expect(out).toContain("mc-test(no-unreasoned-skip)");
      expect(out).toContain("mc-test(no-mock-choreography)");
      expect(out).toContain("mc-test(no-test-in-loop)");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 20000);

  test("allows clean behavioral tests, temp/fixture reads, allow comments, quarantine skips, and node:test loops", () => {
    const dir = mkdtempSync(join(tmpdir(), "mc-test-guard-ok-"));
    try {
      const cfgPath = join(dir, ".oxlintrc.json");
      const bunOk = join(dir, "good.test.ts");
      const nodeOk = join(dir, "node-loop.test.mjs");
      writeFileSync(
        cfgPath,
        JSON.stringify({
          plugins: [],
          jsPlugins: [TEST_GUARD_PLUGIN.replaceAll("\\", "/")],
          rules: {
            "mc-test/no-source-grep": "error",
            "mc-test/no-real-time-wait": "error",
            "mc-test/no-tautological-test": "error",
            "mc-test/no-unreasoned-skip": "error",
            "mc-test/no-mock-choreography": "error",
            "mc-test/no-test-in-loop": "error",
          },
        }),
      );
      writeFileSync(
        bunOk,
        [
          `import { describe, expect, mock, test } from "bun:test";`,
          `import { readFileSync } from "node:fs";`,
          `import { join } from "node:path";`,
          `mock.module("../app/sound/worklet.ts?worker&url", () => ({ default: "" }));`,
          `describe.skipIf(process.platform === "win32")("good", () => {`,
          `  test("stubs fake timer handle cleanly", () => {`,
          `    const fakeWin = { setInterval() { return setInterval(() => {}, 1000); } };`,
          `    expect(typeof fakeWin.setInterval).toBe("function");`,
          `    expect(1 + 1).toBe(2);`,
          `  });`,
          `  test("reads temp dir output and fixture", () => {`,
          `    const tmpOut = readFileSync(join(tmpDir, "state.json"), "utf8");`,
          `    const fixture = readFileSync(join(import.meta.dirname, "fixtures/cam.json"), "utf8");`,
          `    expect(tmpOut).toBe(fixture);`,
          `  });`,
          `  // test-guard-allow: source-grep -- architectural contract guard`,
          `  test("explicitly allowed guard", () => {`,
          `    const src = readFileSync(join(import.meta.dir, "../src/index.ts"), "utf8");`,
          `    expect(src).toContain("export");`,
          `  });`,
          `  // quarantine: #42 flaky upstream`,
          `  test.skip("quarantined", () => { expect(1).toBe(2); });`,
          `  test("boundary + state", () => {`,
          `    const spy = () => 1;`,
          `    expect(spy()).toBe(1);`,
          `    expect(spy).toHaveBeenCalledTimes(1);`,
          `  });`,
          `});`,
          ``,
        ].join("\n"),
      );
      writeFileSync(
        nodeOk,
        [
          `import assert from "node:assert/strict";`,
          `import { test } from "node:test";`,
          `for (const mode of ["a", "b"]) {`,
          `  test(mode, () => { assert.equal(mode.length, 1); });`,
          `}`,
          ``,
        ].join("\n"),
      );

      const res = runOxlint(cfgPath, [bunOk, nodeOk], {
        MC_TEST_ROOT: dir,
        MC_TEST_RATCHET: join(dir, "none.json"),
      });
      expect(res.status, res.stdout + res.stderr).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 20000);
});

describe("mc-comment-guard oxlint rules", () => {
  test("requires suppression reasons and catches low-value slop comments", () => {
    const dir = mkdtempSync(join(tmpdir(), "mc-comment-guard-"));
    try {
      const cfgPath = join(dir, ".oxlintrc.json");
      const badFile = join(dir, "bad.ts");
      const goodFile = join(dir, "good.ts");
      writeFileSync(
        cfgPath,
        JSON.stringify({
          plugins: [],
          jsPlugins: [COMMENT_GUARD_PLUGIN.replaceAll("\\", "/")],
          rules: {
            "mc-comment-guard/require-suppression-reason": "error",
            "mc-comment-guard/no-low-value-comments": "error",
          },
        }),
      );
      writeFileSync(
        badFile,
        [
          `// oxlint-disable-next-line no-unused-vars`,
          `const a = 1;`,
          `// @ts-expect-error`,
          `const b: number = "x";`,
          `// --- Helpers ---`,
          `// Arrange`,
          `// const deadCode = 42;`,
          `// TODO fix later`,
          `// get user id`,
          `export const getUserId = () => 1;`,
          ``,
        ].join("\n"),
      );
      writeFileSync(
        goodFile,
        [
          `// oxlint-disable-next-line no-control-regex -- intentional ANSI escape match`,
          `export const ansi = /\\u001b/;`,
          `// @ts-expect-error intentional invalid argument test`,
          `export const bad: number = "ok";`,
          ``,
        ].join("\n"),
      );

      const res = runOxlint(cfgPath, [badFile, goodFile], { MC_COMMENTS_ROOT: dir });
      const out = res.stdout + res.stderr;
      expect(res.status).not.toBe(0);
      expect(out).toContain("mc-comment-guard(require-suppression-reason)");
      expect(out).toContain("mc-comment-guard(no-low-value-comments)");
      expect(out).not.toContain("good.ts");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 20000);
});

describe("test-guard CLI ratchet", () => {
  test("blocks >500 LOC new test files, blocks added violations, and tightens downwards", () => {
    const dir = mkdtempSync(join(tmpdir(), "mc-test-cli-"));
    try {
      const ratchetPath = join(dir, "ratchet.json");
      const cleanFile = join(dir, "clean.test.ts");
      const legacyFile = join(dir, "legacy.test.ts");
      writeFileSync(
        cleanFile,
        `import { expect, test } from "bun:test";\ntest("ok", () => { expect(1 + 1).toBe(2); });\n`,
      );
      writeFileSync(
        legacyFile,
        `import { expect, test } from "bun:test";\ntest("wait", async () => { await Bun.sleep(5); const n = 1 + 1; expect(n).toBe(2); });\n`,
      );
      const env = { MC_TEST_ROOT: dir, MC_TEST_RATCHET: ratchetPath };

      const initRes = runCli(["ratchet", "--init", "clean.test.ts", "legacy.test.ts"], dir, env);
      expect(initRes.status, initRes.stderr).toBe(0);
      expect(JSON.parse(readFileSync(ratchetPath, "utf8")).files).toEqual({
        "legacy.test.ts": { realTimeWait: 1 },
      });

      const megaFile = join(dir, "mega.test.ts");
      writeFileSync(
        megaFile,
        `import { expect, test } from "bun:test";\n` +
          Array.from(
            { length: 505 },
            (_, i) => `test("t${i}", () => { expect(${i}).toBe(${i}); });`,
          ).join("\n") +
          "\n",
      );
      const megaFail = runCli(
        ["ratchet", "--check", "clean.test.ts", "legacy.test.ts", "mega.test.ts"],
        dir,
        env,
      );
      expect(megaFail.status).not.toBe(0);
      expect(megaFail.stderr).toContain("exceeds ceiling 500");
      rmSync(megaFile);

      writeFileSync(
        legacyFile,
        `import { expect, test } from "bun:test";\ntest("ok", () => { expect(1 + 1).toBe(2); });\n`,
      );
      const tightenRes = runCli(["ratchet", "clean.test.ts", "legacy.test.ts"], dir, env);
      expect(tightenRes.status, tightenRes.stderr).toBe(0);
      expect(JSON.parse(readFileSync(ratchetPath, "utf8")).files).toEqual({});
      expect(
        runCli(["ratchet", "--check", "--strict", "clean.test.ts", "legacy.test.ts"], dir, env)
          .status,
      ).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 45000);
});
