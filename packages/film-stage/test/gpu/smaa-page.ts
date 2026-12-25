import { smaa } from "three/addons/tsl/display/SMAANode.js";
import { texture } from "three/tsl";
import * as THREE from "three/webgpu";

import { EffectStep, ScreenFrame, ScreenView, TargetPool } from "../../src/screen-effect.ts";
import { SmaaEffect } from "../../src/smaa.ts";
import { bed, empty, H, litRoom, perspective, W } from "./bed.ts";
import { referenceSmaa } from "./smaa-reference.ts";

const TRIES = 300;
const gap = (a: Float32Array, b: Float32Array, i: number, k = i) => Math.abs(a[i]! - b[k]!);
const target = (depthBuffer: boolean) =>
  new THREE.RenderTarget(W, H, { type: THREE.HalfFloatType, depthBuffer });

function edgesEverywhere() {
  const { scene } = litRoom();
  for (let i = 0; i < 24; i++) {
    const bar = new THREE.Mesh(
      new THREE.PlaneGeometry(0.02 + 0.012 * (i % 5), 1.1),
      new THREE.MeshBasicMaterial({
        color: new THREE.Color().setHSL(i / 24, 0.7, 0.25 + 0.1 * (i % 6)),
        side: THREE.DoubleSide,
      }),
    );
    bar.position.set(-1.9 + i * 0.16, 1.1 + 0.3 * Math.sin(i * 1.7), 0.4);
    bar.rotation.z = (i * Math.PI) / 24;
    scene.add(bar);
  }
  return scene;
}

Object.assign(globalThis, {
  async sameAsThree() {
    const renderer = await bed;
    const scene = edgesEverywhere();
    const camera = perspective(45, [0, 1.6, 3.6], [0, 0.7, -0.8]);
    const [source, ours, theirs] = [target(true), target(false), target(false)];
    const read = async (from: THREE.RenderTarget) => {
      const half = await renderer.readRenderTargetPixelsAsync(from, 0, 0, W, H);
      return Float32Array.from(half, (value) => THREE.DataUtils.fromHalfFloat(value));
    };

    const effect = new SmaaEffect();
    await effect.ready();
    const [view, pool] = [new ScreenView(), new TargetPool()];
    const step = new EffectStep([effect], view);
    const material = new THREE.NodeMaterial();
    material.fragmentNode = smaa(texture(source.texture));
    const quad = new THREE.QuadMesh(material);

    renderer.beginFrame(0);
    renderer.drawScene(scene, camera, source);
    const frame = new ScreenFrame(renderer, pool, view, scene, camera, W, H);
    step.draw(frame, source.texture, ours);
    frame.release();
    const [plain, mine] = [await read(source), await read(ours)];
    const truth = await referenceSmaa(plain, W, H);
    const reach = (i: number) => {
      const x = (i / 4) % W;
      const near = [x > 0 ? -4 : 0, x < W - 1 ? 4 : 0, -4 * W, 4 * W].map((step) => i + step);
      const around = near.filter((k) => k >= 0 && k < plain.length);
      return Math.max(...around.flatMap((k) => [0, 1, 2].map((c) => gap(plain, plain, i + c, k + c))));
    };
    const isSame = (a: Float32Array, b: Float32Array) => (i: number) => {
      const allowed = 0.002 * Math.max(1, b[i]!, b[i + 1]!, b[i + 2]!) + (2 * reach(i)) / 256;
      return [0, 1, 2, 3].every((c) => gap(a, b, i + c) <= allowed);
    };
    const isRight = isSame(mine, truth);
    const judge = (three: Float32Array) => {
      const [isAlike, isThreeRight, isUntouched] = [
        isSame(mine, three),
        isSame(three, truth),
        isSame(truth, plain),
      ];
      const seen = { smoothed: 0, wrong: 0, alike: 0, threeWrong: 0, onlyThreeRight: 0 };
      for (let i = 0; i < mine.length; i += 4) {
        const [right, threeRight] = [isRight(i), isThreeRight(i)];
        if (!right) seen.wrong++;
        if (!threeRight) seen.threeWrong++;
        if (threeRight && !isAlike(i) && !right) seen.onlyThreeRight++;
        if (isUntouched(i)) continue;
        seen.smoothed++;
        if (isAlike(i)) seen.alike++;
      }
      return seen;
    };

    const isThreeReady = (three: Float32Array) => {
      const isUntouched = isSame(three, plain);
      let touched = 0;
      for (let i = 0; i < three.length; i += 4) if (!isUntouched(i)) touched++;
      return touched > 1000;
    };
    let three = plain;
    let draws = 0;
    while (draws < TRIES && !isThreeReady(three)) {
      renderer.beginFrame(++draws);
      renderer.drawScene(quad, quad.camera, theirs);
      three = await read(theirs);
    }
    for (let i = 0; i < 40; i++) {
      renderer.beginFrame(++draws);
      renderer.drawScene(quad, quad.camera, theirs);
      three = await read(theirs);
    }
    await renderer.settled();
    const result = judge(three);
    renderer.setRenderTarget(null);
    step.dispose();
    pool.dispose();
    material.dispose();
    for (const one of [source, ours, theirs]) one.dispose();
    empty(scene);
    return { ...result, draws, bright: mine.reduce((a, b) => Math.max(a, b), 0) };
  },
});
