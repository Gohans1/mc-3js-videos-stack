import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { STUDIO } from "../src/film.mjs";

const CHECK = fileURLToPath(new URL("../check.mjs", import.meta.url));

function makeFilm(t, prefix, pkg, { end, files = {}, sub = "" } = {}) {
  const root = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = sub ? join(root, sub) : root;
  mkdirSync(join(dir, "src/timeline"), { recursive: true });
  cpSync(join(STUDIO, "demo/src"), join(dir, "src"), { recursive: true });
  const writeJson = (rel, body) => {
    mkdirSync(join(dir, rel, ".."), { recursive: true });
    writeFileSync(join(dir, rel), typeof body === "string" ? body : JSON.stringify(body));
  };
  if (end !== undefined)
    writeJson("src/edit.json", {
      ...JSON.parse(readFileSync(join(dir, "src/edit.json"), "utf8")),
      end,
    });
  writeJson("package.json", { "live-studio": pkg });
  for (const [rel, body] of Object.entries(files)) writeJson(rel, body);
  const runCheck = (...args) =>
    spawnSync("bun", [CHECK, ...args], { cwd: dir, encoding: "utf8", timeout: 60000 });
  return { root, dir, writeJson, runCheck };
}

test("check rejects duplicate consecutive cam.json t without a cut, warns on stale lookdev.ts and shadowless RectAreaLight with contactShadow: false, and suppresses reading-speed warnings on read: false or counter/graphic text items", (t) => {
  const { writeJson, runCheck } = makeFilm(
    t,
    "studio-check-stream4-",
    {
      camTimeline: "src/timeline/cam.json",
      textTimeline: "src/timeline/text.json",
      lightsTimeline: "src/timeline/lights.json",
    },
    {
      end: 15,
      files: {
        "src/timeline/cam.json": [
          { t: 0, p: [0, 1, 5], l: [0, 1, 0] },
          { t: 2, p: [0, 1, 4], l: [0, 1, 0] },
          { t: 2, p: [1, 1, 4], l: [0, 1, 0] },
          { t: 3, p: [1, 1, 4], l: [0, 1, 0] },
          { t: 3, p: [2, 1, 4], l: [0, 1, 0], muted: true },
        ],
        "src/timeline/lights.json": {
          keys: [
            {
              id: "room",
              t: 0,
              key: { enabled: false, intensity: 0, castShadow: false },
              world: { ambientIntensity: 0 },
              practicals: [
                {
                  id: "ceil-1",
                  name: "Ceiling panel",
                  kind: "area",
                  at: [0, 2.7, 0],
                  color: "#ffffff",
                  intensity: 6,
                  width: 1,
                  height: 1,
                },
              ],
            },
          ],
        },
        "src/timeline/text.json": {
          preset: "default",
          items: [
            { kind: "text", preset: null, read: false, text: "75", from: 13.0, to: 13.06, size: 96 },
            { kind: "counter", text: "100", from: 13.06, to: 13.12, size: 96 },
            { kind: "graphic", text: "HUD", from: 13.12, to: 13.18, size: 96 },
          ],
        },
        "src/lookdev.ts": Array.from({ length: 30 }, (_, i) => `export const lookdevLine${i} = ${i};`).join("\n"),
        "src/scene.ts": `
          import * as THREE from "three";
          export const DURATION = 15, SHOTS_OUT = [{ t: 0 }];
          export function buildScene() {
            const opts = { contactShadow: false };
            const area = new THREE.RectAreaLight("#ffffff", 4, 1, 1);
            void opts; void area;
            return () => {};
          }
        `,
      },
    },
  );

  const dupCam = runCheck("--json");
  assert.equal(dupCam.status, 1, dupCam.stdout + dupCam.stderr);
  const dupReport = JSON.parse(dupCam.stdout);
  assert.equal(dupReport.ok, false);
  assert.ok(
    dupReport.problems.some(
      (p) => p.where === "src/timeline/cam.json" && /duplicates previous key's t \(2s\)/.test(p.issue),
    ),
  );
  assert.ok(!dupReport.problems.some((p) => /\(3s\)/.test(p.issue)), "a muted key is not read");
  const dupWarnText = dupReport.warnings.join("\n");
  assert.match(dupWarnText, /stale full copy of lookdev/);
  assert.match(dupWarnText, /RectAreaLight.*contactShadow: false|contactShadow: false.*RectAreaLight/);
  assert.doesNotMatch(dupWarnText, /a reader needs/);

  writeJson("src/timeline/cam.json", [
    { t: 0, p: [0, 1, 5], l: [0, 1, 0] },
    { t: 2, p: [0, 1, 4], l: [0, 1, 0] },
    { t: 2, cut: true, p: [1, 1, 4], l: [0, 1, 0] },
  ]);
  const validCutCam = runCheck("--json");
  assert.equal(validCutCam.status, 0, validCutCam.stdout + validCutCam.stderr);
  const cutReport = JSON.parse(validCutCam.stdout);
  assert.equal(cutReport.ok, true);
  assert.doesNotMatch(cutReport.warnings.join("\n"), /a reader needs/);
});

test("check names the shot whose dissolve freezes a moving camera", (t) => {
  const key = (at, x, more) => ({ t: at, p: [x, 1, 5], l: [x, 1, 0], fov: 40, ease: "linear", ...more });
  const { runCheck } = makeFilm(
    t,
    "studio-check-dissolve-",
    { camTimeline: "src/timeline/cam.json", shotsTimeline: "src/timeline/shots.json" },
    {
      end: 4,
      files: {
        "src/timeline/cam.json": [key(0, 0), key(1.999, 2), key(2, 30, { cut: true })],
        "src/timeline/shots.json": [
          { t: 0 },
          { t: 2, name: "The door", transition: { fx: "dissolve", len: 0.5 } },
        ],
      },
    },
  );

  const run = runCheck();
  assert.match(run.stdout + run.stderr, /shots\.json \[1\] "The door".*dissolveByCut/, run.stderr);
});
