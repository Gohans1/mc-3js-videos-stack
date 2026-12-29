import { createCanvasTexture } from "film-stage/canvas";
import { addMaterialHook } from "film-stage/material-hooks";
import { wall } from "film-stage/set-kit";
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

import { asset } from "../assets";
import { box, crop, type Dice, dice, flock, fuse, mesh, place, pose, prop, rod, sign, slab } from "../kit";
import { DOOR, HALL, KITCHEN, STREET } from "../layout";
import type { Materials } from "../materials";
import { BRAND } from "./entrance";
import { DOOR_BAY, FRONT_WINDOWS, SIDE_WINDOWS, WINDOW } from "./shell";
import { say } from "../words";

const FACE = { front: 13.14, side: 14.14 };
const SKIN = 0.2;
const GROUND_FLOOR = 4.9;
const STOREY = 3.5;
const STOREYS = 4;

export const WINDOW_LOOKS = ["blind", "curtains", "dark", "shade", "lamp", "half blind"] as const;
export function streetSign(m: Materials, names: [string, string]) {
  const g = new THREE.Group();
  rod([0, 0, 0], [0, 3.15, 0], 0.03, m.roofUnit, g, 16);
  mesh(new THREE.CylinderGeometry(0.042, 0.1, 0.09, 24).translate(0, 0.045, 0), m.roofUnit, [0, 0, 0], g);
  names.forEach((name, i) => {
    const w = 0.2 + say(name).length * 0.085;
    const print = createCanvasTexture(w, 0.23, (ctx, W, H) => {
      ctx.fillStyle = "#0b5136";
      ctx.fillRect(0, 0, W, H);
      ctx.strokeStyle = ctx.fillStyle = "#eef2ec";
      ctx.lineWidth = H * 0.035;
      ctx.strokeRect(H * 0.06, H * 0.06, W - H * 0.12, H - H * 0.12);
      ctx.font = `700 ${H * 0.58}px "Arial Narrow", Arial, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(say(name), W / 2, H * 0.53, W * 0.84);
    });
    const blade = new THREE.Group();
    const lead = new THREE.Vector3(Math.sin((i * Math.PI) / 2), 0, Math.cos((i * Math.PI) / 2)).multiplyScalar(0.045);
    slab(w, 0.23, 0.006, m.roofUnit, [0, 0, 0], blade, 0.002);
    const face = new THREE.MeshStandardMaterial({ map: print, roughness: 0.45 });
    for (const s of [0, Math.PI]) mesh(new THREE.PlaneGeometry(w, 0.23).translate(0, 0.115, 0.0035).rotateY(s), face, [0, 0, 0], blade);
    blade.position.set(lead.x, 2.62 + i * 0.26, lead.z);
    for (const y of [0.05, 0.16]) slab(0.075, 0.02, 0.05, m.roofUnit, [0, y, -0.03], blade, 0.004);
    blade.rotation.y = (i * Math.PI) / 2;
    g.add(blade);
  });
  return fuse(g, "Street sign");
}

export function flatWindow(look: (typeof WINDOW_LOOKS)[number]) {
  const lamp = look === "lamp";
  const map = createCanvasTexture(
    1.5,
    1.95,
    (ctx, w, h) => {
      const room = ctx.createLinearGradient(0, 0, 0, h);
      room.addColorStop(0, lamp ? "#9a7950" : "#4a4e53");
      room.addColorStop(1, lamp ? "#4a3828" : "#2f3237");
      ctx.fillStyle = room;
      ctx.fillRect(0, 0, w, h);
      if (lamp) {
        const glow = ctx.createRadialGradient(w * 0.68, h * 0.5, 0, w * 0.68, h * 0.5, w * 0.6);
        glow.addColorStop(0, "#ffd79a");
        glow.addColorStop(0.2, "#d79c5a");
        glow.addColorStop(1, "rgba(90,60,36,0)");
        ctx.fillStyle = glow;
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = "#2a2019";
        ctx.fillRect(w * 0.14, h * 0.28, w * 0.26, h * 0.22);
        ctx.fillRect(w * 0.5, h * 0.72, w * 0.5, h * 0.28);
      }
      const slats = (to: number) => {
        for (let y = 0; y < to; y += h * 0.026) {
          ctx.fillStyle = "#c9c4b8";
          ctx.fillRect(0, y, w, h * 0.019);
          ctx.fillStyle = "#7d796f";
          ctx.fillRect(0, y + h * 0.019, w, h * 0.004);
        }
      };
      if (look === "blind") slats(h);
      if (look === "half blind") slats(h * 0.45);
      if (look === "shade") {
        ctx.fillStyle = "#b9b09c";
        ctx.fillRect(0, 0, w, h * 0.38);
        ctx.fillStyle = "#8d8572";
        ctx.fillRect(0, h * 0.37, w, h * 0.015);
      }
      if (look === "curtains" || lamp)
        for (const side of [0, 1]) {
          const width = w * (lamp ? 0.14 : 0.3);
          for (let i = 0; i < width; i++) {
            const fold = 0.62 + 0.38 * Math.sin((i / width) * 26 + side);
            ctx.fillStyle = `rgb(${205 * fold}, ${198 * fold}, ${184 * fold})`;
            ctx.fillRect(side ? w - i : i, 0, 1.5, h);
          }
        }
    },
    { pxPerM: 190 },
  );
  const m = new THREE.MeshStandardMaterial({ map, color: "#c9ccd0", roughness: 0.05 });
  if (lamp) Object.assign(m, { emissive: new THREE.Color("#ffffff"), emissiveMap: map, emissiveIntensity: 0.5 });
  m.name = `flat window ${look}`;
  return m;
}

export function roofUnit(m: Materials, w: number) {
  const g = new THREE.Group();
  const [h, d] = [w * 0.5, w * 0.55];
  for (const x of [-0.4, 0.4]) slab(0.12, 0.2, d, m.black, [x * w, 0, 0], g, 0.01);
  slab(w, h, d, m.roofUnit, [0, 0.2, 0], g, 0.03);
  for (const s of [-1, 1]) for (let i = 0; i < 9; i++) slab(w * 0.42, 0.018, 0.03, m.black, [-w * 0.24, 0.32 + (i * h * 0.75) / 9, (s * d) / 2], g, 0.004);
  for (const x of [-0.24, 0.24]) {
    mesh(new THREE.CylinderGeometry(w * 0.19, w * 0.2, 0.14, 32, 1, true), m.roofUnit, [x * w, 0.27 + h, 0], g);
    mesh(new THREE.CylinderGeometry(w * 0.185, w * 0.185, 0.02, 32), m.black, [x * w, 0.26 + h, 0], g);
    for (let i = 0; i < 4; i++) rod([x * w - w * 0.185 * Math.cos((i * Math.PI) / 4), 0.33 + h, -w * 0.185 * Math.sin((i * Math.PI) / 4)], [x * w + w * 0.185 * Math.cos((i * Math.PI) / 4), 0.33 + h, w * 0.185 * Math.sin((i * Math.PI) / 4)], 0.01, m.black, g, 6);
  }
  return g;
}

export function waterTank(m: Materials) {
  const g = new THREE.Group();
  for (const x of [-0.95, 0.95]) for (const z of [-0.95, 0.95]) rod([x, 0, z], [x * 0.9, 2.6, z * 0.9], 0.07, m.black, g, 8);
  for (const y of [0.9, 1.9]) for (const s of [-1, 1]) {
    rod([-0.93, y, s * 0.93], [0.93, y, s * 0.93], 0.035, m.black, g, 6);
    rod([s * 0.93, y, -0.93], [s * 0.93, y, 0.93], 0.035, m.black, g, 6);
  }
  slab(2.6, 0.16, 2.6, m.black, [0, 2.6, 0], g, 0.02);
  for (let i = 0; i < 40; i++) {
    const a = (i / 40) * Math.PI * 2;
    const stave = slab(0.215, 2.7, 0.05, m.oak, [0, 2.76, 0], g, 0.01);
    stave.position.x = Math.sin(a) * 1.34;
    stave.position.z = Math.cos(a) * 1.34;
    stave.rotation.y = a;
  }
  for (const y of [3.1, 3.9, 4.7, 5.2]) mesh(new THREE.TorusGeometry(1.37, 0.014, 6, 48).rotateX(Math.PI / 2), m.black, [0, y, 0], g);
  mesh(new THREE.ConeGeometry(1.5, 0.85, 40), m.blackMatte, [0, 5.88, 0], g);
  return g;
}

function flanks(b: THREE.Group, width: number, tall: number, m: Materials, looks: THREE.Material[], seed: number) {
  const roll = dice(seed);
  const reach = new Map([-1, 1].map((s) => [s, { z0: Infinity, z1: -Infinity, top: 0 }]));
  const v = new THREE.Vector3();
  b.updateMatrixWorld(true);
  b.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const p = o.geometry.getAttribute("position");
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld);
      if (v.y < tall * 0.35 || Math.abs(v.x) < width / 2 - 0.5) continue;
      const r = reach.get(Math.sign(v.x))!;
      r.z0 = Math.min(r.z0, v.z);
      r.z1 = Math.max(r.z1, v.z);
      r.top = Math.max(r.top, v.y);
    }
  });
  const out = new THREE.Group();
  for (const [s, r] of reach) {
    const deep = r.z1 - r.z0 - 0.9;
    if (!(deep > 3)) continue;
    const side = new THREE.Group();
    const mid = (r.z0 + r.z1) / 2 - 0.15;
    box(deep, r.top - 0.5, 0.12, m.brickDark, [-deep / 2, 0, -0.06], side);
    box(deep + 0.12, 0.16, 0.26, m.travertine, [-deep / 2 - 0.06, r.top - 0.5, -0.13], side);
    const bays = Math.floor(deep / 3.6);
    for (let y = 4.4; y < r.top - 2.8; y += 3.4)
      for (let i = 0; i < bays; i++) {
        if (roll() < 0.3) continue;
        const x = ((i + 0.5) / bays - 0.5) * deep;
        mesh(new THREE.PlaneGeometry(1.1, 1.7), roll.pick(looks), [x, y + 0.85, 0.075], side);
        for (const [w, h, px, py] of [[0.07, 1.7, -0.55, 0], [0.07, 1.7, 0.55, 0], [1.1, 0.07, 0, 0], [1.1, 0.07, 0, 0.82], [1.1, 0.07, 0, 1.63]] as const) box(w, h, 0.07, m.black, [x + px - w / 2, y + py, 0.05], side);
        for (const [h, py] of [[0.12, -0.12], [0.2, 1.7]] as const) box(1.4, h, 0.16, m.travertine, [x - 0.7, y + py, 0.02], side);
      }
    side.rotation.y = (s * Math.PI) / 2;
    side.position.set(s * (width / 2 + 0.02), 0, mid);
    out.add(side);
  }
  return out;
}

const NOISE =  `
float lattice(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float soft(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(lattice(i), lattice(i + vec2(1, 0)), f.x), mix(lattice(i + vec2(0, 1)), lattice(i + vec2(1, 1)), f.x), f.y);
}
float cloudy(vec2 p) { return 0.55 * soft(p) + 0.3 * soft(p * 2.3 + 7.1) + 0.15 * soft(p * 5.1 + 3.7); }`;

export function weathered(material: THREE.Material) {
  addMaterialHook(material, {
    id: "weathered",
    key: "weathered",
    onBeforeCompile: (shader) => {
      shader.vertexShader = shader.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vWallAt;").replace("#include <project_vertex>", "#include <project_vertex>\nvWallAt = (modelMatrix * vec4(transformed, 1.0)).xyz;");
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", `#include <common>\nvarying vec3 vWallAt;\n${NOISE}`)
        .replace("#include <map_fragment>", "#include <map_fragment>\n{ vec2 at = vec2(vWallAt.x + vWallAt.z, vWallAt.y); diffuseColor.rgb *= 0.91 + 0.18 * (0.6 * cloudy(at * vec2(0.22, 0.3)) + 0.4 * cloudy(at * vec2(1.1, 0.5) + 31.0)); }");
    },
  });
}

export function roadPaint(name: string, color: string, asphalt: THREE.MeshStandardMaterial, stones: THREE.Texture) {
  const material = new THREE.MeshStandardMaterial({ name, color, roughness: 0.82, normalMap: asphalt.normalMap, normalScale: new THREE.Vector2(0.7, 0.7), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  addMaterialHook(material, {
    id: "road-paint",
    key: "road-paint",
    uniforms: { uStones: { value: stones } },
    onBeforeCompile: (shader) => {
      shader.vertexShader = shader.vertexShader.replace("#include <common>", "#include <common>\nattribute vec4 stripe;\nvarying vec4 vStripe;\nvarying vec2 vRoad;").replace("#include <project_vertex>", "#include <project_vertex>\nvStripe = stripe;\nvRoad = (modelMatrix * vec4(transformed, 1.0)).xz;");
      shader.fragmentShader = shader.fragmentShader.replace("#include <common>", `#include <common>\nuniform sampler2D uStones;\nvarying vec4 vStripe;\nvarying vec2 vRoad;\n${NOISE}`).replace(
        "#include <map_fragment>",
        `#include <map_fragment>
        {
          vec2 inside = vStripe.zw - abs(vStripe.xy);
          float edge = min(inside.x, inside.y) - 0.004 * soft(vRoad * 40.0) - 0.003 * soft(vRoad * 160.0);
          // Tyres take the paint off the highest stones first, and more of it where the traffic runs.
          float high = texture2D(uStones, vRoad * 0.25).r;
          float traffic = smoothstep(0.5, 0.8, cloudy(vRoad * 0.75));
          float bare = smoothstep(0.0, 0.1, high - mix(0.6, 0.44, traffic));
          diffuseColor.a *= smoothstep(0.0, 0.004, edge) * (1.0 - 0.85 * bare);
          diffuseColor.rgb *= 0.84 + 0.24 * cloudy(vRoad * 0.9 + 12.0);
        }`,
      );
    },
  });
  const parts: THREE.BufferGeometry[] = [];
  return {
    add(x: number, z: number, w: number, d: number, y: number) {
      const g = new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2);
      const p = g.getAttribute("position");
      const stripe = new Float32Array(p.count * 4);
      const uv = g.getAttribute("uv");
      for (let i = 0; i < p.count; i++) {
        stripe.set([p.getX(i), p.getZ(i), w / 2, d / 2], i * 4);
        uv.setXY(i, p.getX(i) + x, p.getZ(i) + z);
      }
      parts.push(g.setAttribute("stripe", new THREE.BufferAttribute(stripe, 4)).translate(x, y, z));
    },
    mesh() {
      const all = mesh(mergeGeometries(parts), material);
      all.name = name;
      all.castShadow = false;
      return all;
    },
  };
}

export function underCar(length: number) {
  const [w, l] = [2.5, length + 0.7];
  const map = createCanvasTexture(w, l, (ctx, W, H) => {
    ctx.clearRect(0, 0, W, H);
    ctx.filter = `blur(${W * 0.07}px)`;
    ctx.fillStyle = "#000000";
    ctx.fillRect(W * 0.17, W * 0.2, W * 0.66, H - W * 0.4);
    ctx.filter = "none";
  }, { pxPerM: 60 });
  const shade = new THREE.MeshBasicMaterial({ name: "shade under a car", map, transparent: true, opacity: 0.82, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
  const g = mesh(new THREE.PlaneGeometry(w, l).rotateX(-Math.PI / 2), shade, [0, 0.008, 0]);
  g.castShadow = g.receiveShadow = false;
  return g;
}

export function streetTree(tree: THREE.Group, lift: number) {
  tree.updateMatrixWorld(true);
  const home = tree.matrixWorld.clone().invert();
  const into = new THREE.Matrix4();
  const v = new THREE.Vector3();
  const foot = new THREE.Vector3();
  let seen = 0;
  tree.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    o.geometry = o.geometry.clone();
    const packed = o.geometry.getAttribute("position");
    const p = new THREE.Float32BufferAttribute(packed.count * 3, 3);
    const back = into.multiplyMatrices(home, o.matrixWorld).clone().invert();
    const leafy = /leaves/i.test((o.material as THREE.Material).name);
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(packed, i).applyMatrix4(into);
      if (v.y < 0.8 && !leafy) {
        foot.add(v);
        seen++;
      }
      v.y += leafy ? lift : lift * THREE.MathUtils.smoothstep(v.y, 0, 1.2);
      v.applyMatrix4(back);
      p.setXYZ(i, v.x, v.y, v.z);
    }
    o.geometry.setAttribute("position", p);
  });
  foot.divideScalar(seen);
  for (const o of tree.children) o.position.sub(v.set(foot.x, 0, foot.z));
  tree.updateMatrixWorld(true);
  return crop(tree, (at) => at.y > 2.5, /leaves/i);
}

export function painted(car: THREE.Object3D, part: RegExp, was: string, colour: string) {
  const [from, to] = [new THREE.Color(was), new THREE.Color(colour)];
  const lacquer = new THREE.MeshPhysicalMaterial({ color: new THREE.Color(to.r / from.r, to.g / from.g, to.b / from.b), metalness: 0.15, roughness: 0.42, clearcoat: 1, clearcoatRoughness: 0.05 });
  lacquer.name = `car paint ${colour}`;
  const copy = car.clone(true);
  copy.traverse((o) => {
    if (!(o instanceof THREE.Mesh) || !part.test((o.material as THREE.Material).name)) return;
    lacquer.map = (o.material as THREE.MeshStandardMaterial).map;
    o.material = lacquer;
  });
  return copy;
}
function unrigged(model: THREE.Object3D) {
  model.updateMatrixWorld(true);
  const home = model.matrixWorld.clone().invert();
  const rigged: THREE.SkinnedMesh[] = [];
  model.traverse((o) => o instanceof THREE.SkinnedMesh && rigged.push(o));
  for (const o of rigged) {
    const g = o.geometry.clone();
    const p = new Float32Array(g.getAttribute("position").count * 3);
    const into = new THREE.Matrix4().multiplyMatrices(home, o.matrixWorld);
    const v = new THREE.Vector3();
    for (let i = 0; i < p.length / 3; i++) o.getVertexPosition(i, v).applyMatrix4(into).toArray(p, i * 3);
    g.setAttribute("position", new THREE.BufferAttribute(p, 3));
    g.computeVertexNormals();
    model.add(mesh(g, o.material as THREE.Material));
    o.removeFromParent();
  }
  return model;
}

export function cityBus(model: THREE.Group) {
  unrigged(model);
  model.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const from = o.material as THREE.MeshStandardMaterial;
    if (/IntDoors/.test(from.name)) o.material = new THREE.MeshStandardMaterial({ name: "bus doors", color: "#1c1e20", roughness: 0.4 });
    if (/^RoAZ_5236$/.test(from.name)) o.material = new THREE.MeshPhysicalMaterial({ name: "bus body", map: from.map, color: "#ffffff", metalness: 0, roughness: 0.4, clearcoat: 0.8, clearcoatRoughness: 0.08 });
  });
  const out = new THREE.Group();
  out.add(model);
  const box = new THREE.Box3().setFromObject(model, true);
  const [size, mid] = [box.getSize(new THREE.Vector3()), box.getCenter(new THREE.Vector3())];
  const k = 11.9 / size.z;
  model.scale.multiplyScalar(k);
  model.position.add(new THREE.Vector3(-mid.x * k, -box.min.y * k, -mid.z * k));
  return fuse(out, "bus");
}

export function flatWindowUnit(m: Materials, part: THREE.Object3D, glass: THREE.Material, roll: Dice, cx: number, y: number) {
  mesh(new THREE.PlaneGeometry(1.5, 1.95), glass, [cx, y + 0.975, 0.075], part).rotation.set(roll.span(-0.014, 0.014), roll.span(-0.014, 0.014), 0);
  for (const u of [-0.72, 0, 0.72]) slab(0.06, 1.95, 0.06, m.black, [cx + u, y, 0.09], part, 0.004);
  for (const v of [0, 0.95, 1.89]) slab(1.5, 0.06, 0.06, m.black, [cx, y + v, 0.09], part, 0.004);
  slab(1.8, 0.14, 0.34, m.travertine, [cx, y - 0.14, SKIN / 2 + 0.06], part, 0.01);
  slab(1.8, 0.24, 0.26, m.travertine, [cx, y + 1.95, SKIN / 2 + 0.03], part, 0.01);
}

export function stairHouse(m: Materials, into: THREE.Object3D, [x, y, z]: [number, number, number]) {
  slab(3.2, 2.7, 2.6, m.brickDark, [x, y, z], into, 0.01);
  slab(3.5, 0.14, 2.9, m.concrete, [x, y + 2.7, z], into, 0.01);
  slab(0.95, 2.05, 0.05, m.black, [x, y, z + 1.32], into, 0.005);
}

export function doorCanopy(m: Materials, into: THREE.Object3D) {
  const signY = 3.72;
  const doorX = (DOOR.x0 + DOOR.x1) / 2;
  slab(4.6, 0.2, 1.9, m.black, [doorX, 3.42, FACE.front + SKIN + 0.95], into, 0.02);
  slab(4.44, 0.03, 1.8, m.oak, [doorX, 3.395, FACE.front + SKIN + 0.95], into, 0.004);
  for (const x of [-1.5, -0.5, 0.5, 1.5]) mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.02, 24), m.bulb, [doorX + x, 3.39, FACE.front + SKIN + 0.95], into).castShadow = false;
  for (const x of [-2.1, 2.1]) rod([doorX + x, 3.6, FACE.front + SKIN + 1.8], [doorX + x, 4.7, FACE.front + SKIN + 0.05], 0.016, m.black, into);
  const name = sign(4.5, 0.5, { clear: true, glow: 0.9, pxPerM: 420, lines: [{ text: BRAND, size: 0.78, y: 0.55, ink: "#ffe2ac", weight: "700" }] });
  name.position.set(doorX, signY + 0.18, FACE.front + SKIN + 1.88);
  slab(4.6, 0.56, 0.06, m.black, [doorX, 3.62, FACE.front + SKIN + 1.84], into, 0.01);
  return name;
}

export function buffetBand(m: Materials, into: THREE.Object3D) {
  const band = sign(9.6, 0.62, { clear: true, glow: 0.8, pxPerM: 200, lines: [{ text: "ALL YOU CAN EAT BUFFET", size: 0.8, y: 0.55, ink: "#ffe2ac", weight: "700" }] });
  slab(11, 0.78, 0.08, m.black, [-5.0, 3.6, FACE.front + SKIN + 0.03], into, 0.01);
  band.position.set(-5.0, 4.0, FACE.front + SKIN + 0.085);
  return band;
}

export function cornerSign(m: Materials, into: THREE.Object3D) {
  const corner = sign(8.5, 0.62, { clear: true, glow: 0.8, pxPerM: 220, lines: [{ text: BRAND, size: 0.82, y: 0.55, ink: "#ffe2ac", weight: "700" }] });
  slab(0.08, 0.78, 10, m.black, [FACE.side + SKIN + 0.03, 3.6, 4], into, 0.01);
  corner.position.set(FACE.side + SKIN + 0.085, 4.0, 4);
  corner.rotation.y = Math.PI / 2;
  return corner;
}

export const WINDOW_DECALS = [[-11.95, "$15 DINNER"], [-4.95, "FRESH MEAT DAILY"], [9.9, "OPEN 11 — 10"]] as const;

export function windowDecal(text: string) {
  return sign(1.9, 0.24, { clear: true, pxPerM: 700, lines: [{ text, size: 0.72, y: 0.55, ink: "#fff4dc", weight: "600", font: "Arial" }] });
}

export function facade(m: Materials, looks: THREE.Material[]) {
  const g = new THREE.Group();
  g.name = "Facade";
  const still = new THREE.Group();
  const x0 = HALL.x0 - 0.34;
  const [w, d] = [FACE.side + SKIN - x0, FACE.front + SKIN - KITCHEN.z0 + 0.2];
  const top = GROUND_FLOOR + STOREYS * STOREY;
  const roll = dice(31);
  const glazing = (d: Dice) => looks[d() < 0.12 ? 2 : Math.floor(d() * looks.length)]!;
  const skin = (length: number, openings: [number, number][], door?: [number, number]) => {
    const part = new THREE.Group();
    const holes = openings.map(([a, b]) => ({ u0: a, u1: b, v0: WINDOW.sill, v1: WINDOW.top }));
    if (door) holes.push({ u0: door[0], u1: door[1], v0: 0, v1: WINDOW.top });
    part.add(wall(length, GROUND_FLOOR, SKIN, m.brickDark, holes));
    const bay = length / Math.round(length / 3.3);
    const upper: typeof holes = [];
    for (let s = 0; s < STOREYS; s++)
      for (let i = 0; i < Math.round(length / bay); i++) {
        const u = (i + 0.5) * bay;
        const v = s * STOREY + 0.85;
        upper.push({ u0: u - 0.75, u1: u + 0.75, v0: v, v1: v + 1.95 });
      }
    const high = wall(length, top - GROUND_FLOOR, SKIN, m.brickDark, upper);
    high.position.y = GROUND_FLOOR;
    part.add(high);
    for (const o of upper) {
      const cx = (o.u0 + o.u1) / 2;
      const y = GROUND_FLOOR + o.v0;
      flatWindowUnit(m, part, glazing(roll), roll, cx, y);
    }
    slab(length, 0.36, 0.34, m.travertine, [length / 2, GROUND_FLOOR - 0.3, SKIN / 2 + 0.05], part, 0.02);
    slab(length + 0.5, 0.55, 0.75, m.travertine, [length / 2, top - 0.2, SKIN / 2 + 0.2], part, 0.04);
    slab(length + 0.3, 0.18, 0.5, m.travertine, [length / 2, top - 0.42, SKIN / 2 + 0.1], part, 0.03);
    for (const [a, b] of door ? [[0, door[0]], [door[1], length]] : [[0, length]]) slab(b! - a!, 0.36, 0.06, m.granite, [(a! + b!) / 2, 0, SKIN + 0.01], part, 0.01);
    return part;
  };
  const front = skin(w, FRONT_WINDOWS.map(([a, b]) => [a - x0, b - x0] as [number, number]), [DOOR_BAY[0] - x0, DOOR_BAY[1] - x0]);
  front.position.set(x0, 0, FACE.front);
  const side = skin(d, SIDE_WINDOWS.map(([a, b]) => [FACE.front + SKIN - b, FACE.front + SKIN - a] as [number, number]));
  side.rotation.y = Math.PI / 2;
  side.position.set(FACE.side, 0, FACE.front + SKIN);
  still.add(front, side);
  box(0.2, top, d, m.brickDark, [x0 - 0.1, 0, KITCHEN.z0 - 0.2], still);
  box(w, top, 0.2, m.brickDark, [x0, 0, KITCHEN.z0 - 0.35], still);
  const inner = SKIN + 0.06;
  box(w - inner, 0.2, d - inner, m.concrete, [x0, HALL.h + 0.12, KITCHEN.z0 - 0.2], still);
  box(w - inner, 0.2, d - inner, m.roofFelt, [x0, top, KITCHEN.z0 - 0.2], still);
  for (let x = x0 + 1; x < x0 + w - inner; x += 1) box(0.045, 0.035, d - inner, m.roofFelt, [x, top + 0.2, KITCHEN.z0 - 0.2], still).castShadow = false;
  for (const [x, z, size, yaw] of [[-8, 2, 2.6, 0], [1, -5, 3.2, Math.PI / 2], [8.5, 5, 2.2, 0.0]] as const) place(roofUnit(m, size), still, [x, top + 0.2, z], yaw);
  place(waterTank(m), still, [-9.5, top + 0.2, -8.5]);
  stairHouse(m, still, [8.4, top + 0.2, -7]);

  const name = doorCanopy(m, still);
  const band = buffetBand(m, still);
  const corner = cornerSign(m, still);
  for (const [x, text] of WINDOW_DECALS) {
    const decal = windowDecal(text);
    decal.position.set(x, 2.35, FACE.front + 0.2);
    g.add(decal);
  }
  g.add(name, band, corner, fuse(still, "Facade"));
  return g;
}

const P = "models/city/city-props.glb";
const T = "models/city/traffic-light.glb";
const TREES = "models/plants/trees.glb";
const bit = (url: string, name: string, tall: number) => () => prop(url, { keep: (n) => n === name, tall });

export const STREET_PROPS = {
  busStop: bit(P, "bus_stop", 2.75),
  bench: bit(P, "bench", 0.95),
  bin: bit(T, "metal_street_props_low_poly001", 0.95),
  hydrant: bit(T, "metal_street_props_low_poly002", 0.78),
  signal: bit(T, "metal_street_props_low_poly", 6.4),
  lamp: bit(T, "metal_street_props_low_poly012", 5.2),
  treeBig: () => prop(TREES, { keep: (n) => n.startsWith("Tree_EZTree0Large"), tall: 8 }),
  treeMid: () => prop(TREES, { keep: (n) => n.startsWith("Tree_EZTree0Medium010"), tall: 6.2 }),
  manhole: bit(P, "manhole_cover3", 0.012),
};

export const TOWERS = {
  skyscraper: () => prop("models/city/skyscraper.glb", { tall: 190 }),
  office: () => prop("models/city/office.glb", { tall: 150 }),
};

const KITS = { b: "models/city/brownstones.glb", d: "models/city/downtown.glb", c: "models/city/midcity.glb" } as const;
export const BUILDINGS = {
  b: ["Brownstone_FlatFacade_2", "Brownstone_FlatFacade_3", "Brownstone_FlatFacade_5", "Brownstone_FlatFacade_6", "Brownstone_FlatFacade_7_B", "Brownstone_FlatFacade_8", "Brownstone_FlatFacade_9_C", "Brownstone_FlatFacade_12", "Brownstone_Lowrise_1_B", "Brownstone_Commercial_1_C", "Brownstone_Harlem_1_B"],
  d: ["Downtown_ClassicOffice_1", "Downtown_Flatiron_1", "Downtown_ModernOffice_4", "Downtown_ModernOffice_5", "Downtown_ModernOffice_5_B", "Downtown_ModernOffice_1", "Downtown_ModernOffice_1_B", "Downtown_Residential_2", "Downtown_Residential_3", "Downtown_ArtDeco_1", "Downtown_BrownstoneOffice_1"],
  c: ["MidCity_Commercial_4", "MidCity_Commercial_8", "MidCity_Commercial_14"],
};
type Building = { model: THREE.Group; w: number; d: number; h: number };

export async function building(m: Materials, looks: THREE.Material[], kit: keyof typeof KITS, i: number): Promise<Building> {
  const name = BUILDINGS[kit][i]!;
  const model = fuse(await prop(KITS[kit], { keep: (n) => n === name }), name);
  const [w, h, d] = model.userData.size as [number, number, number];
  if (kit !== "d") fuse(model.add(flanks(model, w, h, m, looks, i + 60)), name);
  return { model, w, d, h };
}

export function treePit(m: Materials) {
  const pit = new THREE.Group();
  slab(1.3, 0.012, 1.3, m.black, [0, 0, 0], pit, 0.003);
  slab(1.18, 0.016, 1.18, m.rubber, [0, 0, 0], pit, 0.003);
  return pit;
}

type Car = { body: THREE.Object3D; length: number };

const C = "models/cars/";
const car = async (file: string, length: number, turn = 0): Promise<Car> => ({ body: fuse(await prop(`${C}${file}.glb`, { long: length, turn: [0, turn, 0] }), file), length });
export const BARE_CARS = {
  sedan: () => car("sedan", 4.9),
  suv: () => car("suv", 4.7),
  taxi: () => car("taxi", 4.9, -Math.PI / 2),
  bus: async (): Promise<Car> => ({ body: cityBus(await prop(`${C}bus-city.glb`, { drop: (n) => /Shadow/.test(n), parts: true })), length: 11.9 }),
};
const repaint = (c: Car, part: RegExp, was: string, colour: string): Car => ({ body: painted(c.body, part, was, colour), length: c.length });
const SEDAN_PAINTS = { silver: "#b4b8bb", navy: "#16294a", red: "#7e1512", white: "#dcdcd7" };
const SUV_PAINTS = { green: "#1d3328", pearl: "#d6d5cf", graphite: "#4a4e52" };
export const paintedSedan = (bare: Car, colour: keyof typeof SEDAN_PAINTS) => repaint(bare, /^Car_Paint/, "#646972", SEDAN_PAINTS[colour]);
export const paintedSuv = (bare: Car, colour: keyof typeof SUV_PAINTS) => repaint(bare, /^body$/, "#978f84", SUV_PAINTS[colour]);

export async function buildStreet(m: Materials) {
  const group = new THREE.Group();
  group.name = "City";
  const still = new THREE.Group();
  const { front: F, side: S, curb } = STREET;
  const FAR = 420;

  const flat = (x0: number, z0: number, x1: number, z1: number, y: number, mat: THREE.Material, h = 0.3) => {
    const b = box(x1 - x0, h, z1 - z0, mat, [x0, y - h, z0], still);
    b.castShadow = false;
    return b;
  };
  flat(-FAR, -FAR, FAR, FAR, -curb, m.asphalt, 0.5);
  const avenueX = [S.road0, S.road1] as const;
  const streetZ = [F.road0, F.road1] as const;
  const BLOCK = { w: 92, d: 64 };
  const PITCH = { x: BLOCK.w + (avenueX[1] - avenueX[0]), z: BLOCK.d + (streetZ[1] - streetZ[0]) };
  const blockAt = (i: number, j: number) => ({ x1: avenueX[0] + i * PITCH.x, x0: avenueX[0] + i * PITCH.x - BLOCK.w, z1: streetZ[0] + j * PITCH.z, z0: streetZ[0] + j * PITCH.z - BLOCK.d });
  const grid: [number, number][] = [];
  for (let i = -3; i <= 3; i++) for (let j = -4; j <= 4; j++) grid.push([i, j]);
  for (const [i, j] of grid) {
    const b = blockAt(i, j);
    if (i === 0 && j === 0) {
      flat(b.x0, FACE.front + SKIN, b.x1, b.z1, 0, m.paving);
      flat(FACE.side + SKIN, b.z0, b.x1, FACE.front + SKIN, 0, m.paving);
      flat(b.x0, b.z0, HALL.x0 - 0.44, FACE.front + SKIN, 0, m.paving);
      flat(HALL.x0 - 0.44, b.z0, FACE.side + SKIN, KITCHEN.z0 - 0.35, 0, m.paving);
    } else flat(b.x0, b.z0, b.x1, b.z1, 0, m.paving);
    const near = Math.abs(i) < 2 && Math.abs(j) < 2;
    if (near)
      for (const [x, z, w, d] of [
        [b.x0 - 0.01, b.z1 - 0.15, BLOCK.w + 0.02, 0.17],
        [b.x0 - 0.01, b.z0 - 0.02, BLOCK.w + 0.02, 0.17],
        [b.x1 - 0.15, b.z0, 0.17, BLOCK.d],
        [b.x0 - 0.02, b.z0, 0.17, BLOCK.d],
      ] as const)
        box(w, 0.16, d, m.kerb, [x, -0.15, z], still).castShadow = false;
  }

  weathered(m.brickDark);
  const stones = await new THREE.TextureLoader().loadAsync(asset("textures/asphalt_04/asphalt_04_disp_1k.jpg"));
  stones.wrapS = stones.wrapT = THREE.RepeatWrapping;
  stones.anisotropy = 8;
  const paint = roadPaint("road paint", "#cfccc1", m.asphalt, stones);
  const yellow = roadPaint("yellow road paint", "#c0912a", m.asphalt, stones);
  const stripe = (x: number, z: number, w: number, d: number, colour = paint) => colour.add(x, z, w, d, -curb + 0.006);
  const midZ = (streetZ[0] + streetZ[1]) / 2;
  const midX = (avenueX[0] + avenueX[1]) / 2;
  for (const o of [-0.1, 0.1]) {
    stripe(-34, midZ + o, 100, 0.09, yellow);
    stripe(34 + midX, midZ + o, 50, 0.09, yellow);
    stripe(midX + o, -26, 0.09, 80, yellow);
    stripe(midX + o, 62, 0.09, 60, yellow);
  }
  for (let k = 0; k < 9; k++) {
    for (const x of [avenueX[0] - 1.9, avenueX[1] + 1.9]) stripe(x, streetZ[0] + 0.75 + k * 1.19, 2.6, 0.55);
    for (const z of [streetZ[0] - 1.9, streetZ[1] + 1.9]) stripe(avenueX[0] + 0.6 + k * 1.1, z, 0.55, 2.6);
  }
  stripe(avenueX[0] - 4.0, midZ + 2.6, 0.4, 5.1);
  stripe(avenueX[1] + 4.0, midZ - 2.6, 0.4, 5.1);
  group.add(paint.mesh(), yellow.mesh());

  const looks = WINDOW_LOOKS.map(flatWindow);
  const load = (kit: keyof typeof BUILDINGS) => Promise.all(BUILDINGS[kit].map((_, i) => building(m, looks, kit, i)));
  const [low, tall, shops] = await Promise.all([load("b"), load("d"), load("c")]);
  const distant = new THREE.Group();
  distant.name = "Buildings, trees and traffic";
  group.add(distant);
  const spots = new Map<Building, THREE.Matrix4[]>();
  const stand = (b: Building, x: number, z: number, yaw: number) => spots.set(b, [...(spots.get(b) ?? []), pose([x, 0, z], [0, yaw, 0])]);
  const roll = dice(21);
  const WALK = 4.4;
  const row = (from: number, to: number, line: number, side: "south" | "north" | "east" | "west", stock: Building[], depth = 26) => {
    let u = from;
    let first: Building | undefined;
    let last: Building | undefined;
    for (let guard = 0; guard < 24; guard++) {
      const fits = stock.filter((b) => b.w <= to - u + 0.4 && b.d <= depth && b !== last);
      if (!fits.length) break;
      const b = roll.pick(fits);
      last = b;
      const c = u + b.w / 2;
      if (side === "south") stand(b, c, line - b.d / 2, 0);
      if (side === "north") stand(b, c, line + b.d / 2, Math.PI);
      if (side === "east") stand(b, line - b.d / 2, c, Math.PI / 2);
      if (side === "west") stand(b, line + b.d / 2, c, -Math.PI / 2);
      first ??= b;
      u += b.w + 0.1;
    }
    return { first, last };
  };
  for (const [i, j] of grid) {
    const b = blockAt(i, j);
    const reach = Math.hypot(i, j);
    const stock = reach < 1.6 ? [...low, shops[0]!, shops[2]!] : reach < 2.5 ? [...low, ...tall] : tall;
    const deep = reach < 1.6 ? 31 : 41;
    if (i === 0 && j === 0) {
      row(b.x0 + WALK, HALL.x0 - 0.5, FACE.front + SKIN, "south", low, 31);
      row(b.x0 + WALK, b.x1 - WALK, b.z0 + WALK, "north", low, 22);
      continue;
    }
    if (i === 0 && j === 1) {
      row(b.x0 + WALK, b.x1 - WALK, b.z0 + WALK, "north", [...low], 24);
      row(b.x0 + WALK, b.x1 - WALK, b.z1 - WALK, "south", low, 31);
      continue;
    }
    const ahead = row(b.x0 + WALK, b.x1 - WALK, b.z1 - WALK, "south", stock, deep * 0.68);
    const behind = row(b.x0 + WALK, b.x1 - WALK, b.z0 + WALK, "north", stock, deep * 0.68);
    if (reach > 1.6) continue;
    for (const [side, line, a, c] of [["west", b.x0 + WALK, ahead.first, behind.first], ["east", b.x1 - WALK, ahead.last, behind.last]] as const)
      row(b.z0 + WALK + (c?.d ?? 0) + 0.2, b.z1 - WALK - (a?.d ?? 0) - 0.2, line, side, low, 20);
  }
  for (const [b, list] of spots) {
    distant.add(flock(b.model, list, "Buildings"));
  }
  const [tower, slabTower] = await Promise.all([TOWERS.skyscraper(), TOWERS.office()]);
  place(tower, distant, [-60, 0, -190], 0.4);
  place(tower, distant, [150, 0, -230], 1.9, 0.8);
  place(slabTower, distant, [60, 0, -215], 0.2);
  place(slabTower, distant, [-150, 0, -120], 1.2, 0.85);
  place(tower, distant, [-190, 0, 170], 2.5, 0.9);
  place(slabTower, distant, [170, 0, 190], 1.6, 0.9);

  const [stop, bench, bin, hydrant, signal, lamp, big, mid, hatch] = (await Promise.all(Object.values(STREET_PROPS).map((load) => load()))) as [THREE.Group, THREE.Group, THREE.Group, THREE.Group, THREE.Group, THREE.Group, THREE.Group, THREE.Group, THREE.Group];
  const treeSpots: [THREE.Matrix4[], THREE.Matrix4[]] = [[], []];
  const pits: THREE.Matrix4[] = [];
  const plantTree = (x: number, z: number) => {
    treeSpots[roll() > 0.5 ? 0 : 1].push(pose([x, 0, z], [0, roll() * 6.28, 0], roll.span(0.75, 1.1)));
    pits.push(pose([x, 0, z]));
  };
  const lamps: THREE.Matrix4[] = [];
  for (let k = 0; k < 8; k++) {
    const x = 1.4 - k * 10.4;
    plantTree(x, streetZ[0] - 0.9);
    plantTree(x + 3, streetZ[1] + 0.9);
    plantTree(avenueX[1] + 8 + k * 10.4, streetZ[1] + 0.9);
    plantTree(avenueX[0] - 0.9, 3.5 - k * 10.4);
    plantTree(avenueX[1] + 0.9, 8 - k * 10.4);
    lamps.push(pose([x + 9.4, 0, streetZ[0] - 0.6], [0, 0, 0]), pose([x - 2, 0, streetZ[1] + 0.6], [0, Math.PI, 0]), pose([avenueX[0] - 0.6, 0, 8.5 - k * 10.4], [0, Math.PI / 2, 0]));
  }
  distant.add(flock(streetTree(big, 1.5), treeSpots[0], "Street trees"), flock(streetTree(mid, 1.8), treeSpots[1], "Street trees small"), flock(lamp, lamps, "Street lamps"));
  group.add(flock(fuse(treePit(m)), pits, "Tree pits"));
  place(signal, group, [avenueX[0] - 0.9, 0, streetZ[0] - 0.9], Math.PI);
  place(signal, group, [avenueX[1] + 0.9, 0, streetZ[1] + 0.9], 0);
  place(streetSign(m, ["W 24 St", "7 Av"]), group, [avenueX[0] - 1.7, 0, streetZ[0] - 0.7]);
  place(hydrant, group, [10.6, 0, streetZ[0] - 0.75], 0.6);
  place(bin, group, [13.2, 0, streetZ[0] - 0.9]);
  place(bench, group, [-8.6, 0, 14.2], 0);
  place(stop, group, [-24, 0, streetZ[0] - 1.6], 0);
  for (const [x, z] of [[4, 21], [23, 4], [-16, 25]] as const) place(hatch, group, [x, -curb + 0.004, z]);

  const [sedanBare, suvBare, taxi, bus] = await Promise.all([BARE_CARS.sedan(), BARE_CARS.suv(), BARE_CARS.taxi(), BARE_CARS.bus()]);
  const [silver, navy, red, white] = (["silver", "navy", "red", "white"] as const).map((c) => paintedSedan(sedanBare, c)) as [Car, Car, Car, Car];
  const [green, pearl, graphite] = (["green", "pearl", "graphite"] as const).map((c) => paintedSuv(suvBare, c)) as [Car, Car, Car];
  const road = -curb;
  const cars = new THREE.Group();
  cars.name = "Cars";
  distant.add(cars);
  for (const c of [silver, navy, red, white, green, pearl, graphite, taxi, bus]) c.body.add(underCar(c.length));
  for (const [c, x, z, yaw] of [
    [silver, -3.2, streetZ[0] + 1.15, -Math.PI / 2],
    [green, -9.4, streetZ[0] + 1.15, -Math.PI / 2],
    [taxi, -30, streetZ[0] + 1.15, -Math.PI / 2],
    [pearl, -12, streetZ[1] - 1.15, Math.PI / 2],
    [red, 4, streetZ[1] - 1.15, Math.PI / 2],
    [navy, avenueX[0] + 1.15, -2, 0],
    [graphite, avenueX[0] + 1.15, -9, 0],
    [taxi, avenueX[1] - 1.15, -6, Math.PI],
  ] as const)
    place(c.body, cars, [x, road, z], yaw);
  const traffic: { o: THREE.Object3D; from: number; span: number; speed: number; along: "x" | "z"; offset: number }[] = [];
  const drive = (c: Car, along: "x" | "z", lane: number, speed: number, offset: number) => {
    const o = place(c.body, cars, along === "x" ? [0, road, lane] : [lane, road, 0], along === "x" ? (speed > 0 ? Math.PI / 2 : -Math.PI / 2) : speed > 0 ? 0 : Math.PI);
    o.name = "Traffic";
    traffic.push({ o, from: -190, span: 380, speed, along, offset });
  };
  drive(taxi, "x", midZ + 1.7, 8.5, 150);
  drive(white, "x", midZ + 1.7, 8.5, 172);
  drive(bus, "x", midZ + 1.7, 8.5, 60);
  drive(graphite, "x", midZ - 1.7, -9, 245);
  drive(taxi, "x", midZ - 1.7, -9, 130);
  drive(navy, "x", midZ - 1.7, -9, 20);
  drive(pearl, "z", midX - 1.7, 8, 30);
  drive(taxi, "z", midX - 1.7, 8, 310);
  drive(silver, "z", midX + 1.7, -8, 60);

  group.add(facade(m, looks), fuse(still, "Streets"));
  const update = (t: number) => {
    for (const c of traffic) {
      const raw = c.offset + t * c.speed;
      const at = c.from + (((raw % c.span) + c.span) % c.span);
      c.o.position[c.along] = at;
    }
  };
  return { group, distant, cars, update };
}
