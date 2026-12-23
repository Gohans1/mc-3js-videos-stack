import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  assertSafeJsonValue,
  EXIT_ERROR,
  EXIT_OK,
  EXIT_USAGE,
  MAX_NESTING,
  parseArgv,
  parseParams,
  parseTimeValue,
  resolveTime,
  setNestedKey,
  UsageError,
  writeStdout,
} from "../src/film-engine/args.mjs";

const FILM_BIN = join(import.meta.dir, "../film.mjs");

test("parseArgv accepts options anywhere before, between, and after positionals", () => {
  const parsed = parseArgv([
    "--dry-run",
    "exec",
    "--film",
    "films/demo",
    "cam.add",
    "--diff",
    "fov=45",
    "--compact",
    "--allow-offline",
  ]);
  expect(parsed.flags).toEqual({
    film: "films/demo",
    input: undefined,
    dryRun: true,
    diff: true,
    atomic: false,
    keepGoing: false,
    offline: false,
    compact: true,
    json: false,
    allowOffline: true,
    help: false,
  });
  expect(parsed.positionals).toEqual(["exec", "cam.add", "fov=45"]);
});

test("parseParams supports raw JSON, BOM-safe --input file/stdin, key=value coercion, and dotted nested keys", () => {
  const dir = mkdtempSync(join(tmpdir(), "film-args-"));
  try {
    const inputPath = join(dir, "base.json");
    writeFileSync(inputPath, '\uFEFF{"name":"Intro","enabled":false,"camera":{"near":0.1}}', "utf8");
    const params = parseParams(
      [
        '{"extra":{"tag":"hero"}}',
        "fov=35",
        "enabled=true",
        "p=[1,2,3]",
        'fog={"color":"#112233"}',
        "camera.fov=42",
        'fog.color="#445566"',
        "label=bare_text",
      ],
      { inputFile: inputPath },
    );
    expect(params).toEqual({
      name: "Intro",
      enabled: true,
      camera: { near: 0.1, fov: 42 },
      extra: { tag: "hero" },
      fov: 35,
      p: [1, 2, 3],
      fog: { color: "#445566" },
      label: "bare_text",
    });

    const fromStdin = parseParams(["t=2.5"], {
      inputFile: "-",
      readStdin: () => '\uFEFF{"id":"from-stdin"}',
    });
    expect(fromStdin).toEqual({ id: "from-stdin", t: 2.5 });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("setNestedKey enforces MAX_NESTING=64 and rejects prototype pollution keys", () => {
  expect(MAX_NESTING).toBe(64);
  const deepKey = Array.from({ length: 64 }, (_, i) => `k${i}`).join(".");
  const obj = setNestedKey({}, deepKey, 1);
  expect(obj.k0).toBeDefined();

  const tooDeepKey = Array.from({ length: 65 }, (_, i) => `k${i}`).join(".");
  expect(() => setNestedKey({}, tooDeepKey, 1)).toThrow(UsageError);
  expect(() => setNestedKey({}, "__proto__.polluted", true)).toThrow(UsageError);
  expect(() => setNestedKey({}, "a.constructor.b", 1)).toThrow(UsageError);

  expect(() => parseParams(['{"__proto__":{"polluted":true}}'])).toThrow(UsageError);
  expect(() => parseParams(['a={"constructor":{"polluted":true}}'])).toThrow(UsageError);

  let deepObj = { leaf: 1 };
  for (let i = 0; i < 80; i++) deepObj = { nested: deepObj };
  expect(() => parseParams([JSON.stringify(deepObj)])).toThrow(UsageError);
  expect(() => assertSafeJsonValue(deepObj)).toThrow(UsageError);
});

test("parseTimeValue handles numbers, MM:SS(.ms), HH:MM:SS(.ms), f:/frame:, ms:, and object forms", () => {
  expect(parseTimeValue(3.5)).toBe(3.5);
  expect(parseTimeValue("01:05.250")).toBe(65.25);
  expect(parseTimeValue("01:02:03.5")).toBe(3723.5);
  expect(parseTimeValue("f:90")).toBe(3);
  expect(parseTimeValue("frame:45", { fps: 15 })).toBe(3);
  expect(parseTimeValue("ms:1250")).toBe(1.25);
  expect(parseTimeValue({ seconds: 4.2 })).toBe(4.2);
  expect(parseTimeValue({ frame: 60 })).toBe(2);
  expect(parseTimeValue({ ms: 500 })).toBe(0.5);
  expect(parseTimeValue({ timecode: "00:10.5" })).toBe(10.5);

  expect(() => parseTimeValue("01:75")).toThrow(UsageError);
  expect(() => parseTimeValue(-1)).toThrow(UsageError);
});

test("resolveTime maps across voice, scene, heard, and camera clocks", () => {
  const timingData = {
    timing: { speeds: [{ from: 0, to: 10, rate: 2 }] },
    edit: { end: 12, voice: { warp: [[0, 0], [10, 20]] } },
    shots: [{ t: 0, cameraClock: "output" }],
    duration: 20,
  };
  expect(resolveTime({ seconds: 5, clock: "heard" }, "scene", timingData)).toBeCloseTo(10, 5);
  expect(resolveTime(10, "scene", timingData, { to: "heard" })).toBeCloseTo(5, 5);
  expect(resolveTime({ seconds: 5, clock: "voice" }, "scene", timingData)).toBeCloseTo(10, 5);
  expect(resolveTime({ seconds: 5, clock: "camera" }, "scene", timingData)).toBeCloseTo(20 / 3, 5);
});

test("writeStdout swallows BrokenPipe (EPIPE) cleanly and CLI exits deterministically with 0/1/2", () => {
  expect(EXIT_OK).toBe(0);
  expect(EXIT_ERROR).toBe(1);
  expect(EXIT_USAGE).toBe(2);

  const epipeStream = {
    write() {
      const err = new Error("broken pipe");
      err.code = "EPIPE";
      throw err;
    },
  };
  expect(writeStdout("hello\n", epipeStream)).toBe(false);

  const otherErrStream = {
    write() {
      const err = new Error("disk full");
      err.code = "ENOSPC";
      throw err;
    },
  };
  expect(() => writeStdout("hello\n", otherErrStream)).toThrow("disk full");

  const helpRun = spawnSync(process.execPath, [FILM_BIN, "--help"], { encoding: "utf8" });
  expect(helpRun.status).toBe(0);
  expect(helpRun.stdout).toContain("bun run film");

  const badUsage = spawnSync(process.execPath, [FILM_BIN, "nonexistent-cmd"], { encoding: "utf8" });
  expect(badUsage.status).toBe(2);
}, 20_000);

test("a command's own parameters work as flags, an unknown flag is named, and --help describes the command", () => {
  const dir = mkdtempSync(join(tmpdir(), "film-flags-"));
  try {
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({ "live-studio": { shotsTimeline: "shots.json" } }),
    );
    writeFileSync(join(dir, "shots.json"), "[]");
    const film = (...args) =>
      spawnSync(process.execPath, [FILM_BIN, ...args, "--film", dir, "--offline", "--json"], {
        encoding: "utf8",
      });

    const added = film("shots", "add", "--t", "3", "--camera-clock", "output", "--dry-run", "--diff");
    expect(added.status).toBe(EXIT_OK);
    expect(added.stdout).toMatch(/"t":\s*3\b/);
    expect(added.stdout).toMatch(/"cameraClock":\s*"output"/);

    const typo = film("shots", "add", "--when", "3");
    expect(typo.status).toBe(EXIT_USAGE);
    expect(typo.stdout + typo.stderr).toContain("--when");
    expect(typo.stdout + typo.stderr).not.toContain('argument \\"3\\"');

    const help = film("shots", "add", "--help");
    expect(help.status).toBe(EXIT_OK);
    expect(JSON.parse(help.stdout).id).toBe("shots.add");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 30_000);

test("a command's spec never takes a token away from the forms that already worked", () => {
  const command = {
    id: "cam.edit",
    params: {
      t: { type: "time" },
      id: { type: "string" },
      name: { type: "string" },
      what: { type: "string" },
      handheld: { type: ["boolean", "string", "object"] },
    },
  };
  const parse = (...argv) => parseArgv(["cam", "edit", ...argv], command);

  expect(parse("--name", "-- intro").flagParams).toEqual({ name: "-- intro" });
  expect(parse("--what", "-- intro").flagParams).toEqual({ what: "-- intro" });
  expect(() => parse("--id")).toThrow(/requires a value/);
  expect(parse("--handheld", '{"t":3}').positionals).toEqual(["cam", "edit", '{"t":3}']);
  expect(parse("--t", "t=3").positionals).toEqual(["cam", "edit", "t=3"]);
  expect(parse("--what", "--dry-run").flags.dryRun).toBe(true);
  expect(parse("--what", "-h").flags.help).toBe(true);
  expect(parse("--t", '{"t":3}').positionals).toEqual(["cam", "edit", '{"t":3}']);
  expect(parse("--handheld", '{"preset":"THE_CLOSEUP","amount":0.5}').flagParams).toEqual({
    handheld: { preset: "THE_CLOSEUP", amount: 0.5 },
  });
  expect(parse("--handheld", "").flagParams).toEqual({ handheld: true });
  expect(() => parse("--tme", "-3")).toThrow(/--tme/);
});
