import { sRGBTransferOETF, texture, uv, vec4 } from "three/tsl";
import * as THREE from "three/webgpu";

import { addMaterialHook } from "../../src/material-hooks.ts";
import { createFilmRenderer, type FilmRenderer } from "../../src/renderer.ts";
import { warmUp } from "../../src/warm-up.ts";

const W = 96;
const H = 96;
const started = { sync: 0, async: 0 };
const events: string[] = [];

function countPipelines(renderer: FilmRenderer) {
  const { device } = renderer;
  const sync = device.createRenderPipeline.bind(device);
  const later = device.createRenderPipelineAsync.bind(device);
  device.createRenderPipeline = (d) => {
    started.sync++;
    return sync(d);
  };
  device.createRenderPipelineAsync = async (d) => {
    started.async++;
    events.push("start");
    const made = await later(d);
    events.push("ready");
    return made;
  };
}

async function world(kinds: number) {
  const renderer = await createFilmRenderer(document.createElement("canvas"), W, H);
  countPipelines(renderer);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x405060);
  const sun = new THREE.DirectionalLight(0xffffff, 3);
  sun.position.set(1, 4, 2);
  sun.castShadow = true;
  sun.shadow.autoUpdate = false;
  sun.shadow.needsUpdate = true;
  scene.add(sun);
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(9, 9).rotateX(-Math.PI / 2),
    new THREE.MeshStandardMaterial(),
  );
  floor.receiveShadow = true;
  scene.add(floor);
  for (let i = 0; i < kinds; i++) {
    const material = new THREE.MeshStandardMaterial({ color: 0xcc7744 });
    addMaterialHook(material, {
      key: `kind-${i}`,
      nodes: () => ({
        color: (c) =>
          vec4(
            c.rgb.mul(
              uv()
                .x.mul(i + 1)
                .sin()
                .abs()
                .add(0.2),
            ),
            c.a,
          ),
      }),
    });
    const box = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.5), material);
    box.position.set((i % 4) - 1.5, 0.5, Math.floor(i / 4) - 1);
    box.castShadow = true;
    scene.add(box);
  }
  const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 40);
  camera.position.set(0, 4, 5);
  camera.lookAt(0, 0, 0);
  const linear = new THREE.RenderTarget(W, H, { type: THREE.HalfFloatType });
  const develop = new THREE.NodeMaterial();
  develop.fragmentNode = vec4(sRGBTransferOETF(texture(linear.texture).rgb.clamp(0, 1)), 1);
  const quad = new THREE.QuadMesh(develop);
  const draw = () => {
    renderer.beginFrame(0);
    renderer.setRenderTarget(linear);
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
    renderer.picture.pass(quad);
  };
  return { renderer, scene, draw };
}

Object.assign(globalThis, {
  async compare(kinds: number) {
    const cold = await world(kinds);
    Object.assign(started, { sync: 0, async: 0 });
    const t0 = performance.now();
    cold.draw();
    await cold.renderer.settled();
    const coldMs = performance.now() - t0;
    const coldStarts = { ...started };
    const expected = await cold.renderer.picture.read();
    await cold.renderer.dispose();

    const warm = await world(kinds);
    Object.assign(started, { sync: 0, async: 0 });
    events.length = 0;
    const progress: string[] = [];
    const t1 = performance.now();
    const total = await warmUp(warm.renderer, warm.draw, (ready, all) =>
      progress.push(`${ready}/${all}`),
    );
    const warmMs = performance.now() - t1;
    const warmStarts = { ...started };
    const allStartedFirst = events.indexOf("ready") >= events.filter((e) => e === "start").length;
    warm.draw();
    const got = await warm.renderer.picture.read();
    await warm.renderer.settled();
    const afterwards = started.sync - warmStarts.sync;
    const again = await warmUp(warm.renderer, warm.draw);
    await warm.renderer.dispose();
    return {
      coldMs,
      warmMs,
      coldStarts,
      warmStarts,
      total,
      progress,
      allStartedFirst,
      afterwards,
      again,
      differs: expected.reduce((n, v, i) => n + Number(v !== got[i]), 0),
    };
  },
});
