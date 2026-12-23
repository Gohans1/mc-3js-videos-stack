import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { heardLength, tailWarning } from "../src/film.mjs";
import { clockForTimeline } from "../src/timing-state.mjs";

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

const run = (dir, command) => {
  const args = [FILM, "--film", dir, ...command.split(" "), "--offline"];
  const ran = spawnSync("bun", args, { encoding: "utf8" });
  assert.equal(ran.status, 0, ran.stdout + ran.stderr);
};
const follow = (said, kinds) => {
  assert.ok(said.includes(`bun run film timing.layer.set kind=${kinds[0]}`), said);
  return kinds.map((kind) => `timing.layer.set kind=${kind}`);
};
const hold = (said) => {
  const command = /bun run film (timing\.freeze\.add .*? linkLayers=false)/.exec(said);
  assert.ok(command, said);
  return command[1];
};
const layered = (timing) => ({ ...timing, layerKinds: { audio: identity(), voice: identity() } });

test("a picture cut at its end is named with one command that ends them together", (t) => {
  const dir = film(t, layered({ cuts: [{ from: 8, to: 10 }] }));
  const said = tailWarning(dir, conf, 30);
  assert.match(said, /^WARN .*8\.00 s.*10\.00 s.*2\.00 s with no picture.*audio, voice layers/);
  assert.doesNotMatch(said, /freeze/);
  for (const command of follow(said, ["audio", "voice"])) run(dir, command);
  assert.equal(tailWarning(dir, conf, 30), null);
});

for (const { name, picture, ends, heardAt6 } of [
  { name: "a cut in the middle", picture: { cuts: [{ from: 2, to: 4 }] }, ends: 8, heardAt6: 4 },
  { name: "a speed-up", picture: { speeds: [{ from: 0, to: 5, rate: 2 }] }, ends: 7.5, heardAt6: 3.5 },
  {
    name: "a speed-up and a cut tail",
    picture: { speeds: [{ from: 0, to: 5, rate: 2 }], cuts: [{ from: 8, to: 10 }] },
    ends: 5.5,
    heardAt6: 3.5,
  },
]) {
  test(`after ${name}, each printed command ends picture and layers together`, (t) => {
    const following = film(t, layered(picture));
    const said = tailWarning(following, conf, 30);
    for (const command of follow(said, ["audio", "voice"])) run(following, command);
    assert.deepEqual(heardLength(following, conf), { film: ends, layers: ends });
    assert.equal(clockForTimeline("voice").outputAt(6), heardAt6);

    const held = film(t, layered(picture));
    run(held, hold(said));
    assert.deepEqual(heardLength(held, conf), { film: 10, layers: 10 });
    assert.equal(clockForTimeline("voice").outputAt(6), 6);
  });
}

test("two frames of tail are quiet, and a layer with its own edits keeps the choice", (t) => {
  const short = film(t, { cuts: [{ from: 10 - 2 / 30, to: 10 }], layerKinds: { audio: identity() } });
  assert.equal(tailWarning(short, conf, 30), null);
  const edited = film(t, {
    cuts: [{ from: 6, to: 10 }],
    layerKinds: { audio: { base: { cuts: [{ from: 1, to: 2 }] }, changes: [] } },
  });
  const said = tailWarning(edited, conf, 30);
  follow(said, ["audio"]);
  hold(said);
});

test("a layer with no history of its own is heard in full before the hold", (t) => {
  const dir = film(t, { speeds: [{ from: 0, to: 5, rate: 2 }], layerKinds: { audio: identity() } });
  run(dir, hold(tailWarning(dir, conf, 30)));
  assert.equal(tailWarning(dir, conf, 30), null);
  assert.equal(clockForTimeline("voice").outputAt(10, "before"), 7.5);
});

test("the hold clears the warning when a cut stops just short of the end", (t) => {
  const dir = film(t, layered({ cuts: [{ from: 2, to: 9.99 }] }));
  run(dir, hold(tailWarning(dir, conf, 30)));
  assert.equal(tailWarning(dir, conf, 30), null);
  assert.deepEqual(heardLength(dir, conf), { film: 10, layers: 10 });
});

test("a picture that ends in a gap gets no hold, only a way that ends it together", (t) => {
  const dir = film(t, layered({ gaps: [{ from: 7, to: 8 }], cuts: [{ from: 8, to: 10 }] }));
  const said = tailWarning(dir, conf, 30);
  assert.doesNotMatch(said, /freeze/);
  for (const command of follow(said, ["audio", "voice"])) run(dir, command);
  assert.equal(tailWarning(dir, conf, 30), null);
});
