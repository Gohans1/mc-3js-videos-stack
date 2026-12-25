import { screenCoordinate, uniform, vec2, vec3, vec4 } from "three/tsl";
import * as THREE from "three/webgpu";

import { createFilmRenderer } from "../../src/renderer";
import * as library from "../../src/shader-functions";
import * as effects from "../../src/shaders";
import { wgslLibrary } from "../../src/wgsl-library";
import recorded from "../fixtures/shader-functions.json";
import { shaderShots, type Shot, SHOT_H, SHOT_W, type ShotName } from "./shader-shots";

const said: string[] = [];
for (const kind of ["error", "warn"] as const) {
  const say = console[kind].bind(console);
  console[kind] = (...args: unknown[]) => {
    said.push(args.map(String).join(" "));
    say(...args);
  };
}

const ready = createFilmRenderer(document.createElement("canvas"), SHOT_W, SHOT_H).then((made) => {
  const real = said.filter((line) => !line.startsWith("WebGPU runs on a software adapter"));
  said.splice(0, said.length, ...real);
  return made;
});
const shots = shaderShots(THREE, effects);
const built = new Map<ShotName, Shot>();
const probe = new THREE.RenderTarget(64, 40, { type: THREE.FloatType });

const text = (bytes: Uint8Array) => {
  let out = "";
  for (let i = 0; i < bytes.length; i += 0x8000)
    out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(out);
};

const place = (call: string) =>
  wgslLibrary(
    `fn probe(q: vec2f, p: vec3f) -> vec4f { return ${call}; }
fn FS_U(q: vec2f) -> u32 { return u32(i32(floor(q.x * 50.0))); }`
      .split("\n")
      .reverse()
      .join("\n"),
    ...Object.values(library),
  ) as { probe: (q: THREE.Node, p: THREE.Node) => THREE.Node<"vec4"> };

Object.assign(window, {
  async shoot(name: ShotName, t = 1.5) {
    const renderer = await ready;
    const shot = built.get(name) ?? shots[name]();
    built.set(name, shot);
    shot.at?.(t);
    renderer.beginFrame(t);
    const { picture } = renderer;
    renderer.setRenderTarget(probe);
    renderer.render(shot.scene, shot.camera);
    const floats = (await renderer.readRenderTargetPixelsAsync(
      probe,
      0,
      0,
      64,
      40,
    )) as Float32Array;
    renderer.setRenderTarget(null);
    picture.over(shot.scene, shot.camera);
    const pixels = await picture.read();
    await renderer.settled();
    return {
      rgba: text(pixels),
      nonFinite: floats.filter((v) => !Number.isFinite(v)).length,
      said: said.splice(0),
    };
  },

  async bumpFacing() {
    const renderer = await ready;
    const target = new THREE.RenderTarget(4, 4, { type: THREE.FloatType, depthBuffer: false });
    const at = vec3(screenCoordinate.x, screenCoordinate.y.negate(), 0);
    const facing: number[] = [];
    for (const slope of [0, 0.2, 1, 100]) {
      const material = new THREE.NodeMaterial();
      const height = screenCoordinate.x.mul(uniform(slope));
      const bent = library.bump.fsMikkelsenPerturbNormal(at, vec3(0, 0, 1), height, 1, 1);
      material.fragmentNode = vec4(bent, 1);
      renderer.setRenderTarget(target);
      new THREE.QuadMesh(material).render(renderer);
      const read = (await renderer.readRenderTargetPixelsAsync(target, 1, 1, 1, 1)) as Float32Array;
      facing.push(read[2]!);
    }
    renderer.setRenderTarget(null);
    await renderer.settled();
    return facing;
  },

  async functionValues() {
    const renderer = await ready;
    const target = new THREE.RenderTarget(6, 1, { type: THREE.FloatType, depthBuffer: false });
    const quad = new THREE.QuadMesh(new THREE.NodeMaterial());
    const step = uniform(0.0731);
    const column = screenCoordinate.x.floor();
    const row = column.mul(23).add(5).mod(64);
    const q = vec2(column.mul(11).add(3.5 - 32), row.add(0.5 - 32))
      .mul(step)
      .add(0.013);
    const p = vec3(q, q.x.mul(0.7).sub(q.y.mul(0.3)));
    const values: Record<string, number[][]> = {};
    for (const [name, { call }] of Object.entries(recorded)) {
      const material = new THREE.NodeMaterial();
      material.fragmentNode = place(call).probe(q, p);
      quad.material = material;
      renderer.setRenderTarget(target);
      quad.render(renderer);
      const read = (await renderer.readRenderTargetPixelsAsync(target, 0, 0, 6, 1)) as Float32Array;
      values[name] = Array.from({ length: 6 }, (_, i) => [...read.subarray(i * 4, i * 4 + 4)]);
      material.dispose();
    }
    renderer.setRenderTarget(null);
    await renderer.settled();
    return values;
  },
});
