import { smaa } from "three/addons/tsl/display/SMAANode.js";
import { texture } from "three/tsl";
import * as THREE from "three/webgpu";

import { EffectStep, ScreenFrame, ScreenView, TargetPool } from "../../src/screen-effect.ts";
import { SmaaEffect } from "../../src/smaa.ts";
import { bed, empty, H, litRoom, perspective, W } from "./bed.ts";

const TRIES = 300;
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
    const apart = (a: Float32Array, b: Float32Array) => {
      let [pixels, worst] = [0, 0];
      for (let i = 0; i < a.length; i += 4) {
        let most = 0;
        for (let c = i; c < i + 4; c++)
          most = Math.max(most, Math.abs(a[c]! - b[c]!) / Math.max(1, Math.abs(b[c]!)));
        if (!(most <= 0.002)) pixels++;
        worst = Math.max(worst, most);
      }
      return { pixels, worst };
    };

    let three = plain;
    let result = apart(mine, three);
    let draws = 0;
    while (draws < TRIES && result.pixels > 0) {
      renderer.beginFrame(++draws);
      renderer.drawScene(quad, quad.camera, theirs);
      three = await read(theirs);
      result = apart(mine, three);
    }
    await renderer.settled();
    const smoothed = { ours: apart(mine, plain).pixels, three: apart(three, plain).pixels };
    renderer.setRenderTarget(null);
    step.dispose();
    pool.dispose();
    material.dispose();
    for (const one of [source, ours, theirs]) one.dispose();
    empty(scene);
    return { ...result, draws, smoothed, bright: mine.reduce((a, b) => Math.max(a, b), 0) };
  },
});
