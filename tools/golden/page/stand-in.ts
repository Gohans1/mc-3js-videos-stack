import * as THREE from "three";
import { GLTFExporter } from "three/addons/exporters/GLTFExporter.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

import { mesh, plain, v, type V3 } from "./kit";

/**
 * Simple shapes in place of models that are on no shelf. Such a picture proves the code that loads, dresses,
 * poses and shades the model, not the model.
 */

const given = new Map<string, string>();

/** Whoever loads the file `path` from here on gets `model` instead. */
export async function standInFor(path: string, model: THREE.Object3D) {
  const file = (await new GLTFExporter().parseAsync(model, { binary: true, animations: model.animations })) as ArrayBuffer;
  given.set(path, URL.createObjectURL(new Blob([file], { type: "model/gltf-binary" })));
  THREE.DefaultLoadingManager.setURLModifier((url) => given.get(url) ?? url);
}

/** A rounded stick from one point to another, as thick at each end as told. */
export function stick(from: V3, to: V3, thick: number, thin = thick): THREE.BufferGeometry {
  const made = new THREE.CapsuleGeometry(1, 1, 10, 32, 14);
  const [start, way] = [v(...from), v(...to).sub(v(...from))];
  const long = way.length();
  const spots = made.getAttribute("position");
  for (let i = 0; i < spots.count; i++) {
    const y = spots.getY(i);
    const along = THREE.MathUtils.clamp(y + 0.5, 0, 1);
    const wide = THREE.MathUtils.lerp(thick, thin, along);
    spots.setXYZ(i, spots.getX(i) * wide, along * long + (y + 0.5 - along) * wide, spots.getZ(i) * wide);
  }
  made.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(v(0, 1, 0), way.normalize())).translate(start.x, start.y, start.z);
  made.computeVertexNormals();
  return made;
}

/** A bone's name, its parent's name and where it stands in the model at rest. */
export type Joint = [name: string, parent: string | null, at: V3];
/** The bone that carries it, both ends at rest, and the thickness at each. */
export type Flesh = [bone: string, from: V3, to: V3, thick: number, thin?: number];

/** The same on both sides: `#` in a name becomes L and R, and x is turned round for R. */
export const paired = <T extends Joint | Flesh>(list: T[]): T[] =>
  (["L", "R"] as const).flatMap((side) =>
    list.map((entry) => entry.map((part) => (typeof part === "string" ? part.replace("#", side) : Array.isArray(part) ? [side === "L" ? part[0] : -part[0], part[1], part[2]] : part)) as unknown as T),
  );

export function skeletonOf(joints: Joint[]): THREE.Group {
  const model = new THREE.Group();
  const bones = new Map<string, { bone: THREE.Bone; at: THREE.Vector3 }>();
  for (const [name, parent, spot] of joints) {
    const above = parent === null ? undefined : bones.get(parent);
    if (parent !== null && !above) throw new Error(`the bone ${name} comes before its parent ${parent}`);
    const bone = new THREE.Bone();
    bone.name = name;
    bone.position.set(...spot).sub(above?.at ?? v(0, 0, 0));
    (above?.bone ?? model).add(bone);
    bones.set(name, { bone, at: v(...spot) });
  }
  return model;
}

/** Skins each geometry to one bone of the model and adds them all as one mesh. */
export function skinned(model: THREE.Object3D, parts: [bone: string, geometry: THREE.BufferGeometry][], material: THREE.Material): THREE.SkinnedMesh {
  model.updateMatrixWorld(true);
  const bones = model.getObjectsByProperty("isBone", true) as THREE.Bone[];
  const merged = mergeGeometries(parts.map(([name, geometry]) => {
    const own = bones.findIndex((bone) => bone.name === name);
    if (own < 0) throw new Error(`the stand-in has no bone ${name}`);
    const count = geometry.getAttribute("position").count;
    const [index, weight] = [new Uint16Array(count * 4), new Float32Array(count * 4)];
    for (let i = 0; i < count; i++) [index[i * 4], weight[i * 4]] = [own, 1];
    return geometry.setAttribute("skinIndex", new THREE.BufferAttribute(index, 4)).setAttribute("skinWeight", new THREE.BufferAttribute(weight, 4));
  }));
  const skin = new THREE.SkinnedMesh(merged, material);
  model.add(skin);
  skin.bind(new THREE.Skeleton(bones));
  return skin;
}

export const fleshed = (model: THREE.Object3D, flesh: Flesh[], material: THREE.Material) =>
  skinned(model, flesh.map(([bone, from, to, thick, thin]) => [bone, stick(from, to, thick, thin)]), material);

/** Each named bone turns to and fro about x by its angle, once per clip; a phase of 0.5 moves it the other way. */
export function swinging(name: string, seconds: number, turns: Record<string, [angle: number, phase?: number]>, axis: V3 = [1, 0, 0]): THREE.AnimationClip {
  const times = Array.from({ length: 25 }, (_, i) => (i / 24) * seconds);
  const about = v(...axis);
  return new THREE.AnimationClip(name, seconds, Object.entries(turns).map(([bone, [angle, phase = 0]]) =>
    new THREE.QuaternionKeyframeTrack(`${bone}.quaternion`, times, times.flatMap((t) => new THREE.Quaternion().setFromAxisAngle(about, angle * Math.sin((t / seconds + phase) * 2 * Math.PI)).toArray())),
  ));
}

/** A perched bird 1 high in all, looking along +z, with wings that a clip can beat. */
export function bird(colour: number, { legs = 0.35, neck = 0.12 } = {}): THREE.Group {
  const feather = plain(colour, 0.7);
  const beak = plain(0xd8a23a, 0.5);
  const hip = legs + 0.17;
  const head = hip + 0.2 + neck;
  const model = new THREE.Group().add(
    mesh(stick([0, hip, -0.22], [0, hip + 0.1, 0.12], 0.1, 0.13), feather),
    mesh(stick([0, hip + 0.03, -0.25], [0, hip - 0.02, -0.55], 0.07, 0.03), feather),
    mesh(stick([0, hip + 0.12, 0.16], [0, head, 0.22], 0.07, 0.05), feather),
    mesh(stick([0, head, 0.22], [0, head + 0.01, 0.27], 0.075, 0.06), feather),
    mesh(stick([0, head, 0.32], [0, head - 0.02, 0.46], 0.028, 0.006), beak),
  );
  for (const [side, name] of [[1, "WingL"], [-1, "WingR"]] as const) {
    const wing = new THREE.Group();
    wing.name = name;
    wing.position.set(side * 0.1, hip + 0.12, 0.05);
    wing.add(mesh(stick([0, 0, 0], [side * 0.55, 0.02, -0.12], 0.05, 0.02).scale(1, 0.35, 2.4), feather));
    if (legs > 0) wing.rotation.set(0, side * 1.35, side * -0.35);
    model.add(wing);
    if (legs > 0) model.add(mesh(stick([side * 0.05, hip, 0], [side * 0.05, 0.01, 0.02], 0.014, 0.01), beak));
  }
  return model;
}
