import { addMaterialHook } from "film-stage/material-hooks";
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

// Rocketbox skin is warm (red well above blue); the camo, cloth and leather around it are not.
const skinLike = ([r, g, b]: RgbColor) => r > 92 && r > g + 6 && g > b + 4 && r - b > 20;

// Low-frequency mottling so dyed cloth reads as worn fabric, not flat paint.
const wear = (p: THREE.Vector3, seed = 0) =>
  0.5 + 0.25 * Math.sin(p.x * 11 + p.y * 7 + seed) + 0.25 * Math.sin(p.z * 13 - p.y * 9 + seed * 1.7);

const BLACK: RgbColor = [0.03, 0.03, 0.034];
const LEATHER: RgbColor = [0.11, 0.075, 0.045];
const BRASS: RgbColor = [0.5, 0.4, 0.18];
const SILVER: RgbColor = [0.62, 0.64, 0.66];
const WHITE: RgbColor = [0.88, 0.88, 0.85];
const RED: RgbColor = [0.62, 0.07, 0.05];
const GOLD: RgbColor = [0.82, 0.66, 0.24];

// Uniform colours (sRGB 0..1) read off real uniforms: KPA olive-khaki, ROK JSA military-police navy, PLA forest olive, Chinese police navy.
const KPA: RgbColor = [0.46, 0.43, 0.27];
const KPA_DARK: RgbColor = [0.37, 0.35, 0.22];
const KPA_BAND: RgbColor = [0.5, 0.09, 0.07];
const ROK: RgbColor = [0.075, 0.095, 0.145];
const PLA: RgbColor = [0.29, 0.37, 0.25];
const PLA_DARK: RgbColor = [0.22, 0.29, 0.2];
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
}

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
    return tone(cloth, shade);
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
      // white block letters on the front of an MP helmet, above the band
      if (u.band && p.z > 0.085 && p.y > bandHi && p.y < bandHi + 0.055 && Math.abs(p.x) < 0.055) return tone(u.band, clamp(0.75 + l / 220, 0.75, 1.15));
      return tone(helmet, clamp(0.5 + l / 160, 0.6, 1.2));
    },
    { materialMatch: /_helmet$/ },
  );
  if (u.helmetGloss) {
    for (const o of person.getObjectsByProperty("isSkinnedMesh", true) as THREE.SkinnedMesh[]) {
      const m = o.material as THREE.MeshStandardMaterial;
      if (!/_helmet$/.test(m.name)) continue;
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

// Rest-pose body height and top of the head, so the same region rules fit adults (~1.6 m) and children (~1.2 m).
const bodyScale = (person: THREE.Object3D) => (meshYRange(person, /_body$/)?.[1] ?? 1.6) / 1.6;
const headTop = (person: THREE.Object3D) => meshYRange(person, /_head$/)?.[1] ?? 1.81;

// Warm skin test for the neck column (hands and forearms are classified by skin weights in armInfo).
const warmSkin = ([r, g, b]: RgbColor) => r > 30 && r > g + 6 && g > b + 2 && r - b > 10;

// Strict skin colour: green well above blue (but not yellow cloth), red not far above green. Rejects red/brown cloth, plaid and yellow.
const skinTexel = ([r, g, b]: RgbColor) => r > g * 1.02 && g > b * 1.15 && g < b * 1.7 && r < g * 1.8;

// Rest-pose voxel grid of the body's hand (1) and forearm (2) vertices, classified by skin weights, not colour.
interface ArmGrid {
  data: Uint8Array;
  nx: number;
  ny: number;
  nz: number;
  cell: number;
  min: THREE.Vector3;
}

const ARM_CELL = 0.02;
const ARM_MIN = new THREE.Vector3(-0.75, 0, -0.35);
const ARM_NX = 75;
const ARM_NY = 95;
const ARM_NZ = 35;

// Grow cells of value `from` into 6-neighbours of value `to`, one snapshot per pass so it cannot flood.
function growCells(data: Uint8Array, from: number, to: number, passes: number) {
  for (let pass = 0; pass < passes; pass++) {
    const src = data.slice();
    for (let z = 1; z < ARM_NZ - 1; z++)
      for (let y = 1; y < ARM_NY - 1; y++)
        for (let x = 1; x < ARM_NX - 1; x++) {
          const i = (z * ARM_NY + y) * ARM_NX + x;
          if (src[i] !== to) continue;
          if (src[i - 1] === from || src[i + 1] === from || src[i - ARM_NX] === from || src[i + ARM_NX] === from || src[i - ARM_NX * ARM_NY] === from || src[i + ARM_NX * ARM_NY] === from) data[i] = from;
        }
  }
}

const armCache = new WeakMap<THREE.Object3D, { grid?: ArmGrid; bare: boolean }>();

// Hands (always bare skin) and whether the forearms are bare too (rolled sleeves: forearm texels are skin-coloured).
// Cached per person: the bare test reads the original body texture, so it must run before any outfit paint.
function armInfo(person: THREE.Object3D): { grid?: ArmGrid; bare: boolean } {
  let info = armCache.get(person);
  if (!info) {
    info = buildArmInfo(person);
    armCache.set(person, info);
  }
  return info;
}

function buildArmInfo(person: THREE.Object3D): { grid?: ArmGrid; bare: boolean } {
  const body = (person.getObjectsByProperty("isSkinnedMesh", true) as THREE.SkinnedMesh[]).find((o) => /_body$/.test((o.material as THREE.Material).name));
  const si = body?.geometry.getAttribute("skinIndex");
  const sw = body?.geometry.getAttribute("skinWeight");
  const uv = body?.geometry.getAttribute("uv");
  if (!body || !si || !sw || !uv) return { bare: false };
  const bones = body.skeleton.bones;
  const isHand = bones.map((b) => /Hand/.test(b.name));
  const isFore = bones.map((b) => /ForeArm$/.test(b.name));
  const data = new Uint8Array(ARM_NX * ARM_NY * ARM_NZ);
  person.updateMatrixWorld(true);
  const toPerson = person.matrixWorld.clone().invert();
  const v = new THREE.Vector3();
  const foreVerts: number[] = [];
  for (let i = 0; i < si.count; i++) {
    let hw = 0;
    let fw = 0;
    for (let k = 0; k < 4; k++) {
      const w = sw.getComponent(i, k);
      if (w <= 0) continue;
      const b = si.getComponent(i, k);
      if (isHand[b]) hw += w;
      else if (isFore[b]) fw += w;
    }
    if (hw <= 0.5 && fw <= 0.5) continue;
    body.getVertexPosition(i, v).applyMatrix4(body.matrixWorld).applyMatrix4(toPerson);
    const ix = Math.floor((v.x - ARM_MIN.x) / ARM_CELL);
    const iy = Math.floor((v.y - ARM_MIN.y) / ARM_CELL);
    const iz = Math.floor((v.z - ARM_MIN.z) / ARM_CELL);
    if (ix < 0 || iy < 0 || iz < 0 || ix >= ARM_NX || iy >= ARM_NY || iz >= ARM_NZ) continue;
    const idx = (iz * ARM_NY + iy) * ARM_NX + ix;
    if (hw > 0.5) data[idx] = 1;
    else {
      if (data[idx] !== 1) data[idx] = 2;
      foreVerts.push(i);
    }
  }
  // forearm grows 2 cells into empty space so triangle centres land inside; the hand is not grown into the forearm,
  // so sleeve texels next to the wrist stay forearm (2) and are painted with the outfit
  growCells(data, 2, 0, 2);
  const grid: ArmGrid = { data, nx: ARM_NX, ny: ARM_NY, nz: ARM_NZ, cell: ARM_CELL, min: ARM_MIN };
  const map = (body.material as THREE.MeshStandardMaterial).map;
  const image = getCanvasDrawableImage(map);
  if (!map || !image || !foreVerts.length) return { grid, bare: false };
  const canvas = document.createElement("canvas");
  canvas.width = image.width;
  canvas.height = image.height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return { grid, bare: false };
  ctx.drawImage(image, 0, 0);
  const px = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  let skin = 0;
  for (const i of foreVerts) {
    const x = Math.min(canvas.width - 1, Math.max(0, Math.floor(uv.getX(i) * canvas.width)));
    const y = Math.min(canvas.height - 1, Math.max(0, Math.floor((map.flipY ? 1 - uv.getY(i) : uv.getY(i)) * canvas.height)));
    const k = (y * canvas.width + x) * 4;
    if (skinTexel([px[k]!, px[k + 1]!, px[k + 2]!])) skin++;
  }
  return { grid, bare: skin / foreVerts.length > 0.6 };
}

function armCell(g: ArmGrid, p: THREE.Vector3): number {
  const ix = Math.floor((p.x - g.min.x) / g.cell);
  const iy = Math.floor((p.y - g.min.y) / g.cell);
  const iz = Math.floor((p.z - g.min.z) / g.cell);
  if (ix < 0 || iy < 0 || iz < 0 || ix >= g.nx || iy >= g.ny || iz >= g.nz) return 0;
  return g.data[(iz * g.ny + iy) * g.nx + ix]!;
}

// Median skin colour of the face texture (strict skin predicate, so hair and lips are ignored).
function faceTone(person: THREE.Object3D): RgbColor | undefined {
  const head = (person.getObjectsByProperty("isSkinnedMesh", true) as THREE.SkinnedMesh[]).find((o) => /_head$/.test((o.material as THREE.Material).name));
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

// Repaint the hand texels to the face's skin tone. Replaces real-actor's matchSkinTone, whose warm-skin test counts
// red and brown cloth as skin, skews the body median and turns hands silver-white.
// Runs after the outfit paint: only texels that are still skin (hands, bare forearms, ungloved hands) are retinted,
// so sleeves, cuffs and white gloves keep the colour the outfit gave them.
function matchHands(person: THREE.Object3D) {
  const face = faceTone(person);
  const { grid, bare } = armInfo(person);
  if (!face || !grid) return;
  const tint: RgbColor = [face[0] / 255, face[1] / 255, face[2] / 255];
  paintClothes(person, (p, rgb) => {
    const arm = armCell(grid, p);
    if ((arm === 1 || (arm === 2 && bare)) && skinTexel(rgb)) return tone(tint, clamp(0.55 + lum(rgb) / 150, 0.6, 1.25));
    return null;
  });
}

// Recolours a civilian outfit by body region: arms and torso above the waist are the top, legs below are the bottom.
// Hands and bare forearms are found from the body's skin weights, not from colour, so dark skin is never dyed with the top.
function civilian(person: THREE.Object3D, o: Civil = {}) {
  const seed = o.seed ?? 0;
  const wearAmt = o.wear ?? 0.1;
  const dirt = o.dirt ?? 0;
  const s = bodyScale(person);
  const { grid, bare } = armInfo(person);
  paintClothes(person, (p, rgb) => {
    const ax = Math.abs(p.x);
    const l = lum(rgb);
    if (p.y < 0.115 * s) return o.shoes ? tone(o.shoes, clamp(0.6 + l / 180, 0.6, 1.3)) : null;
    const arm = grid ? armCell(grid, p) : 0;
    if (arm === 1) return null;
    if (arm === 2 && bare) return null;
    // neck column only, so a warm fur collar or scarf is still recoloured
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

// A peaked service cap (KPA, PLA, ROK MP, Chinese police) built to sit on the rest-pose head and ride the head bone.
function peakedCap(person: THREE.Object3D, o: { crown: RgbColor; band: RgbColor; visor?: RgbColor; star?: RgbColor; badge?: RgbColor; female?: boolean }) {
  const head = person.getObjectByName("mixamorigHead");
  if (!head) return;
  person.updateMatrixWorld(true);
  const at = head.getWorldPosition(new THREE.Vector3());
  const f = o.female ? 0.9 : 1;
  const g = new THREE.Group();
  g.name = "Peaked cap";
  const bandMat = clothMat(o.band, 0.9);
  const crownMat = clothMat(o.crown, 0.88);
  const visorMat = clothMat(o.visor ?? BLACK, 0.32);
  bandMat.side = THREE.DoubleSide;
  crownMat.side = THREE.DoubleSide;
  visorMat.side = THREE.DoubleSide;
  const band = new THREE.Mesh(new THREE.CylinderGeometry(0.097 * f, 0.094 * f, 0.044, 28, 1, true), bandMat);
  band.position.set(0, at.y + 0.15, at.z + 0.004);
  band.scale.z = 1.06;
  const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.124 * f, 0.098 * f, 0.068, 28, 1, true), crownMat);
  crown.position.set(0, at.y + 0.204, at.z + 0.004);
  crown.scale.z = 1.06;
  const top = new THREE.Mesh(new THREE.CircleGeometry(0.124 * f, 28), crownMat);
  top.rotation.x = -Math.PI / 2;
  top.position.set(0, at.y + 0.238, at.z + 0.004);
  top.scale.y = 1.06;
  const visor = new THREE.Mesh(new THREE.CircleGeometry(0.088 * f, 20, 0, Math.PI), visorMat);
  visor.rotation.x = Math.PI / 2 + 0.22;
  visor.position.set(0, at.y + 0.132, at.z + 0.088 * f);
  visor.scale.y = 1.25;
  g.add(band, crown, top, visor);
  const front = at.z + 0.004 + 0.097 * f * 1.06 + 0.004;
  if (o.star) {
    const star = new THREE.Mesh(starGeometry(0.02 * f, 0.0085 * f, 0.004), clothMat(o.star, 0.55));
    star.position.set(0, at.y + 0.15, front);
    g.add(star);
  }
  if (o.badge) {
    const badge = new THREE.Mesh(new THREE.CylinderGeometry(0.014 * f, 0.014 * f, 0.004, 16), clothMat(o.badge, 0.35, 0.7));
    badge.rotation.x = Math.PI / 2;
    badge.position.set(0, at.y + 0.15, front);
    g.add(badge);
  }
  attachToHead(person, g);
}

function helmetStar(person: THREE.Object3D, color: RgbColor = RED) {
  const head = person.getObjectByName("mixamorigHead");
  const range = meshYRange(person, /_helmet$/);
  if (!head || !range) return;
  person.updateMatrixWorld(true);
  const at = head.getWorldPosition(new THREE.Vector3());
  // high on the front dome, above the brow rim, so it never sits over the face
  const y = range[0] + (range[1] - range[0]) * 0.64;
  const z = frontZ(person, /_helmet$/, 0, y, 0.035, 0.03) ?? at.z + 0.12;
  const star = new THREE.Mesh(starGeometry(0.026, 0.011, 0.004), clothMat(color, 0.55));
  star.position.set(0, y, z + 0.003);
  const g = new THREE.Group();
  g.name = "Helmet star";
  g.add(star);
  attachToHead(person, g);
}

// Dark aviator-style sunglasses, the ROK JSA guard's trademark, fitted to the swapped head's brow.
function sunglasses(person: THREE.Object3D, female = false) {
  const head = person.getObjectByName("mixamorigHead");
  if (!head) return;
  person.updateMatrixWorld(true);
  const at = head.getWorldPosition(new THREE.Vector3());
  const ey = at.y + 0.113;
  const zl = frontZ(person, /_head$/, 0.034, ey, 0.022, 0.022) ?? at.z + 0.1;
  const zm = frontZ(person, /_head$/, 0, ey, 0.018, 0.022) ?? zl;
  const g = new THREE.Group();
  g.name = "Sunglasses";
  const lens = new THREE.MeshStandardMaterial({ color: 0x050607, roughness: 0.12, metalness: 0.35 });
  const frame = new THREE.MeshStandardMaterial({ color: 0x0b0b0c, roughness: 0.45, metalness: 0.2 });
  const w = female ? 0.058 : 0.062;
  const h = female ? 0.042 : 0.044;
  for (const s of [-1, 1]) {
    const l = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.006), lens);
    l.position.set(s * 0.034, ey, zl + 0.008);
    const f = new THREE.Mesh(new THREE.BoxGeometry(w + 0.008, h + 0.008, 0.004), frame);
    f.position.set(s * 0.034, ey, zl + 0.004);
    const t = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.008, 0.11), frame);
    t.position.set(s * (0.034 + w / 2 + 0.002), ey + 0.004, zl - 0.045);
    g.add(l, f, t);
  }
  const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.008, 0.006), frame);
  bridge.position.set(0, ey + 0.008, zm + 0.008);
  g.add(bridge);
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

// Gold star on the red KPA cap band (a red star on the red band vanished).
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
  // --- North Korea: KPA border guards and officers ---
  kpaSoldier: { label: "KPA border guard", body: "Military_Male_01", head: "Male_Adult_09", hair: false, without: ["knife"], wear: kpaWear(1) },
  kpaSoldierTwo: { label: "KPA border guard", body: "Military_Male_02", head: "Male_Adult_11", hair: false, wear: kpaCapWear(2) },
  kpaSoldierThree: { label: "KPA border guard", body: "Military_Male_03", head: "Male_Adult_16", hair: false, wear: kpaWear(3) },
  kpaSoldierFour: { label: "KPA border guard", body: "Military_Male_04", head: "Male_Adult_17", hair: false, wear: kpaWear(4, KPA_DARK) },
  kpaOfficer: { label: "KPA officer", body: "Military_Male_05", head: "Male_Adult_17", hair: false, wear: kpaCapWear(5, KPA_DARK) },
  kpaGuardPost: { label: "KPA guard", body: "Military_Male_06", head: "Male_Adult_09", hair: false, wear: kpaCapWear(6) },
  kpaFemaleGuard: { label: "KPA female guard", body: "Military_Female_01", head: "Female_Adult_11", hair: false, wear: kpaWear(7) },
  kpaFemaleOfficer: {
    label: "KPA female officer",
    body: "Military_Female_02",
    head: "Female_Adult_11",
    hair: false,
    without: ["helmet", "equipment"],
    wear: (p) => {
      uniform(p, { cloth: KPA_DARK, capMesh: true, tabs: RED, buttons: BRASS, buckle: BRASS, female: true, seed: 8 });
      kpaCap(p, KPA_DARK);
    },
  },

  // --- South Korea: ROK JSA military police (dark uniform, white gloves and belt, dark helmet, sunglasses) ---
  rokSoldier: { label: "ROK JSA guard", body: "Military_Male_01", head: "Male_Adult_09", hair: false, without: ["knife"], wear: rokWear(11) },
  rokSoldierTwo: { label: "ROK JSA guard", body: "Military_Male_03", head: "Male_Adult_11", hair: false, wear: rokWear(12) },
  rokSoldierThree: { label: "ROK JSA guard", body: "Military_Male_04", head: "Male_Adult_16", hair: false, wear: rokWear(13) },
  rokOfficer: { label: "ROK officer", body: "Military_Male_02", head: "Male_Adult_17", hair: false, wear: rokCapWear(14) },
  rokOfficerTwo: { label: "ROK officer", body: "Military_Male_05", head: "Male_Adult_09", hair: false, wear: rokCapWear(15) },
  rokFemaleGuard: { label: "ROK female guard", body: "Military_Female_01", head: "Female_Adult_11", hair: false, wear: rokWear(16, true) },

  // --- China: PLA border guards and officers ---
  plaSoldier: { label: "PLA border guard", body: "Military_Male_02", head: "Male_Adult_11", hair: false, wear: plaCapWear(21) },
  plaSoldierTwo: { label: "PLA border guard", body: "Military_Male_06", head: "Male_Adult_16", hair: false, wear: plaCapWear(22) },
  plaSoldierThree: { label: "PLA border guard", body: "Military_Male_04", head: "Male_Adult_09", hair: false, wear: plaWear(23) },
  plaOfficer: { label: "PLA officer", body: "Military_Male_05", head: "Business_Male_02", hair: false, wear: plaCapWear(24, true) },
  plaFemaleSoldier: { label: "PLA female soldier", body: "Military_Female_02", head: "Female_Adult_11", hair: false, wear: plaWear(25, true) },

  // --- Chinese checkpoint officers (border inspection police) ---
  checkpointOfficer: { label: "Chinese checkpoint officer", body: "Security_Male_01", head: "Business_Male_02", hair: false, wear: policeWear(31) },
  checkpointOfficerTwo: { label: "Chinese checkpoint officer", body: "Security_Male_01", head: "Male_Adult_16", hair: false, wear: policeWear(32) },
  checkpointOfficerThree: { label: "Chinese checkpoint officer", body: "Security_Male_01", head: "Male_Adult_17", hair: false, wear: policeWear(33) },
  checkpointOfficerFemale: {
    label: "Chinese checkpoint officer",
    body: "Security_Female_01",
    head: "Business_Female_03",
    without: ["pistol"],
    wear: (p) => {
      uniform(p, { cloth: POLICE, hat: POLICE, gear: [0.04, 0.045, 0.055], belt: BLACK, buckle: SILVER, buttons: SILVER, female: true, seed: 34 });
    },
  },

  // --- Chinese tourists ---
  chineseTourist: { label: "Chinese tourist", body: "Business_Female_02", head: "Female_Adult_09", wear: (p) => civilian(p, { top: [0.62, 0.16, 0.14], bottom: [0.1, 0.1, 0.12], seed: 40 }) },
  chineseTouristTwo: { label: "Chinese tourist", body: "Male_Adult_06", head: "Business_Male_02", wear: (p) => civilian(p, { top: [0.72, 0.2, 0.14], bottom: [0.12, 0.14, 0.2], seed: 41 }) },
  chineseTouristThree: { label: "Chinese tourist", body: "Female_Adult_05", head: "Business_Female_03", wear: (p) => civilian(p, { top: [0.85, 0.72, 0.3], bottom: [0.16, 0.2, 0.3], seed: 42 }) },
  chineseTouristFour: { label: "Chinese tourist", body: "Male_Adult_16", head: "Male_Adult_11", wear: (p) => civilian(p, { top: [0.16, 0.34, 0.62], bottom: [0.1, 0.11, 0.14], seed: 43 }) },
  chineseTouristFive: { label: "Chinese tourist", body: "Female_Adult_08", head: "Female_Adult_09", wear: (p) => civilian(p, { top: [0.72, 0.2, 0.36], bottom: [0.14, 0.16, 0.22], seed: 44 }) },
  chineseTouristSix: { label: "Chinese tourist", body: "Male_Adult_08", head: "Male_Adult_09", wear: (p) => civilian(p, { top: [0.86, 0.86, 0.82], bottom: [0.14, 0.16, 0.22], seed: 45 }) },
  chineseTouristSeven: { label: "Chinese tourist", body: "Male_Adult_13", head: "Male_Adult_16", wear: (p) => civilian(p, { top: [0.2, 0.22, 0.28], bottom: [0.1, 0.1, 0.12], seed: 46 }) },
  chineseTouristEight: { label: "Chinese tourist", body: "Female_Adult_15", head: "Female_Adult_11", wear: (p) => civilian(p, { top: [0.16, 0.36, 0.68], bottom: [0.1, 0.1, 0.12], seed: 47 }) },
  chineseTouristNine: { label: "Chinese tourist", body: "Male_Adult_20", head: "Male_Adult_17", wear: (p) => civilian(p, { top: [0.14, 0.2, 0.34], bottom: [0.14, 0.13, 0.12], seed: 48 }) },
  chineseTouristTen: { label: "Chinese tourist", body: "Female_Adult_17", head: "Female_Adult_09", wear: (p) => civilian(p, { top: [0.82, 0.78, 0.68], bottom: [0.14, 0.16, 0.22], seed: 49 }) },
  touristChild: { label: "Chinese tourist's child", body: "Male_Child_01" },

  // --- Chinese farmers, driver, boatman ---
  chineseFarmer: { label: "Chinese farmer", body: "Construction_Male_02", head: "Male_Adult_16", wear: (p) => (civilian(p, { top: [0.2, 0.28, 0.4], bottom: [0.14, 0.16, 0.2], wear: 0.18, seed: 51 }), boots(p)) },
  chineseFarmerTwo: { label: "Chinese farmer", body: "Construction_Male_07", head: "Male_Adult_11", wear: (p) => (civilian(p, { top: [0.3, 0.32, 0.3], bottom: [0.12, 0.13, 0.16], wear: 0.2, seed: 52 }), boots(p)) },
  chineseFarmerWoman: { label: "Chinese farmer", body: "Female_Adult_14", head: "Female_Adult_11", wear: (p) => (civilian(p, { top: [0.28, 0.3, 0.36], bottom: [0.12, 0.12, 0.14], wear: 0.2, seed: 53 }), boots(p)) },
  chineseFarmerOld: { label: "Chinese farmer", body: "Male_Adult_18", head: "Male_Adult_17", wear: (p) => (civilian(p, { top: [0.34, 0.32, 0.26], bottom: [0.1, 0.1, 0.11], wear: 0.22, seed: 54 }), boots(p)) },
  chineseDriver: { label: "Chinese truck driver", body: "Delivery_Male_01", head: "Male_Adult_17", wear: (p) => (civilian(p, { top: [0.5, 0.16, 0.14], bottom: [0.12, 0.14, 0.2], wear: 0.12, seed: 55 }), boots(p)) },
  chineseBoatman: { label: "Chinese boatman", body: "Construction_Male_07", head: "Male_Adult_11", wear: (p) => (civilian(p, { top: [0.22, 0.24, 0.22], bottom: [0.1, 0.1, 0.11], wear: 0.22, seed: 83 }), boots(p)) },

  // --- North Korean villagers: muted, worn, earth tones ---
  northVillager: { label: "North Korean villager", body: "Male_Adult_11", head: "Male_Adult_09", wear: (p) => civilian(p, { top: [0.26, 0.24, 0.19], bottom: [0.11, 0.11, 0.11], wear: 0.25, dirt: 0.5, seed: 61 }) },
  northVillagerTwo: { label: "North Korean villager", body: "Female_Adult_09", wear: (p) => civilian(p, { top: [0.3, 0.27, 0.22], bottom: [0.1, 0.1, 0.1], wear: 0.25, dirt: 0.4, seed: 62 }) },
  northVillagerThree: { label: "North Korean villager", body: "Male_Adult_07", head: "Male_Adult_11", wear: (p) => civilian(p, { top: [0.24, 0.23, 0.2], bottom: [0.1, 0.1, 0.1], wear: 0.25, dirt: 0.5, seed: 63 }) },
  northVillagerFour: { label: "North Korean villager", body: "Female_Adult_13", head: "Business_Female_03", wear: (p) => civilian(p, { top: [0.2, 0.2, 0.2], bottom: [0.1, 0.1, 0.1], wear: 0.25, dirt: 0.4, seed: 64 }) },
  northVillagerFive: { label: "North Korean villager", body: "Male_Adult_20", head: "Male_Adult_16", wear: (p) => civilian(p, { top: [0.22, 0.2, 0.17], bottom: [0.09, 0.09, 0.09], wear: 0.28, dirt: 0.5, seed: 65 }) },
  northVillagerOld: { label: "North Korean villager", body: "Male_Adult_05", head: "Male_Adult_17", wear: (p) => civilian(p, { top: [0.5, 0.46, 0.38], bottom: [0.14, 0.13, 0.11], wear: 0.25, dirt: 0.5, seed: 66 }) },
  northVillagerOldWoman: { label: "North Korean villager", body: "Female_Adult_11", head: "Female_Adult_09", wear: (p) => civilian(p, { top: [0.26, 0.25, 0.22], bottom: [0.1, 0.1, 0.1], wear: 0.28, dirt: 0.4, seed: 67 }) },
  northVillagerWoman: { label: "North Korean villager", body: "Female_Adult_14", head: "Female_Adult_11", wear: (p) => civilian(p, { top: [0.24, 0.22, 0.2], bottom: [0.1, 0.1, 0.1], wear: 0.25, dirt: 0.4, seed: 68 }) },
  northVillagerMan: { label: "North Korean villager", body: "Male_Adult_18", head: "Male_Adult_11", wear: (p) => civilian(p, { top: [0.26, 0.23, 0.18], bottom: [0.12, 0.11, 0.1], wear: 0.25, dirt: 0.5, seed: 69 }) },

  // --- Defectors: worn dark clothes, mud on the legs ---
  defector: { label: "North Korean defector", body: "Male_Adult_20", head: "Male_Adult_09", wear: (p) => civilian(p, { top: [0.13, 0.13, 0.14], bottom: [0.08, 0.08, 0.085], wear: 0.3, dirt: 0.7, seed: 71 }) },
  defectorTwo: { label: "North Korean defector", body: "Female_Adult_13", head: "Female_Adult_09", wear: (p) => civilian(p, { top: [0.14, 0.13, 0.12], bottom: [0.08, 0.08, 0.08], wear: 0.3, dirt: 0.6, seed: 72 }) },
  defectorThree: { label: "North Korean defector", body: "Male_Adult_18", head: "Male_Adult_16", wear: (p) => civilian(p, { top: [0.12, 0.13, 0.15], bottom: [0.09, 0.09, 0.1], wear: 0.3, dirt: 0.7, seed: 73 }) },
  defectorFour: { label: "North Korean defector", body: "Male_Adult_11", head: "Male_Adult_17", wear: (p) => civilian(p, { top: [0.15, 0.14, 0.12], bottom: [0.08, 0.08, 0.08], wear: 0.3, dirt: 0.7, seed: 74 }) },
  defectorWoman: { label: "North Korean defector", body: "Female_Adult_15", head: "Female_Adult_11", wear: (p) => civilian(p, { top: [0.13, 0.12, 0.12], bottom: [0.08, 0.08, 0.08], wear: 0.3, dirt: 0.6, seed: 75 }) },
  defectorChild: { label: "North Korean child", body: "Male_Child_01", wear: (p) => civilian(p, { top: [0.16, 0.15, 0.14], bottom: [0.09, 0.09, 0.1], wear: 0.3, dirt: 0.6, seed: 76 }) },

  // --- Children, guide, boatman ---
  child: { label: "Child", body: "Male_Child_01" },
  childTwo: { label: "Child", body: "Female_Child_01", wear: (p) => (darkHair(p), civilian(p, { top: [0.55, 0.25, 0.28], bottom: [0.14, 0.16, 0.22], seed: 77 })) },
  touristGuide: { label: "Tour guide", body: "Business_Female_03", wear: (p) => civilian(p, { top: [0.12, 0.3, 0.3], bottom: [0.1, 0.1, 0.12], seed: 81 }) },
  boatman: { label: "Boatman", body: "Construction_Male_08", head: "Male_Adult_16", wear: (p) => (civilian(p, { top: [0.16, 0.2, 0.26], bottom: [0.1, 0.11, 0.13], wear: 0.2, seed: 82 }), boots(p)) },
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

// swapHead clones the donor's hair-card texture with a fresh TextureSource (flipY true, linear); restore the GLB's
// flipY false + sRGB and the alpha cut-out so swapped hair cards keep their strands instead of a solid black shell.
function fixSwappedHair(person: THREE.Object3D) {
  for (const o of person.getObjectsByProperty("isSkinnedMesh", true) as THREE.SkinnedMesh[]) {
    const m = o.material as THREE.MeshStandardMaterial;
    if (!/_opacity$/.test(m.name) || !m.map) continue;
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
  }
  const drop = new Set<string>(role.without ?? []);
  if (role.hair === false) drop.add("opacity");
  if (drop.size) {
    for (const o of person.getObjectsByProperty("isSkinnedMesh", true)) {
      const material = (o as THREE.SkinnedMesh).material as THREE.Material;
      for (const w of drop) if (material.name.endsWith(`_${w}`)) o.removeFromParent();
    }
  }
  // classify hands/forearms from the original body texture before any outfit paint (cached for civilian and matchHands)
  armInfo(person);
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
