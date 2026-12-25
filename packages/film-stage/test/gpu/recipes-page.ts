import {
  instancedBufferAttribute,
  positionLocal,
  step,
  texture,
  uniform,
  uv,
  vec3,
  vertexStage,
} from "three/tsl";
import * as THREE from "three/webgpu";

import { samplerOf, wgslLibrary } from "../../src/wgsl-library.ts";
import { bed, empty, orthographic, readRgb } from "./bed.ts";

const camera = orthographic(1, [0, 0, 5], [0, 0, 0], 0.1, 10);

const flag = wgslLibrary(`
fn paintFlag(map: texture_2d<f32>, mapSampler: sampler, at: vec2f, lift: f32, tint: vec3f) -> vec4f {
  let cloth = textureSample(map, mapSampler, at).rgb;
  return vec4f(cloth * tint * (0.5 + lift), 1.0);
}`);

function flagMaterial(map: THREE.Texture) {
  const seconds = uniform(0);
  const tint = uniform(new THREE.Color(1, 1, 1));
  const cloth = texture(map);
  const lift = positionLocal.x.mul(3).add(seconds).sin();
  const material = new THREE.NodeMaterial();
  material.name = "flag";
  material.fog = false;
  material.side = THREE.DoubleSide;
  material.positionNode = positionLocal.add(vec3(0, lift.mul(0.2), 0));
  material.fragmentNode = flag.paintFlag(
    cloth,
    samplerOf(cloth),
    uv(),
    vertexStage(lift.mul(0.5).add(0.5)) as THREE.Node,
    tint,
  );
  return { material, seconds, tint };
}

function sparks(places: number[][], sizes: number[], colors: number[][]) {
  const rows = <T extends "vec3" | "float">(values: number[], size: number, type: T) =>
    instancedBufferAttribute<T>(
      new THREE.InstancedBufferAttribute(new Float32Array(values), size),
      type,
    );
  const material = new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false });
  material.name = "sparks";
  material.positionNode = rows(places.flat(), 3, "vec3");
  material.scaleNode = rows(sizes, 1, "float");
  material.colorNode = rows(colors.flat(), 3, "vec3");
  material.opacityNode = step(uv().sub(0.5).length(), 0.5);
  const sprite = new THREE.Sprite(material);
  sprite.count = places.length;
  sprite.frustumCulled = false;
  return sprite;
}

Object.assign(window, {
  async flag() {
    const renderer = await bed;
    const map = new THREE.DataTexture(new Uint8Array([160, 80, 40, 255]), 1, 1);
    map.needsUpdate = true;
    const { material, seconds, tint } = flagMaterial(map);
    const scene = new THREE.Scene();
    scene.fog = new THREE.Fog(0xffffff, 1, 2);
    scene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 1, 40, 1), material));
    const shot = async (at: number, red: number) => {
      seconds.value = at;
      tint.value.setRGB(red, 1, 1);
      renderer.beginFrame(at);
      renderer.picture.clear(0);
      renderer.picture.over(scene, camera);
      return readRgb(renderer);
    };
    const first = await shot(0, 1);
    const { device } = renderer;
    const create = device.createRenderPipeline.bind(device);
    let compiled = 0;
    device.createRenderPipeline = (descriptor) => {
      compiled++;
      return create(descriptor);
    };
    const moved = await shot(1.5, 1);
    const tinted = await shot(1.5, 0);
    const back = await shot(0, 1);
    device.createRenderPipeline = create;
    empty(scene);
    return { first, moved, tinted, back, compiled };
  },
  async sparks() {
    const renderer = await bed;
    const scene = new THREE.Scene();
    scene.add(
      sparks(
        [
          [-1, 0, 0],
          [0, 0, 0],
          [1, 0, 0],
        ],
        [0.2, 0.4, 0.8],
        [
          [1, 0, 0],
          [0, 1, 0],
          [0, 0, 1],
        ],
      ),
    );
    renderer.beginFrame(0);
    renderer.picture.clear(0);
    renderer.picture.over(scene, camera);
    return readRgb(renderer);
  },
});
