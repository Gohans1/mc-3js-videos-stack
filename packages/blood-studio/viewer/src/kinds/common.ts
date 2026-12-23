import * as THREE from "three";

import type { Control, Fact, ViewSnapshot } from "../messages";
import { fetchBytes, type FilePart, fileUrl } from "../files";
import { type OpenContext, type ViewCommand, ViewerError } from "../session";
import { angleDirection, ANGLES, type Stage } from "../stage";

export function requireStage(context: OpenContext): Stage {
  const { stage } = context.surface;
  if (!stage) throw new ViewerError("this kind needs the shared renderer");
  return stage;
}

export async function download(context: OpenContext, part: FilePart, uid = context.record.uid) {
  const bytes = await fetchBytes(fileUrl(context.apiBase, uid, part), context.signal, (loaded, total) =>
    context.progress("download", loaded, total),
  );
  context.signal.throwIfAborted();
  return bytes;
}

export const angleChoices = () => ANGLES.map(({ id, label }) => ({ id, label }));

export function applyAngle(command: ViewCommand, stage: Stage, box: THREE.Box3): string | null {
  if (command.type !== "angle") return null;
  if (!ANGLES.some((a) => a.id === command.id)) throw new ViewerError(`no view angle called ${command.id}`);
  stage.frameBox(box, angleDirection(command.id));
  return command.id;
}

export function preciseBox(root: THREE.Object3D): THREE.Box3 {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root, true);
  if (box.isEmpty()) throw new ViewerError("this file has nothing to draw");
  return box;
}

export function meshFacts(root: THREE.Object3D): Fact[] {
  let triangles = 0;
  const textures = new Set<THREE.Texture>();
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) return;
    const { index, attributes } = mesh.geometry;
    const count = (mesh as THREE.InstancedMesh).isInstancedMesh ? (mesh as THREE.InstancedMesh).count : 1;
    triangles += (count * (index ? index.count : (attributes.position?.count ?? 0))) / 3;
    for (const material of [mesh.material].flat())
      for (const value of Object.values(material)) if (value instanceof THREE.Texture) textures.add(value);
  });
  return [
    { key: "triangles", value: Math.round(triangles).toLocaleString("en-US") },
    { key: "textures", value: String(textures.size) },
  ];
}

export function sizeFact(box: THREE.Box3): Fact {
  const size = box.getSize(new THREE.Vector3());
  return { key: "size", value: `${size.x.toFixed(2)} × ${size.y.toFixed(2)} × ${size.z.toFixed(2)} m` };
}

export function castShadows(root: THREE.Object3D) {
  root.traverse((object) => {
    if ((object as THREE.Mesh).isMesh) object.castShadow = object.receiveShadow = true;
  });
}

export function unknownControl(id: string): never {
  throw new ViewerError(`this item has no setting called ${id}`);
}

export const still: Pick<ViewSnapshot, "duration" | "time" | "playing" | "loop" | "rate"> = {
  duration: 0,
  time: 0,
  playing: false,
  loop: true,
  rate: 1,
};

export function range(
  id: string,
  label: string,
  value: number,
  min: number,
  max: number,
  step: number,
): Control {
  return { type: "range", id, label, value, min, max, step };
}
