import type * as THREE from "three";

const AMBIENT = /idle|breath|clap|applau|cheer|phone|texting|typing|talk|chat|wait|watch|look|sit|lean/i;
const DANCE = /danc/i;
const DRILL = /drill|march|parade|danc/i;

const says = (words: RegExp) => (...names: (string | undefined)[]) =>
  names.some((name) => name && words.test(name));

export const isAmbient = says(AMBIENT);
export const isDance = says(DANCE);
export const isDrill = says(DRILL);

export function personPhase(person: THREE.Object3D, x: number, z: number) {
  const key = `${person.name}|${Math.round(x * 100)}|${Math.round(z * 100)}|${person.scale.y}`;
  let hash = 2166136261;
  for (let i = 0; i < key.length; i++) hash = Math.imul(hash ^ key.charCodeAt(i), 16777619);
  hash = Math.imul(hash ^ (hash >>> 15), 2246822507);
  return ((hash ^ (hash >>> 13)) >>> 0) / 4294967296;
}
