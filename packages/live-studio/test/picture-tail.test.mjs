import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { tailWarning } from "../src/film.mjs";

const FILM = fileURLToPath(new URL("../film.mjs", import.meta.url));
const conf = { timingTimeline: "src/timeline/timing.json" };

const film = (t, timing) => {
  const dir = mkdtempSync(join(tmpdir(), "tail-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, "src/timeline"), { recursive: true });
  writeFileSync(join(dir, "src/scene.ts"), "");
  writeFileSync(join(dir, "package.json"), JSON.stringify({ "live-studio": conf }));
  writeFileSync(join(dir, "src/edit.json"), JSON.stringify({ end: 10 }));
  writeFileSync(join(dir, conf.timingTimeline), JSON.stringify(timing));
  return dir;
};
const identity = () => ({ base: {}, changes: [] });

test("a picture that ends before its layers is named with a command that ends them together", (t) => {
  const dir = film(t, {
    cuts: [{ from: 8, to: 10 }],
    layerKinds: { audio: identity(), voice: identity() },
  });
  const said = tailWarning(dir, conf, 30);
  assert.match(said, /^WARN .*8\.00 s.*10\.00 s.*2\.00 s with no picture.*audio, voice layers/);
  const command = /bun run film (timing\.layer\.set) kind=audio '(base=[^']+)'/.exec(said);
  assert.ok(command, said);
  for (const kind of ["audio", "voice"]) {
    const args = [FILM, "--film", dir, command[1], `kind=${kind}`, command[2], "--offline"];
    const run = spawnSync("bun", args, { encoding: "utf8" });
    assert.equal(run.status, 0, run.stdout + run.stderr);
  }
  assert.equal(tailWarning(dir, conf, 30), null);
});

test("two frames of tail are quiet, and a layer with its own edits gets no ready-made cut", (t) => {
  const short = film(t, { cuts: [{ from: 10 - 2 / 30, to: 10 }], layerKinds: { audio: identity() } });
  assert.equal(tailWarning(short, conf, 30), null);
  const edited = film(t, {
    cuts: [{ from: 6, to: 10 }],
    layerKinds: { audio: { base: { cuts: [{ from: 1, to: 2 }] }, changes: [] } },
  });
  const said = tailWarning(edited, conf, 30);
  assert.match(said, /audio layer runs longer.*bun run film timing\.inspect/);
  assert.doesNotMatch(said, /base=/);
});
