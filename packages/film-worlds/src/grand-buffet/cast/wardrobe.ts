import { addMaterialHook } from "film-stage/material-hooks";
import { castPerson, type Performer } from "real-actor/perform";
import { swapHead } from "real-actor/wardrobe";
import * as THREE from "three";
import { decompress } from "three/addons/utils/WebGLTextureUtils.js";

import { asset } from "../assets";
import { gpuUrl } from "../gpu";
import { lathe, mesh, sampler, sign, slab } from "../kit";
import { loadMaterials, type Materials } from "../materials";
import { fatten } from "./fatten";
import { roundOff } from "./subdivide";

const pictures = new Map<string, THREE.Texture["source"]>();
const person = (path: string) => castFrom(asset(path));
async function castFrom(url: string) {
  const p = await castPerson(url, { realism: { hair: false }, leanFace: false, eagerMorphs: true });
  p.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    for (const m of [o.material].flat() as THREE.Material[])
      for (const [slot, t] of Object.entries(m)) {
        if (!(t instanceof THREE.Texture)) continue;
        const id = `${url} ${m.name} ${slot}`;
        if (!pictures.has(id)) pictures.set(id, t.source);
        t.source = pictures.get(id)!;
      }
  });
  return p;
}

const still = (a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute) => {
  for (let i = 0; i < a.count; i++) if (Math.abs(a.getX(i)) + Math.abs(a.getY(i)) + Math.abs(a.getZ(i)) > 1e-5) return false;
  return true;
};
function leanFace(o: THREE.Mesh) {
  const shapes = o.geometry.morphAttributes;
  const names = Object.entries(o.morphTargetDictionary ?? {}).sort((a, b) => a[1] - b[1]);
  if (!shapes.position || !names.length) return;
  const kept = names.filter(([, i]) => !still(shapes.position![i]!));
  if (kept.length === names.length) return;
  const lean = new THREE.BufferGeometry().setIndex(o.geometry.index);
  Object.assign(lean, { attributes: o.geometry.attributes, groups: o.geometry.groups, morphTargetsRelative: o.geometry.morphTargetsRelative });
  o.geometry = lean;
  if (kept.length) for (const key of Object.keys(shapes) as (keyof typeof shapes)[]) lean.morphAttributes[key] = kept.map(([, i]) => shapes[key]![i]!);
  o.morphTargetDictionary = kept.length ? Object.fromEntries(kept.map(([name], i) => [name, i])) : undefined;
  o.morphTargetInfluences = kept.length ? kept.map(() => 0) : undefined;
}

type Rgb = [number, number, number];
type Rgba = [number, number, number, number];
type Paint = (p: THREE.Vector3, rgb: Rgb) => Rgb | Rgba | null;

const SUBTEXELS = [-0.75, -0.25, 0.25, 0.75].flatMap((x) => [-0.75, -0.25, 0.25, 0.75].map((y) => [x, y] as const));
const EDGE = 8;

const bodyOf = (person: THREE.Object3D) => {
  const found: THREE.SkinnedMesh[] = [];
  person.traverse((o) => o instanceof THREE.SkinnedMesh && (o.material as THREE.Material).name.endsWith("_body") && found.push(o));
  return found;
};

function openPicture(o: THREE.Mesh, sharper = 1) {
  const from = o.material as THREE.MeshStandardMaterial;
  const image = from.map!.image as HTMLImageElement;
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [image.width * sharper, image.height * sharper];
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
  if (!data.data.some((v, i) => i % 4 < 3 && v > 24)) console.warn(`WARN ${from.name}: its picture (${image.constructor.name} ${image.width}) came back black, the clothes will too`);
  return {
    px: data.data,
    width: canvas.width,
    height: canvas.height,
    texture() {
      ctx.putImageData(data, 0, 0);
      const map = from.map!.clone();
      map.source = new THREE.TextureSource(canvas);
      map.needsUpdate = true;
      return map;
    },
  };
}
const wearMap = (o: THREE.Mesh, map: THREE.Texture) => {
  const material = (o.material as THREE.MeshStandardMaterial).clone();
  material.map = map;
  o.material = material;
};

function paintClothes<T extends THREE.Object3D>(person: T, paint: Paint, sharper = 1): T {
  for (const o of bodyOf(person)) wearMap(o, painted(person, o, paint, sharper));
  return person;
}
function painted(person: THREE.Object3D, o: THREE.SkinnedMesh, paint: Paint, sharper: number) {
  person.updateMatrixWorld(true);
  const picture = openPicture(o, sharper);
  const { px, width, height } = picture;
  const was = px.slice();
  const uv = o.geometry.getAttribute("uv");
  const index = o.geometry.index!;
  const toBody = person.matrixWorld.clone().invert().multiply(o.matrixWorld);
  const spots = Array.from({ length: uv.count }, (_, i) => o.getVertexPosition(i, new THREE.Vector3()).applyMatrix4(toBody));
  const faces = Array.from({ length: index.count / 3 }, (_, f) => {
    const ids = [0, 1, 2].map((n) => index.getX(f * 3 + n));
    const [ax, bx, cx] = ids.map((k) => uv.getX(k) * width) as [number, number, number];
    const [ay, by, cy] = ids.map((k) => uv.getY(k) * height) as [number, number, number];
    const [a, b, c] = ids.map((k) => spots[k]!) as [THREE.Vector3, THREE.Vector3, THREE.Vector3];
    return { a, b, c, ax, ay, bx, by, cx, cy, area: (bx - ax) * (cy - ay) - (cx - ax) * (by - ay) };
  });
  const p = new THREE.Vector3();
  const rgb: Rgb = [0, 0, 0];
  const paintAt = (f: (typeof faces)[number], x: number, y: number) => {
    const [dx, dy] = [x - f.ax, y - f.ay];
    const v = (dx * (f.cy - f.ay) - dy * (f.cx - f.ax)) / f.area;
    const w = (dy * (f.bx - f.ax) - dx * (f.by - f.ay)) / f.area;
    return paint(p.set(0, 0, 0).addScaledVector(f.a, 1 - v - w).addScaledVector(f.b, v).addScaledVector(f.c, w), rgb);
  };
  const look = (k: number) => {
    for (const n of [0, 1, 2] as const) rgb[n] = was[k * 4 + n]!;
  };

  const owner = new Int32Array(width * height).fill(-1);
  const inside = new Uint8Array(width * height);
  faces.forEach((f, id) => {
    if (Math.abs(f.area) < 1e-6) return;
    const [x0, x1] = [Math.max(0, Math.floor(Math.min(f.ax, f.bx, f.cx)) - 1), Math.min(width - 1, Math.ceil(Math.max(f.ax, f.bx, f.cx)) + 1)];
    const [y0, y1] = [Math.max(0, Math.floor(Math.min(f.ay, f.by, f.cy)) - 1), Math.min(height - 1, Math.ceil(Math.max(f.ay, f.by, f.cy)) + 1)];
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const k = y * width + x;
        if (inside[k]) continue;
        const [dx, dy] = [x + 0.5 - f.ax, y + 0.5 - f.ay];
        const v = (dx * (f.cy - f.ay) - dy * (f.cx - f.ax)) / f.area;
        const w = (dy * (f.bx - f.ax) - dx * (f.by - f.ay)) / f.area;
        const least = Math.min(1 - v - w, v, w);
        if (least < -0.35) continue;
        owner[k] = id;
        if (least >= 0) inside[k] = 1;
      }
  });

  for (let k = 0; k < owner.length; k++) {
    if (owner[k]! < 0) continue;
    look(k);
    const to = paintAt(faces[owner[k]!]!, (k % width) + 0.5, Math.floor(k / width) + 0.5);
    if (to) [px[k * 4], px[k * 4 + 1], px[k * 4 + 2], px[k * 4 + 3]] = [to[0], to[1], to[2], to[3] ?? 255];
  }
  const once = px.slice();
  const far = (k: number, other: number) => {
    if (other < 0 || other >= owner.length || owner[other]! < 0) return false;
    for (let n = 0; n < 4; n++) if (Math.abs(once[k * 4 + n]! - was[k * 4 + n]! - once[other * 4 + n]! + was[other * 4 + n]!) > EDGE) return true;
    return false;
  };
  for (let k = 0; k < owner.length; k++) {
    if (owner[k]! < 0 || !(far(k, k - 1) || far(k, k + 1) || far(k, k - width) || far(k, k + width))) continue;
    look(k);
    const sum: Rgba = [0, 0, 0, 0];
    for (const [sx, sy] of SUBTEXELS) {
      const to = paintAt(faces[owner[k]!]!, (k % width) + 0.5 + sx, Math.floor(k / width) + 0.5 + sy);
      for (const n of [0, 1, 2] as const) sum[n] += (to ?? rgb)[n] / SUBTEXELS.length;
      sum[3] += (to?.[3] ?? 255) / SUBTEXELS.length;
    }
    [px[k * 4], px[k * 4 + 1], px[k * 4 + 2], px[k * 4 + 3]] = sum;
  }
  return picture.texture();
}

const isSkin = (rgb: Rgb) => rgb[0] > rgb[2] * 1.22 && rgb[0] > rgb[1] * 1.08;
function faceColour(person: THREE.Object3D): Rgb {
  const found: Rgb[] = [];
  person.traverse((o) => {
    if (!(o instanceof THREE.SkinnedMesh)) return;
    const { name, map } = o.material as THREE.MeshStandardMaterial;
    if (!name.endsWith("_head") || !map) return;
    const readable = map instanceof THREE.CompressedTexture ? decompress(map) : map;
    const image = readable.image as HTMLImageElement;
    const canvas = document.createElement("canvas");
    [canvas.width, canvas.height] = [image.width, image.height];
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    ctx.drawImage(image, 0, 0);
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const uv = o.geometry.getAttribute("uv");
    for (let i = 0; i < uv.count; i++) {
      const down = map !== readable ? 1 - uv.getY(i) : uv.getY(i);
      const at = (Math.floor(down * (canvas.height - 1)) * canvas.width + Math.floor(uv.getX(i) * (canvas.width - 1))) * 4;
      const rgb: Rgb = [data[at]!, data[at + 1]!, data[at + 2]!];
      if (isSkin(rgb)) found.push(rgb);
    }
  });
  return middle(found);
}
const middle = (list: Rgb[]): Rgb => {
  if (!list.length) throw new Error("no skin-coloured texels to read a skin tone from");
  return [0, 1, 2].map((n) => list.map((c) => c[n]!).sort((x, y) => x - y)[Math.floor(list.length / 2)]!) as Rgb;
};
function matchSkin(person: THREE.Object3D) {
  const face = faceColour(person);
  for (const o of bodyOf(person)) {
    const picture = openPicture(o);
    const { px } = picture;
    const skin: Rgb[] = [];
    const spots: number[] = [];
    for (let at = 0; at < px.length; at += 4) {
      const rgb: Rgb = [px[at]!, px[at + 1]!, px[at + 2]!];
      if (isSkin(rgb)) {
        skin.push(rgb);
        spots.push(at);
      }
    }
    const body = middle(skin);
    spots.forEach((at, i) => {
      const shade = light(skin[i]!) / light(body);
      const to = [0, 1, 2].map((n) => face[n]! * (0.7 * shade + (0.3 * skin[i]![n]!) / body[n]!)) as Rgb;
      to[0] = Math.min(to[0], to[1] * (face[0] / face[1]) * 1.06);
      for (const n of [0, 1, 2] as const) px[at + n] = Math.min(255, to[n]);
    });
    wearMap(o, picture.texture());
  }
}

const light = ([r, g, b]: Rgb) => 0.3 * r + 0.59 * g + 0.11 * b;
const cloth = (to: Rgb, rgb: Rgb, mean: number, depth: number): Rgb => {
  const k = 1 + THREE.MathUtils.clamp((light(rgb) / mean - 1) * depth, -0.16, 0.07);
  return [to[0] * k, to[1] * k, to[2] * k];
};

const VEST: Rgb = [44, 66, 52];
const SHIRT: Rgb = [219, 218, 214];
interface Cut {
  hem: number;
  neck: number;
  wide: number;
}
const inVest = (p: THREE.Vector3, { hem, neck, wide }: Cut) => {
  const arms = wide - Math.max(0, p.y - neck + 0.16) * 0.25 - Math.abs(p.x);
  const round = (Math.hypot(p.x / 0.102, Math.min(0, p.y - neck) / (p.z > 0 ? 0.095 : 0.046)) - 1) * 0.05;
  const front = p.z > 0 ? (Math.abs(p.x) - (p.y - BUTTONED) * 0.4) * 0.93 : 1;
  return Math.min(arms, round, front, p.y - hem);
};
const BUTTONED = 1.17;
const OPEN_COLLAR = 1.335;
const shirt = (mean: number, whiten: boolean, cut: Cut): Paint => (p, rgb) => {
  if (p.y < cut.hem || p.y > 1.58) return null;
  if (isSkin(rgb)) {
    const covered = whiten && p.z > 0 && Math.abs(p.x) < 0.12 && p.y < OPEN_COLLAR + Math.abs(p.x) * 1.5;
    return covered ? cloth(SHIRT, rgb, light(rgb), 0) : null;
  }
  if (whiten && p.y < 0.99 && rgb[2] < rgb[0] * 1.12) return null;
  return whiten || inVest(p, cut) > -0.01 ? cloth(SHIRT, rgb, whiten ? mean : light(rgb), 0.3) : null;
};
const wool = (mean: number, cut: Cut): Paint => {
  let grain = 1;
  return (p, rgb) => {
    grain = (grain * 16807) % 2147483647;
    const weave = 1 + ((grain % 1000) / 1000 - 0.5) * 0.03;
    const edge = inVest(p, cut);
    const pocket = p.z > 0 && Math.abs(Math.abs(p.x) - 0.088) < 0.036 ? Math.abs(p.y - cut.hem - 0.1 - Math.abs(p.x) * 0.12) : 1;
    const seam = p.z > 0 && p.y < BUTTONED ? Math.abs(p.x - 0.011) : 1;
    const line = edge > 0.0048 && edge < 0.0062 ? 0.72 : edge < 0.0016 ? 1.2 : pocket < 0.001 ? 0.35 : pocket < 0.008 ? 1.1 : seam < 0.0009 ? 0.42 : 1;
    const [r, g, b] = cloth(VEST, rgb, mean, 0.35);
    return [r * weave * line, g * weave * line, b * weave * line, edge > 0 ? 255 : 0];
  };
};

const VEST_THICK = 0.0045;
function waistcoat(p: Performer, mean: number, cut: Cut) {
  p.updateMatrixWorld(true);
  for (const body of bodyOf(p)) {
    const from = body.geometry as THREE.BufferGeometry;
    const index = from.index!;
    const spots = Array.from({ length: from.getAttribute("position").count }, (_, i) => body.getVertexPosition(i, new THREE.Vector3()).applyMatrix4(body.matrixWorld));
    const kept: number[] = [];
    for (let i = 0; i < index.count; i += 3) {
      const tri = [index.getX(i), index.getX(i + 1), index.getX(i + 2)];
      if (tri.some((k) => spots[k]!.y > cut.hem - 0.03 && spots[k]!.y < cut.neck + 0.06 && Math.abs(spots[k]!.x) < cut.wide + 0.03)) kept.push(...tri);
    }
    const g = from.clone();
    g.setIndex(kept);
    g.morphAttributes = {};
    const material = (body.material as THREE.MeshStandardMaterial).clone();
    Object.assign(material, { name: "waistcoat wool", map: painted(p, body, wool(mean, cut), 2), alphaTest: 0.5, roughness: 0.95, roughnessMap: null, specularIntensity: 0.25 });
    const vest = new THREE.SkinnedMesh(g, material);
    vest.name = "Waistcoat";
    vest.bind(body.skeleton, body.bindMatrix);
    vest.position.copy(body.position);
    vest.quaternion.copy(body.quaternion);
    vest.scale.copy(body.scale);
    body.parent!.add(vest);
    const out = smoothNormals(spots, kept);
    reshape(p, /^waistcoat wool$/, (at, _, i) => (out[i] ? (at.addScaledVector(out[i]!, VEST_THICK), true) : false));
  }
}
function smoothNormals(spots: THREE.Vector3[], faces: number[]) {
  const key = (v: THREE.Vector3) => `${Math.round(v.x * 5000)},${Math.round(v.y * 5000)},${Math.round(v.z * 5000)}`;
  const sums = new Map<string, THREE.Vector3>();
  const [u, v] = [new THREE.Vector3(), new THREE.Vector3()];
  for (let i = 0; i < faces.length; i += 3) {
    const [a, b, c] = [spots[faces[i]!]!, spots[faces[i + 1]!]!, spots[faces[i + 2]!]!];
    const n = u.subVectors(b, a).cross(v.subVectors(c, a));
    for (const at of [a, b, c]) sums.set(key(at), (sums.get(key(at)) ?? new THREE.Vector3()).add(n));
  }
  for (const n of sums.values()) n.normalize();
  const used = new Set(faces);
  return spots.map((at, i) => (used.has(i) ? sums.get(key(at)) : undefined));
}

function trim(m: Materials, p: Performer, name: string) {
  p.updateMatrixWorld(true);
  const front: THREE.Vector3[] = [];
  for (const o of bodyOf(p)) {
    const index = o.geometry.index!;
    const at = (i: number) => o.getVertexPosition(index.getX(i), new THREE.Vector3()).applyMatrix4(o.matrixWorld);
    for (let i = 0; i < index.count; i += 3) {
      const [a, b, c] = [at(i), at(i + 1), at(i + 2)];
      for (const [u, v] of [[0, 0], [0.33, 0.33], [0.5, 0], [0, 0.5], [0.5, 0.5], [1, 0], [0, 1]] as const) front.push(a.clone().multiplyScalar(1 - u - v).addScaledVector(b, u).addScaledVector(c, v));
    }
  }
  const surface = (x: number, y: number) => VEST_THICK + Math.max(...front.filter((v) => Math.hypot(v.x - x, v.y - y) < 0.013).map((v) => v.z));
  const pin = (o: THREE.Object3D, x: number, y: number) => {
    const [low, high] = [surface(x, y - 0.025), surface(x, y + 0.025)];
    o.position.set(x, y, surface(x, y));
    o.rotation.x = Math.atan2(low - high, 0.05) * -1;
    p.add(o);
    p.getObjectByName(y > 1.2 ? "mixamorigSpine2" : "mixamorigSpine1")!.attach(o);
  };
  for (const y of [0.98, 1.04, 1.1, 1.16]) {
    const button = lathe([[0, 0.0012], [0.0046, 0.0016], [0.0056, 0.003], [0.0068, 0.0026], [0.007, 0]], m.brass, 24);
    button.geometry.rotateX(Math.PI / 2);
    pin(button, 0, y);
  }
  const badge = new THREE.Group();
  slab(0.068, 0.0225, 0.003, m.brass, [0, -0.01125, 0.002], badge, 0.001);
  const face = sign(0.064, 0.0185, { bg: "#e7cf98", ink: "#1d1a14", pxPerM: 8000, font: "Arial", lines: [{ text: name, size: 0.56, y: 0.42, weight: "700" }, { text: "HAPPY TO HELP", size: 0.2, y: 0.82, weight: "600" }] });
  Object.assign(face.material, { metalness: 0.5, roughness: 0.4 });
  face.position.z = 0.0037;
  badge.add(face);
  pin(badge, 0.088, 1.3);
}

function dullScalp(o: THREE.SkinnedMesh) {
  const skull = new THREE.Box3();
  const spots = Array.from({ length: o.geometry.getAttribute("position").count }, (_, i) => o.getVertexPosition(i, new THREE.Vector3()).applyMatrix4(o.matrixWorld));
  for (const at of spots) skull.expandByPoint(at);
  const middle = (skull.min.z + skull.max.z) / 2;
  const scalp = spots.map((at) => {
    const behind = THREE.MathUtils.smoothstep(middle - at.z, -0.01, 0.03);
    const line = skull.max.y - THREE.MathUtils.lerp(0.052, 0.17, behind);
    return THREE.MathUtils.smoothstep(at.y, line - 0.008, line + 0.012);
  });
  o.geometry.setAttribute("scalp", new THREE.Float32BufferAttribute(scalp, 1));
  addMaterialHook(o.material as THREE.Material, {
    id: "dull-scalp",
    key: "dull-scalp",
    priority: 50,
    onBeforeCompile: (shader) => {
      shader.vertexShader = shader.vertexShader.replace("#include <common>", "#include <common>\nattribute float scalp;\nvarying float vScalp;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvScalp = scalp;");
      shader.fragmentShader = shader.fragmentShader.replace("#include <common>", "#include <common>\nvarying float vScalp;").replace(
        "#include <lights_physical_fragment>",
        "#include <lights_physical_fragment>\nmaterial.roughness = mix( material.roughness, 0.95, vScalp );\nmaterial.specularColor *= mix( 1.0, 0.1, vScalp );\nmaterial.specularColorBlended *= mix( 1.0, 0.1, vScalp );\nraSkinCavity *= 1.0 - vScalp;\n#ifdef USE_CLEARCOAT\nmaterial.clearcoat *= 1.0 - vScalp;\n#endif",
      );
    },
  });
}

const ready = (p: Performer, name: string) => {
  p.name = name;
  p.updateMatrixWorld(true);
  p.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    o.castShadow = o.receiveShadow = true;
    leanFace(o);
    const skin = o.material as THREE.MeshStandardMaterial;
    if (skin.name.endsWith("_body")) Object.assign(skin, { roughness: 0.95, specularIntensity: 0.2 });
    if (skin.name.endsWith("_head") && o instanceof THREE.SkinnedMesh) dullScalp(o);
    if (skin.name.endsWith("_opacity")) Object.assign(skin, { roughness: 0.85, specularIntensity: 0.4, roughnessMap: null, envMapIntensity: 0.5, transparent: false, alphaTest: 0.42, depthWrite: true });
  });
  liftHair(p);
  return p;
};

function liftHair(p: Performer) {
  const skull = new THREE.Box3();
  reshape(p, /_head$/, (at) => {
    skull.expandByPoint(at);
    return false;
  });
  const middle = skull.getCenter(new THREE.Vector3());
  middle.y = skull.max.y - 0.11;
  const out = new THREE.Vector3();
  reshape(p, /_opacity$/, (at) => {
    out.subVectors(at, middle);
    if (out.z > 0.04 && out.y < 0.045) return false;
    at.addScaledVector(out.normalize(), 0.002);
    return true;
  });
}

function reshape(p: Performer, part: RegExp, to: (at: THREE.Vector3, rgb: () => Rgb, i: number) => boolean) {
  p.updateMatrixWorld(true);
  const [world, zero, x, y, z] = Array.from({ length: 5 }, () => new THREE.Vector3()) as [THREE.Vector3, THREE.Vector3, THREE.Vector3, THREE.Vector3, THREE.Vector3];
  const skin = new THREE.Matrix4();
  p.traverse((o) => {
    if (!(o instanceof THREE.SkinnedMesh) || !part.test((o.material as THREE.Material).name)) return;
    let colourAt: ReturnType<typeof sampler> | undefined;
    const uv = o.geometry.getAttribute("uv");
    const from = o.geometry.getAttribute("position");
    const moved = new Float32Array(from.count * 3);
    for (let i = 0; i < from.count; i++) {
      o.applyBoneTransform(i, zero.set(0, 0, 0));
      for (const [axis, v] of [x, y, z].entries()) o.applyBoneTransform(i, v.set(0, 0, 0).setComponent(axis, 1)).sub(zero);
      skin.makeBasis(x, y, z).setPosition(zero).premultiply(o.matrixWorld);
      world.fromBufferAttribute(from, i).applyMatrix4(skin);
      if (to(world, () => (colourAt ??= sampler((o.material as THREE.MeshStandardMaterial).map))(uv.getX(i), uv.getY(i)).toArray() as Rgb, i)) world.applyMatrix4(skin.invert());
      else world.fromBufferAttribute(from, i);
      world.toArray(moved, i * 3);
    }
    o.geometry = o.geometry.clone();
    o.geometry.setAttribute("position", new THREE.BufferAttribute(moved, 3));
  });
}
export function drapeLap(p: Performer) {
  let body: THREE.SkinnedMesh | undefined;
  p.traverse((o) => {
    if (o instanceof THREE.SkinnedMesh && (o.material as THREE.Material).name.endsWith("_body")) body = o;
  });
  const uv = body!.geometry.getAttribute("uv");
  const shirt = (i: number) => uv.getX(i) > 0.325 && uv.getX(i) < 0.675 && uv.getY(i) < 0.87;
  const jeans = (i: number) => !shirt(i) && uv.getY(i) < 0.42;
  const [ALONG, ROUND, GAP] = [10, 24, 0.012];
  const joint = (name: string) => p.getObjectByName(`mixamorig${name}`)!.getWorldPosition(new THREE.Vector3());
  const thighs = ["Left", "Right"].map((side) => {
    const [hip, knee] = [joint(`${side}UpLeg`), joint(`${side}Leg`)];
    const long = hip.distanceTo(knee);
    const axis = knee.clone().sub(hip).divideScalar(long);
    const up = new THREE.Vector3(0, 1, 0).addScaledVector(axis, -axis.y).normalize();
    const across = new THREE.Vector3().crossVectors(axis, up);
    return { hip, long, axis, up, across, wide: Array.from({ length: ALONG }, () => new Float32Array(ROUND)) };
  });
  const out = new THREE.Vector3();
  const on = (thigh: (typeof thighs)[number], at: THREE.Vector3) => {
    out.subVectors(at, thigh.hip);
    const far = out.dot(thigh.axis);
    out.addScaledVector(thigh.axis, -far);
    const r = out.length();
    const turn = Math.atan2(out.dot(thigh.across), out.dot(thigh.up)) / (Math.PI * 2);
    return { k: far / thigh.long, r, high: out.dot(thigh.up) / Math.max(r, 1e-4), bin: Math.round((turn + 1) * ROUND) % ROUND };
  };
  const row = (k: number) => Math.min(ALONG - 1, Math.floor(k * ALONG));
  reshape(p, /_body$/, (at, _, i) => {
    if (!jeans(i)) return false;
    const thigh = thighs.reduce((a, b) => (on(a, at).r < on(b, at).r ? a : b));
    const { k, r, bin } = on(thigh, at);
    if (k > 0.12 && k < 1) for (const b of [bin, (bin + 1) % ROUND, (bin + ROUND - 1) % ROUND]) thigh.wide[row(k)]![b] = Math.max(thigh.wide[row(k)]![b]!, r);
    return false;
  });
  const lifted = new Set<number>();
  reshape(p, /_body$/, (at, _, i) => {
    if (!shirt(i)) return false;
    let moved = false;
    for (const thigh of thighs) {
      const { k, r, high, bin } = on(thigh, at);
      if (k < 0.12 || k > 1.08) continue;
      const [here, next] = [row(Math.max(0, k - 0.05)), row(k + 0.05)];
      const want = Math.max(thigh.wide[here]![bin]!, thigh.wide[next]![bin]!) + GAP;
      const push = (want - r) * THREE.MathUtils.smoothstep(high, -0.5, 0);
      if (push <= 0) continue;
      at.addScaledVector(out.normalize(), push);
      moved = true;
    }
    if (moved) lifted.add(i);
    return moved;
  });
  const smooth = body!.geometry.clone();
  smooth.computeVertexNormals();
  const normal = body!.geometry.getAttribute("normal").clone();
  for (const i of lifted) normal.setXYZ(i, smooth.getAttribute("normal").getX(i), smooth.getAttribute("normal").getY(i), smooth.getAttribute("normal").getZ(i));
  body!.geometry.setAttribute("normal", normal);
  smooth.dispose();
}

function tuckIn(p: Performer, cap?: THREE.Object3D) {
  cap?.updateWorldMatrix(true, false);
  const into = cap?.matrixWorld.clone().invert();
  p.updateMatrixWorld(true);
  const neck = p.getObjectByName("mixamorigNeck")!.getWorldPosition(new THREE.Vector3());
  const local = new THREE.Vector3();
  const BAND = 0.092;
  const COLLAR = 0.058;
  reshape(p, /_(head|opacity)$/, (at) => {
    if (cap && into) {
      local.copy(at).applyMatrix4(into);
      const out = Math.hypot(local.x, local.z);
      if (local.y > 0.004 && out > BAND) {
        at.set((local.x * BAND) / out, local.y, (local.z * BAND) / out).applyMatrix4(cap.matrixWorld);
        return true;
      }
    }
    const [dx, dz] = [at.x - neck.x, at.z - neck.z - 0.03];
    const wide = Math.hypot(dx, dz);
    const k = (1 - THREE.MathUtils.smoothstep(at.y - neck.y, 0.045, 0.08)) * Math.max(0, 1 - COLLAR / wide);
    if (k <= 0) return false;
    at.set(at.x - dx * k, at.y, at.z - dz * k);
    return true;
  });
}

function slimWrists(p: Performer) {
  p.updateMatrixWorld(true);
  const arms = ["Left", "Right"].map((side) => {
    const elbow = p.getObjectByName(`mixamorig${side}ForeArm`)!.getWorldPosition(new THREE.Vector3());
    const wrist = p.getObjectByName(`mixamorig${side}Hand`)!.getWorldPosition(new THREE.Vector3());
    return new THREE.Line3(elbow, wrist);
  });
  const axis = new THREE.Vector3();
  reshape(p, /_body$/, (at, rgb) => {
    for (const arm of arms) {
      const along = arm.closestPointToPointParameter(at, false);
      if (along < 0.3 || along > 0.98 || arm.at(along, axis).distanceTo(at) > 0.07 || !isSkin(rgb())) continue;
      at.lerp(axis, 0.42 * (1 - THREE.MathUtils.smoothstep(along, 0.86, 0.98)));
      return true;
    }
    return false;
  });
}

async function giveHead(p: Performer, url: string) {
  const donor = await castFrom(url);
  const bones = donor.getObjectByName("mixamorigHead")!;
  swapHead(p, donor);
  p.getObjectByName("mixamorigHead")!.traverse((bone) => {
    const from = bone.name === "mixamorigHead" ? undefined : bones.getObjectByName(bone.name);
    if (from) {
      bone.position.copy(from.position);
      bone.quaternion.copy(from.quaternion);
      bone.scale.copy(from.scale);
    }
  });
}

type Cloth = Pick<Materials, "cotton" | "linen">;
let kitchenCloth: Promise<Cloth> | undefined;
const clothOf = (m: Cloth | null) => m ?? (kitchenCloth ??= loadMaterials(new Set(["cotton", "linen"])));

export function toque(m: Cloth, tall: number) {
  const PLEATS = 36;
  const around = PLEATS * 6;
  const band = 0.055;
  const rings: [r: number, y: number, pleat: number][] = [
    [0.098, 0, 0], [0.1025, 0, 0], [0.104, 0.002, 0], [0.104, band - 0.002, 0], [0.1028, band, 0], [0.1015, band + 0.001, 0.2],
    [0.106, band + 0.008, 0.8], [0.108 + tall * 0.03, band + (tall - band) * 0.3, 1], [0.112 + tall * 0.06, tall * 0.76, 1], [0.111 + tall * 0.06, tall * 0.88, 1], [0.1 + tall * 0.05, tall * 0.965, 1], [0.08, tall, 0.9], [0.05, tall * 0.992, 0.7], [0.02, tall * 0.98, 0.5], [0, tall * 0.978, 0],
  ];
  const at: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  rings.forEach(([r, y, pleat], j) => {
    for (let i = 0; i <= around; i++) {
      const a = (i / around) * Math.PI * 2;
      const k = (i % 6) / 6;
      const fold = (k < 0.7 ? k / 0.7 : (1 - k) / 0.3) - 0.5;
      const sway = 0.02 * Math.sin(a * 3 + tall * 40) * (y / tall);
      const out = r * (1 + sway * pleat) + 0.0052 * fold * pleat;
      at.push(Math.cos(a) * out, y + (j > 8 ? 0.003 * fold * pleat : 0), Math.sin(a) * out);
      uv.push((a * 0.104) / 0.05, (y + (j > 10 ? 0.1 - r : 0)) / 0.05);
      if (j && i < around) {
        const [p, q] = [(j - 1) * (around + 1) + i, j * (around + 1) + i];
        index.push(p, q, p + 1, p + 1, q, q + 1);
      }
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(at, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(index);
  g.computeVertexNormals();
  const cap = mesh(g, m.cotton);
  cap.receiveShadow = false;
  for (const y of [0.005, band - 0.006]) mesh(new THREE.TorusGeometry(0.1042, 0.00045, 4, 72).rotateX(Math.PI / 2), m.linen, [0, y, 0], cap);
  return cap;
}

export function neckerchief(m: Cloth, p: Performer) {
  p.updateMatrixWorld(true);
  const neck = p.getObjectByName("mixamorigNeck")!;
  const at = neck.getWorldPosition(new THREE.Vector3());
  const g = new THREE.TorusGeometry(1, 0.2, 14, 72).rotateX(Math.PI / 2);
  const v = new THREE.Vector3();
  const pos = g.getAttribute("position");
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const a = Math.atan2(v.z, v.x);
    const out = Math.hypot(v.x, v.z);
    const crease = 0.035 * Math.sin(a * 9 + v.y * 14) + 0.025 * Math.sin(a * 17 - v.y * 22);
    const r = 1 + (out - 1) * 1.1 + crease;
    pos.setXYZ(i, Math.cos(a) * r * 0.061, v.y * (1 + 0.6 * Math.max(0, Math.sin(a))) * 0.085 + crease * 0.02, Math.sin(a) * r * 0.066);
  }
  g.computeVertexNormals();
  const scarf = mesh(g, m.cotton);
  scarf.name = "Neckerchief";
  scarf.position.set(at.x, at.y + 0.05, at.z + 0.028);
  scarf.rotation.x = 0.3;
  p.add(scarf);
  neck.attach(scarf);
}

const uncompressed = (name: string) => asset(`cast/${name}.glb`);

async function chef(m: Cloth, head: string | null, hat: number | null) {
  const p = await person("cast/Chef_Female_01.glb");
  slimWrists(p);
  if (!head) return p;
  await giveHead(p, head);
  matchSkin(p);
  neckerchief(m, p);
  if (hat === null) {
    tuckIn(p);
    return p;
  }
  wearToque(m, p, hat);
  return p;
}

export const putOnToque = async (m: Cloth | null, p: Performer, tall: number) => wearToque(await clothOf(m), p, tall);
function wearToque(m: Cloth, p: Performer, tall: number) {
  p.updateMatrixWorld(true);
  const skull = new THREE.Box3();
  const v = new THREE.Vector3();
  p.traverse((o) => {
    if (!(o instanceof THREE.SkinnedMesh) || !(o.material as THREE.Material).name.endsWith("_head")) return;
    for (let i = 0; i < o.geometry.getAttribute("position").count; i++) skull.expandByPoint(o.getVertexPosition(i, v).applyMatrix4(o.matrixWorld));
  });
  const cap = toque(m, tall);
  const depth = skull.max.z - skull.min.z;
  cap.position.set((skull.min.x + skull.max.x) / 2, skull.max.y - 0.086, skull.max.z - depth * 0.5 - 0.008);
  cap.scale.set(0.93, 1, 1.12);
  cap.rotation.x = -0.2;
  p.add(cap);
  tuckIn(p, cap);
  p.getObjectByName("mixamorigHead")!.attach(cap);
  return cap;
}

export async function chefUniform(m: Cloth | null, head: string | null = null, hat: number | null = 0.13) {
  const url = head?.includes("/") ? head : head && asset(gpuUrl(`cast/${head}.glb`));
  return ready(await chef(await clothOf(m), url, hat), "chef");
}

export const HOUSE_FITS = {
  waiter: { mean: 205, whiten: false, cut: { hem: 1.0, neck: 1.55, wide: 0.19 } },
  waitress: { mean: 95, whiten: true, cut: { hem: 0.86, neck: 1.46, wide: 0.168 } },
};

export function wear(m: Materials, p: Performer, name: string, fit: { mean: number; whiten: boolean; cut: Cut }) {
  waistcoat(p, fit.mean, fit.cut);
  paintClothes(p, shirt(fit.mean, fit.whiten, fit.cut), 2);
  trim(m, p, name);
}
const waiter = async (m: Materials, head: string | null, name: string) => {
  const p = await person("cast/Business_Male_06.glb");
  if (head) {
    await giveHead(p, uncompressed(head));
    matchSkin(p);
  }
  wear(m, p, name, HOUSE_FITS.waiter);
  return p;
};
const waitress = async (m: Materials, head: string | null, name: string) => {
  const p = await person("cast/Female_Adult_15.glb");
  if (head) {
    await giveHead(p, uncompressed(head));
    matchSkin(p);
  }
  wear(m, p, name, HOUSE_FITS.waitress);
  return p;
};

export const DRESSED: Record<string, (m: Materials) => Promise<Performer>> = {
  bigEater: async () => {
    const p = await person(gpuUrl("cast/Male_Adult_16.glb"));
    p.traverse((o) => o instanceof THREE.SkinnedMesh && roundOff(o));
    fatten(p, 1.75, 1.42);
    return p;
  },
  headChef: (m) => chef(m, uncompressed("Male_Adult_05"), 0.24),
  chefWoman: (m) => chef(m, null, 0),
  chefYoung: (m) => chef(m, uncompressed("Male_Adult_08"), 0.13),
  chefAsian: (m) => chef(m, uncompressed("Male_Adult_10"), 0.13),
  chefBlack: (m) => chef(m, uncompressed("Male_Adult_12"), 0.13),
  dishwasher: async (m) => {
    const p = await chef(m, uncompressed("Male_Adult_11"), null);
    const sleeves = ["Left", "Right"].map((side) => p.getObjectByName(`mixamorig${side}Hand`)!.getWorldPosition(new THREE.Vector3()));
    return paintClothes(p, (at, rgb) => (sleeves.some((wrist) => Math.abs(at.x) > Math.abs(wrist.x) - 0.03 && at.x * wrist.x > 0) ? cloth([44, 104, 158], rgb, light(rgb) * 0.98, 1) : null));
  },
  waiter: (m) => waiter(m, null, "DANIEL"),
  waiterTwo: (m) => waiter(m, "Male_Adult_11", "MARCO"),
  waitress: (m) => waitress(m, null, "SOFIA"),
  cashier: (m) => waitress(m, "Female_Adult_01", "EMMA"),
  busser: (m) => waitress(m, "Female_Adult_11", "LILY"),
  guard: () => person(gpuUrl("cast/Security_Male_01.glb")),
  owner: () => person(gpuUrl("cast/Business_Male_07.glb")),
  manager: () => person(gpuUrl("cast/Business_Female_04.glb")),
};

export async function dress(m: Materials, who: string): Promise<Performer> {
  const make = DRESSED[who];
  return ready(make ? await make(m) : await person(gpuUrl(`cast/${who}.glb`)), who);
}
