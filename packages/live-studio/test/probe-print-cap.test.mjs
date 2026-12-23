import assert from "node:assert/strict";
import { test } from "node:test";

import * as THREE from "three";

import { probeCheck } from "../render/probe.ts";

test("probe prints the first 100 of a wildcard and every named target, and posts them all", async () => {
  const scene = new THREE.Scene();
  const names = Array.from({ length: 105 }, (_, i) => `m${i}`);
  scene.add(...names.map((name) => Object.assign(new THREE.Object3D(), { name })));
  const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 100);
  camera.position.set(0, 1, 5);
  const posted = [];
  const check = probeCheck(
    Object.assign(() => {}, { tools: { scene, camera } }),
    {},
    async (_url, body) => posted.push(JSON.parse(body)),
  );
  const printed = (lines) => lines.filter((line) => /^ {2}m\d+ /.test(line)).length;

  const all = await check("*", 2);
  assert.equal(printed(all), 100);
  assert.equal(posted[0].targets.length, 105);
  assert.match(all.at(-1), /\b5 more\b.*renders\/probe_2s\.json/);

  const named = await check(names.join("|"), 2);
  assert.equal(printed(named), 105);
});
