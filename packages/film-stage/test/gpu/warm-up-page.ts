import {
  Fn,
  instancedArray,
  instanceIndex,
  sRGBTransferOETF,
  texture,
  uniform,
  uv,
  vec4,
  wgslFn,
} from "three/tsl";
import * as THREE from "three/webgpu";

import { addMaterialHook } from "../../src/material-hooks.ts";
import { createFilmRenderer, type FilmRenderer } from "../../src/renderer.ts";
import { type Compiler, warmUp } from "../../src/warm-up.ts";

const W = 96;
const H = 96;
const programs = (renderer: FilmRenderer) => renderer.info.memory.programs;

async function world(kinds: number) {
  const renderer = await createFilmRenderer(document.createElement("canvas"), W, H);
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
  develop.fragmentNode = vec4(
    sRGBTransferOETF(texture(linear.texture).rgb.clamp(0, 1)) as THREE.Node<"vec3">,
    1,
  );
  const quad = new THREE.QuadMesh(develop);
  const draw = () => {
    renderer.beginFrame(0);
    renderer.setRenderTarget(linear);
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
    renderer.picture.pass(quad);
  };
  const plan = (ahead: Compiler) => {
    ahead.drawScene(scene, camera, linear);
    renderer.picture.pass(quad, ahead);
  };
  return { renderer, draw, plan };
}

const quadOf = (paint: THREE.Node) => {
  const material = new THREE.NodeMaterial();
  material.name = "warm-up quad";
  material.fragmentNode = paint;
  return new THREE.QuadMesh(material);
};
const said = (work: Promise<unknown>) =>
  work.then(
    () => "no error",
    (e: Error) => `${e.name}: ${e.message}`,
  );

async function onceWorld() {
  const renderer = await createFilmRenderer(document.createElement("canvas"), W, H);
  const targets = [0, 1, 2].map(() => new THREE.RenderTarget(W, H));
  const [baked, left, right] = targets as [
    THREE.RenderTarget,
    THREE.RenderTarget,
    THREE.RenderTarget,
  ];
  const level = uniform(0);
  const flat = quadOf(vec4(level, level, level, 1));
  const cells = instancedArray(4, "float");
  const fill = Fn(() => {
    cells.element(instanceIndex).assign(0.8);
  })().compute(4);
  const mixed = quadOf(
    vec4(
      texture(baked.texture).r,
      texture(left.texture).r,
      texture(right.texture).r.mul(cells.element(0)),
      1,
    ),
  );
  let calls = 0;
  const paint = (target: THREE.RenderTarget, value: number) => {
    level.value = value;
    renderer.setRenderTarget(target);
    flat.render(renderer);
    renderer.setRenderTarget(null);
  };
  const draw = () => {
    renderer.beginFrame(0);
    if (calls++ === 0) {
      paint(baked, 1);
      renderer.compute(fill);
    }
    paint(left, 0.4);
    paint(right, 0.5);
    renderer.picture.pass(mixed);
    renderer.picture.present();
  };
  const plan = (ahead: Compiler) => {
    ahead.compute(fill);
    ahead.drawScene(flat, flat.camera, baked);
    renderer.picture.pass(mixed, ahead);
    renderer.picture.present(ahead);
  };
  return { renderer, draw, plan, calls: () => calls };
}

Object.assign(globalThis, {
  async onceOnly() {
    const { renderer, draw, plan, calls } = await onceWorld();
    const report = await warmUp(renderer, draw, plan);
    const runs = calls();
    const middle = async () => [...(await renderer.picture.read()).subarray(0, 4)];
    const warmed = await middle();
    draw();
    const next = await middle();
    await renderer.dispose();
    return { report, runs, warmed, next };
  },
  async broken() {
    const { renderer, draw, plan, calls } = await onceWorld();
    const bad = quadOf(wgslFn("fn paint() -> vec4f { return notThere; }")() as THREE.Node);
    const warm = await said(
      warmUp(renderer, draw, (ahead) => {
        plan(ahead);
        renderer.picture.pass(bad, ahead);
      }),
    );
    await renderer.dispose();
    return { warm, runs: calls() };
  },
  async overridden() {
    const { renderer, draw } = await onceWorld();
    const scene = new THREE.Scene();
    scene.overrideMaterial = new THREE.MeshBasicMaterial();
    const message = await said(
      warmUp(renderer, draw, (ahead) => ahead.drawScene(scene, new THREE.Camera(), null)),
    );
    await renderer.dispose();
    return message;
  },
  async compare(kinds: number) {
    const cold = await world(kinds);
    const t0 = performance.now();
    cold.draw();
    await cold.renderer.settled();
    const coldMs = performance.now() - t0;
    const coldPrograms = programs(cold.renderer);
    const expected = await cold.renderer.picture.read();
    await cold.renderer.dispose();

    const warm = await world(kinds);
    const progress: [number, number][] = [];
    const t1 = performance.now();
    const report = await warmUp(warm.renderer, warm.draw, warm.plan, (ready, all) =>
      progress.push([ready, all]),
    );
    const warmMs = performance.now() - t1;
    const t2 = performance.now();
    warm.draw();
    await warm.renderer.settled();
    const nextMs = performance.now() - t2;
    const afterwards = programs(warm.renderer) - report.ahead - report.late;
    const got = await warm.renderer.picture.read();
    const again = await warmUp(warm.renderer, warm.draw, warm.plan);
    await warm.renderer.dispose();
    return {
      coldMs,
      warmMs,
      nextMs,
      coldPrograms,
      report,
      progress,
      afterwards,
      again,
      differs: expected.reduce((n, v, i) => n + Number(v !== got[i]), 0),
    };
  },
});
