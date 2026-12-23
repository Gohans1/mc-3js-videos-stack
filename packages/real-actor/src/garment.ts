import * as THREE from "three";

import {
  disposeSupersededGeometries,
  getLazyMorphRecord,
  leanFace,
  makeShallowGeometry,
  registerLazyMorphOverlay,
} from "./person";

export interface Garment {
  name: string;
  geometry: THREE.BufferGeometry;
  material: THREE.MeshPhysicalMaterial;
  bones: string[];
}
export type Wardrobe = Map<string, Garment[]>;

const bonesOf = (o: THREE.Object3D | null): { owner: THREE.Object3D; bones: string[] } | undefined => {
  if (!o) return undefined;
  const names = o.userData.bones as string | undefined;
  return names ? { owner: o, bones: names.split(",") } : bonesOf(o.parent);
};

function garmentOf(mesh: THREE.Mesh, bones: string[]): Garment {
  const joints = mesh.geometry.getAttribute("_joint");
  const weights = mesh.geometry.getAttribute("_weight");
  if (!joints || !weights) throw new Error(`${mesh.name} has no bone weights: export it with tailor.py`);
  const index = new Uint16Array(joints.count * 4);
  const weight = new Float32Array(joints.count * 4);
  for (let i = 0; i < joints.count; i++)
    for (let k = 0; k < 4; k++) {
      index[i * 4 + k] = Math.round(joints.getComponent(i, k) * 255);
      weight[i * 4 + k] = weights.getComponent(i, k);
    }
  const used = [...new Set(index.filter((_, i) => weight[i]! > 0))].sort((a, b) => a - b);
  for (let i = 0; i < index.length; i++) index[i] = Math.max(0, used.indexOf(index[i]!));
  mesh.updateWorldMatrix(true, false);
  const geometry = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);
  geometry.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(index, 4));
  geometry.setAttribute("skinWeight", new THREE.Float32BufferAttribute(weight, 4));
  geometry.deleteAttribute("_joint");
  geometry.deleteAttribute("_weight");
  const from = mesh.material as THREE.MeshStandardMaterial;
  const material = new THREE.MeshPhysicalMaterial({
    name: from.name,
    color: from.color,
    map: from.map,
    normalMap: from.normalMap,
    normalScale: from.normalScale,
    aoMap: from.aoMap,
    roughness: 0.95,
    specularIntensity: 0.4,
    side: THREE.DoubleSide,
  });
  return { name: mesh.name, geometry, material, bones: used.map((b) => bones[b]!) };
}

export function wardrobeOf(scene: THREE.Object3D): Wardrobe {
  const out: Wardrobe = new Map();
  scene.updateMatrixWorld(true);
  scene.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const found = bonesOf(o);
    if (!found) throw new Error(`${o.name} names no bones: export it with tailor.py`);
    const part = found.owner.name.replaceAll("_", " ");
    out.set(part, [...(out.get(part) ?? []), garmentOf(o, found.bones)]);
  });
  return out;
}

export function dress(
  person: THREE.Object3D,
  wardrobe: Wardrobe,
  parts: readonly string[],
  restyle?: (part: string, material: THREE.MeshPhysicalMaterial) => THREE.Material,
): Record<string, THREE.SkinnedMesh[]> {
  person.updateMatrixWorld(true);
  const home = person.matrixWorld.clone().invert();
  const worn: Record<string, THREE.SkinnedMesh[]> = {};
  for (const part of parts) {
    const garments = wardrobe.get(part);
    if (!garments) throw new Error(`no ${part} in the wardrobe: ${[...wardrobe.keys()].join(", ")}`);
    worn[part] = garments.map(({ geometry, material, bones, name }) => {
      const held = bones.map((b) => {
        const bone = person.getObjectByName(`mixamorig${b}`);
        if (!(bone instanceof THREE.Bone)) throw new Error(`${person.name} has no bone ${b}`);
        return bone;
      });
      const mesh = new THREE.SkinnedMesh(geometry, restyle?.(part, material) ?? material);
      mesh.name = `${name} on ${person.name}`;
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      person.add(mesh);
      const standing = held.map((b) => home.clone().multiply(b.matrixWorld).invert());
      mesh.bind(new THREE.Skeleton(held, standing), new THREE.Matrix4());
      return mesh;
    });
  }
  return worn;
}

const strongestBone = (mesh: THREE.SkinnedMesh, i: number) => {
  const weights = mesh.geometry.getAttribute("skinWeight");
  let best = 0;
  for (let k = 1; k < 4; k++) if (weights.getComponent(i, k) > weights.getComponent(i, best)) best = k;
  return mesh.geometry.getAttribute("skinIndex").getComponent(i, best);
};

function piecesOf(geometry: THREE.BufferGeometry): number[] {
  const p = geometry.getAttribute("position");
  const spots = new Map<string, number>();
  const at = Array.from({ length: p.count }, (_, i) => {
    const key = [p.getX(i), p.getY(i), p.getZ(i)].map((n) => Math.round(n * 1e5)).join();
    if (!spots.has(key)) spots.set(key, spots.size);
    return spots.get(key)!;
  });
  const boss = Array.from({ length: spots.size }, (_, i) => i);
  const root = (i: number): number => (boss[i] === i ? i : (boss[i] = root(boss[i]!)));
  const index = geometry.index!.array;
  for (let i = 0; i < index.length; i += 3)
    for (const k of [1, 2]) boss[root(at[index[i + k]!]!)] = root(at[index[i]!]!);
  return at.map(root);
}

export function undress(person: THREE.Object3D, cuff = 0): void {
  person.updateMatrixWorld(true);
  const joint = (name: string) => {
    const bone = person.getObjectByName(`mixamorig${name}`);
    if (!bone) throw new Error(`${person.name} has no bone ${name}`);
    return new THREE.Vector3().setFromMatrixPosition(bone.matrixWorld);
  };
  const forearms = ["Left", "Right"].map(
    (side) => new THREE.Line3(joint(`${side}Hand`), joint(`${side}ForeArm`)),
  );
  const bodies: THREE.SkinnedMesh[] = [];
  person.traverse((o) => {
    if (o instanceof THREE.SkinnedMesh && (o.material as THREE.Material).name.endsWith("_body")) bodies.push(o);
  });
  if (!bodies.length) throw new Error(`${person.name} has no Rocketbox body: undress fits Rocketbox people only`);
  const at = new THREE.Vector3();
  const core = new THREE.Vector3();
  const superseded: THREE.BufferGeometry[] = [];
  for (const mesh of bodies) {
    mesh.skeleton.update();
    const { bones } = mesh.skeleton;
    const source = mesh.geometry;
    const packed = source.getAttribute("position");
    const shape = new THREE.Float32BufferAttribute(new Float32Array(packed.count * 3), 3);
    for (let i = 0; i < packed.count; i++) shape.setXYZ(i, packed.getX(i), packed.getY(i), packed.getZ(i));
    const modelled = bones.map((b, i) =>
      b.matrixWorld.clone().multiply(mesh.skeleton.boneInverses[i]!).multiply(mesh.bindMatrix).invert(),
    );
    const stays = Array.from({ length: packed.count }, (_, i) => {
      const holder = strongestBone(mesh, i);
      const bone = bones[holder]!.name;
      if (/Hand/.test(bone)) return true;
      if (!bone.endsWith("ForeArm")) return false;
      mesh.getVertexPosition(i, at).applyMatrix4(mesh.matrixWorld);
      const arm = forearms.find((f) => f.start.distanceTo(at) < cuff);
      if (!arm) return false;
      arm.closestPointToPoint(at, true, core);
      const deep = THREE.MathUtils.smoothstep(core.distanceTo(arm.start), 0.005, 0.06);
      shape.setXYZ(i, ...at.lerp(core, 0.6 * deep).applyMatrix4(modelled[holder]!).toArray());
      return true;
    });
    const piece = piecesOf(source);
    const hands = new Set(
      piece.filter((_, i) => /Hand(Index|Middle|Thumb)/.test(bones[strongestBone(mesh, i)]!.name)),
    );
    for (const [i, n] of piece.entries()) if (!hands.has(n)) stays[i] = false;
    const from = source.index!.array;
    const kept: number[] = [];
    for (let i = 0; i < from.length; i += 3)
      if (stays[from[i]!] && stays[from[i + 1]!] && stays[from[i + 2]!])
        kept.push(from[i]!, from[i + 1]!, from[i + 2]!);

    const lazy = getLazyMorphRecord(source);
    superseded.push(source);
    if (!lazy) leanFace(mesh, superseded);
    const base = mesh.geometry;
    mesh.geometry = makeShallowGeometry(base, !lazy);
    mesh.geometry.setAttribute("position", shape);
    mesh.geometry.clearGroups();
    mesh.geometry.setIndex(kept);
    mesh.geometry.computeBoundingBox();
    mesh.geometry.computeBoundingSphere();
    if (lazy) registerLazyMorphOverlay(mesh.geometry, source, lazy.dictionary);
    if (base !== source) superseded.push(base);
  }
  disposeSupersededGeometries(person, superseded);
}
