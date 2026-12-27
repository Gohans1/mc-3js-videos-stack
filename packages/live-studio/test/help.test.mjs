import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { buildCliInvocation } from "../src/cli-catalog.ts";

const HELP = join(import.meta.dir, "../help.mjs");

test("JSON lookup can describe the help command itself", () => {
  const result = spawnSync("bun", [HELP, "help", "--json"], { encoding: "utf8", timeout: 10000 });
  expect(result.status, result.stderr).toBe(0);
  expect(JSON.parse(result.stdout).data.commands[0].id).toBe("help");
});

test("a direct tool's printed help command runs from the stated film directory", () => {
  const cwd = join(import.meta.dir, "../../../templates/film");
  const result = spawnSync("bun", [HELP, "mc:slim-jar"], { cwd, encoding: "utf8", timeout: 10000 });
  expect(result.status, result.stderr).toBe(0);
  const command = result.stdout.match(/run in film[^:]*: (.+)/)?.[1];
  expect(command).toBeTruthy();
  const help = spawnSync("bun", ["exec", command], { cwd, encoding: "utf8", timeout: 10000 });
  expect(help.status, help.stderr).toBe(0);
  expect(help.stdout).toContain("slim Minecraft asset ZIP");
});

test("direct help also locates repo tools from a standalone film outside the monorepo", () => {
  const cwd = mkdtempSync(join(tmpdir(), "standalone-help-"));
  try {
    mkdirSync(join(cwd, "src"));
    writeFileSync(join(cwd, "src/scene.ts"), "");
    const result = spawnSync("bun", [HELP, "mc:slim-jar"], {
      cwd,
      encoding: "utf8",
      timeout: 10000,
    });
    expect(result.status, result.stderr).toBe(0);
    const command = result.stdout.match(/run in film: (.+)/)?.[1];
    expect(command).toBeTruthy();
    const help = spawnSync("bun", ["exec", command], { cwd, encoding: "utf8", timeout: 10000 });
    expect(help.status, help.stderr).toBe(0);
    expect(help.stdout).toContain("slim Minecraft asset ZIP");
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test("package and legacy help run in their stated directory in the caller's native shell", () => {
  const ids = [
    "film-kit:test",
    ...(process.platform === "win32"
      ? ["catalog:tag-sh", "catalog:review-sh", "catalog:sweep-sh"]
      : []),
  ];
  for (const id of ids) {
    const result = spawnSync("bun", [HELP, id], { encoding: "utf8", timeout: 10000 });
    expect(result.status, result.stderr).toBe(0);
    const [, cwd, command] = result.stdout.match(/run in ([^:]+): (.+)/) ?? [];
    expect(cwd).toBeTruthy();
    const shell = process.platform === "win32" ? "powershell.exe" : "sh";
    const args =
      process.platform === "win32" ? ["-NoProfile", "-Command", command] : ["-c", command];
    const help = spawnSync(shell, args, {
      cwd: join(
        import.meta.dir,
        "../../..",
        cwd === "root" ? "" : cwd === "film" ? "templates/film" : cwd,
      ),
      encoding: "utf8",
      timeout: 10000,
    });
    expect(help.status, help.stderr).toBe(0);
    expect(help.stdout).toMatch(/bun test|usage:/i);
  }
});

test("help exposes the shared catalog without executing commands, including direct tools", () => {
  const list = spawnSync("bun", [HELP, "--json"], { encoding: "utf8", timeout: 10000 });
  expect(list.status, list.stderr).toBe(0);
  const { data } = JSON.parse(list.stdout);
  expect(data.scope).toBe("root");
  expect(data.commands.some((c) => c.id === "catalog:review")).toBe(true);
  expect(data.commands.find((c) => c.id === "render").availableHere).toBe(false);
  expect(data.commands.find((c) => c.id === "find").flags).toBeUndefined();
  const one = spawnSync("bun", [HELP, "catalog:review", "--json"], {
    encoding: "utf8",
    timeout: 10000,
  });
  expect(one.status, one.stderr).toBe(0);
  expect(JSON.parse(one.stdout).data.commands[0].flags.some((f) => f.flag === "--missing")).toBe(
    true,
  );
  const direct = spawnSync("bun", [HELP, "tools:rig-canine"], { encoding: "utf8", timeout: 10000 });
  expect(direct.status, direct.stderr).toBe(0);
  expect(direct.stdout).toContain("dist/bin/mc.exe tools:rig-canine");
  expect(direct.stdout).toContain("--help");
});

test("the root help names the commands that only mc has", () => {
  const help = spawnSync("bun", [HELP], { cwd: join(HELP, "../../.."), encoding: "utf8", timeout: 10000 });
  for (const name of ["mc blood", "mc ledger", "mc parity"]) expect(help.stdout).toContain(`  ${name} `);
});

test("JSON discovery keeps a film's custom scripts and rejects unknown command IDs", () => {
  const dir = mkdtempSync(join(tmpdir(), "help-json-"));
  try {
    mkdirSync(join(dir, "src"));
    writeFileSync(join(dir, "src/scene.ts"), "");
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({ scripts: { "custom:bake": "bun bake.ts" } }),
    );
    const result = spawnSync("bun", [HELP, "--json"], {
      cwd: dir,
      encoding: "utf8",
      timeout: 10000,
    });
    expect(result.status, result.stderr).toBe(0);
    const { data } = JSON.parse(result.stdout);
    expect(data.scope).toBe("film");
    expect(data.commands.find((c) => c.id === "custom:bake").availableHere).toBe(true);
    const wrong = spawnSync("bun", [HELP, "missing-command", "--json"], {
      cwd: dir,
      encoding: "utf8",
      timeout: 10000,
    });
    expect(wrong.status).toBe(2);
    expect(wrong.stdout).toBe("");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("help validates the entire request before directing an agent to a command", () => {
  for (const args of [["skills", "extra"], ["skills", "--bogus"], ["toString"]]) {
    const r = spawnSync("bun", [HELP, ...args], { encoding: "utf8", timeout: 10000 });
    expect(r.status).toBe(2);
    expect(r.stdout).toBe("");
    expect(r.stderr).not.toBe("");
  }
});

test("help real-asset --json exposes the parts subcommand with --all", () => {
  const result = spawnSync("bun", [HELP, "real-asset", "--json"], {
    encoding: "utf8",
    timeout: 10000,
  });
  expect(result.status, result.stderr).toBe(0);
  const realAsset = JSON.parse(result.stdout).data.commands[0];
  const parts = realAsset.subcommands.find((s) => s.id === "parts");
  expect(parts).toBeDefined();
  expect(parts.flags.some((f) => f.flag === "--all")).toBe(true);

  const inv = buildCliInvocation({
    commandId: "real-asset",
    subcommandPath: ["parts"],
    args: { file: "assets/public/models/car.glb" },
    flags: { "--all": true, "--json": true },
  });
  expect(inv.validationErrors).toEqual([]);
  expect(inv.argvTokens).toEqual(["parts", "assets/public/models/car.glb", "--json", "--all"]);
});

test("cli-catalog exposes Round 7 flags for real-cast, sheet, and voice:tighten", () => {
  const castLook = buildCliInvocation({
    commandId: "real-cast",
    args: { names: ["construction"] },
    flags: { "--list": true, "--look": true },
  });
  expect(castLook.validationErrors).toEqual([]);
  expect(castLook.argvTokens).toEqual(["construction", "--list", "--look"]);

  const castAssets = buildCliInvocation({
    commandId: "real-cast",
    args: { names: ["beard"] },
    flags: { "--assets": "hair", "--look": true, "--all": true },
  });
  expect(castAssets.validationErrors).toEqual([]);
  expect(castAssets.argvTokens).toContain("--assets");
  expect(castAssets.argvTokens).toContain("hair");
  expect(castAssets.argvTokens).toContain("--look");
  expect(castAssets.argvTokens).toContain("--all");

  const castWardrobe = buildCliInvocation({
    commandId: "real-cast",
    flags: { "--wardrobe": "clothes", "--look": true },
  });
  expect(castWardrobe.validationErrors).toEqual([]);
  expect(castWardrobe.argvTokens).toContain("--wardrobe");

  const sheetImgCrop = buildCliInvocation({
    commandId: "sheet",
    args: { images: ["renders/still_1s.jpg", "renders/still_2s.jpg"] },
    flags: { "--crop": "100,200,900,1200" },
  });
  expect(sheetImgCrop.validationErrors).toEqual([]);
  expect(sheetImgCrop.argvTokens).toContain("--crop");
  expect(sheetImgCrop.argvTokens).toContain("100,200,900,1200");

  const sheetFrameCrop = buildCliInvocation({
    commandId: "sheet",
    args: { video: "renders/draft.mp4", target: "frames", frameTimes: "7.2" },
    flags: { "--crop": "100,200,900,1200" },
  });
  expect(sheetFrameCrop.validationErrors).toEqual([]);
  expect(sheetFrameCrop.argvTokens).toContain("--crop");

  const sheetDefaultStills = buildCliInvocation({
    commandId: "sheet",
    flags: { "--out": "renders/cut_a.jpg", "--per-sheet": "6", "--crop": "100,200,900,1200" },
  });
  expect(sheetDefaultStills.validationErrors).toEqual([]);
  expect(sheetDefaultStills.argvTokens).toEqual([
    "--out",
    "renders/cut_a.jpg",
    "--per-sheet",
    "6",
    "--crop",
    "100,200,900,1200",
  ]);

  const tighten = buildCliInvocation({
    commandId: "voice:tighten",
    args: { take: "voice/raw/vo.mp3", out: "voice/takes/vo.wav" },
    flags: { "--lead": "0.08", "--tail": "0.25" },
  });
  expect(tighten.validationErrors).toEqual([]);
  expect(tighten.argvTokens).toEqual([
    "voice/raw/vo.mp3",
    "voice/takes/vo.wav",
    "--lead",
    "0.08",
    "--tail",
    "0.25",
  ]);
});

test("cli-catalog builds commands for claiming, releasing, and listing active note work", () => {
  for (const subcommand of ["claim", "release"]) {
    const invocation = buildCliInvocation({
      commandId: "note",
      subcommandPath: [subcommand],
      args: { id: "3" },
    });
    expect(invocation.validationErrors).toEqual([]);
    expect(invocation.argvTokens).toEqual([subcommand, "3"]);
  }
  const active = buildCliInvocation({ commandId: "notes", flags: { "--state": "fixing" } });
  expect(active.validationErrors).toEqual([]);
  expect(active.argvTokens).toEqual(["--state", "fixing"]);

  const assembleGap = buildCliInvocation({
    commandId: "voice:assemble",
    flags: { "--gap": "0.05" },
  });
  expect(assembleGap.validationErrors).toEqual([]);
  expect(assembleGap.argvTokens).toEqual(["--gap", "0.05"]);
});

test("film help lists ../../CAPABILITIES.md in Where things are for both real-film and legacy templates", () => {
  for (const template of ["templates/real-film", "templates/film"]) {
    const cwd = join(import.meta.dir, "../../..", template);
    const result = spawnSync("bun", [HELP], { cwd, encoding: "utf8", timeout: 10000 });
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain("../../CAPABILITIES.md");
  }
});
