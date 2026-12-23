import type * as THREE from "three";

import { getRealisticEyesHandle } from "./eyes";
import { performedFace } from "./natural-blink";
import { ensureFaceMorphs, getLazyMorphRecord } from "./person";

const SIDE = ["Left", "Right"] as const;

function overPerformed(
  performed: Readonly<Record<string, number>>,
  given: Record<string, number>,
  known: ReadonlySet<string>,
) {
  let speech = given.jawOpen ?? 0;
  let gazes = false;
  for (const [name, value] of Object.entries(given)) {
    if (name.startsWith("viseme_") && name !== "viseme_sil") speech += value;
    if (name.startsWith("eyeLook")) gazes = true;
  }
  speech = Math.min(1, Math.max(0, speech));
  const out: Record<string, number> = {};
  for (const [name, value] of Object.entries(performed)) {
    if (!known.has(name) || (gazes && name.startsWith("eyeLook"))) continue;
    if (name.startsWith("mouth"))
      out[name] = value * (1 - speech * (/Smile|Frown|Dimple/.test(name) ? 0.4 : 0.85));
    else out[name] = name === "jawOpen" ? value * (1 - speech) : value;
  }
  for (const side of SIDE) {
    const shut = given[`eyeBlink${side}`];
    if (!shut) continue;
    const open = 1 - Math.min(1, Math.max(0, shut));
    if (out[`eyeWide${side}`]) out[`eyeWide${side}`]! *= open;
    if (out[`eyeSquint${side}`]) out[`eyeSquint${side}`]! *= 0.4 + 0.6 * open;
  }
  return Object.assign(out, given);
}

export function setFace(person: THREE.Object3D, weights: Record<string, number>) {
  const known = new Set<string>();
  const activeMeshes: THREE.Mesh[] = [];
  let hasDormant = false;
  person.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (mesh.morphTargetDictionary && mesh.morphTargetInfluences) {
      activeMeshes.push(mesh);
      for (const name of Object.keys(mesh.morphTargetDictionary)) known.add(name);
      return;
    }
    if (mesh.geometry) {
      const lazy = getLazyMorphRecord(mesh.geometry);
      if (lazy) {
        hasDormant = true;
        for (const name of Object.keys(lazy.dictionary)) known.add(name);
      }
    }
  });
  const unknown = Object.keys(weights).filter((n) => !known.has(n));
  if (unknown.length)
    throw new Error(`no face shape ${unknown.join(", ")}; there are ${[...known].join(", ")}`);

  const performed = performedFace(person);
  if (performed) weights = overPerformed(performed, weights, known);

  const hasNonZero = Object.values(weights).some((v) => Math.abs(v) > 1e-6);
  if (hasNonZero && hasDormant) {
    ensureFaceMorphs(person);
    activeMeshes.length = 0;
    person.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.morphTargetDictionary && mesh.morphTargetInfluences) {
        activeMeshes.push(mesh);
      }
    });
  }

  for (const mesh of activeMeshes) {
    const dict = mesh.morphTargetDictionary!;
    const influences = mesh.morphTargetInfluences!;
    for (const [name, i] of Object.entries(dict)) {
      influences[i] = weights[name] ?? 0;
    }
  }

  const eyes = getRealisticEyesHandle(person);
  if (eyes) {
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
