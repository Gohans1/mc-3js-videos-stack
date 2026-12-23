import { castPerson, type Performer } from "real-actor/perform";
import { recolorAtlas, swapHead } from "real-actor/wardrobe";
import * as THREE from "three";

import { asWritten, type Say } from "./kit";
import { capTextures } from "./texture-budget";
import { worldUrl } from "./url";

type Rgb = [number, number, number];
type Paint = (r: number, g: number, b: number, u: number, v: number) => Rgb | null;

const lum = (r: number, g: number, b: number) => 0.3 * r + 0.59 * g + 0.11 * b;
const dye = (colour: Rgb, l: number, mean: number, lo = 0.45, hi = 1.9): Rgb => {
  const k = Math.min(hi, Math.max(lo, l / mean));
  return [Math.min(236, colour[0] * k), Math.min(236, colour[1] * k), Math.min(236, colour[2] * k)];
};
const hands = (u: number, v: number) => v > 0.815 && (u < 0.262 || u > 0.738);
const shoes = (u: number, v: number) => v > 0.695 && ((u > 0.225 && u < 0.36) || (u > 0.64 && u < 0.775));
const uppers = (u: number, v: number) => v > 0.86 && shoes(u, v);
const tieStrip = (u: number, v: number) => v > 0.855 && u > 0.355 && u < 0.61 && !(u < 0.42 && v > 0.93);
const legs = (u: number, v: number) => v < 0.425 && (u < 0.3 || u > 0.7);

const weave = (u: number, v: number) => {
  const a = Math.abs((((u + v) * 95) % 1) - 0.5);
  const b = Math.abs((((u - v + 2) * 95) % 1) - 0.5);
  return a < 0.13 && b < 0.13;
};

const worsted = (u: number, v: number) => 1 + 0.07 * Math.sin((u + v) * 2048 * Math.PI * 0.45) * Math.sin((u - v) * 2048 * Math.PI * 0.2);

function suit(cloth: Rgb, mean: number, shirt: Rgb, tie: Rgb, opts: { dots?: Rgb; shirtFrom?: number; folds?: number; cuffTo?: number; shoes?: Rgb } = {}): Paint {
  return (r, g, b, u, v) => {
    if (hands(u, v) && r > b + 12) return v < (opts.cuffTo ?? 0) ? shirt : null;
    const l = lum(r, g, b);
    if (uppers(u, v)) return opts.shoes ? dye(opts.shoes, l, 34, 0.4, 2.4) : null;
    if (tieStrip(u, v)) return opts.dots && weave(u, v) ? opts.dots : dye(tie, opts.dots ? 62 + (l - 62) * 0.08 : l + 18, 62, 0.6, 1.5);
    const inShirt = u > 0.27 && u < 0.73 && v > 0.1 && v < 0.64;
    if (inShirt && l > (opts.shirtFrom ?? 78)) return dye(shirt, l, 178, 0.55, 1.12);
    return dye(cloth, mean + (l - mean) * (opts.folds ?? 1), mean).map((c) => c * worsted(u, v)) as Rgb;
  };
}

const bodyCanvas = (person: THREE.Object3D) => {
  let map: THREE.Texture | null = null;
  person.traverse((o) => {
    if (o instanceof THREE.Mesh && (o.material as THREE.Material).name.endsWith("_body")) map = (o.material as THREE.MeshStandardMaterial).map;
  });
  if (!map) throw new Error(`${person.name} has no body atlas`);
  const tex = map as THREE.Texture;
  const canvas = tex.image as HTMLCanvasElement;
  return { tex, canvas, ctx: canvas.getContext("2d")! };
};

function badge(person: THREE.Object3D, words: string) {
  const [first = "", ...rest] = words.split(" ");
  const { tex, canvas, ctx } = bodyCanvas(person);
  const s = canvas.width;
  ctx.save();
  ctx.translate(s * 0.5, s * 0.295);
  ctx.rotate(Math.PI);
  ctx.fillStyle = "#e0ab2c";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `900 ${s * 0.034}px Arial`;
  ctx.fillText(first, 0, 0);
  ctx.fillText(rest.join(" "), 0, s * 0.042);
  ctx.restore();
  tex.needsUpdate = true;
}

type Mask = (u: number, v: number, r: number, g: number, b: number) => number;
const step = THREE.MathUtils.smoothstep;

const hairDye = (colour: Rgb, mean: number, mask: Mask, brightest = 2.1): Paint => (r, g, b, u, v) => {
  const k = mask(u, v, r, g, b);
  if (k <= 0) return null;
  const to = dye(colour, lum(r, g, b), mean, 0.35, brightest);
  return [r + (to[0] - r) * k, g + (to[1] - g) * k, b + (to[2] - b) * k];
};

const oval = (u: number, v: number, cu: number, cv: number, ru: number, rv: number, soft: number) =>
  step(Math.hypot((u - cu) / ru, (v - cv) / rv), 1 - soft, 1 + soft);

const claraHair: Mask = (u, v) => {
  if ((u > 0.76 && v > 0.6) || (u > 0.49 && v > 0.87) || (u > 0.57 && v > 0.8)) return 1;
  const face = oval(u, v, 0.5, 0.36, 0.215, 0.235, 0.09);
  const ears = oval(u, v, 0.245, 0.365, 0.045, 0.075, 0.15) * oval(u, v, 0.755, 0.365, 0.045, 0.075, 0.15);
  const side = Math.abs(u - 0.5);
  const nape = 1 - step(v, 0.4 - 0.12 * step(side, 0.2, 0.36) * step(0.36 - side, 0, 0.14), 0.46);
  return face * ears * nape;
};

const yunaHair: Mask = (u, v, r, g, b) => {
  if (v > 0.8 && u > 0.6) return 1;
  if (v > 0.5) return 0;
  const face = u > 0.36 && u < 0.6 && v > 0.17 ? 0 : 1;
  return face * (1 - step(lum(r, g, b) - 0.12 * (r - b), 92, 128));
};

const groomHair = (mesh: THREE.Mesh) => {
  const geo = mesh.geometry.clone();
  geo.computeBoundingBox();
  const centre = geo.boundingBox!.getCenter(new THREE.Vector3());
  const p = geo.getAttribute("position");
  const normals = new Float32Array(p.count * 3);
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) v.fromBufferAttribute(p, i).sub(centre).normalize().toArray(normals, i * 3);
  geo.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
  mesh.geometry = geo;
  const hair = (mesh.material as THREE.MeshStandardMaterial).clone();
  Object.assign(hair, { normalMap: null, roughness: 0.95, metalness: 0, envMapIntensity: 0.12, specularIntensity: 0.25, alphaTest: 0.35, side: THREE.DoubleSide });
  hair.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace("#include <normal_fragment_begin>", "vec3 normal = normalize(vNormal);\nvec3 nonPerturbedNormal = normal;");
  };
  hair.customProgramCacheKey = () => "hair-cards";
  mesh.material = hair;
};

const BACKGROUND = ["Clara", "Derek", "Yuna", "Leo"];

const finish = (person: Performer, name: string) => {
  person.name = name;
  person.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    o.castShadow = true;
    o.receiveShadow = true;
    o.frustumCulled = false;
    const material = o.material as THREE.MeshPhysicalMaterial;
    if (BACKGROUND.includes(name)) capTextures(o, 1024, material.name.endsWith("_body") ? "data" : "all");
    if (material.name.endsWith("_opacity")) groomHair(o);
    if (material.name.endsWith("_body")) Object.assign(material, { roughness: 0.92, specularIntensity: 0.12 });
  });
  return person;
};

async function dressed(body: string, head: string | null, paint: Paint) {
  const look = { realism: { skin: false } };
  const person = await castPerson(worldUrl(`cast/${body}.glb`), look);
  if (head) swapHead(person, await castPerson(worldUrl(`cast/${head}.glb`), look));
  if (!recolorAtlas(person, /_body$/, paint)) throw new Error(`${body}: no body atlas was recoloured`);
  return person;
}

const noCord: Paint = (r, g, b, u, v) =>
  v > 0.585 && v < 0.73 && u > 0.1 && u < 0.9 && lum(r, g, b) > 4 && (lum(r, g, b) < 118 || r < b + 14) ? [196, 146, 122] : null;

export async function owenSuit() {
  const p = await dressed("Business_Male_02", "Male_Adult_06", suit([26, 33, 52], 47, [170, 196, 220], [138, 20, 30], { dots: [226, 208, 206], shoes: [38, 27, 22] }));
  recolorAtlas(p, /_head$/, noCord);
  return finish(p, "Owen");
}

const SLEEVES = [[0, 0.455, 0.308, 0.223], [0.695, 0.455, 0.305, 0.325]] as const;
const onSleeve = (u: number, v: number) => v > 0.45 && v < 0.84 && (u < 0.31 || u > 0.69);

function softenSleeves(canvas: HTMLCanvasElement, blur: number, flatten: string | null) {
  const c = canvas.getContext("2d")!;
  const s = canvas.width;
  const copy = document.createElement("canvas");
  copy.width = copy.height = s;
  copy.getContext("2d")!.drawImage(canvas, 0, 0);
  for (const [u, v, w, h] of SLEEVES) {
    c.save();
    c.beginPath();
    c.rect(u * s, v * s, w * s, h * s);
    c.clip();
    c.filter = `blur(${blur * s}px)`;
    c.drawImage(copy, 0, 0);
    c.filter = "none";
    if (flatten) {
      c.fillStyle = flatten;
      c.fillRect(u * s, v * s, w * s, h * s);
    }
    c.restore();
  }
}

const INMATE: Rgb = [206, 92, 30];
export async function owenPrisoner() {
  const p = await dressed("Male_Adult_06", null, (r, g, b, u, v) => {
    if (hands(u, v) || shoes(u, v)) return null;
    const l = lum(r, g, b);
    if (legs(u, v)) return dye(INMATE, 70 + (l - 70) * 0.55, 70, 0.5, 1.35);
    if (!(r > 1.9 * g && r > 1.7 * b)) return null;
    return onSleeve(u, v) ? dye(INMATE, 78 + (l - 78) * 0.4, 78, 0.72, 1.2) : dye(INMATE, 78 + (l - 78) * 0.7, 78, 0.5, 1.4);
  });
  softenSleeves(bodyCanvas(p).canvas, 0.0028, null);
  p.traverse((o) => {
    if (!(o instanceof THREE.Mesh) || !(o.material as THREE.Material).name.endsWith("_body")) return;
    const material = o.material as THREE.MeshStandardMaterial;
    const scan = material.normalMap!;
    const canvas = document.createElement("canvas");
    const image = scan.image as ImageBitmap;
    canvas.width = image.width;
    canvas.height = image.height;
    canvas.getContext("2d")!.drawImage(image, 0, 0);
    softenSleeves(canvas, 0.0034, "rgba(128,128,255,0.25)");
    const soft = scan.clone();
    soft.source = new THREE.TextureSource(canvas);
    soft.needsUpdate = true;
    material.normalMap = soft;
  });
  recolorAtlas(p, /_head$/, noCord);
  return finish(p, "Owen in prison");
}

export async function boss() {
  const p = await dressed("Business_Male_01", "Male_Adult_05", suit([42, 46, 56], 25, [226, 228, 230], [62, 12, 22], { folds: 0.4, cuffTo: 0.874 }));
  return finish(p, "Boss");
}

export async function agentA(say: Say = asWritten) {
  const p = await dressed("Business_Male_05", null, suit([39, 40, 44], 32, [214, 214, 212], [30, 32, 40], { shirtFrom: 60, folds: 0.6 }));
  badge(p, say("FEDERAL AGENT"));
  return finish(p, "Agent by the window");
}

export async function agentB(say: Say = asWritten) {
  const p = await dressed("Business_Male_03", "Male_Adult_13", suit([39, 40, 44], 27, [214, 214, 212], [58, 24, 30]));
  recolorAtlas(p, /_head$/, (_r, _g, _b, u, v) => (v > 0.69 && v < 0.8 && u > 0.28 && u < 0.72 ? [196, 196, 194] : null));
  badge(p, say("FEDERAL AGENT"));
  return finish(p, "Agent by the wall");
}

export async function clara() {
  const p = await dressed("Female_Adult_17", null, (r, g, b, u, v) =>
    g > r + 14 && g > b + 8 ? (dye([198, 196, 191], lum(r, g, b), 132, 0.78, 1.08).map((c) => c * worsted(u, v)) as Rgb) : null);
  recolorAtlas(p, /_head$/, hairDye([112, 56, 34], 150, claraHair));
  recolorAtlas(p, /_opacity$/, hairDye([112, 56, 34], 150, (u, v) => (u < 0.36 && v > 0.69 ? 0 : 1)));
  return finish(p, "Clara");
}

export async function derek() {
  const p = await dressed("Male_Adult_12", null, (r, g, b, u, v) => {
    const l = lum(r, g, b);
    if (u > 0.3 && u < 0.67 && v < 0.11 && l > 120) return dye([206, 206, 204], 200 + (l - 200) * 0.3, 200);
    const insideJacket = v > 0.905 && u > 0.27 && u < 0.73;
    if (hands(u, v) || (shoes(u, v) && v < 0.9) || legs(u, v) || (b < r + 2 && !insideJacket)) return null;
    return dye([40, 47, 62], l, 105, 0.5, insideJacket ? 1.1 : 1.7);
  });
  return finish(p, "Derek");
}

function frayRoots(person: THREE.Object3D) {
  person.traverse((o) => {
    if (!(o instanceof THREE.Mesh) || !(o.material as THREE.Material).name.endsWith("_opacity")) return;
    const map = (o.material as THREE.MeshStandardMaterial).map!;
    const canvas = map.image as HTMLCanvasElement;
    const c = canvas.getContext("2d")!;
    const s = canvas.width;
    c.save();
    c.globalCompositeOperation = "destination-out";
    for (const [root, inward, from, to] of [[0.44, 1, 0.31, 0.5], [0.987, -1, 0.125, 0.275]] as const)
      for (let y = Math.floor(from * s); y < to * s; y++) {
        const lock = 0.5 + 0.28 * Math.sin(y * 0.19) + 0.22 * Math.sin(y * 0.071 + 2);
        const length = (0.012 + 0.055 * lock) * s;
        c.fillStyle = "#000000";
        c.fillRect(root * s - (inward > 0 ? 4 : length), y, length + 4, 1);
      }
    c.restore();
    map.needsUpdate = true;
  });
}

export async function yuna() {
  const p = await dressed("Female_Adult_14", null, (r, g, b, u, v) => {
    const l = lum(r, g, b);
    if (v < 0.28 && (u < 0.3 || u > 0.7)) return null;
    if (v > 0.5 && (u < 0.3 || u > 0.7)) return null;
    return l > 34 && r > b + 8 ? dye([24, 104, 78], l, 120, 0.4, 1.7) : null;
  });
  recolorAtlas(p, /_head$/, hairDye([112, 54, 30], 66, yunaHair, 1.45));
  recolorAtlas(p, /_opacity$/, hairDye([112, 54, 30], 66, (u, v) => (u < 0.26 && v > 0.74 ? 0 : 1), 1.45));
  frayRoots(p);
  return finish(p, "Yuna");
}

export async function leo() {
  return finish(await dressed("Business_Male_06", null, (r, g, b, u, v) =>
    lum(r, g, b) > 120 && r < b + 24 ? ([r, g, b].map((c) => c * worsted(u, v)) as Rgb) : null), "Leo");
}
