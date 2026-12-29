import { addMaterialHook } from "film-stage/material-hooks";
import { noise2 } from "film-stage/random";
import { type ActSpec, castPerson, type Cue, type Feet, motionLibrary, perform, type Performer } from "real-actor/perform";
import { disposePersonClone } from "real-actor/person";
import { getCanvasDrawableImage } from "real-actor/skin";
import { paintClothes, type RgbColor, swapHead } from "real-actor/wardrobe";
import * as THREE from "three";

import type { HandSide } from "real-actor/ik";
import { puppet, type Puppet } from "../office-tower/body";
import { worldUrl } from "./url";

const lum = ([r, g, b]: RgbColor) => 0.3 * r + 0.59 * g + 0.11 * b;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const tone = (c: RgbColor, shade = 1): RgbColor => [
  clamp(c[0] * 255 * shade, 0, 250),
  clamp(c[1] * 255 * shade, 0, 250),
  clamp(c[2] * 255 * shade, 0, 250),
];

const skinLike = ([r, g, b]: RgbColor) => r > 92 && r > g + 6 && g > b + 4 && r - b > 20;

const wear = (p: THREE.Vector3, seed = 0) =>
  0.5 + 0.25 * Math.sin(p.x * 11 + p.y * 7 + seed) + 0.25 * Math.sin(p.z * 13 - p.y * 9 + seed * 1.7);

const BLACK: RgbColor = [0.03, 0.03, 0.034];
const LEATHER: RgbColor = [0.11, 0.075, 0.045];
const BRASS: RgbColor = [0.5, 0.4, 0.18];
const SILVER: RgbColor = [0.62, 0.64, 0.66];
const WHITE: RgbColor = [0.88, 0.88, 0.85];
const RED: RgbColor = [0.62, 0.07, 0.05];
const GOLD: RgbColor = [0.82, 0.66, 0.24];

const KPA: RgbColor = [0.46, 0.43, 0.27];
const KPA_DARK: RgbColor = [0.37, 0.35, 0.22];
const KPA_BAND: RgbColor = [0.5, 0.09, 0.07];
const ROK: RgbColor = [0.075, 0.095, 0.145];
const PLA: RgbColor = [0.21, 0.245, 0.155];
const PLA_DARK: RgbColor = [0.16, 0.185, 0.12];
const POLICE: RgbColor = [0.08, 0.12, 0.22];
const POLICE_BAND: RgbColor = [0.05, 0.07, 0.13];

interface Uniform {
  cloth: RgbColor;
  cap?: RgbColor;
  visor?: RgbColor;
  band?: RgbColor;
  belt?: RgbColor;
  buckle?: RgbColor;
  boots?: RgbColor;
  gloves?: RgbColor;
  gear?: RgbColor;
  helmet?: RgbColor;
  tabs?: RgbColor;
  buttons?: RgbColor;
  hat?: RgbColor;
  wear?: number;
  seed?: number;
  female?: boolean;
  capMesh?: boolean;
  helmetGloss?: number;
  camo?: readonly RgbColor[];
}

const patchy = (tones: readonly RgbColor[]) => (p: THREE.Vector3): RgbColor => {
  const [x, y, z] = [Math.round(p.x * 66), Math.round(p.y * 66), Math.round(p.z * 66)];
  const n = noise2(x * 0.17 + z * 0.13, y * 0.15 - z * 0.09, 5) * 0.65 + noise2(x * 0.43 - z * 0.31, y * 0.4, 9) * 0.35;
  return tones[Math.min(tones.length - 1, Math.max(0, Math.floor((n - 0.27) / 0.46 * tones.length)))]!;
};

function meshYRange(person: THREE.Object3D, match: RegExp): [number, number] | undefined {
  person.updateMatrixWorld(true);
  const v = new THREE.Vector3();
  let lo = Infinity;
  let hi = -Infinity;
  for (const o of person.getObjectsByProperty("isSkinnedMesh", true) as THREE.SkinnedMesh[]) {
    if (!match.test((o.material as THREE.Material).name)) continue;
    o.skeleton.update();
    const pos = o.geometry.getAttribute("position");
    for (let i = 0; i < pos.count; i++) {
      o.getVertexPosition(i, v).applyMatrix4(o.matrixWorld);
      if (v.y < lo) lo = v.y;
      if (v.y > hi) hi = v.y;
    }
  }
  return lo < hi ? [lo, hi] : undefined;
}

function uniform(person: THREE.Object3D, u: Uniform) {
  const seed = u.seed ?? 0;
  const handX = u.female ? 0.455 : 0.505;
  const cloth = u.cloth;
  const clothAt = u.camo ? patchy(u.camo) : () => cloth;
  const cap = u.cap ?? cloth;
  const visor = u.visor ?? BLACK;
  const belt = u.belt ?? LEATHER;
  const buckle = u.buckle ?? BRASS;
  const boots = u.boots ?? [0.035, 0.033, 0.032];
  const gear = u.gear ?? (cloth.map((v) => v * 0.82) as RgbColor);
  const helmet = u.helmet ?? cap;
  const wearAmt = u.wear ?? 0.1;
  const helmetY = meshYRange(person, /_helmet$/);
  const bandLo = helmetY ? helmetY[0] + (helmetY[1] - helmetY[0]) * 0.3 : 0;
  const bandHi = helmetY ? helmetY[0] + (helmetY[1] - helmetY[0]) * 0.46 : 0;

  paintClothes(person, (p, rgb) => {
    const ax = Math.abs(p.x);
    const l = lum(rgb);
    if (p.y < 0.135) return tone(boots, clamp(0.55 + l / 150, 0.6, 1.35));
    if (u.gloves && ax > handX && p.y < 1.25) return tone(u.gloves, clamp(0.72 + l / 260, 0.72, 1.08));
    if (skinLike(rgb) && (ax > handX - 0.03 || (p.y > 1.44 && ax < 0.1))) return null;
    if (p.y > 0.995 && p.y < 1.07 && ax < 0.24 && p.z > -0.2 && p.z < 0.2) {
      if (p.z > 0.04 && ax < 0.032) return tone(buckle, clamp(0.7 + l / 200, 0.7, 1.2));
      return tone(belt, clamp(0.6 + l / 170, 0.6, 1.3));
    }
    if (u.tabs && p.y > 1.47 && p.y < 1.56 && ax > 0.035 && ax < 0.085 && p.z > 0.02) return tone(u.tabs, clamp(0.75 + l / 220, 0.75, 1.15));
    if (u.buttons && p.z > 0.05 && ax < 0.016 && p.y > 1.07 && p.y < 1.44) {
      const k = (p.y - 1.07) / 0.062;
      if (k - Math.floor(k) < 0.22) return tone(u.buttons, clamp(0.75 + l / 200, 0.75, 1.2));
    }
    const shade = clamp(0.42 + l / 150, 0.55, 1.22) * (1 - wearAmt + wearAmt * 2 * wear(p, seed));
    return tone(clothAt(p), shade);
  });

  if (!u.capMesh) {
    paintClothes(
      person,
      (p, rgb) => {
        if (p.y < 1.67 || skinLike(rgb)) return null;
        const l = lum(rgb);
        if (p.z > 0.105 && p.y < 1.735) return tone(visor, clamp(0.6 + l / 160, 0.6, 1.3));
        if (u.band && p.y > 1.735 && p.y < 1.765) return tone(u.band, clamp(0.75 + l / 220, 0.75, 1.15));
        return tone(cap, clamp(0.5 + l / 160, 0.6, 1.2));
      },
      { materialMatch: /_head$/ },
    );
  }

  paintClothes(
    person,
    (p, rgb) => {
      const l = lum(rgb);
      if (u.band && p.y > bandLo && p.y < bandHi) return tone(u.band, clamp(0.75 + l / 220, 0.75, 1.15));
      if (u.band && p.z > 0.085 && p.y > bandHi && p.y < bandHi + 0.055 && Math.abs(p.x) < 0.055) return tone(u.band, clamp(0.75 + l / 220, 0.75, 1.15));
      return tone(u.camo ? clothAt(p) : helmet, clamp(0.5 + l / 160, 0.6, 1.2));
    },
    { materialMatch: /_helmet$/ },
  );
  if (u.helmetGloss) {
    for (const o of person.getObjectsByProperty("isSkinnedMesh", true) as THREE.SkinnedMesh[]) {
      const m = o.material as THREE.MeshStandardMaterial;
      if (!m.name.endsWith("_helmet")) continue;
      m.roughness = u.helmetGloss;
      m.metalness = 0.15;
    }
  }

  paintClothes(person, (_, rgb) => tone(gear, clamp(0.5 + lum(rgb) / 160, 0.55, 1.25)), { materialMatch: /_(equipment|equpiment)$/ });

  if (u.hat) paintClothes(person, (_, rgb) => tone(u.hat!, clamp(0.5 + lum(rgb) / 160, 0.55, 1.25)), { materialMatch: /_hat$/ });
}

interface Civil {
  top?: RgbColor;
  bottom?: RgbColor;
  shoes?: RgbColor;
  wear?: number;
  dirt?: number;
  seed?: number;
}

const bodyScale = (person: THREE.Object3D) => (meshYRange(person, /_body$/)?.[1] ?? 1.6) / 1.6;
const headTop = (person: THREE.Object3D) => meshYRange(person, /_head$/)?.[1] ?? 1.81;

const warmSkin = ([r, g, b]: RgbColor) => r > 30 && r > g + 6 && g > b + 2 && r - b > 10;

const skinTexel = ([r, g, b]: RgbColor) => r > g * 1.02 && g > b * 1.15 && g < b * 1.7 && r < g * 1.8;

type BareAt = (p: THREE.Vector3, rgb: RgbColor) => boolean;

const arms = new WeakMap<THREE.Object3D, BareAt>();

function bareArms(person: THREE.Object3D): BareAt {
  let found = arms.get(person);
  if (!found) arms.set(person, (found = findBareArms(person)));
  return found;
}

function findBareArms(person: THREE.Object3D): BareAt {
  const never = () => false;
  const body = (person.getObjectsByProperty("isSkinnedMesh", true) as THREE.SkinnedMesh[]).find((o) => (o.material as THREE.Material).name.endsWith("_body"));
  const map = (body?.material as THREE.MeshStandardMaterial | undefined)?.map;
  const uv = body?.geometry.getAttribute("uv");
  const image = map && getCanvasDrawableImage(map);
  if (!body || !uv || !image) return never;
  const ctx = new OffscreenCanvas(image.width, image.height).getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(image, 0, 0);
  const px = ctx.getImageData(0, 0, image.width, image.height).data;
  person.updateMatrixWorld(true);
  const toPerson = person.matrixWorld.clone().invert();
  const joint = (name: string) => person.getObjectByName(name)?.getWorldPosition(new THREE.Vector3()).applyMatrix4(toPerson);
  const sides = (["Left", "Right"] as const).flatMap((side) => {
    const [shoulder, elbow, wrist] = [joint(`mixamorig${side}Arm`), joint(`mixamorig${side}ForeArm`), joint(`mixamorig${side}Hand`)];
    return shoulder && elbow && wrist ? [{ shoulder, elbow, upper: shoulder.distanceTo(elbow), wrist, whole: shoulder.distanceTo(elbow) + elbow.distanceTo(wrist), from: 0 }] : [];
  });
  const [axis, foot] = [new THREE.Vector3(), new THREE.Vector3()];
  const along = (arm: (typeof sides)[number], p: THREE.Vector3) => {
    if (Math.sign(p.x) !== Math.sign(arm.wrist.x)) return -1;
    axis.subVectors(arm.wrist, arm.elbow).normalize();
    let s = foot.subVectors(p, arm.elbow).dot(axis);
    const beyond = s > 0;
    if (!beyond) {
      axis.subVectors(arm.elbow, arm.shoulder).normalize();
      s = Math.min(0, foot.subVectors(p, arm.elbow).dot(axis));
    }
    const apart = foot.copy(axis).multiplyScalar(s).add(arm.elbow).distanceTo(p);
    return apart < (arm.upper + s > arm.whole - 0.02 ? 0.16 : 0.1) ? Math.max(0, arm.upper + s) : -1;
  };
  const step = 0.02;
  const v = new THREE.Vector3();
  const ends = sides.map((arm) => {
    const seen: [bin: number, rgb: RgbColor][] = [];
    for (let i = 0; i < uv.count; i++) {
      const s = along(arm, body.getVertexPosition(i, v).applyMatrix4(body.matrixWorld).applyMatrix4(toPerson));
      if (s < 0) continue;
      const [x, y] = [THREE.MathUtils.euclideanModulo(uv.getX(i), 1), THREE.MathUtils.euclideanModulo(map.flipY ? 1 - uv.getY(i) : uv.getY(i), 1)];
      const k = (Math.min(image.height - 1, Math.floor(y * image.height)) * image.width + Math.min(image.width - 1, Math.floor(x * image.width))) * 4;
      seen.push([Math.floor(s / step), [px[k]!, px[k + 1]!, px[k + 2]!]]);
    }
    const wristBin = Math.floor(arm.whole / step);
    const hand = seen.filter(([bin, rgb]) => bin > wristBin && skinTexel(rgb)).map(([, rgb]) => rgb);
    if (!hand.length) return wristBin;
    const mid = (n: number) => hand.map((c) => c[n]!).sort((p, q) => p - q)[hand.length >> 1]!;
    const [r, g, b] = [mid(0), mid(1), mid(2)];
    const skin = ([cr, cg, cb]: RgbColor) => Math.abs(cr / cg - r / g) < 0.2 && Math.abs(cg / cb - g / b) < 0.25 && cr > r * 0.72;
    const share = (bin: number) => {
      const here = seen.filter((q) => q[0] === bin);
      return here.length ? here.filter((q) => skin(q[1])).length / here.length : 1;
    };
    let at = wristBin;
    while (at > 2 && (share(at - 1) >= 0.55 || (share(at - 2) >= 0.55 && share(at - 3) >= 0.55))) at--;
    return at;
  });
  for (const arm of sides) arm.from = Math.min(...ends) * step;
  return (p, rgb) => {
    const arm = sides[p.x * sides[0]!.wrist.x > 0 ? 0 : 1]!;
    const s = along(arm, p);
    return s > arm.from + 0.02 || (s > arm.from - 0.03 && skinTexel(rgb));
  };
}

function faceTone(person: THREE.Object3D): RgbColor | undefined {
  const head = (person.getObjectsByProperty("isSkinnedMesh", true) as THREE.SkinnedMesh[]).find((o) => (o.material as THREE.Material).name.endsWith("_head"));
  const map = head ? (head.material as THREE.MeshStandardMaterial).map : null;
  const image = getCanvasDrawableImage(map);
  const uv = head?.geometry.getAttribute("uv");
  if (!head || !map || !image || !uv) return undefined;
  const canvas = document.createElement("canvas");
  canvas.width = image.width;
  canvas.height = image.height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return undefined;
  ctx.drawImage(image, 0, 0);
  const px = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  const cols: RgbColor[] = [];
  for (let i = 0; i < uv.count; i++) {
    const x = Math.min(canvas.width - 1, Math.max(0, Math.floor(uv.getX(i) * canvas.width)));
    const y = Math.min(canvas.height - 1, Math.max(0, Math.floor((map.flipY ? 1 - uv.getY(i) : uv.getY(i)) * canvas.height)));
    const k = (y * canvas.width + x) * 4;
    const c: RgbColor = [px[k]!, px[k + 1]!, px[k + 2]!];
    if (c[0] > 60 && skinTexel(c)) cols.push(c);
  }
  if (!cols.length) return undefined;
  const med = (n: number) => cols.map((c) => c[n]!).sort((a, b) => a - b)[cols.length >> 1]!;
  return [med(0), med(1), med(2)];
}

function matchHands(person: THREE.Object3D) {
  const face = faceTone(person);
  const bare = bareArms(person);
  if (!face) return;
  const tint: RgbColor = [face[0] / 255, face[1] / 255, face[2] / 255];
  paintClothes(person, (p, rgb) => {
    if (bare(p, rgb) && skinTexel(rgb)) return tone(tint, clamp(0.55 + lum(rgb) / 150, 0.6, 1.25));
    return null;
  });
}

function civilian(person: THREE.Object3D, o: Civil = {}) {
  const seed = o.seed ?? 0;
  const wearAmt = o.wear ?? 0.1;
  const dirt = o.dirt ?? 0;
  const s = bodyScale(person);
  const bare = bareArms(person);
  paintClothes(person, (p, rgb) => {
    const ax = Math.abs(p.x);
    const l = lum(rgb);
    if (p.y < 0.115 * s) return o.shoes ? tone(o.shoes, clamp(0.6 + l / 180, 0.6, 1.3)) : null;
    if (bare(p, rgb)) return null;
    if (warmSkin(rgb) && p.y > 1.42 * s && ax < 0.07 * s && Math.abs(p.z) < 0.07 * s) return null;
    const isTop = p.y > 1.0 * s || ax > 0.27 * s;
    const tint = isTop ? o.top : o.bottom;
    if (!tint) return null;
    let shade = clamp(0.45 + l / 150, 0.55, 1.2) * (1 - wearAmt + wearAmt * 2 * wear(p, seed));
    let c = tint;
    if (dirt > 0 && p.y < 0.55 * s) {
      const k = dirt * (1 - p.y / (0.55 * s)) * (0.6 + 0.4 * wear(p, seed + 3));
      c = [tint[0] * (1 - k) + 0.2 * k, tint[1] * (1 - k) + 0.16 * k, tint[2] * (1 - k) + 0.11 * k];
      shade *= 1 - 0.25 * k;
    }
    return tone(c, shade);
  });
}

const boots = (person: THREE.Object3D) =>
  void paintClothes(person, (p, rgb) => (p.y < 0.115 ? tone([0.035, 0.033, 0.032], clamp(0.55 + lum(rgb) / 150, 0.6, 1.35)) : null));

const darkHair = (person: THREE.Object3D, c: RgbColor = [0.1, 0.08, 0.065]) => {
  const hairline = headTop(person) - 0.065;
  paintClothes(person, (p, rgb) => (p.y > hairline ? tone(c, clamp(0.5 + lum(rgb) / 180, 0.5, 1.4)) : null), { materialMatch: /_head$/ });
  paintClothes(person, (_, rgb) => tone(c, clamp(0.4 + lum(rgb) / 120, 0.4, 1.5)), { materialMatch: /_opacity$/ });
};

const clothMat = (c: RgbColor, roughness = 0.85, metalness = 0) =>
  new THREE.MeshStandardMaterial({ color: new THREE.Color().setRGB(c[0], c[1], c[2], THREE.SRGBColorSpace), roughness, metalness });

function frontZ(person: THREE.Object3D, match: RegExp, x: number, y: number, rx = 0.03, ry = 0.025): number | undefined {
  person.updateMatrixWorld(true);
  const v = new THREE.Vector3();
  let best: number | undefined;
  for (const o of person.getObjectsByProperty("isSkinnedMesh", true) as THREE.SkinnedMesh[]) {
    if (!match.test((o.material as THREE.Material).name)) continue;
    o.skeleton.update();
    const pos = o.geometry.getAttribute("position");
    for (let i = 0; i < pos.count; i++) {
      o.getVertexPosition(i, v).applyMatrix4(o.matrixWorld);
      if (Math.abs(v.x - x) <= rx && Math.abs(v.y - y) <= ry && (best === undefined || v.z > best)) best = v.z;
    }
  }
  return best;
}

function starGeometry(outer: number, inner: number, depth: number): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? outer : inner;
    const a = Math.PI / 2 + (i * Math.PI) / 5;
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  shape.closePath();
  return new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false });
}

function attachToHead(person: THREE.Object3D, thing: THREE.Object3D) {
  const head = person.getObjectByName("mixamorigHead");
  if (!head) return;
  thing.traverse((o) => {
    if (o instanceof THREE.Mesh) {
      o.castShadow = true;
      o.receiveShadow = true;
    }
  });
  thing.updateMatrixWorld(true);
  head.attach(thing);
}

function ringed(rings: readonly (readonly [r: number, y: number, lift: number])[], sides = 48): THREE.BufferGeometry {
  const position: number[] = [];
  const index: number[] = [];
  for (const [r, y, lift] of rings)
    for (let i = 0; i <= sides; i++) {
      const a = (i / sides) * Math.PI * 2;
      const front = Math.cos(a);
      position.push(Math.sin(a) * r, y + lift * (0.5 + 0.5 * front) ** 1.5, front * r * 1.13);
    }
  for (let j = 0; j + 1 < rings.length; j++)
    for (let i = 0; i < sides; i++) {
      const a = j * (sides + 1) + i;
      index.push(a, a + sides + 1, a + 1, a + 1, a + sides + 1, a + sides + 2);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

function visorGeometry(r: number): THREE.BufferGeometry {
  const position: number[] = [];
  const index: number[] = [];
  const [across, out] = [28, 6];
  for (let j = 0; j <= out; j++)
    for (let i = 0; i <= across; i++) {
      const a = (i / across - 0.5) * 2.5;
      const reach = 0.058 * Math.max(0, Math.cos(a * 1.22)) ** 0.6 * (j / out);
      position.push(Math.sin(a) * (r + reach * 0.55), -reach * 0.5 - 0.35 * Math.sin(a) ** 2 * reach, Math.cos(a) * r * 1.13 + reach * 0.86);
    }
  for (let j = 0; j < out; j++)
    for (let i = 0; i < across; i++) {
      const a = j * (across + 1) + i;
      index.push(a, a + across + 1, a + 1, a + 1, a + across + 1, a + across + 2);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

function reshapeHead(person: THREE.Object3D, move: (v: THREE.Vector3) => void) {
  const head = person.getObjectByName("mixamorigHead");
  if (!head) return;
  person.updateMatrixWorld(true);
  const at = head.getWorldPosition(new THREE.Vector3());
  const [v, before] = [new THREE.Vector3(), new THREE.Vector3()];
  for (const o of person.getObjectsByProperty("isSkinnedMesh", true) as THREE.SkinnedMesh[]) {
    if (!/_(head|opacity)$/.test((o.material as THREE.Material).name)) continue;
    o.skeleton.update();
    const bone = o.skeleton.bones.indexOf(head as THREE.Bone);
    if (bone < 0) continue;
    const back = head.matrixWorld.clone().multiply(o.skeleton.boneInverses[bone]!).multiply(o.bindMatrix).invert();
    o.geometry = o.geometry.clone();
    const position = o.geometry.getAttribute("position");
    for (let i = 0; i < position.count; i++) {
      o.getVertexPosition(i, v).applyMatrix4(o.matrixWorld).sub(at);
      move(before.copy(v));
      if (before.distanceToSquared(v) < 1e-10) continue;
      before.add(at).applyMatrix4(back);
      position.setXYZ(i, before.x, before.y, before.z);
    }
  }
}

const cropHair = (person: THREE.Object3D) =>
  reshapeHead(person, (v) => {
    if (v.y < 0.085) v.z = Math.max(v.z, -0.058 - 0.045 * clamp((v.y - 0.02) / 0.065, 0, 1));
  });

const underCap = (person: THREE.Object3D) =>
  reshapeHead(person, (v) => {
    if (v.y < 0.095) return;
    const shut = clamp((v.y - 0.095) / 0.025, 0, 1);
    const reach = Math.hypot(v.x, v.z / 1.13);
    const most = 0.115 - 0.025 * shut;
    if (reach > most) {
      v.x *= most / reach;
      v.z *= most / reach;
    }
    v.y = Math.min(v.y, 0.182);
  });

function peakedCap(person: THREE.Object3D, o: { crown: RgbColor; band: RgbColor; visor?: RgbColor; star?: RgbColor; badge?: RgbColor; female?: boolean }) {
  const head = person.getObjectByName("mixamorigHead");
  if (!head) return;
  underCap(person);
  person.updateMatrixWorld(true);
  const at = head.getWorldPosition(new THREE.Vector3());
  const f = o.female ? 0.93 : 1;
  const g = new THREE.Group();
  g.name = "Peaked cap";
  const [bandMat, crownMat, visorMat, cordMat] = [clothMat(o.band, 0.9), clothMat(o.crown, 0.88), clothMat(o.visor ?? BLACK, 0.18), clothMat(o.badge ?? GOLD, 0.4, 0.6)];
  for (const m of [bandMat, crownMat, visorMat]) m.side = THREE.DoubleSide;
  const band = new THREE.Mesh(ringed([[0.0935, 0.118, 0], [0.096, 0.121, 0], [0.0965, 0.152, 0.004]]), bandMat);
  const crown = new THREE.Mesh(ringed([[0.0955, 0.15, 0.004], [0.099, 0.155, 0.006], [0.108, 0.168, 0.012], [0.12, 0.181, 0.02], [0.127, 0.189, 0.024], [0.1285, 0.193, 0.025], [0.1265, 0.197, 0.025], [0.115, 0.199, 0.024], [0.07, 0.201, 0.017], [0, 0.202, 0.01]]), crownMat);
  const visor = new THREE.Mesh(visorGeometry(0.0955), visorMat);
  visor.position.y = 0.13;
  const cord = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(Array.from({ length: 13 }, (_, i) => {
    const a = (i / 12 - 0.5) * 2.7;
    return new THREE.Vector3(Math.sin(a) * 0.098, 0.13 + 0.004 * Math.cos(a), Math.cos(a) * 0.0985 * 1.13);
  })), 30, 0.0028, 6), cordMat);
  g.add(band, crown, visor, cord);
  const front = 0.0965 * 1.13 + 0.002;
  if (o.star) {
    const star = new THREE.Mesh(starGeometry(0.016, 0.0066, 0.004), clothMat(o.star, 0.5));
    star.position.set(0, 0.149, front);
    g.add(star);
  }
  if (o.badge) {
    const badge = new THREE.Mesh(new THREE.SphereGeometry(0.015, 20, 12), clothMat(o.badge, 0.35, 0.7));
    badge.scale.set(1, 1.2, 0.3);
    badge.position.set(0, 0.155, front);
    g.add(badge);
  }
  g.scale.setScalar(f * 0.97);
  g.position.set(0, at.y + 0.006 + 0.12 * (1 - f), at.z + 0.006);
  attachToHead(person, g);
}

function helmetStar(person: THREE.Object3D, color: RgbColor = RED) {
  const head = person.getObjectByName("mixamorigHead");
  const range = meshYRange(person, /_helmet$/);
  if (!head || !range) return;
  person.updateMatrixWorld(true);
  const at = head.getWorldPosition(new THREE.Vector3());
  const y = range[0] + (range[1] - range[0]) * 0.64;
  const z = frontZ(person, /_helmet$/, 0, y, 0.035, 0.03) ?? at.z + 0.12;
  const star = new THREE.Mesh(starGeometry(0.026, 0.011, 0.004), clothMat(color, 0.55));
  star.position.set(0, y, z + 0.003);
  const g = new THREE.Group();
  g.name = "Helmet star";
  g.add(star);
  attachToHead(person, g);
}

function sunglasses(person: THREE.Object3D, female = false) {
  const head = person.getObjectByName("mixamorigHead");
  if (!head) return;
  person.updateMatrixWorld(true);
  const at = head.getWorldPosition(new THREE.Vector3());
  const ey = at.y + 0.109;
  const zl = frontZ(person, /_head$/, 0.034, ey, 0.022, 0.022) ?? at.z + 0.1;
  const zm = Math.max(zl, (frontZ(person, /_head$/, 0, ey + 0.004, 0.006, 0.008) ?? zl) - 0.004);
  const g = new THREE.Group();
  g.name = "Sunglasses";
  const lens = new THREE.MeshStandardMaterial({ color: 0x0b0d0c, roughness: 0.07, metalness: 0.25, side: THREE.DoubleSide });
  const metal = new THREE.MeshStandardMaterial({ color: 0x8d8a80, roughness: 0.3, metalness: 1 });
  const size = female ? 0.94 : 1;
  const wrap = (x: number, y: number, s: number) => new THREE.Vector3(x, ey + y, zm + 0.005 - 7.5 * x * x - 2.2 * y * y - (s * x > 0.055 ? 0.002 : 0));
  const outline = Array.from({ length: 28 }, (_, i) => {
    const a = (i / 28) * Math.PI * 2;
    const [c, n] = [Math.cos(a), Math.sin(a)];
    return [(0.0355 + (0.0265 + (n < 0 ? 0.0015 * n : 0)) * Math.sign(c) * Math.abs(c) ** 0.86) * size, (n > 0 ? 0.0165 * n ** 0.75 : 0.0255 * n * (1 + 0.1 * c)) * size] as const;
  });
  for (const s of [-1, 1]) {
    const middle = [0.0355 * size, -0.004] as const;
    const rings = [0, 0.35, 0.7, 1].map((r) => outline.map(([x, y]) => wrap(s * (middle[0] + (x - middle[0]) * r), middle[1] + (y - middle[1]) * r, s)));
    const surface = new THREE.BufferGeometry().setFromPoints(rings.flat());
    const index: number[] = [];
    for (let j = 0; j < 3; j++) for (let i = 0; i < 28; i++) {
      const [a, b] = [j * 28 + i, j * 28 + ((i + 1) % 28)];
      index.push(a, b, a + 28, b, b + 28, a + 28);
    }
    surface.setIndex(index);
    surface.computeVertexNormals();
    const rim = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(rings[3]!, true), 56, 0.0009, 5, true);
    const hinge = wrap(s * 0.062 * size, 0.008, s);
    const arm = new THREE.TubeGeometry(new THREE.CatmullRomCurve3([hinge, new THREE.Vector3(s * 0.074 * size, ey + 0.009, hinge.z - 0.02), new THREE.Vector3(s * 0.079 * size, ey + 0.006, hinge.z - 0.09)]), 12, 0.0014, 5);
    g.add(new THREE.Mesh(surface, lens), new THREE.Mesh(rim, metal), new THREE.Mesh(arm, metal));
  }
  for (const y of [0.012, 0.004]) g.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([-1, 0, 1].map((s) => wrap(s * 0.0105, y + (s ? 0 : 0.002), 1))), 8, 0.0009, 5), metal));
  attachToHead(person, g);
}

interface Role {
  label: string;
  body: string;
  head?: string;
  wear?: (person: THREE.Object3D) => void;
  without?: readonly ("glasses" | "hat" | "pistol" | "helmet" | "equipment" | "equpiment" | "knife" | "opacity")[];
  ownHands?: true;
  hair?: boolean;
}

const kpaCap = (p: THREE.Object3D, crown: RgbColor = KPA, band: RgbColor = KPA_BAND) =>
  peakedCap(p, { crown, band, visor: BLACK, star: GOLD });

const rokCap = (p: THREE.Object3D, female = false) => peakedCap(p, { crown: ROK, band: WHITE, visor: BLACK, badge: BRASS, female });

const plaCap = (p: THREE.Object3D, crown: RgbColor = PLA) => peakedCap(p, { crown, band: PLA_DARK, visor: BLACK, star: RED });

const policeCap = (p: THREE.Object3D, female = false) => peakedCap(p, { crown: POLICE, band: POLICE_BAND, visor: BLACK, badge: SILVER, female });

const kpaWear = (seed: number, cloth: RgbColor = KPA) => (p: THREE.Object3D) => {
  uniform(p, { cloth, helmet: KPA_DARK, gear: KPA_DARK, seed });
  helmetStar(p);
};

const kpaCapWear = (seed: number, cloth: RgbColor = KPA) => (p: THREE.Object3D) => {
  uniform(p, { cloth, capMesh: true, tabs: RED, buttons: BRASS, buckle: BRASS, seed });
  kpaCap(p, cloth);
};

const rokWear = (seed: number, female = false) => (p: THREE.Object3D) => {
  uniform(p, { cloth: ROK, helmet: [0.045, 0.055, 0.085], band: WHITE, gear: ROK, gloves: WHITE, buckle: BRASS, buttons: BRASS, belt: [0.035, 0.035, 0.04], helmetGloss: 0.22, female, seed });
  sunglasses(p, female);
};

const rokCapWear = (seed: number, female = false) => (p: THREE.Object3D) => {
  uniform(p, { cloth: ROK, capMesh: true, gloves: WHITE, buckle: BRASS, buttons: BRASS, belt: [0.035, 0.035, 0.04], female, seed });
  rokCap(p, female);
  sunglasses(p, female);
};

const ROK_FIELD: readonly RgbColor[] = [[0.2, 0.21, 0.16], [0.33, 0.36, 0.25], [0.4, 0.37, 0.27], [0.47, 0.47, 0.37], [0.25, 0.2, 0.15]];
const rokFieldWear = (seed: number) => (p: THREE.Object3D) =>
  uniform(p, { cloth: ROK_FIELD[1]!, camo: ROK_FIELD, gear: [0.22, 0.24, 0.17], belt: [0.16, 0.17, 0.12], buckle: [0.1, 0.1, 0.09], boots: [0.09, 0.075, 0.06], wear: 0.16, seed });

const plaWear = (seed: number, female = false) => (p: THREE.Object3D) => {
  uniform(p, { cloth: PLA, helmet: PLA_DARK, gear: PLA_DARK, female, seed });
  helmetStar(p);
};

const plaCapWear = (seed: number, officer = false) => (p: THREE.Object3D) => {
  uniform(p, { cloth: PLA, capMesh: true, tabs: officer ? [0.12, 0.16, 0.1] : undefined, buttons: officer ? BRASS : undefined, buckle: officer ? BRASS : LEATHER, seed });
  plaCap(p);
};

const policeWear = (seed: number, female = false) => (p: THREE.Object3D) => {
  uniform(p, { cloth: POLICE, capMesh: true, gear: [0.04, 0.045, 0.055], belt: BLACK, buckle: SILVER, buttons: SILVER, female, seed });
  policeCap(p, female);
};

export const ROLES = {
  kpaSoldier: { label: "KPA border guard", body: "Military_Male_01", head: "Male_Adult_09", hair: false, without: ["knife"], wear: kpaWear(1) },
  kpaSoldierTwo: { label: "KPA border guard", body: "Military_Male_02", head: "Business_Male_02", hair: false, wear: kpaCapWear(2) },
  kpaSoldierThree: { label: "KPA border guard", body: "Military_Male_03", head: "Male_Adult_10", hair: false, wear: kpaWear(3) },
  kpaSoldierFour: { label: "KPA border guard", body: "Military_Male_04", head: "Male_Adult_09", hair: false, wear: kpaWear(4, KPA_DARK) },
  kpaOfficer: { label: "KPA officer", body: "Military_Male_05", head: "Male_Adult_14", hair: false, wear: kpaCapWear(5, KPA_DARK) },
  kpaGuardPost: { label: "KPA guard", body: "Military_Male_06", head: "Male_Adult_10", hair: false, wear: kpaCapWear(6) },
  kpaFemaleGuard: { label: "KPA female guard", body: "Military_Female_01", head: "Female_Adult_11", hair: false, wear: kpaWear(7) },
  kpaFemaleOfficer: {
    label: "KPA female officer",
    body: "Military_Female_02",
    head: "Female_Adult_03",
    hair: false,
    without: ["helmet", "equipment"],
    wear: (p) => {
      uniform(p, { cloth: KPA_DARK, capMesh: true, tabs: RED, buttons: BRASS, buckle: BRASS, female: true, seed: 8 });
      kpaCap(p, KPA_DARK);
    },
  },

  rokSoldier: { label: "ROK JSA guard", body: "Military_Male_01", head: "Male_Adult_09", hair: false, without: ["knife"], wear: rokWear(11) },
  rokSoldierTwo: { label: "ROK JSA guard", body: "Military_Male_01", head: "Business_Male_02", hair: false, without: ["knife"], wear: rokWear(12) },
  rokSoldierThree: { label: "ROK JSA guard", body: "Military_Male_01", head: "Male_Adult_10", hair: false, without: ["knife"], wear: rokWear(13) },
  rokFieldSoldier: { label: "ROK army guard", body: "Military_Male_01", head: "Male_Adult_09", hair: false, wear: rokFieldWear(17) },
  rokFieldSoldierTwo: { label: "ROK army guard", body: "Military_Male_03", head: "Business_Male_02", hair: false, wear: rokFieldWear(18) },
  rokFieldSoldierThree: { label: "ROK army guard", body: "Military_Male_04", head: "Male_Adult_10", hair: false, wear: rokFieldWear(19) },
  rokOfficer: { label: "ROK officer", body: "Military_Male_02", head: "Male_Adult_09", hair: false, wear: rokCapWear(14) },
  rokOfficerTwo: { label: "ROK officer", body: "Military_Male_05", head: "Business_Male_02", hair: false, wear: rokCapWear(15) },
  rokFemaleGuard: { label: "ROK female guard", body: "Military_Female_01", head: "Female_Adult_11", hair: false, wear: rokWear(16, true) },

  plaSoldier: { label: "PLA border guard", body: "Military_Male_02", head: "Male_Adult_10", hair: false, wear: plaCapWear(21) },
  plaSoldierTwo: { label: "PLA border guard", body: "Military_Male_06", head: "Male_Adult_09", hair: false, wear: plaCapWear(22) },
  plaSoldierThree: { label: "PLA border guard", body: "Military_Male_04", head: "Business_Male_02", hair: false, wear: plaWear(23) },
  plaOfficer: { label: "PLA officer", body: "Military_Male_05", head: "Male_Adult_10", hair: false, wear: plaCapWear(24, true) },
  plaFemaleSoldier: { label: "PLA female soldier", body: "Military_Female_02", head: "Female_Adult_03", hair: false, wear: plaWear(25, true) },

  checkpointOfficer: { label: "Chinese checkpoint officer", body: "Security_Male_01", head: "Male_Adult_09", hair: false, wear: policeWear(31) },
  checkpointOfficerTwo: { label: "Chinese checkpoint officer", body: "Security_Male_01", head: "Business_Male_02", hair: false, wear: policeWear(32) },
  checkpointOfficerThree: { label: "Chinese checkpoint officer", body: "Security_Male_01", head: "Male_Adult_10", hair: false, wear: policeWear(33) },
  checkpointOfficerFemale: {
    label: "Chinese checkpoint officer",
    body: "Security_Female_01",
    head: "Female_Adult_11",
    without: ["pistol", "hat"],
    wear: (p) => {
      uniform(p, { cloth: POLICE, gear: [0.04, 0.045, 0.055], belt: BLACK, buckle: SILVER, buttons: SILVER, female: true, seed: 34 });
      policeCap(p, true);
    },
  },

  chineseTourist: { label: "Chinese tourist", body: "Business_Female_02", head: "Female_Adult_03", wear: (p) => civilian(p, { top: [0.42, 0.13, 0.13], bottom: [0.1, 0.1, 0.12], seed: 40 }) },
  chineseTouristTwo: { label: "Chinese tourist", body: "Male_Adult_06", head: "Male_Adult_09", wear: (p) => civilian(p, { top: [0.17, 0.2, 0.24], bottom: [0.12, 0.14, 0.2], seed: 41 }) },
  chineseTouristThree: { label: "Chinese tourist", body: "Female_Adult_14", head: "Female_Adult_11", wear: (p) => civilian(p, { top: [0.66, 0.6, 0.47], bottom: [0.16, 0.2, 0.3], seed: 42 }) },
  chineseTouristFour: { label: "Chinese tourist", body: "Male_Adult_16", head: "Business_Male_02", wear: (p) => civilian(p, { top: [0.2, 0.27, 0.38], bottom: [0.1, 0.11, 0.14], seed: 43 }) },
  chineseTouristFive: { label: "Chinese tourist", body: "Female_Adult_08", head: "Female_Adult_03", wear: (p) => civilian(p, { top: [0.5, 0.33, 0.37], bottom: [0.14, 0.16, 0.22], seed: 44 }) },
  chineseTouristSix: { label: "Chinese tourist", body: "Male_Adult_08", head: "Male_Adult_10", wear: (p) => civilian(p, { top: [0.86, 0.86, 0.82], bottom: [0.14, 0.16, 0.22], seed: 45 }) },
  chineseTouristSeven: { label: "Chinese tourist", body: "Male_Adult_13", head: "Male_Adult_09", wear: (p) => civilian(p, { top: [0.2, 0.22, 0.28], bottom: [0.1, 0.1, 0.12], seed: 46 }) },
  chineseTouristEight: { label: "Chinese tourist", body: "Female_Adult_15", head: "Female_Adult_11", wear: (p) => civilian(p, { top: [0.22, 0.32, 0.45], bottom: [0.1, 0.1, 0.12], seed: 47 }) },
  chineseTouristNine: { label: "Chinese tourist", body: "Male_Adult_20", head: "Business_Male_02", wear: (p) => civilian(p, { top: [0.14, 0.2, 0.34], bottom: [0.14, 0.13, 0.12], seed: 48 }) },
  chineseTouristTen: { label: "Chinese tourist", body: "Female_Adult_17", head: "Female_Adult_03", wear: (p) => civilian(p, { top: [0.82, 0.78, 0.68], bottom: [0.14, 0.16, 0.22], seed: 49 }) },
  touristChild: { label: "Chinese tourist's child", body: "Male_Child_01" },

  chineseFarmer: { label: "Chinese farmer", body: "Construction_Male_02", head: "Male_Adult_10", without: ["hat", "helmet"], wear: (p) => (civilian(p, { top: [0.2, 0.28, 0.4], bottom: [0.14, 0.16, 0.2], wear: 0.18, seed: 51 }), boots(p)) },
  chineseFarmerTwo: { label: "Chinese farmer", body: "Construction_Male_07", head: "Male_Adult_09", without: ["hat", "helmet"], wear: (p) => (civilian(p, { top: [0.3, 0.32, 0.3], bottom: [0.12, 0.13, 0.16], wear: 0.2, seed: 52 }), boots(p)) },
  chineseFarmerWoman: { label: "Chinese farmer", body: "Female_Adult_14", head: "Female_Adult_11", wear: (p) => (civilian(p, { top: [0.28, 0.3, 0.36], bottom: [0.12, 0.12, 0.14], wear: 0.2, seed: 53 }), boots(p)) },
  chineseFarmerOld: { label: "Chinese farmer", body: "Male_Adult_18", head: "Male_Adult_14", wear: (p) => (civilian(p, { top: [0.34, 0.32, 0.26], bottom: [0.1, 0.1, 0.11], wear: 0.22, seed: 54 }), boots(p)) },
  chineseDriver: { label: "Chinese truck driver", body: "Delivery_Male_01", head: "Male_Adult_10", wear: (p) => (civilian(p, { top: [0.5, 0.16, 0.14], bottom: [0.12, 0.14, 0.2], wear: 0.12, seed: 55 }), boots(p)) },
  chineseBoatman: { label: "Chinese boatman", body: "Construction_Male_07", head: "Male_Adult_09", without: ["hat", "helmet"], wear: (p) => (civilian(p, { top: [0.22, 0.24, 0.22], bottom: [0.1, 0.1, 0.11], wear: 0.22, seed: 83 }), boots(p)) },

  northVillager: { label: "North Korean villager", body: "Male_Adult_11", head: "Business_Male_02", wear: (p) => civilian(p, { top: [0.26, 0.24, 0.19], bottom: [0.11, 0.11, 0.11], wear: 0.25, dirt: 0.5, seed: 61 }) },
  northVillagerTwo: { label: "North Korean villager", body: "Female_Adult_09", head: "Female_Adult_03", wear: (p) => civilian(p, { top: [0.3, 0.27, 0.22], bottom: [0.1, 0.1, 0.1], wear: 0.25, dirt: 0.4, seed: 62 }) },
  northVillagerThree: { label: "North Korean villager", body: "Male_Adult_07", head: "Male_Adult_10", wear: (p) => civilian(p, { top: [0.24, 0.23, 0.2], bottom: [0.1, 0.1, 0.1], wear: 0.25, dirt: 0.5, seed: 63 }) },
  northVillagerFour: { label: "North Korean villager", body: "Female_Adult_13", head: "Female_Adult_03", wear: (p) => civilian(p, { top: [0.2, 0.2, 0.2], bottom: [0.1, 0.1, 0.1], wear: 0.25, dirt: 0.4, seed: 64 }) },
  northVillagerFive: { label: "North Korean villager", body: "Male_Adult_20", head: "Male_Adult_09", wear: (p) => civilian(p, { top: [0.22, 0.2, 0.17], bottom: [0.09, 0.09, 0.09], wear: 0.28, dirt: 0.5, seed: 65 }) },
  northVillagerOld: { label: "North Korean villager", body: "Male_Adult_05", head: "Male_Adult_14", wear: (p) => civilian(p, { top: [0.5, 0.46, 0.38], bottom: [0.14, 0.13, 0.11], wear: 0.25, dirt: 0.5, seed: 66 }) },
  northVillagerOldWoman: { label: "North Korean villager", body: "Female_Adult_11", head: "Female_Adult_11", wear: (p) => civilian(p, { top: [0.26, 0.25, 0.22], bottom: [0.1, 0.1, 0.1], wear: 0.28, dirt: 0.4, seed: 67 }) },
  northVillagerWoman: { label: "North Korean villager", body: "Female_Adult_14", head: "Female_Adult_03", wear: (p) => civilian(p, { top: [0.24, 0.22, 0.2], bottom: [0.1, 0.1, 0.1], wear: 0.25, dirt: 0.4, seed: 68 }) },
  northVillagerMan: { label: "North Korean villager", body: "Male_Adult_18", head: "Business_Male_02", wear: (p) => (underCap(p), civilian(p, { top: [0.26, 0.23, 0.18], bottom: [0.12, 0.11, 0.1], wear: 0.25, dirt: 0.5, seed: 69 })) },

  defector: { label: "North Korean defector", body: "Male_Adult_20", head: "Male_Adult_09", wear: (p) => civilian(p, { top: [0.13, 0.13, 0.14], bottom: [0.08, 0.08, 0.085], wear: 0.3, dirt: 0.7, seed: 71 }) },
  defectorTwo: { label: "North Korean defector", body: "Female_Adult_13", head: "Female_Adult_11", wear: (p) => civilian(p, { top: [0.14, 0.13, 0.12], bottom: [0.08, 0.08, 0.08], wear: 0.3, dirt: 0.6, seed: 72 }) },
  defectorThree: { label: "North Korean defector", body: "Male_Adult_18", head: "Business_Male_02", wear: (p) => (underCap(p), civilian(p, { top: [0.12, 0.13, 0.15], bottom: [0.09, 0.09, 0.1], wear: 0.3, dirt: 0.7, seed: 73 })) },
  defectorFour: { label: "North Korean defector", body: "Male_Adult_11", head: "Male_Adult_10", wear: (p) => civilian(p, { top: [0.15, 0.14, 0.12], bottom: [0.08, 0.08, 0.08], wear: 0.3, dirt: 0.7, seed: 74 }) },
  defectorWoman: { label: "North Korean defector", body: "Female_Adult_15", head: "Female_Adult_03", wear: (p) => civilian(p, { top: [0.13, 0.12, 0.12], bottom: [0.08, 0.08, 0.08], wear: 0.3, dirt: 0.6, seed: 75 }) },
  defectorChild: { label: "North Korean child", body: "Male_Child_01", wear: (p) => civilian(p, { top: [0.16, 0.15, 0.14], bottom: [0.09, 0.09, 0.1], wear: 0.3, dirt: 0.6, seed: 76 }) },

  child: { label: "Child", body: "Male_Child_01" },
  childTwo: { label: "Child", body: "Female_Child_01", wear: (p) => (darkHair(p), civilian(p, { top: [0.55, 0.25, 0.28], bottom: [0.14, 0.16, 0.22], seed: 77 })) },
  touristGuide: { label: "Tour guide", body: "Business_Female_03", head: "Female_Adult_11", wear: (p) => civilian(p, { top: [0.12, 0.3, 0.3], bottom: [0.1, 0.1, 0.12], seed: 81 }) },
  boatman: { label: "Boatman", body: "Construction_Male_08", head: "Male_Adult_09", without: ["hat", "helmet"], wear: (p) => (civilian(p, { top: [0.16, 0.2, 0.26], bottom: [0.1, 0.11, 0.13], wear: 0.2, seed: 82 }), boots(p)) },
} as const satisfies Record<string, Role>;
export type RoleName = keyof typeof ROLES;

const CLIPS = {
  stand: ["ual1", "Idle_Loop"],
  talk: ["ual1", "Idle_Talking_Loop"],
  phone: ["ual2", "Idle_TalkingPhone_Loop"],
  arms: ["ual2", "Idle_FoldArms_Loop"],
  walk: ["ual1", "Walk_Loop"],
  stroll: ["ual1", "Walk_Formal_Loop"],
  carry: ["ual2", "Walk_Carry_Loop"],
  push: ["ual1", "Push_Loop"],
  lift: ["ual1", "PickUp_Table"],
  kneel: ["ual1", "Fixing_Kneeling"],
  sit: ["ual1", "Sitting_Idle_Loop"],
  chat: ["ual1", "Sitting_Talking_Loop"],
  drive: ["ual1", "Driving_Loop"],
  reach: ["ual1", "Interact"],
} as const;
export type Act = keyof typeof CLIPS;
const SEATED: readonly Act[] = ["sit", "chat", "drive"];

async function acts(names: readonly Act[]): Promise<Record<string, ActSpec>> {
  const entries = names.map(async (name) => {
    const [file, clip] = CLIPS[name];
    const feet: Feet | undefined = SEATED.includes(name) ? "clip" : undefined;
    return [name, { motion: await motionLibrary(worldUrl(`motion/${file}.glb`)), clip, feet }] as const;
  });
  return Object.fromEntries(await Promise.all(entries));
}

function fixSwappedHair(person: THREE.Object3D) {
  for (const o of person.getObjectsByProperty("isSkinnedMesh", true) as THREE.SkinnedMesh[]) {
    const m = o.material as THREE.MeshStandardMaterial;
    if (!m.name.endsWith("_opacity") || !m.map) continue;
    if (m.map.flipY === false && m.map.colorSpace === THREE.SRGBColorSpace && m.alphaTest > 0) continue;
    const map = m.map.clone();
    map.flipY = false;
    map.colorSpace = THREE.SRGBColorSpace;
    map.needsUpdate = true;
    m.map = map;
    m.alphaTest = 0.35;
    m.transparent = false;
    m.depthWrite = true;
    m.side = THREE.DoubleSide;
    m.needsUpdate = true;
  }
}

export async function makePerson(name: RoleName, size = 1024): Promise<Performer> {
  const role: Role = ROLES[name];
  const look = { realism: { groomHair: true }, maxTextureSize: size };
  const person = await castPerson(worldUrl(`cast/${role.body}.glb`), look);
  if (role.head) {
    swapHead(person, await castPerson(worldUrl(`cast/${role.head}.glb`), look));
    fixSwappedHair(person);
    if (role.head === "Male_Adult_09") cropHair(person);
  }
  const drop = new Set<string>(role.without ?? []);
  if (role.hair === false) drop.add("opacity");
  if (drop.size) {
    for (const o of person.getObjectsByProperty("isSkinnedMesh", true)) {
      const material = (o as THREE.SkinnedMesh).material as THREE.Material;
      for (const w of drop) if (material.name.endsWith(`_${w}`)) o.removeFromParent();
    }
  }
  bareArms(person);
  role.wear?.(person);
  if (role.head && !role.ownHands) matchHands(person);
  person.name = `${role.label} (${name})`;
  person.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    o.castShadow = o.receiveShadow = true;
    o.frustumCulled = false;
    if (/_(body|hat|equipment|helmet)$/.test((o.material as THREE.Material).name)) blackCloth(o.material as THREE.Material);
  });
  return person;
}

const blackCloth = (m: THREE.Material) =>
  void addMaterialHook(m, { id: "korea-border-black-cloth", key: "korea-border-black-cloth", onBeforeCompile: (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace("#include <map_fragment>", "#include <map_fragment>\ndiffuseColor.rgb = 0.026 + 0.974 * diffuseColor.rgb;");
  } });

export interface Extra {
  role: RoleName;
  at?: Cue["at"];
  yaw?: number;
  act?: Act;
  cues?: (Cue & { act: Act })[];
  seed?: number;
  size?: number;
  pose?: (body: Puppet, t: number, person: Performer) => void;
  bring?: (person: Performer, parent: THREE.Object3D) => Promise<(body: Puppet, t: number) => void>;
  busy?: HandSide;
}

export interface People {
  group: THREE.Group;
  objects: [THREE.Object3D, string][];
  warnings: string[];
  update: (t: number) => void;
  dispose: () => void;
}

export async function makePeople(extras: readonly Extra[]): Promise<People> {
  const group = new THREE.Group();
  group.name = "People";
  const everyone = await Promise.all(
    extras.map(async (x, i) => {
      const person = await makePerson(x.role, x.size);
      const seat = new THREE.Group();
      seat.matrixAutoUpdate = false;
      group.add(seat.add(person));
      const cues = x.cues ?? [{ t: 0, at: x.at ?? [0, 0], yaw: x.yaw ?? 0, act: x.act ?? "stand" }];
      const playing = perform(person, await acts([...new Set(cues.map((c) => c.act as Act))]), cues, { seed: x.seed ?? i + 1 });
      const body = puppet(person);
      const brought = await x.bring?.(person, group);
      return {
        person,
        warnings: playing.warnings.map((w) => `${person.name}: ${w}`),
        play(t: number) {
          playing.at(t);
          body.begin();
          x.pose?.(body, t, person);
          brought?.(body, t);
        },
      };
    }),
  );
  return {
    group,
    objects: everyone.map(({ person }) => [person, person.name]),
    warnings: everyone.flatMap((e) => e.warnings),
    update(t) {
      for (const e of everyone) e.play(t);
    },
    dispose() {
      for (const e of everyone) disposePersonClone(e.person);
    },
  };
}
