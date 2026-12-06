import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { openEditProtection } from "../../packages/live-studio/src/edit-protection.mjs";
import { dump } from "../timeline_fmt.ts";

const REPO = resolve(import.meta.dir, "../..");
const FMT = join(REPO, "scripts/timeline_fmt.ts");
const FMT_PY = join(REPO, "scripts/timeline_fmt.py");
const runFmt = (args, cwd) => spawnSync("bun", [FMT, ...args], { cwd, encoding: "utf8", timeout: 30_000 });
const withFilm = (fn) => {
  const dir = mkdtempSync(join(tmpdir(), "timeline-fmt-"));
  try {
    mkdirSync(join(dir, "src/timeline"), { recursive: true });
    fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

const MESSY_CAST = '[\n  {\n    "t": 0,\n    "at": [ 1,   2, 3 ]\n  }\n]';
const MESSY_PROPS = '{\n  "crate":   [\n    { "t": 0,  "at": [0, 0, 0] }\n  ]\n}';
const MESSY_CAM = '[\n  {\n    "t": 0,\n    "p": [ 0, 2, 5 ],\n    "l": [ 0, 1, 0 ]\n  }\n]';

test("selective formatting and Studio-protection guards work and fail-closed on corrupt collab state", () => {
  withFilm((dir) => {
    const camFile = join(dir, "src/timeline/cam.json");
    const shotsFile = join(dir, "src/timeline/shots.json");
    const propsFile = join(dir, "src/timeline/props.json");
    const castFile = join(dir, "src/timeline/cast.json");
    writeFileSync(camFile, MESSY_CAM);
    writeFileSync(shotsFile, '[{ "t": 0, "name": "open" }]');
    writeFileSync(propsFile, MESSY_PROPS);
    writeFileSync(castFile, MESSY_CAST);

    expect(runFmt(["cast"], dir).status).toBe(0);
    expect(readFileSync(castFile, "utf8")).toBe(`${dump(JSON.parse(MESSY_CAST))}\n`);
    expect(readFileSync(propsFile, "utf8")).toBe(MESSY_PROPS);
    writeFileSync(castFile, MESSY_CAST);

    const camGuard = openEditProtection(dir, "src/timeline/cam.json");
    const base = [{ t: 0, p: [0, 2, 4], l: [0, 1, 0] }];
    camGuard.remember("v1", base);
    camGuard.protect(base, JSON.parse(MESSY_CAM), "person");

    const shotsKey = createHash("sha256").update("src/timeline/shots.json").digest("hex");
    mkdirSync(join(dir, ".studio/collaboration"), { recursive: true });
    writeFileSync(join(dir, `.studio/collaboration/${shotsKey}.json`), "{corrupt json");

    const zero = runFmt([], dir);
    expect(zero.status, zero.stderr).toBe(0);
    expect(zero.stdout).toContain("skipped (Studio-protected): cam.json");
    expect(zero.stdout).toContain("skipped (Studio-protected): shots.json");
    expect(readFileSync(camFile, "utf8")).toBe(MESSY_CAM);
    expect(readFileSync(propsFile, "utf8")).toBe(`${dump(JSON.parse(MESSY_PROPS))}\n`);

    const explicit = runFmt(["cam"], dir);
    expect(explicit.status, explicit.stderr).toBe(0);
    expect(explicit.stderr).toMatch(/warning:.*cam\.json.*Studio-protected/i);
    expect(readFileSync(camFile, "utf8")).toBe(`${dump(JSON.parse(MESSY_CAM))}\n`);
  });
});

test("rejects traversal, internal paths, symlink/junction escapes, and malformed later files without partial writes", () => {
  withFilm((dir) => {
    const outer = mkdtempSync(join(tmpdir(), "timeline-fmt-out-"));
    try {
      const outside = join(outer, "secret.json");
      writeFileSync(outside, '{   "outside": true  }');
      const castFile = join(dir, "src/timeline/cast.json");
      const studioMeta = join(dir, ".studio/meta.json");
      mkdirSync(join(dir, ".studio"), { recursive: true });
      writeFileSync(castFile, MESSY_CAST);
      writeFileSync(studioMeta, '{   "internal": true  }');
      mkdirSync(join(dir, "src/timeline/dir.json"));

      for (const argv of [
        ["cast", "../escape.json"],
        ["cast", outside],
        ["cast", ".studio/meta.json"],
        ["src/timeline/dir.json"],
        ["--bogus"],
      ]) {
        expect(runFmt(argv, dir).status).toBe(2);
        expect(readFileSync(castFile, "utf8")).toBe(MESSY_CAST);
        expect(readFileSync(outside, "utf8")).toBe('{   "outside": true  }');
        expect(readFileSync(studioMeta, "utf8")).toBe('{   "internal": true  }');
      }

      const dir2 = mkdtempSync(join(tmpdir(), "timeline-fmt-linkdir-"));
      try {
        mkdirSync(join(dir2, "src"), { recursive: true });
        symlinkSync(outer, join(dir2, "src/timeline"), process.platform === "win32" ? "junction" : "dir");
        expect(runFmt([], dir2).status).toBe(2);
      } finally {
        rmSync(dir2, { recursive: true, force: true });
      }

      for (const [exe, script] of [
        ["bun", FMT],
        ["python", FMT_PY],
      ]) {
        const d3 = mkdtempSync(join(tmpdir(), "timeline-atomic-"));
        mkdirSync(join(d3, "src/timeline"), { recursive: true });
        writeFileSync(join(d3, "src/timeline/a.json"), "[ 1,  2 ]");
        writeFileSync(join(d3, "src/timeline/z.json"), "{broken");
        const r = spawnSync(exe, [script], { cwd: d3, encoding: "utf8" });
        expect(r.status).not.toBe(0);
        expect(readFileSync(join(d3, "src/timeline/a.json"), "utf8")).toBe("[ 1,  2 ]");
        expect(r.stderr).toContain("z.json");
        rmSync(d3, { recursive: true, force: true });
      }
    } finally {
      rmSync(outer, { recursive: true, force: true });
    }
  });
});

test("Windows case-mismatch stays Studio-protected and preserves on-disk filename casing", () => {
  if (process.platform !== "win32") return;
  withFilm((dir) => {
    const timelineDir = join(dir, "src/timeline");
    const camMixed = join(timelineDir, "Cam.json");
    const castFile = join(timelineDir, "cast.json");
    writeFileSync(camMixed, MESSY_CAM);
    writeFileSync(castFile, MESSY_CAST);
    openEditProtection(dir, "src/timeline/cam.json").reset("v1", JSON.parse(MESSY_CAM));

    const zero = runFmt([], dir);
    expect(zero.stdout).toMatch(/skipped \(Studio-protected\): Cam\.json/i);
    expect(readFileSync(camMixed, "utf8")).toBe(MESSY_CAM);

    expect(runFmt(["CAST"], dir).status).toBe(0);
    expect(readdirSync(timelineDir).includes("cast.json")).toBe(true);
  });
});
