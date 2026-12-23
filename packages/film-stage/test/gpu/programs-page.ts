import * as THREE from "three";
import { CSM } from "three/addons/csm/CSM.js";

import { bakeBounceLight } from "../../src/bounce";
import { bakeSceneProbe, createAreaLight } from "../../src/lights";
import { createFilmRenderer } from "../../src/post";
import { shaderLinks } from "../../src/programs";

const events: string[] = [];
const areaCalls: Record<string, number> = {};
const named = new WeakMap<WebGLShader, string>();
const programs = new WeakMap<WebGLProgram, string>();
const GL = WebGL2RenderingContext.prototype;

const { shaderSource, attachShader, linkProgram, getProgramInfoLog } = GL;
GL.shaderSource = function (shader, source) {
  const name = source.match(/#define SHADER_NAME (probe-\S+)/)?.[1];
  if (name) {
    named.set(shader, name);
    const calls = source.match(/RE_Direct_RectArea\( rectAreaLight,/g)?.length;
    if (calls) areaCalls[name] = calls;
  }
  shaderSource.call(this, shader, source);
};
GL.attachShader = function (program, shader) {
  const name = named.get(shader);
  if (name) programs.set(program, name);
  attachShader.call(this, program, shader);
};
GL.linkProgram = function (program) {
  const name = programs.get(program);
  if (name) events.push(`link ${name}`);
  linkProgram.call(this, program);
};
GL.getProgramInfoLog = function (program) {
  const name = programs.get(program);
  if (name) events.push(`wait ${name}`);
  return getProgramInfoLog.call(this, program);
};

function room(tag: string) {
  const renderer = createFilmRenderer(document.createElement("canvas"), 64, 64, { pixelRatio: 1 });
  const scene = new THREE.Scene();
  const materials = [new THREE.MeshStandardMaterial(), new THREE.MeshPhysicalMaterial({ clearcoat: 1 })];
  materials.forEach((material, i) => {
    material.name = `probe-${tag}-${i}`;
    const box = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), material);
    box.position.set(i * 2 - 1, 1, -2);
    scene.add(box);
  });
  for (let i = 0; i < 3; i++) scene.add(createAreaLight({ at: [i - 1, 3, 0], lookAt: [0, 0, 0] }));
  events.length = 0;
  return { renderer, scene, materials };
}

Object.assign(globalThis, {
  probe() {
    const { renderer, scene } = room("sky");
    const waits: string[] = [];
    shaderLinks.onWait = (done, total) => waits.push(`${done}/${total}`);
    bakeSceneProbe(renderer, scene, { size: 16 }).dispose();
    shaderLinks.onWait = undefined;
    renderer.dispose();
    return { events: [...events], waits, calls: { ...areaCalls } };
  },
  bounce() {
    const { renderer, scene } = room("bounce");
    bakeBounceLight(renderer, scene, { center: [0, 1.5, 0], size: [2, 2, 2], spacing: 2, cubemapSize: 4 }).dispose();
    renderer.dispose();
    return [...events];
  },
  cascades() {
    const { renderer, scene, materials } = room("csm");
    const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 50);
    const csm = new CSM({ camera, parent: scene, cascades: 2, maxFar: 20, shadowMapSize: 64 });
    for (const material of materials) csm.setupMaterial(material);
    renderer.render(scene, camera);
    csm.dispose();
    renderer.dispose();
    return { calls: { ...areaCalls } };
  },
});
