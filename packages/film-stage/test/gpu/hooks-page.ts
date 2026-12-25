import {
  float,
  instanceIndex,
  materialOpacity,
  mix,
  positionWorld,
  sRGBTransferOETF,
  texture as sampleOf,
  uv,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import * as THREE from "three/webgpu";

import {
  addMaterialHook,
  getMaterialHookUniforms,
  hookedPositionWrite,
  listMaterialHookIds,
  type MaterialHook,
  type MaterialStages,
  unshadowedLightColor,
} from "../../src/material-hooks.ts";
import { createFilmRenderer } from "../../src/renderer.ts";

const W = 128;
const H = 128;
const canvas = document.createElement("canvas");
const ready = createFilmRenderer(canvas, W, H);

const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 50);
camera.position.set(0, 2.2, 4);
camera.lookAt(0, 0.4, 0);

const linear = new THREE.RenderTarget(W, H, { type: THREE.HalfFloatType });
const develop = new THREE.NodeMaterial();
develop.fragmentNode = vec4(
  sRGBTransferOETF(sampleOf(linear.texture).rgb.clamp(0, 1)) as THREE.Node<"vec3">,
  1,
);
const quad = new THREE.QuadMesh(develop);

function stage(mesh: THREE.Mesh) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x101418);
  const sun = new THREE.DirectionalLight(0xffffff, 3);
  sun.position.set(2, 4, 1);
  sun.castShadow = true;
  Object.assign(sun.shadow.camera, { left: -2, right: 2, top: 2, bottom: -2 });
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(6, 6).rotateX(-Math.PI / 2),
    new THREE.MeshStandardMaterial({ color: 0x909090, roughness: 1 }),
  );
  floor.receiveShadow = true;
  mesh.castShadow = true;
  mesh.position.y = 0.6;
  scene.add(sun, new THREE.HemisphereLight(0xffffff, 0x404040, 1), floor, mesh);
  return scene;
}

async function shot(scene: THREE.Scene) {
  const renderer = await ready;
  renderer.beginFrame(0);
  renderer.setRenderTarget(linear);
  renderer.render(scene, camera);
  renderer.setRenderTarget(null);
  renderer.picture.pass(quad);
  const px = await renderer.picture.read();
  await renderer.settled();
  return px;
}

const at = (px: Uint8Array, x: number, y: number) => [
  ...px.subarray((y * W + x) * 4, (y * W + x) * 4 + 3),
];
const differ = (a: Uint8Array, b: Uint8Array) => {
  let worst = 0;
  let count = 0;
  for (let i = 0; i < a.length; i++) {
    const d = Math.abs(a[i]! - b[i]!);
    if (d > 0) count++;
    worst = Math.max(worst, d);
  }
  return { worst, count };
};

function checker() {
  const bytes = new Uint8Array(16 * 16 * 4);
  for (let i = 0; i < 256; i++) {
    const on = ((i % 16) + Math.floor(i / 16)) % 2;
    bytes.set([on ? 230 : 60, on ? 120 : 200, 90 + (i % 16) * 8, 255], i * 4);
  }
  const map = new THREE.DataTexture(bytes, 16, 16);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.magFilter = map.minFilter = THREE.LinearFilter;
  map.repeat.set(2, 2);
  map.needsUpdate = true;
  return map;
}

const box = () => new THREE.BoxGeometry(1, 1, 1);
const paint = (value: string): Pick<MaterialHook, "nodes" | "uniforms"> => ({
  uniforms: { paint: { value: new THREE.Color(value) } },
  nodes: (u) => ({ color: (c) => vec4(c.rgb.mul(u.paint), c.a) }),
});

const identity: MaterialStages = {
  normalLocal: (n) => n,
  position: (p) => p,
  positionPlaced: (p) => p,
  clip: (p) => p,
  uv: (at) => at,
  sample: (map, at, _name, next) => next(map, at),
  mask: () => float(1).greaterThan(0),
  color: (c) => c,
  metalness: (m) => m,
  roughness: (r) => r,
  normal: (n) => n,
  emissive: (e) => e,
  ao: (a) => a,
  surface: () => {},
  environment: (d) => d,
  lighting: () => {},
  direct: (_light, next) => next(),
  indirect: (_light, next) => next(),
  lights: () => {},
  output: (c) => c,
};

const rich = () => {
  const map = checker();
  return new THREE.MeshPhysicalMaterial({
    color: 0xddccbb,
    map,
    roughness: 0.7,
    roughnessMap: map,
    metalness: 0.4,
    metalnessMap: map,
    normalMap: map,
    normalScale: new THREE.Vector2(0.4, 0.4),
    aoMap: map,
    aoMapIntensity: 0.7,
    emissive: 0x201008,
    emissiveMap: map,
    clearcoat: 0.5,
  });
};

const sky = () => {
  const map = checker();
  map.mapping = THREE.EquirectangularReflectionMapping;
  return map;
};

const tests = {
  async identity() {
    const environment = sky();
    const lit = (material: THREE.Material) =>
      Object.assign(stage(new THREE.Mesh(box(), material)), { environment });
    const plain = await shot(lit(rich()));
    const out: Record<string, unknown> = {};
    for (const name of [...Object.keys(identity), "all"]) {
      const material = rich();
      const stages = name === "all" ? identity : { [name]: identity[name as keyof MaterialStages] };
      addMaterialHook(material, { id: name, key: name, nodes: () => stages });
      out[name] = differ(plain, await shot(lit(material)));
    }
    return out;
  },
  async movedMaps() {
    const names = ["map", "roughnessMap", "metalnessMap", "normalMap", "emissiveMap"] as const;
    const out: Record<string, unknown> = {};
    for (const name of names) {
      const surface = () => {
        const material = new THREE.MeshStandardMaterial({ metalness: 0.5, [name]: checker() });
        if (name === "emissiveMap") material.emissive.set(0x808080);
        return material;
      };
      const still = await shot(stage(new THREE.Mesh(box(), surface())));
      const offset = surface();
      offset[name]!.offset.set(0.3, 0.1);
      const wanted = await shot(stage(new THREE.Mesh(box(), offset)));
      const hooked = surface();
      addMaterialHook(hooked, {
        key: "slide",
        nodes: () => ({ uv: (at) => at.add(vec2(0.3, 0.1)) }),
      });
      const got = await shot(stage(new THREE.Mesh(box(), hooked)));
      out[name] = { moved: differ(still, wanted).count, off: differ(wanted, got) };
    }
    return out;
  },
  async unshadowed() {
    const scene = () => stage(new THREE.Mesh(box(), new THREE.MeshStandardMaterial()));
    const floorOf = (made: THREE.Scene) =>
      made.children.find(
        (o): o is THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial> =>
          o instanceof THREE.Mesh && o.receiveShadow,
      )!;
    const shaded = await shot(scene());
    const open = scene();
    floorOf(open).receiveShadow = false;
    const wanted = await shot(open);
    const hooked = scene();
    addMaterialHook(floorOf(hooked).material, {
      key: "ignore shadows",
      nodes: (_u, context) => ({
        direct: (light, next) => next({ lightColor: unshadowedLightColor(light, context) }),
      }),
    });
    return { shadow: differ(shaded, wanted).count, off: differ(wanted, await shot(hooked)) };
  },
  async instanceMatrix() {
    const material = new THREE.MeshBasicMaterial();
    addMaterialHook(material, {
      key: "paint by place",
      nodes: (_u, { instanceMatrix }) => ({
        color: () =>
          vec4(
            vec3(instanceMatrix.mul(vec4(0, 0, 0, 1)).x.greaterThan(0).select(1, 0), 1, 0).toVarying(),
            1,
          ),
      }),
    });
    const pair = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.6, 0.6), material, 2);
    pair.setMatrixAt(0, new THREE.Matrix4().makeTranslation(-0.6, 0.6, 1));
    pair.setMatrixAt(1, new THREE.Matrix4().makeTranslation(0.6, 0.6, 1));
    const px = await shot(new THREE.Scene().add(pair));
    const seen = new Set<string>();
    for (let i = 0; i < px.length; i += 4) seen.add([px[i], px[i + 1], px[i + 2]].join());
    return [...seen].sort();
  },
  async stacking() {
    const material = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const scene = stage(new THREE.Mesh(box(), material));
    const middle = async () => at(await shot(scene), 64, 64);
    const before = await shot(scene);
    const add = addMaterialHook(material, {
      id: "add",
      key: "add",
      priority: 5,
      nodes: () => ({ color: (c) => vec4(c.rgb.add(vec3(0, 0.5, 0)), c.a) }),
    });
    const halve = addMaterialHook(material, {
      id: "halve",
      key: "halve",
      uniforms: { by: { value: 0.5 } },
      nodes: (u) => ({ color: (c) => vec4(c.rgb.mul(u.by), c.a) }),
    });
    const same = addMaterialHook(material, { id: "add", key: "other", nodes: () => ({}) }) === add;
    const ids = listMaterialHookIds(material);
    const both = await middle();
    (getMaterialHookUniforms(material).by as { value: number }).value = 0.25;
    const live = await middle();
    const copy = material.clone();
    (getMaterialHookUniforms(copy).by as { value: number }).value = 0;
    const copied = at(await shot(stage(new THREE.Mesh(box(), copy))), 64, 64);
    const original = await middle();
    halve.detach();
    add.detach();
    const after = await shot(scene);
    return {
      same,
      ids,
      both,
      live,
      copied,
      original,
      copyIds: listMaterialHookIds(copy),
      restored: differ(before, after).count,
      clean: Object.keys(material).includes("setupPosition"),
    };
  },
  async sameName() {
    const material = new THREE.MeshBasicMaterial();
    const hook = (id: string, channel: THREE.Node<"vec3">, value: number): MaterialHook => ({
      id,
      key: id,
      uniforms: { uAmount: { value } },
      nodes: (u) => ({ color: (c) => vec4(mix(c.rgb, c.rgb.mul(u.uAmount), channel), c.a) }),
    });
    addMaterialHook(material, hook("red", vec3(1, 0, 0), 1));
    addMaterialHook(material, hook("green", vec3(0, 1, 0), 0));
    const scene = stage(new THREE.Mesh(box(), material));
    const apart = at(await shot(scene), 64, 64);
    (getMaterialHookUniforms(material, "green").uAmount as { value: number }).value = 1;
    (getMaterialHookUniforms(material, "red").uAmount as { value: number }).value = 0;
    return { apart, live: at(await shot(scene), 64, 64) };
  },
  async sharedProgram() {
    const renderer = await ready;
    const scene = stage(new THREE.Mesh(box(), new THREE.MeshBasicMaterial()));
    const colours = ["#ff0000", "#00ff00", "#0000ff"];
    const cards = colours.map((colour, i) => {
      const material = new THREE.MeshBasicMaterial();
      addMaterialHook(material, { key: "paint", ...paint(colour) });
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.5), material);
      mesh.position.set(i - 1, 1.4, 1);
      return mesh;
    });
    const programs = () => renderer.info.memory.programs;
    await shot(stage(new THREE.Mesh(box(), new THREE.MeshBasicMaterial())));
    const before = programs();
    scene.add(cards[0]!);
    await shot(scene);
    const first = programs() - before;
    scene.add(...cards.slice(1));
    const px = await shot(scene);
    const seen = new Set<string>();
    for (let i = 0; i < px.length; i += 4) {
      const colour = [px[i], px[i + 1], px[i + 2]].join();
      if (["255,0,0", "0,255,0", "0,0,255"].includes(colour)) seen.add(colour);
    }
    return { seen: [...seen].sort(), first, more: programs() - before - first };
  },
  async vertexAndShadow() {
    const plain = new THREE.MeshStandardMaterial({ color: 0xcc4444 });
    const moved = new THREE.MeshStandardMaterial({ color: 0xcc4444 });
    const unbuilt = [hookedPositionWrite(plain), hookedPositionWrite(moved)];
    addMaterialHook(moved, {
      key: "lift",
      uniforms: { lift: { value: new THREE.Vector3(0.4, 0.3, 0) } },
      nodes: (u) => ({ position: (p) => p.add(u.lift) }),
    });
    const waiting = hookedPositionWrite(moved);
    const reference = new THREE.Mesh(box().translate(0.4, 0.3, 0), plain);
    const same = differ(
      await shot(stage(reference)),
      await shot(stage(new THREE.Mesh(box(), moved))),
    );
    return { unbuilt, waiting, built: hookedPositionWrite(moved), same };
  },
  async instances() {
    const lift = (placed: boolean) => {
      const material = new THREE.MeshStandardMaterial({ color: 0x4488cc });
      const move = (p: any) => p.add(vec3(0, float(instanceIndex).mul(0.3), 0));
      addMaterialHook(material, {
        key: `lift ${placed}`,
        nodes: () => (placed ? { positionPlaced: move } : { position: move }),
      });
      const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.4, 0.4, 0.4), material, 3);
      for (let i = 0; i < 3; i++)
        mesh.setMatrixAt(
          i,
          new THREE.Matrix4().makeRotationZ(Math.PI / 2).setPosition(i * 0.7 - 0.7, 0, 0),
        );
      return mesh;
    };
    const reference = (dx: number, dy: number) => {
      const mesh = new THREE.InstancedMesh(
        new THREE.BoxGeometry(0.4, 0.4, 0.4),
        new THREE.MeshStandardMaterial({ color: 0x4488cc }),
        3,
      );
      for (let i = 0; i < 3; i++)
        mesh.setMatrixAt(
          i,
          new THREE.Matrix4()
            .makeRotationZ(Math.PI / 2)
            .setPosition(i * 0.7 - 0.7 + dx * i * 0.3, dy * i * 0.3, 0),
        );
      return mesh;
    };
    return {
      beforeInstance: differ(await shot(stage(lift(false))), await shot(stage(reference(-1, 0)))),
      afterInstance: differ(await shot(stage(lift(true))), await shot(stage(reference(0, 1)))),
    };
  },
  async maskAndAlphaShadows() {
    const plate = () => new THREE.PlaneGeometry(1.4, 1.4).rotateX(-Math.PI / 2);
    const half = new THREE.PlaneGeometry(0.7, 1.4).rotateX(-Math.PI / 2).translate(0.35, 0, 0);
    const make = () => new THREE.MeshStandardMaterial({ side: THREE.DoubleSide });
    const reference = await shot(stage(new THREE.Mesh(half, make())));
    const masked = make();
    addMaterialHook(masked, {
      key: "right half",
      nodes: () => ({ mask: () => uv().x.greaterThan(0.5) }),
    });
    const faded = make();
    faded.alphaTest = 0.5;
    addMaterialHook(faded, {
      key: "right half alpha",
      nodes: () => ({
        color: (c) => vec4(c.rgb, uv().x.greaterThan(0.5).select(1, 0)),
      }),
    });
    return {
      mask: differ(reference, await shot(stage(new THREE.Mesh(plate(), masked)))),
      alpha: differ(reference, await shot(stage(new THREE.Mesh(plate(), faded)))),
    };
  },
  async stages() {
    const middle = async (stages: MaterialStages, make: () => THREE.Material = rich) => {
      const material = make();
      addMaterialHook(material, { key: Object.keys(stages).join(), nodes: () => stages });
      return at(await shot(stage(new THREE.Mesh(box(), material))), 64, 74);
    };
    const black = () => new THREE.MeshStandardMaterial({ color: 0x000000 });
    return {
      emissive: await middle({ emissive: () => vec3(0, 0.5, 0) }, black),
      output: await middle({ output: (c) => vec4(mix(c.rgb, vec3(1, 0, 0), 1), c.a) }),
      noLight: await middle({
        direct: () => {},
        indirect: () => {},
        emissive: () => vec3(0),
      }),
      onlyRed: await middle({
        direct: (light, next) => next({ lightColor: light.lightColor.mul(vec3(1, 0, 0)) }),
        indirect: () => {},
        emissive: () => vec3(0),
      }),
      lights: await middle({
        lights: ({ directDiffuse, directSpecular, indirectDiffuse, indirectSpecular }) => {
          for (const part of [directSpecular, indirectDiffuse, indirectSpecular])
            part.assign(vec3(0));
          directDiffuse.assign(vec3(0, 0, 0.5));
        },
        emissive: () => vec3(0),
      }),
      world: await middle({
        output: (c) => vec4(positionWorld.mul(0).add(vec3(0.5)), c.a.mul(materialOpacity)),
      }),
      uvShift: differ(
        await shot(
          stage(
            new THREE.Mesh(
              box(),
              (() => {
                const m = rich();
                addMaterialHook(m, {
                  key: "shift",
                  nodes: () => ({ uv: (at) => at.add(vec2(1, 1)) }),
                });
                return m;
              })(),
            ),
          ),
        ),
        await shot(stage(new THREE.Mesh(box(), rich()))),
      ),
    };
  },
  async textureUniform() {
    const solid = (r: number, g: number, b: number) => {
      const t = new THREE.DataTexture(new Uint8Array([r, g, b, 255]), 1, 1);
      t.needsUpdate = true;
      return t;
    };
    const make = (t: THREE.Texture) => {
      const material = new THREE.MeshBasicMaterial();
      addMaterialHook(material, {
        key: "ink",
        uniforms: { ink: { value: t }, list: { value: [0, 1] } },
        nodes: (u) => ({
          color: (c) => vec4(u.ink.sample(uv()).rgb.mul(u.list.element(1)), c.a),
        }),
      });
      return material;
    };
    const a = make(solid(255, 0, 0));
    const b = make(solid(0, 255, 0));
    const meshA = new THREE.Mesh(box(), a);
    const scene = stage(meshA);
    const meshB = new THREE.Mesh(box(), b);
    meshB.position.set(0, 0.6, -2);
    scene.add(meshB);
    const first = at(await shot(scene), 64, 64);
    meshA.visible = false;
    const second = at(await shot(scene), 64, 45);
    meshA.visible = true;
    (getMaterialHookUniforms(a).ink as { value: THREE.Texture }).value = solid(0, 0, 255);
    const third = at(await shot(scene), 64, 64);
    return { first, second, third };
  },
};
Object.assign(globalThis, tests);
