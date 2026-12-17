import * as THREE from "three";

import { createSkeletonFbxLoader, stripMotionLibraryMeshes } from "./person";

const CM = 0.01;
const bones = (...names: string[]) => names.map((n) => `mixamorig${n}`);
const CHAINS: { side: "centre" | "left" | "right"; bones: string[] }[] = [
  {
    side: "centre",
    bones: bones("Hips", "Spine", "Spine1", "Spine2", "Neck", "Head", "HeadTop_End"),
  },
  ...(["Left", "Right"] as const).flatMap((s) => [
    {
      side: s === "Left" ? ("left" as const) : ("right" as const),
      bones: bones("Hips", `${s}UpLeg`, `${s}Leg`, `${s}Foot`, `${s}ToeBase`, `${s}Toe_End`),
    },
    {
      side: s === "Left" ? ("left" as const) : ("right" as const),
      bones: bones("Spine2", `${s}Shoulder`, `${s}Arm`, `${s}ForeArm`, `${s}Hand`),
    },
  ]),
];
const TOWARD_CAMERA = new THREE.Vector3(-Math.sqrt(3) / 2, 0, 0.5);
const SCREEN_RIGHT = new THREE.Vector3(0.5, 0, Math.sqrt(3) / 2);

export interface PoseLine {
  side: "centre" | "left" | "right";
  far: boolean;
  points: [number, number][];
}

export function poseFrames(rig: THREE.Object3D, clip: THREE.AnimationClip, count = 4) {
  const mixer = new THREE.AnimationMixer(rig);
  try {
    mixer.clipAction(clip).play();
    const hips = rig.getObjectByName("mixamorigHips");
    const at = new THREE.Vector3();
    const origin = new THREE.Vector3();
    return Array.from({ length: count }, (_, i) => {
      const t = (clip.duration * i) / (count - 1);
      mixer.setTime(Math.min(t, clip.duration - 1e-4));
      rig.updateMatrixWorld(true);
      if (hips) hips.getWorldPosition(origin);
      const lines = CHAINS.flatMap(({ side, bones: names }) => {
        const found = names.flatMap((n) => rig.getObjectByName(n) ?? []);
        if (found.length < 2) return [];
        const world = found.map((b) => b.getWorldPosition(at.clone()));
        const depth = world.reduce((sum, p) => sum + p.dot(TOWARD_CAMERA), 0) / world.length;
        const points = world.map((p): [number, number] => [
          p.clone().sub(origin).dot(SCREEN_RIGHT) * CM,
          p.y * CM,
        ]);
        return [{ side, depth, points }];
      });
      const middle = lines.find((l) => l.side === "centre")?.depth ?? 0;
      return {
        t: +t.toFixed(2),
        lines: lines.map(({ side, depth, points }): PoseLine => ({
          side,
          far: depth < middle,
          points,
        })),
      };
    });
  } finally {
    mixer.stopAllAction();
    mixer.uncacheRoot(rig);
  }
}

const INK = { centre: "#2b2b2b", left: "#2f6fdf", right: "#e0662a" };

export function poseStripSvg(frames: ReturnType<typeof poseFrames>, cell = 200) {
  const perMetre = (cell * 0.82) / 1.9;
  const ground = cell * 0.92;
  const cells = frames.map(({ t, lines }, i) => {
    const x0 = i * cell + cell / 2;
    const ordered = [...lines].sort((a, b) => Number(b.far) - Number(a.far));
    const strokes = ordered.map(({ side, far, points }) => {
      const d = points
        .map(
          ([x, y], k) =>
            `${k ? "L" : "M"}${(x0 + x * perMetre).toFixed(1)} ${(ground - y * perMetre).toFixed(1)}`,
        )
        .join(" ");
      return `<path d="${d}" stroke="${INK[side]}" stroke-opacity="${far ? 0.45 : 1}" stroke-width="7" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`;
    });
    return [
      `<rect x="${i * cell + 1}" y="1" width="${cell - 2}" height="${cell - 2}" fill="#f4f1ea"/>`,
      `<line x1="${i * cell + 8}" y1="${ground}" x2="${(i + 1) * cell - 8}" y2="${ground}" stroke="#b9b2a3" stroke-width="2"/>`,
      ...strokes,
      `<text x="${i * cell + 10}" y="24" font-family="Arial, sans-serif" font-size="18" fill="#555">${t} s</text>`,
    ].join("");
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${cell * frames.length}" height="${cell}" viewBox="0 0 ${cell * frames.length} ${cell}"><rect width="100%" height="100%" fill="#d9d4c7"/>${cells.join("")}</svg>`;
}

export const fbxPoseStrip = (fbx: ArrayBuffer) => {
  const rig = createSkeletonFbxLoader().parse(fbx, "");
  try {
    const clip = rig.animations[0];
    if (!clip) throw new Error("the FBX holds no animation");
    return poseStripSvg(poseFrames(rig, clip));
  } finally {
    stripMotionLibraryMeshes(rig);
  }
};
