import { expect } from "bun:test";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { stops, type Vec3 } from "../../src/camera-bake";
import { CamTimeline } from "../../src/contract";
import { openTimelineFile } from "../../src/timeline_file.mjs";

export const CAM = "src/timeline/cam.json";
export const SHOTS = "src/timeline/shots.json";
export const film = () => {
  const dir = mkdtempSync(join(tmpdir(), "bake-"));
  mkdirSync(join(dir, "src/timeline"), { recursive: true });
  writeFileSync(join(dir, "package.json"), JSON.stringify({ "live-studio": { ratio: "9:16" } }));
  return dir;
};
export const read = (dir: string): any[] => JSON.parse(readFileSync(join(dir, CAM), "utf8"));
export const readShots = (dir: string): any[] =>
  JSON.parse(readFileSync(join(dir, SHOTS), "utf8"));

export const A: Vec3 = [0, 2, 10];
export const B: Vec3 = [8, 2, 10];
export const LOOK: Vec3 = [0, 1, 0];
export const move = (end: Vec3 = B) =>
  stops([
    [0, A, LOOK, 40],
    [1, A, LOOK, 40],
    [3, end, LOOK, 30],
  ]);

export const filmCli = (dir: string, ...args: string[]) => {
  mkdirSync(join(dir, "src"), { recursive: true });
  writeFileSync(join(dir, "src/scene.ts"), "export const DURATION = 20;\n");
  const cli = join(import.meta.dirname, "../../film.mjs");
  return Bun.spawnSync([process.execPath, cli, ...args], { cwd: dir }).exitCode;
};
export const editInStudio = (dir: string, change: (rows: any[]) => any[]) => {
  const studio = openTimelineFile(dir, CAM, CamTimeline);
  const { version, data } = studio.read()!;
  expect(studio.write(version, change(data), { actor: "person" })).toHaveProperty("version");
};
export const moveKey = (id: string, p: Vec3) => (rows: any[]) =>
  rows.map((row) => (row.id === id ? { ...row, p } : row));

export const templated = () => {
  const dir = film();
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({ "live-studio": { ratio: "9:16", template: "real-film" } }),
  );
  for (const rel of [CAM, SHOTS])
    copyFileSync(join(import.meta.dirname, "../../../../templates/real-film", rel), join(dir, rel));
  return dir;
};
