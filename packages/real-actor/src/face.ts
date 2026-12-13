import type * as THREE from "three";

export function setFace(person: THREE.Object3D, weights: Record<string, number>) {
  const known = new Set<string>();
  person.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.morphTargetDictionary || !mesh.morphTargetInfluences) return;
    for (const [name, i] of Object.entries(mesh.morphTargetDictionary)) {
      known.add(name);
      mesh.morphTargetInfluences[i] = weights[name] ?? 0;
    }
  });
  const unknown = Object.keys(weights).filter((n) => !known.has(n));
  if (unknown.length)
    throw new Error(`no face shape ${unknown.join(", ")}; there are ${[...known].join(", ")}`);
  const eyes = person.userData?.realActorEyes as
    | { setBlinkOcclusion?: (left: number, right?: number) => void }
    | undefined;
  if (eyes?.setBlinkOcclusion) {
    eyes.setBlinkOcclusion(weights.eyeBlinkLeft ?? 0, weights.eyeBlinkRight ?? 0);
  }
}

const RHUBARB_VISEME: Record<string, string> = {
  A: "viseme_PP",
  B: "viseme_SS",
  C: "viseme_E",
  D: "viseme_aa",
  E: "viseme_O",
  F: "viseme_U",
  G: "viseme_FF",
  H: "viseme_nn",
};
const LEAD = 0.06;

const smooth = (x: number) => {
  const u = Math.min(1, Math.max(0, x));
  return u * u * (3 - 2 * u);
};

export function mouthFromCues(cues: readonly (readonly [number, string])[], t: number) {
  let i = -1;
  for (let lo = 0, hi = cues.length - 1; lo <= hi;) {
    const mid = (lo + hi) >> 1;
    if (cues[mid]![0] <= t) {
      i = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  const mouth: Record<string, number> = {};
  const add = (shape: string | undefined, w: number) => {
    const viseme = shape && RHUBARB_VISEME[shape];
    if (viseme && w > 0) mouth[viseme] = (mouth[viseme] ?? 0) + w;
  };
  let nextIndex = i + 1;
  while (nextIndex + 1 < cues.length && cues[nextIndex + 1]![0] === cues[nextIndex]![0])
    nextIndex++;
  const next = cues[nextIndex];
  const lead = next ? Math.min(LEAD, i < 0 ? LEAD : (next[0] - cues[i]![0]) / 2) : 0;
  const k = next ? (lead > 0 ? smooth((t - (next[0] - lead)) / lead) : t >= next[0] ? 1 : 0) : 0;
  add(cues[i]?.[1], 1 - k);
  add(next?.[1], k);
  return mouth;
}
