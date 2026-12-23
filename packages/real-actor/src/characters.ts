import * as THREE from "three";

import { applyFabricWeave } from "./actor-fx";
import { swapRealisticEyes, type SwappedRealisticEyesHandle, type SwapRealisticEyesOptions } from "./eyes";
import { setFace } from "./face";
import { addGrin, type FaceWeights } from "./expressions";
import { type FurCoat, metricSkin, scatterFurCoat } from "./fur";
import { armReach, bendBone, keepHung, legReach } from "./ik";
import { fbm, lerp, smooth } from "./noise";
import { castPerson, motionLibrary, type Performer } from "./perform";
import {
  disposePersonClone,
  isSharedMaterial,
  motionFor,
  stripSharedUserData,
} from "./person";
import { applyRealisticSkin, createFaceGlossMap } from "./skin";
import {
  beardShade,
  browlineShade,
  earShade,
  fadeCut,
  growStrandHair,
  hairlineShade,
  type HairSpec,
  mopCut,
  napeShade,
  type Shade,
} from "./strand-hair";
import { recolorAtlas, swapHead } from "./wardrobe";

export type RGB = [number, number, number];
export type AtlasPaint = (r: number, g: number, b: number, u: number, v: number) => RGB | null;

export interface HideSpec {
  color: string;
  seed: number;
  from: number;
  to: number;
  wide: number;
  cuffs?: boolean;
  count?: number;
}

export interface PersonSpec {
  body: string;
  head?: string;
  neck?: [number, number, number];
  wear: AtlasPaint;
  face?: (beard: Shade) => AtlasPaint;
  hair: HairSpec;
  opacity?: boolean;
  clothes?: (person: Performer) => FurCoat[];
}

export interface CastHumanOptions {
  castBase?: string;
  realisticEyes?: boolean | SwapRealisticEyesOptions;
}

const hex = (c: string): RGB => {
  const n = parseInt(c.slice(1), 16);
  return [n >> 16, (n >> 8) & 255, n & 255];
};
const lum = (r: number, g: number, b: number) => 0.3 * r + 0.59 * g + 0.11 * b;
const dye = (cloth: RGB, light: number, middle: number, keep: number): RGB => {
  const k = THREE.MathUtils.clamp(1 + (light / middle - 1) * keep, 0.35, 1.5);
  return [cloth[0] * k, cloth[1] * k, cloth[2] * k];
};

const KHAKI = hex("#a39572");
const OLIVE = hex("#5b553e");
const BOOT = hex("#3c2a1c");
const CHAMBRAY = hex("#93a2b2");
const DENIM = hex("#425876");
const SOCKS = hex("#3b3c3f");
const GAUZE = hex("#e9e4d8");
const SCALP = hex("#2c1f17");
const IRIS = hex("#3a2a1c");
const CAMO = [hex("#59563a"), hex("#3a3d2a"), hex("#6e5c40"), hex("#8b8160")] as const;
const TROUSERS = hex("#4a3d2c");
const HIDE = hex("#6a4a30");
const LEATHER = hex("#4d3524");
const WEATHERED: RGB = [150, 102, 72];

const isSkin = (r: number, g: number, b: number) => r > 95 && r > b * 1.25 && r - g > 18;
const arms = (r: number, g: number, b: number): RGB => [r * 0.76, g * 0.74, b * 0.66];
const onHand = (u: number, v: number) => v > 0.85 && Math.abs(u - 0.5) > 0.272;

const skinMeshes = (p: THREE.Object3D) =>
  p.getObjectsByProperty("isSkinnedMesh", true) as THREE.SkinnedMesh[];

export const meshOf = (p: THREE.Object3D, part: RegExp): THREE.SkinnedMesh => {
  const found = skinMeshes(p).find((m) => part.test((m.material as THREE.Material).name));
  if (!found) throw new Error(`${p.name} has no ${part} skin`);
  return found;
};

export const tannedFace =
  (gain: RGB) =>
  (beard: Shade): AtlasPaint =>
  (r: number, g: number, b: number, u: number, v: number): RGB | null => {
    if (v > 0.575 + u * 0.55 && u < 0.4) {
      const iris = smooth(Math.hypot(u - 0.263, v - 0.932), 0.0215, 0.0175) * smooth(lum(r, g, b), 20, 45);
      if (!iris) return null;
      const k = lum(r, g, b) / 120;
      return [
        THREE.MathUtils.lerp(r, IRIS[0] * k * 1.5, iris),
        THREE.MathUtils.lerp(g, IRIS[1] * k * 1.5, iris),
        THREE.MathUtils.lerp(b, IRIS[2] * k * 1.5, iris),
      ];
    }
    const l = lum(r, g, b);
    const scalp =
      v < 0.345
        ? Math.max(
            hairlineShade(u, v),
            v > 0.3
              ? smooth(l, 138, 105) *
                  smooth(Math.abs(u - 0.5), 0.19, 0.22) *
                  napeShade(u, v) *
                  (1 - earShade(u, v))
              : 0,
          )
        : 0;
    const under = smooth(beard(u, v) + 0.45 * fbm(u * 420, v * 260, 2), 0.62, 1.1);
    const stubble =
      (1 - under * lerp(0.5, 0.3, smooth(v, 0.412, 0.395) * smooth(Math.abs(u - 0.5), 0.1, 0.07))) *
      (1 - 0.35 * browlineShade(u, v));
    const shade = THREE.MathUtils.clamp(0.6 + (l / 110) * 0.4, 0.7, 1.2);
    return [0, 1, 2].map((i) =>
      THREE.MathUtils.lerp([r, g, b][i]! * gain[i]! * stubble, SCALP[i]! * shade, scalp),
    ) as RGB;
  };

export const weatheredFace =
  (gain: RGB) =>
  (beard: Shade): AtlasPaint =>
  (r: number, g: number, b: number, u: number, v: number): RGB | null => {
    if (v > 0.575 + u * 0.55 && u < 0.4) return null;
    const dark = 1 - 0.5 * beard(u, v);
    return [r * gain[0] * dark, g * gain[1] * dark, b * gain[2] * dark];
  };

export function forearmBandage(u: number, v: number): RGB {
  const turns = (v + u * 0.2) * 58 + 0.12 * fbm(u * 60, v * 60, 2);
  const at = turns - Math.floor(turns);
  const edge = 1 - 0.3 * smooth(at, 0.16, 0) - 0.1 * smooth(at, 0.9, 1);
  const tone = 0.95 + 0.07 * Math.sin(Math.floor(turns) * 2.4);
  const weave = 1 + 0.06 * Math.sin(u * 2600) * Math.sin(v * 2600);
  const k = edge * tone * weave;
  return [GAUZE[0] * k, GAUZE[1] * k, GAUZE[2] * k * 0.98];
}

const cuffed = (p: THREE.Vector3) => {
  const x = Math.abs(p.x);
  const ragged = 0.02 * fbm(p.x * 30, p.y * 30 + p.z * 25, 2);
  return (p.y > 0.9 && x > 0.485 + ragged && x < 0.6) || (x < 0.3 && p.y > 0.12 && p.y < 0.25 + ragged);
};

export const hideCoatFur =
  ({
    color,
    seed,
    from,
    to,
    wide,
    cuffs = false,
    count = 90_000,
  }: HideSpec): NonNullable<PersonSpec["clothes"]> =>
  (person) => {
    const tint = new THREE.Color(color);
    const shade = new THREE.Color();
    const metric = metricSkin(meshOf(person, /_body$/), person);
    let coat: FurCoat;
    try {
      coat = scatterFurCoat(metric.skin, {
        name: "Hide",
        count,
        seed,
        segments: 4,
        minPixels: 1,
        sheen: 0.7,
        through: 0.5,
        rootShade: 0.4,
        loose: 0.8,
        into: person,
        tries: 8,
        density: (p) =>
          cuffs && cuffed(p) ? 2.2 : p.y > from && p.y < to && Math.abs(p.x) < wide ? 1 : 0,
        tuft({ at }, out) {
          const patch = fbm(at.x * 6 + seed, at.y * 5, 3);
          const cuff = cuffs && cuffed(at);
          if (!cuff && (at.y < from + 0.05 + patch * 0.12 || Math.abs(at.x) > wide - 0.02 + patch * 0.04)) {
            return false;
          }
          out.length = 0.034 + 0.026 * smooth(patch, -0.2, 0.4);
          out.flow.set(at.x * 1.5 + patch * 0.8, -1, 0.1);
          out.lift = 0.42;
          out.width = 0.0006;
          out.stray = 1.1;
          out.tint = shade.copy(tint).multiplyScalar(0.75 + patch * 0.9);
          out.root = 0.5;
          out.tip = 1.35;
          return true;
        },
      });
    } catch (err) {
      metric.dispose();
      throw err;
    }
    const baseDispose = coat.coat.dispose.bind(coat.coat);
    let disposed = false;
    coat.coat.dispose = () => {
      if (disposed) return;
      disposed = true;
      baseDispose();
      metric.dispose();
    };
    return [coat];
  };

export const kurtaHidePaint =
  (skin: RGB): AtlasPaint =>
  (r: number, g: number, b: number, u: number, v: number): RGB | null => {
    const l = lum(r, g, b);
    const side = u < 0.33 || u > 0.67;
    if (side && v < 0.43) {
      const worn =
        0.72 + 0.7 * fbm(u * 14, v * 9, 4) - 0.3 * smooth(Math.abs(fbm(u * 34 + 5, v * 7, 3)), 0.09, 0);
      return dye([LEATHER[0] * worn, LEATHER[1] * worn, LEATHER[2] * worn], l, 190, 1);
    }
    if (side && v > 0.43 && v < 0.84 && (u < 0.27 || u > 0.73)) {
      const dirt = 0.8 + 0.5 * fbm(u * 26, v * 26, 4) + 0.22 * fbm(u * 180, v * 180, 2);
      return dye([skin[0] * dirt, skin[1] * dirt * 0.96, skin[2] * dirt * 0.9], l, 205, 0.6);
    }
    if (v > 0.83 && (u < 0.26 || u > 0.74)) {
      return [(r * skin[0]) / 165, (g * skin[1]) / 110, (b * skin[2]) / 76];
    }
    if (v > 0.68 && (u < 0.38 || u > 0.62) && l < 150) return dye(LEATHER, l, 60, 0.6);
    const grain = 0.82 + 0.6 * fbm(u * 20 + 7, v * 20, 4);
    return dye([HIDE[0] * grain, HIDE[1] * grain, HIDE[2] * grain], l, 205, 1);
  };

const keeperHair: HairSpec = {
  color: "#35241a",
  seed: 41,
  scalp: { count: 150_000, cut: fadeCut, dark: 0.045, line: hairlineShade },
  beard: { count: 44_000, cheek: 0.0045, chin: 0.013 },
  brows: 2500,
};

export const KEEPER: PersonSpec = {
  body: "Male_Adult_11",
  hair: keeperHair,
  face: tannedFace([0.82, 0.8, 0.7]),
  wear(r, g, b, u, v) {
    const l = lum(r, g, b);
    const side = u < 0.32 || u > 0.68;
    if (side && v < 0.432) return dye(OLIVE, l, 105, 0.5);
    if (onHand(u, v) || (side && v > 0.58 && isSkin(r, g, b))) return arms(r, g, b);
    const shoe = v > 0.875 ? 0.13 : 0.165;
    if (v > 0.7 && Math.abs(u - 0.5) > shoe && Math.abs(u - 0.5) < 0.3) return dye(BOOT, l, 45, 0.7);
    return dye(KHAKI, l, 44, 0.42);
  },
};

export const POACHER: PersonSpec = {
  body: "Male_Adult_11",
  head: "Male_Adult_05",
  hair: {
    color: "#2b1d14",
    seed: 88,
    scalp: { count: 60_000, cut: fadeCut, dark: 0.045, line: hairlineShade },
    beard: { count: 30_000, cheek: 0.008, chin: 0.03 },
    brows: 2400,
  },
  face: tannedFace([0.8, 0.74, 0.64]),
  wear(r, g, b, u, v) {
    const l = lum(r, g, b);
    const side = u < 0.32 || u > 0.68;
    if (side && v < 0.432) return dye(TROUSERS, l, 105, 0.5);
    if (onHand(u, v) || (side && v > 0.58 && isSkin(r, g, b))) return arms(r, g, b);
    const shoe = v > 0.875 ? 0.13 : 0.165;
    if (v > 0.7 && Math.abs(u - 0.5) > shoe && Math.abs(u - 0.5) < 0.3) return dye(BOOT, l, 45, 0.7);
    const blot = fbm(u * 11 + 4, v * 7, 3) + 0.35 * fbm(u * 31, v * 23 + 9, 2);
    return dye(CAMO[blot < -0.12 ? 1 : blot < 0.08 ? 0 : blot < 0.26 ? 2 : 3]!, l, 44, 0.42);
  },
};

export function atHomeSpec(opts: { bandage?: boolean } = {}): PersonSpec {
  const showBandage = opts.bandage ?? true;
  return {
    ...KEEPER,
    wear(r, g, b, u, v) {
      const l = lum(r, g, b);
      const side = u < 0.32 || u > 0.68;
      if (side && v < 0.432) return dye(DENIM, l, 105, 0.6);
      if (showBandage && u > 0.69 && v > 0.645 && v < 0.79 && Math.abs(u - 0.5) > 0.255) {
        return forearmBandage(u, v);
      }
      const across = Math.abs(u - 0.5);
      if (
        v > 0.7 &&
        across > (v > 0.875 ? 0.13 : 0.165) &&
        across < (v > 0.875 ? 0.272 : 0.255)
      ) {
        return dye(SOCKS, 40, 40, 1);
      }
      if (onHand(u, v) || (side && v > 0.58 && isSkin(r, g, b))) return arms(r, g, b);
      return dye(CHAMBRAY, l, 44, 0.5);
    },
  };
}

export const AT_HOME: PersonSpec = atHomeSpec({ bandage: true });

export const HELPER: PersonSpec = {
  body: "Male_Adult_08",
  hair: { color: "#3a2618", seed: 52 },
  opacity: true,
  wear(r, g, b, u, v) {
    const l = lum(r, g, b);
    const side = u < 0.3 || u > 0.7;
    if (side && v < 0.45) return dye(OLIVE, l, 42, 0.5);
    if (side && v > 0.72 && isSkin(r, g, b)) return [r * 0.92, g * 0.9, b * 0.88];
    if (l < 70 && v > 0.65) return dye(BOOT, l, 30, 0.6);
    return dye(KHAKI, l, 160, 0.8);
  },
};

export const HANDLER: PersonSpec = {
  body: "Female_Adult_08",
  hair: { color: "#140e0b", seed: 63 },
  opacity: true,
  face: () => (r, g, b, u, v) => {
    if (v > 0.575 + u * 0.55 && u < 0.3) return null;
    return isSkin(r, g, b) || lum(r, g, b) > 80
      ? [r * 0.56, g * 0.47, b * 0.4]
      : [r * 0.55, g * 0.5, b * 0.48];
  },
  wear(r, g, b, u, v) {
    const l = lum(r, g, b);
    if (v > 0.58 && (u < 0.33 || u > 0.67)) return dye(OLIVE, l, 80, 0.45);
    if (u < 0.32 || u > 0.67) {
      return isSkin(r, g, b) ? [r * 0.56, g * 0.47, b * 0.4] : dye(BOOT, l, 45, 0.6);
    }
    return v < 0.76 ? dye(KHAKI, l, 138, 0.35) : null;
  },
};

export const HUNTER: PersonSpec = {
  body: "Male_Adult_15",
  head: "Male_Adult_11",
  hair: {
    color: "#46301f",
    seed: 71,
    scalp: { count: 60_000, cut: mopCut(0.15, 0.1), dark: 0.4 },
    beard: { count: 44_000, cheek: 0.02, chin: 0.06 },
    brows: 2600,
  },
  face: weatheredFace([0.74, 0.7, 0.62]),
  wear: kurtaHidePaint(WEATHERED),
  clothes: hideCoatFur({ color: "#6b5a46", seed: 5, from: 0.5, to: 1.46, wide: 0.27, cuffs: true }),
};

export const GATHERER: PersonSpec = {
  body: "Female_Adult_08",
  hair: { color: "#2a1a10", seed: 93 },
  opacity: true,
  face: weatheredFace([0.8, 0.74, 0.66]),
  wear(r, g, b, u, v) {
    const l = lum(r, g, b);
    if (v > 0.58 && (u < 0.33 || u > 0.67)) return dye(LEATHER, l, 80, 0.6);
    if (v < 0.28 && l < 90) return dye(LEATHER, l, 60, 0.6);
    if (isSkin(r, g, b) || u < 0.32 || u > 0.67) return [r * 0.76, g * 0.7, b * 0.62];
    return dye(HIDE, l, 130, 0.5);
  },
  clothes: hideCoatFur({ color: "#85705a", seed: 14, from: 0.8, to: 1.36, wide: 0.21 }),
};

export const CHARACTER_PRESETS = {
  KEEPER,
  AT_HOME,
  HUNTER,
  GATHERER,
  POACHER,
  HELPER,
  HANDLER,
} as const;

function applyHumanSkinFinish(person: THREE.Object3D): void {
  const gloss = createFaceGlossMap({
    skinRoughness: 186 / 255,
    eyeRoughness: 24 / 255,
    lipRoughness: 100 / 255,
  });
  const cloned = new Map<THREE.Material, THREE.Material>();
  const ensureOwnMaterial = (mat: THREE.Material): THREE.Material => {
    if (!isSharedMaterial(mat)) return mat;
    let copy = cloned.get(mat);
    if (!copy) {
      copy = mat.clone();
      stripSharedUserData(copy);
      cloned.set(mat, copy);
    }
    return copy;
  };
  const finishOne = (raw: THREE.Material): THREE.Material => {
    const material = ensureOwnMaterial(raw) as THREE.MeshPhysicalMaterial;
    material.specularIntensityMap = material.specularColorMap = null;
    material.specularColor?.set(1, 1, 1);
    if (material.name.endsWith("_body")) {
      material.roughness = 0.88;
      material.specularIntensity = 0.5;
    }
    if (material.name === "neck") material.roughness = 0.7;
    if (material.name.endsWith("_head")) {
      material.roughness = 1;
      material.specularIntensity = 0.36;
      material.roughnessMap = gloss;
    }
    return material;
  };
  for (const m of skinMeshes(person)) {
    if (Array.isArray(m.material)) m.material = m.material.map(finishOne);
    else if (m.material) m.material = finishOne(m.material);
  }
}

function resolveCastModelUrl(id: string, castBase = "cast"): string {
  if (id.includes("/") || /\.glb$/i.test(id)) return id;
  return `${castBase.replace(/\/$/, "")}/${id}.glb`;
}

export async function castHuman(
  name: string,
  spec: PersonSpec,
  opts: CastHumanOptions = {},
) {
  const person = await castPerson(resolveCastModelUrl(spec.body, opts.castBase), {
    realism: false,
    eagerMorphs: true,
    leanFace: false,
  });
  let head: ReturnType<typeof metricSkin> | undefined;
  let hairCoats: FurCoat[] = [];
  let worn: FurCoat[] = [];
  let skinHandle: ReturnType<typeof applyRealisticSkin> | undefined;
  let fabricHandle: ReturnType<typeof applyFabricWeave> | undefined;
  let swappedEyes: SwappedRealisticEyesHandle | undefined;
  try {
    if (spec.head) {
      const donor = await castPerson(resolveCastModelUrl(spec.head, opts.castBase), {
        realism: false,
        eagerMorphs: true,
        leanFace: false,
      });
      try {
        person.updateMatrixWorld(true);
        donor.updateMatrixWorld(true);
        swapHead(person, donor, { headPattern: /_(head|opacity)$/, keepNeck: spec.neck });
      } finally {
        disposePersonClone(donor);
      }
    }
    person.name = name;
    for (const m of skinMeshes(person)) {
      const mats = Array.isArray(m.material) ? m.material : [m.material];
      if (mats.some((mat) => mat?.name.endsWith("_opacity")) && !spec.opacity) m.visible = false;
      m.castShadow = m.receiveShadow = true;
      m.frustumCulled = false;
    }
    recolorAtlas(person, /_body$/, spec.wear);
    if (spec.face) {
      recolorAtlas(person, /_head$/, spec.face(spec.hair.beard ? beardShade : () => 0));
    }
    applyHumanSkinFinish(person);
    const headMesh = meshOf(person, /_head$/);
    if (headMesh.morphTargetDictionary?.grin === undefined) {
      addGrin(headMesh);
    }
    head = metricSkin(headMesh, person);
    hairCoats = growStrandHair(head, spec.hair, person);
    worn = spec.clothes?.(person) ?? [];
    const coats = [...hairCoats, ...worn];
    skinHandle = applyRealisticSkin(headMesh, {
      sebumStrength: 0,
      sssStrength: 0.28,
      poreStrength: 0.3,
      translucency: 0.05,
    });
    if (
      headMesh.morphTargetDictionary?.grin !== undefined &&
      headMesh.geometry.userData.grin === undefined
    ) {
      headMesh.geometry.userData.grin = headMesh.morphTargetDictionary.grin;
    }
    fabricHandle = applyFabricWeave(meshOf(person, /_body$/), {
      kind: "twill",
      repeat: 60,
      normalScale: 0.25,
      sheen: 0,
    });
    if (opts.realisticEyes) {
      swappedEyes = swapRealisticEyes(
        person,
        typeof opts.realisticEyes === "object" ? opts.realisticEyes : {},
      );
    }
    const left = armReach(person, "Left");
    const right = armReach(person, "Right");
    const leftLeg = legReach(person, "Left");
    const rightLeg = legReach(person, "Right");
    const bend = Object.fromEntries(
      ["Hips", "Spine", "Spine1", "Spine2", "Neck", "Head", "LeftHand", "RightHand"].map((b) => [
        b,
        bendBone(person, b),
      ]),
    ) as Record<
      "Hips" | "Spine" | "Spine1" | "Spine2" | "Neck" | "Head" | "LeftHand" | "RightHand",
      ReturnType<typeof bendBone>
    >;
    const headRef = head;
    const skinRef = skinHandle;
    const fabricRef = fabricHandle;
    const eyesRef = swappedEyes;
    let disposed = false;
    return {
      person,
      coats,
      eyes: eyesRef,
      left,
      right,
      leftLeg,
      rightLeg,
      bend,
      face(weights: Record<string, number>) {
        if (disposed) return;
        setFace(person, weights);
        const moved = headRef.morphed();
        for (const c of hairCoats) c.follow?.(moved);
      },
      dispose() {
        if (disposed) return;
        disposed = true;
        for (const c of coats) c.coat.dispose();
        headRef.dispose();
        skinRef.dispose();
        fabricRef.dispose();
        eyesRef?.dispose();
        disposePersonClone(person);
      },
    };
  } catch (err) {
    for (const c of hairCoats) c.coat.dispose();
    for (const c of worn) c.coat.dispose();
    head?.dispose();
    skinHandle?.dispose();
    fabricHandle?.dispose();
    swappedEyes?.dispose();
    disposePersonClone(person);
    throw err;
  }
}

export type Human = Awaited<ReturnType<typeof castHuman>>;

export const bilateralFace = (name: string, v: number): FaceWeights => ({
  [`${name}Left`]: v,
  [`${name}Right`]: v,
});

export const startledFear = (k: number): FaceWeights => ({
  browInnerUp: 0.9 * k,
  jawOpen: 0.34 * k,
  ...bilateralFace("eyeWide", 0.9 * k),
  ...bilateralFace("mouthStretch", 0.5 * k),
  ...bilateralFace("mouthFrown", 0.3 * k),
});

export const gentleSmile = (k: number): FaceWeights => ({
  grin: Math.min(1.1, k * 1.05),
  ...bilateralFace("mouthUpperUp", 0.22 * smooth(k, 0.5, 1)),
  ...bilateralFace("cheekSquint", 0.4 * k),
  ...bilateralFace("eyeSquint", 0.3 * k),
  ...bilateralFace("browOuterUp", 0.15 * k),
});

export const blinkPulse = (t: number, when: readonly number[]): FaceWeights =>
  bilateralFace("eyeBlink", Math.max(0, ...when.map((w) => 1 - Math.abs(t - w) / 0.085)));

export function mixFaces(...faces: FaceWeights[]): FaceWeights {
  const out: FaceWeights = {};
  for (const f of faces) {
    for (const [name, v] of Object.entries(f)) {
      out[name] = Math.max(out[name] ?? 0, v);
    }
  }
  return out;
}

export type ActorMix = [clip: string, time: number, weight?: number][];
export type Travel = "keep" | "sway" | "none";

type TrackKind = "position" | "quaternion" | "scale";
interface ClipPart {
  slot: number;
  kind: TrackKind;
  at: { evaluate(t: number): ArrayLike<number> };
}
interface ClipSlot {
  bone: THREE.Object3D;
  kind: TrackKind;
  rest: Float64Array;
  sum: Float64Array;
  weight: number;
}

const _cpQ = new THREE.Quaternion();
const _cpP = new THREE.Quaternion();

export class ActorClipPlayer {
  readonly lengths = new Map<string, number>();
  private readonly slots: ClipSlot[] = [];
  private readonly index = new Map<THREE.Object3D, number>();
  private readonly clips = new Map<string, ClipPart[]>();

  constructor(
    private readonly model: THREE.Object3D,
    bones: Iterable<THREE.Object3D>,
  ) {
    for (const bone of bones) {
      this.index.set(bone, this.slots.length);
      for (const kind of ["position", "quaternion", "scale"] as const) {
        const rest = Float64Array.from(bone[kind].toArray());
        this.slots.push({ bone, kind, rest, sum: new Float64Array(rest.length), weight: 0 });
      }
    }
  }

  add(name: string, clip: THREE.AnimationClip): void {
    const parts: ClipPart[] = [];
    for (const track of clip.tracks) {
      const { nodeName, propertyName } = THREE.PropertyBinding.parseTrackName(track.name);
      const bone = this.model.getObjectByName(nodeName);
      const first = bone && this.index.get(bone);
      if (first === undefined) continue;
      const kind = propertyName as TrackKind;
      const offset = (["position", "quaternion", "scale"] as const).indexOf(kind);
      if (offset < 0) continue;
      const result = new Float32Array(track.getValueSize());
      parts.push({
        slot: first + offset,
        kind,
        at:
          kind === "quaternion"
            ? new THREE.QuaternionLinearInterpolant(track.times, track.values, 4, result)
            : new THREE.LinearInterpolant(track.times, track.values, 3, result),
      });
    }
    if (!parts.length) throw new Error(`clip ${name} moves no bone of ${this.model.name}`);
    this.clips.set(name, parts);
    this.lengths.set(name, clip.duration);
  }

  play(mix: ActorMix): void {
    for (const s of this.slots) s.weight = 0;
    for (const [name, time, weight = 1] of mix) {
      if (weight <= 0) continue;
      const parts = this.clips.get(name);
      if (!parts) {
        throw new Error(`${this.model.name} has no clip ${name}: ${[...this.clips.keys()].join(" ")}`);
      }
      const length = this.lengths.get(name)!;
      const t =
        length > 0
          ? time < 0 || time > length
            ? THREE.MathUtils.euclideanModulo(time, length)
            : time
          : 0;
      for (const part of parts) this.blend(this.slots[part.slot]!, part.at.evaluate(t), weight);
    }
    for (const s of this.slots) {
      if (s.weight < 1) this.blend(s, s.rest, 1 - s.weight);
      s.bone[s.kind].fromArray(s.sum as unknown as number[]);
    }
  }

  private blend(s: ClipSlot, value: ArrayLike<number>, weight: number): void {
    s.weight += weight;
    if (s.weight === weight) {
      for (let i = 0; i < s.sum.length; i++) s.sum[i] = value[i]!;
      return;
    }
    const k = weight / s.weight;
    if (s.kind === "quaternion") {
      _cpQ.fromArray(s.sum as unknown as number[]).slerp(_cpP.fromArray(value as number[]), k);
      s.sum.set([_cpQ.x, _cpQ.y, _cpQ.z, _cpQ.w]);
    } else {
      for (let i = 0; i < s.sum.length; i++) {
        s.sum[i] = s.sum[i]! + (value[i]! - s.sum[i]!) * k;
      }
    }
  }
}

const HIPS = "mixamorigHips";

function stripActorClipTravel(person: THREE.Object3D, clip: THREE.AnimationClip, travel: Travel): void {
  const track = clip.tracks.find((t) => t.name === `${HIPS}.position`);
  if (!track || travel === "keep") return;
  const toPerson = person.matrixWorld
    .clone()
    .invert()
    .multiply(person.getObjectByName(HIPS)!.parent!.matrixWorld);
  const back = toPerson.clone().invert();
  const n = track.times.length;
  const at = Array.from({ length: n }, (_, i) =>
    new THREE.Vector3().fromArray(track.values, i * 3).applyMatrix4(toPerson),
  );
  const drift = at[n - 1]!.clone().sub(at[0]!);
  at.forEach((p, i) => {
    const k = n > 1 ? i / (n - 1) : 0;
    const out =
      travel === "none"
        ? new THREE.Vector3(0, p.y, 0)
        : new THREE.Vector3(p.x - at[0]!.x - drift.x * k, p.y, p.z - at[0]!.z - drift.z * k);
    out.applyMatrix4(back).toArray(track.values, i * 3);
  });
}

function resolveMotionUrl(file: string, motionBase = "motion/mixamo"): string {
  if (file.includes("/") || /\.(fbx|glb)$/i.test(file)) return file;
  return `${motionBase.replace(/\/$/, "")}/${file}.fbx`;
}

export async function teachActor<H extends { person: THREE.Object3D }>(
  human: H,
  moves: Record<string, [file: string, travel?: Travel]>,
  opts: { motionBase?: string } = {},
) {
  const { person } = human;
  person.updateMatrixWorld(true);
  const bones: THREE.Bone[] = [];
  person.traverse((o) => {
    if (o instanceof THREE.Bone) bones.push(o);
  });
  const player = new ActorClipPlayer(person, bones);
  const libraries = await Promise.all(
    Object.values(moves).map(([file]) => motionLibrary(resolveMotionUrl(file, opts.motionBase))),
  );
  Object.entries(moves).forEach(([name, [, travel = "none"]], i) => {
    const { clips, source, rig } = libraries[i]!;
    const clip = motionFor(person, clips[0]!, source, rig);
    stripActorClipTravel(person, clip, travel);
    player.add(name, clip);
  });
  return Object.assign(human, {
    play: (mix: ActorMix) => player.play(mix),
    lengths: player.lengths,
  });
}

export type Actor = Awaited<ReturnType<typeof teachActor<Human>>>;

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const UP = V(0, 1, 0);
const bone = (a: { person: THREE.Object3D }, name: string) =>
  a.person.getObjectByName(`mixamorig${name}`) ?? a.person.getObjectByName(name)!;

export function actorBoneAt(a: { person: THREE.Object3D }, name: string, offset = V()): THREE.Vector3 {
  const b = bone(a, name);
  b.updateWorldMatrix(true, false);
  return V().setFromMatrixPosition(b.matrixWorld).add(offset);
}

const actorGazes = new WeakMap<THREE.Object3D, THREE.Vector3>();

export function learnActorGaze(a: { person: THREE.Object3D }): THREE.Vector3 {
  a.person.updateMatrixWorld(true);
  const head = bone(a, "Head");
  const g = V(0, 0, 1)
    .transformDirection(a.person.matrixWorld)
    .transformDirection(head.matrixWorld.clone().invert());
  actorGazes.set(a.person, g);
  return g.clone();
}

export function putActor(
  a: { person: THREE.Object3D; play(mix: ActorMix): void },
  x: number,
  y: number,
  z: number,
  yaw: number,
  mix: ActorMix,
): void {
  a.person.position.set(x, y, z);
  a.person.rotation.set(0, yaw, 0);
  a.play(mix);
  a.person.updateMatrixWorld(true);
}

const leftOf = (a: { person: THREE.Object3D }) =>
  V(Math.cos(a.person.rotation.y), 0, -Math.sin(a.person.rotation.y));

export function bendActor(
  a: Pick<Human, "person" | "bend">,
  forward: number,
  left = 0,
  twist = 0,
  opts?: { legsFollow?: boolean },
): void {
  const across = leftOf(a);
  const ahead = V(Math.sin(a.person.rotation.y), 0, Math.cos(a.person.rotation.y));
  const turn = () => {
    for (const [name, k] of [
      ["Spine", 0.4],
      ["Spine1", 0.33],
      ["Spine2", 0.27],
    ] as const) {
      a.bend[name](across, forward * k);
      a.bend[name](ahead, -left * k);
      a.bend[name](UP, twist * k);
    }
  };
  if (opts?.legsFollow) turn();
  else keepHung(a.person, "thighs", turn);
}

export function lookAtActor(
  a: Pick<Human, "person" | "bend">,
  spot: THREE.Vector3,
  weight = 1,
  most = 1.25,
): void {
  const gaze = actorGazes.get(a.person) ?? learnActorGaze(a);
  for (const [name, k] of [
    ["Neck", 0.42],
    ["Head", 1],
  ] as const) {
    const head = bone(a, "Head");
    head.updateWorldMatrix(true, false);
    const now = gaze.clone().transformDirection(head.matrixWorld);
    const want = spot
      .clone()
      .sub(V().setFromMatrixPosition(head.matrixWorld).addScaledVector(UP, 0.07))
      .normalize();
    const axis = now.clone().cross(want);
    if (axis.lengthSq() < 1e-8) return;
    a.bend[name](axis, Math.min(now.angleTo(want), most) * k * weight);
  }
}

export function actorHand(
  a: Pick<Human, "person" | "left" | "right">,
  side: "left" | "right",
  spot: THREE.Vector3,
  weight = 1,
  aim?: THREE.Vector3,
  out = 0.35,
  down = 0.55,
): void {
  if (weight <= 0) return;
  const pole = actorBoneAt(a, side === "left" ? "LeftArm" : "RightArm")
    .addScaledVector(leftOf(a), side === "left" ? out : -out)
    .addScaledVector(UP, -down);
  a[side](spot, pole, weight, aim);
}

export function keepActorFeet(
  a: Pick<Human, "person" | "leftLeg" | "rightLeg">,
  move: () => void,
  on?: [left: readonly [number, number], right: readonly [number, number]],
): void {
  const spots = (["LeftFoot", "RightFoot"] as const).map((f) => actorBoneAt(a, f));
  const toes = (["LeftToeBase", "RightToeBase"] as const).map((f) => actorBoneAt(a, f));
  on?.forEach(([x, z], i) => {
    const shift = V(x - spots[i]!.x, 0, z - spots[i]!.z);
    spots[i]!.add(shift);
    toes[i]!.add(shift);
  });
  move();
  a.person.updateMatrixWorld(true);
  const ahead = V(Math.sin(a.person.rotation.y), 0, Math.cos(a.person.rotation.y));
  [a.leftLeg, a.rightLeg].forEach((leg, i) =>
    leg(
      spots[i]!,
      actorBoneAt(a, i ? "RightUpLeg" : "LeftUpLeg")
        .add(ahead)
        .addScaledVector(UP, on ? 0.7 : 0),
      1,
      toes[i]!,
    ),
  );
}

export function moveActorHips(a: { person: THREE.Object3D }, x: number, y: number, z: number): void {
  const hips = bone(a, "Hips");
  const to = V().setFromMatrixPosition(hips.matrixWorld).add(V(x, y, z));
  hips.position.copy(hips.parent!.worldToLocal(to));
  hips.updateMatrixWorld(true);
}

export const onActorThigh = (
  a: { person: THREE.Object3D },
  side: "Left" | "Right",
): THREE.Vector3 =>
  actorBoneAt(a, `${side}UpLeg`).lerp(actorBoneAt(a, `${side}Leg`), 0.72).add(V(0, 0.1, 0));

export interface SitActorOptions {
  seat: readonly [number, number, number];
  yaw: number;
  mix: ActorMix;
  feet?: [left: readonly [number, number], right: readonly [number, number]] | boolean;
  hipsLift?: number;
}

export function sitActor(
  a: Pick<Human, "person" | "leftLeg" | "rightLeg"> & { play(mix: ActorMix): void },
  opts: SitActorOptions,
): void {
  const [x, y, z] = opts.seat;
  putActor(a, x, 0, z, opts.yaw, opts.mix);
  const hips = actorBoneAt(a, "Hips");
  const footPos = (side: number): [number, number] => [
    x + 0.58 * Math.sin(opts.yaw) + side * 0.14 * Math.cos(opts.yaw),
    z + 0.58 * Math.cos(opts.yaw) - side * 0.14 * Math.sin(opts.yaw),
  ];
  const planted: [readonly [number, number], readonly [number, number]] | undefined =
    opts.feet === true ? [footPos(1), footPos(-1)] : Array.isArray(opts.feet) ? opts.feet : undefined;
  keepActorFeet(
    a,
    () => moveActorHips(a, x - hips.x, y + (opts.hipsLift ?? 0) - hips.y, z - hips.z),
    planted,
  );
}

export interface PetAnimalPoseOptions {
  side?: "left" | "right";
  headSpot: THREE.Vector3;
  petting?: number;
  stroke?: number;
  lookWeight?: number;
  out?: number;
  down?: number;
  restOnThigh?: boolean;
}

export function petAnimalPose(
  a: Pick<Human, "person" | "left" | "right" | "bend">,
  opts: PetAnimalPoseOptions,
): THREE.Vector3 {
  const side = opts.side ?? "left";
  const other = side === "left" ? "right" : "left";
  const petting = opts.petting ?? 1;
  const stroke = opts.stroke ?? 0;
  const pat = opts.headSpot
    .clone()
    .add(V(-0.06 + 0.035 * stroke, 0.158 + 0.006 * stroke, 0.005));
  const thighSide = side === "left" ? "Left" : "Right";
  const otherThighSide = side === "left" ? "Right" : "Left";
  const reach = onActorThigh(a, thighSide).lerp(pat, petting);
  reach.add(V(-0.02, 0.21, 0.03).multiplyScalar(Math.sin(Math.PI * petting)));
  if (opts.lookWeight !== undefined && opts.lookWeight > 0) {
    lookAtActor(a, opts.headSpot, opts.lookWeight);
  }
  actorHand(
    a,
    side,
    reach,
    1,
    actorBoneAt(a, `${thighSide}Leg`)
      .add(V(0.05, 0.05, 0.05))
      .lerp(pat.clone().add(V(0.12, -0.03, 0)), smooth(petting, 0, 0.35)),
    opts.out ?? 0.6,
    opts.down ?? 0.2,
  );
  if (opts.restOnThigh ?? true) {
    actorHand(
      a,
      other,
      onActorThigh(a, otherThighSide),
      1,
      actorBoneAt(a, `${otherThighSide}Leg`).add(V(0.02, 0.06, 0.04)),
      0.4,
      0.3,
    );
  }
  return reach;
}

export const LION_STARE_CAST_ASSETS = {
  models: {
    Male_Adult_11: {
      path: "cast/Male_Adult_11.glb",
      license: "MIT",
      licenseFile: "cast/LICENSE-rocketbox.txt",
      roles: ["KEEPER", "AT_HOME", "HUNTER (head)", "POACHER (body)"],
    },
    Male_Adult_15: {
      path: "cast/Male_Adult_15.glb",
      license: "MIT",
      licenseFile: "cast/LICENSE-rocketbox.txt",
      roles: ["HUNTER (body)"],
    },
    Female_Adult_08: {
      path: "cast/Female_Adult_08.glb",
      license: "MIT",
      licenseFile: "cast/LICENSE-rocketbox.txt",
      roles: ["GATHERER", "HANDLER"],
    },
    Male_Adult_05: {
      path: "cast/Male_Adult_05.glb",
      license: "MIT",
      licenseFile: "cast/LICENSE-rocketbox.txt",
      roles: ["POACHER (head)"],
    },
    Male_Adult_08: {
      path: "cast/Male_Adult_08.glb",
      license: "MIT",
      licenseFile: "cast/LICENSE-rocketbox.txt",
      roles: ["HELPER"],
    },
  },
  motions: [
    "Standing_Idle_c9c831cf",
    "Male_Standard_Walk_c9c634c5",
    "Knocked_Out_Falling_To_Back_c9c725f7",
    "Laying_On_Back_Writhing_In_Pain_c9c8fcef",
    "Standing_Up_From_Back_c9c6d314",
    "Running_Forward_Quickly_c9c97657",
    "Watering_With_A_Hose_c9cda444",
    "Female_Run_Forward_c9ccfb22",
    "Sitting_In_Chair_Hands_Resting_On_Thighs_c9cb9783",
    "Sitting_With_Breathing_Idle_c9ccab1b",
    "Taking_A_Step_Backward_With_Aiming_Rifle_c9c9470b",
  ] as const,
} as const;
