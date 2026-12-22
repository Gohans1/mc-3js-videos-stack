import type * as THREE from "three";

const AMBIENT = /idle|^Sitting_Talking_Loop$/i;

export const isAmbient = (clipName: string, file = "") =>
  clipName.split("+").every((part) => AMBIENT.test(part)) || AMBIENT.test(file.split("/").at(-1)!);

export function personPhase(person: THREE.Object3D, x: number, z: number) {
  const hips = person.getObjectByName("mixamorigHips");
  const key = `${person.name}|${Math.round(x * 100)}|${Math.round(z * 100)}|${person.scale.y}|${hips?.position.length()}`;
  let hash = 2166136261;
  for (let i = 0; i < key.length; i++) hash = Math.imul(hash ^ key.charCodeAt(i), 16777619);
  hash = Math.imul(hash ^ (hash >>> 15), 2246822507);
  return ((hash ^ (hash >>> 13)) >>> 0) / 4294967296;
}
