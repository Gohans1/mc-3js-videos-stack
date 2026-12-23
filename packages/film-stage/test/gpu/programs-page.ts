import * as THREE from "three";
import { CSM } from "three/addons/csm/CSM.js";

import { createAreaLight } from "../../src/lights";
import { createFilmRenderer } from "../../src/post";

const areaCalls: Record<string, number> = {};
const GL = WebGL2RenderingContext.prototype;

const { shaderSource } = GL;
GL.shaderSource = function (shader, source) {
  const name = source.match(/#define SHADER_NAME (probe-\S+)/)?.[1];
  const calls = source.match(/RE_Direct_RectArea\( rectAreaLight,/g)?.length;
  if (name && calls) areaCalls[name] = calls;
  shaderSource.call(this, shader, source);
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
  return { renderer, scene, materials };
}

Object.assign(globalThis, {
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
