import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { DANCE_OUTRO_CLIPS, danceOutroActsFrom, danceOutroCues } from "real-actor/dance-outro";
import {
  buildFortniteDanceClip,
  getFortniteDance,
  listFortniteDances,
} from "real-actor/fortnite-dances";
import { perform } from "real-actor/perform";
import { type MotionLibrary, motionRigOf } from "real-actor/person";
import * as THREE from "three";
import { FBXLoader } from "three/addons/loaders/FBXLoader.js";

import {
  DANCE_BONE_NAMES,
  DNC1_HEADER_BYTES,
  DNC1_MAGIC,
  DNC1_VERSION,
  createDanceSkeleton,
} from "../src/dances/skeletonSpec";
import type { DanceMeta } from "../src/domains/types";

const FINGER_RE = /^mixamorig(Left|Right)Hand(Index|Middle|Ring|Pinky|Thumb)[123]\.quaternion$/;

function detectRotationalPops(clip: THREE.AnimationClip): string[] {
  const popList: string[] = [];
  for (const track of clip.tracks) {
    if (!track.name.endsWith(".quaternion") || FINGER_RE.test(track.name)) continue;
    const nFrames = track.values.length / 4;
    const steps: number[] = [0];
    const qa = new THREE.Quaternion();
    const qb = new THREE.Quaternion();
    for (let f = 1; f < nFrames; f++) {
      qa.fromArray(track.values, (f - 1) * 4);
      qb.fromArray(track.values, f * 4);
      steps.push(THREE.MathUtils.radToDeg(qa.angleTo(qb)));
    }
    for (const span of [2, 1]) {
      for (let i = 2; i + span < nFrames - 1; i++) {
        const flankL = steps[i - 1]!;
        const flankR = steps[i + span]!;
        const inner0 = steps[i]!;
        const innerEnd = steps[i + span - 1]!;
        qa.fromArray(track.values, (i - 1) * 4);
        qb.fromArray(track.values, (i + span - 1) * 4);
        const total =
          span === 1
            ? inner0
            : Math.max(inner0, innerEnd, THREE.MathUtils.radToDeg(qa.angleTo(qb)));
        if (total >= 15 && inner0 > 4 * Math.max(flankL, 1) && innerEnd > 4 * Math.max(flankR, 1)) {
          popList.push(`${track.name}@f${i}(${total.toFixed(1)}deg)`);
        }
      }
    }
  }
  return popList;
}

function encodeDnc1Binary(
  clip: THREE.AnimationClip,
  frames: number,
  fps: number,
  durationSec: number,
): Uint8Array {
  const boneCount = DANCE_BONE_NAMES.length;
  const hipsBytes = frames * 3 * 4;
  const quatsBytes = boneCount * frames * 4 * 2;
  const totalBytes = DNC1_HEADER_BYTES + hipsBytes + quatsBytes;

  const buffer = new ArrayBuffer(totalBytes);
  const view = new DataView(buffer);
  view.setUint32(0, DNC1_MAGIC, true);
  view.setUint16(4, DNC1_VERSION, true);
  view.setUint16(6, boneCount, true);
  view.setUint32(8, frames, true);
  view.setFloat32(12, fps, true);
  view.setFloat32(16, durationSec, true);
  view.setUint32(20, 0, true);

  const hipsTrack = clip.tracks.find((t) => t.name === "mixamorigHips.position");
  if (!hipsTrack || hipsTrack.values.length !== frames * 3) {
    throw new Error(`Invalid mixamorigHips.position track in ${clip.name}`);
  }
  const hipsOut = new Float32Array(buffer, DNC1_HEADER_BYTES, frames * 3);
  for (let i = 0; i < frames * 3; i++) {
    const v = hipsTrack.values[i]!;
    if (!Number.isFinite(v)) {
      throw new Error(`Non-finite hips value in ${clip.name} at ${i}`);
    }
    hipsOut[i] = v;
  }

  const quatsOut = new Int16Array(buffer, DNC1_HEADER_BYTES + hipsBytes, boneCount * frames * 4);
  for (let b = 0; b < boneCount; b++) {
    const boneName = DANCE_BONE_NAMES[b]!;
    const track = clip.tracks.find((t) => t.name === `${boneName}.quaternion`);
    if (!track || track.values.length !== frames * 4) {
      throw new Error(`Invalid quaternion track for ${boneName} in ${clip.name}`);
    }
    const baseOut = b * frames * 4;
    for (let f = 0; f < frames; f++) {
      const off = f * 4;
      const x = track.values[off]!;
      const y = track.values[off + 1]!;
      const z = track.values[off + 2]!;
      const w = track.values[off + 3]!;
      const len = Math.hypot(x, y, z, w);
      if (!Number.isFinite(len) || Math.abs(len - 1) > 1e-2) {
        throw new Error(`Non-unit quaternion in ${clip.name}/${boneName}@f${f}: len=${len}`);
      }
      const nx = x / len;
      const ny = y / len;
      const nz = z / len;
      const nw = w / len;
      quatsOut[baseOut + off] = Math.round(THREE.MathUtils.clamp(nx, -1, 1) * 32767);
      quatsOut[baseOut + off + 1] = Math.round(THREE.MathUtils.clamp(ny, -1, 1) * 32767);
      quatsOut[baseOut + off + 2] = Math.round(THREE.MathUtils.clamp(nz, -1, 1) * 32767);
      quatsOut[baseOut + off + 3] = Math.round(THREE.MathUtils.clamp(nw, -1, 1) * 32767);
    }
  }

  return new Uint8Array(buffer);
}

const HERE = dirname(fileURLToPath(import.meta.url));
const PKG_ROOT = resolve(HERE, "..");
const VAULT_DIR = resolve(PKG_ROOT, "../../vault");
const OUTRO_FPS = 30;

function loadVaultMotion(relPath: string): MotionLibrary {
  const bytes = readFileSync(resolve(VAULT_DIR, relPath));
  const source = new FBXLoader().parse(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
    "",
  );
  return { source, clips: source.animations, rig: motionRigOf(source) };
}

function bakeDanceOutroClip(): { clip: THREE.AnimationClip; frames: number; duration: number } {
  const relief = loadVaultMotion(DANCE_OUTRO_CLIPS.relief.url);
  const dance = loadVaultMotion(DANCE_OUTRO_CLIPS.dance.url);
  const danceClip = dance.clips[0];
  if (!danceClip) throw new Error(`No clip in ${DANCE_OUTRO_CLIPS.dance.url}`);
  const cues = danceOutroCues({ at: [0, 0, 0], yaw: 0, relief: 0, end: 0 });
  const duration = cues[cues.length - 1]!.t + danceClip.duration;
  const frames = Math.round(duration * OUTRO_FPS) + 1;

  const rig = createDanceSkeleton();
  const performance = perform(rig.root, danceOutroActsFrom({ relief, dance }), cues);
  if (performance.warnings.length > 0) {
    throw new Error(`dance-outro perform warnings: ${performance.warnings.join("; ")}`);
  }
  const times = new Float32Array(frames);
  const hips = new Float32Array(frames * 3);
  const quats = DANCE_BONE_NAMES.map(() => new Float32Array(frames * 4));
  for (let f = 0; f < frames; f++) {
    const t = Math.min(duration, f / OUTRO_FPS);
    times[f] = t;
    performance.at(t);
    rig.hips.position.toArray(hips, f * 3);
    DANCE_BONE_NAMES.forEach((name, b) => rig.bones.get(name)!.quaternion.toArray(quats[b]!, f * 4));
  }
  const tracks: THREE.KeyframeTrack[] = [
    new THREE.VectorKeyframeTrack("mixamorigHips.position", times, hips),
    ...DANCE_BONE_NAMES.map(
      (name, b) => new THREE.QuaternionKeyframeTrack(`${name}.quaternion`, times, quats[b]!),
    ),
  ];
  return { clip: new THREE.AnimationClip("dance-outro", duration, tracks), frames, duration };
}
const PUBLIC_DANCES_DIR = resolve(PKG_ROOT, "public/dances");
const PUBLIC_MANIFEST_PATH = resolve(PKG_ROOT, "public/dances.json");
const GENERATED_TS_PATH = resolve(PKG_ROOT, "src/dances/catalog.generated.ts");

mkdirSync(PUBLIC_DANCES_DIR, { recursive: true });

const metas = listFortniteDances();
const catalog: DanceMeta[] = [];

function writeDanceBin(
  id: string,
  clip: THREE.AnimationClip,
  frames: number,
  fps: number,
  duration: number,
  pops: "fatal" | "kept-from-source-mocap",
) {
  const found = detectRotationalPops(clip);
  if (found.length > 0 && pops === "fatal") {
    throw new Error(`Rotational pops detected in "${id}": ${found.join(", ")}`);
  }
  if (found.length > 0) console.warn(`${id}: source mocap spikes kept as the film plays them: ${found.join(", ")}`);
  const binBytes = encodeDnc1Binary(clip, frames, fps, duration);
  const hash = createHash("sha256").update(binBytes).digest("hex").slice(0, 10);
  writeFileSync(resolve(PUBLIC_DANCES_DIR, `${id}.bin`), binBytes);
  return { hash, binBytes: binBytes.byteLength };
}

for (const m of metas) {
  const def = getFortniteDance(m.id);
  const rig = createDanceSkeleton();
  const clip = buildFortniteDanceClip(rig.root, def);
  const { hash, binBytes } = writeDanceBin(m.id, clip, m.frames, m.fps, m.duration, "fatal");

  catalog.push({
    id: m.id,
    kind: "fortnite",
    title: m.title,
    name: m.name,
    aliases: [...m.aliases],
    tier: m.tier,
    mood: m.mood,
    tags: [...m.tags],
    signatureMoves: m.signatureMoves,
    durationSec: Number(m.duration.toFixed(6)),
    fps: m.fps,
    frames: m.frames,
    loop: m.loop,
    ...(m.bpm !== undefined ? { bpm: m.bpm } : {}),
    hash,
    binBytes,
    credit: { ...m.credit },
  });

  console.log(
    `baked ${m.id.padEnd(16)} | tier=${m.tier} | ${m.frames}f @ ${m.fps}fps | ${(binBytes / 1024).toFixed(1)} KB | pops=0 | hash=${hash}`,
  );
}

{
  const outro = bakeDanceOutroClip();
  const { hash, binBytes } = writeDanceBin(
    "dance-outro",
    outro.clip,
    outro.frames,
    OUTRO_FPS,
    outro.duration,
    "kept-from-source-mocap",
  );
  catalog.push({
    id: "dance-outro",
    kind: "dance-outro",
    title: "Dance Outro",
    name: "Dance Outro (relief, then dance)",
    aliases: ["Happy Ending Dance", "Shaking It Off + Rainbow Dance"],
    tier: "S",
    mood: "relieved, then joyful",
    tags: ["outro", "ending", "relief", "celebration", "mixamo"],
    signatureMoves: "Shakes off the tension, then breaks into a loose bouncing dance; the approved happy ending",
    durationSec: Number(outro.duration.toFixed(6)),
    fps: OUTRO_FPS,
    frames: outro.frames,
    loop: false,
    hash,
    binBytes,
    credit: {
      title: "Shaking It Off In Relief + Female African Rainbow Dance",
      source: "Mixamo",
      author: "Adobe Mixamo",
      url: "https://www.mixamo.com",
      license: "Mixamo: royalty-free in films and games, no redistribution of raw files",
    },
  });
  console.log(`baked dance-outro      | ${outro.frames}f @ ${OUTRO_FPS}fps | ${(binBytes / 1024).toFixed(1)} KB | hash=${hash}`);
}

const manifest = {
  version: 1,
  count: catalog.length,
  boneCount: DANCE_BONE_NAMES.length,
  dances: catalog,
};

writeFileSync(PUBLIC_MANIFEST_PATH, JSON.stringify(manifest, null, 2) + "\n", "utf8");

const tsSource = [
  'import type { DanceMeta } from "../domains/types";',
  "",
  `export const DEFAULT_DANCE_ID = "default";`,
  "",
  `export const DANCE_CATALOG: readonly DanceMeta[] = ${JSON.stringify(catalog, null, 2)};`,
  "",
  `export const DANCE_BY_ID: Readonly<Record<string, DanceMeta>> = Object.fromEntries(`,
  `  DANCE_CATALOG.map((d) => [d.id, d]),`,
  `);`,
  "",
].join("\n");

writeFileSync(GENERATED_TS_PATH, tsSource, "utf8");
console.log(`wrote ${catalog.length} dances -> ${PUBLIC_DANCES_DIR}, ${PUBLIC_MANIFEST_PATH}, ${GENERATED_TS_PATH}`);
