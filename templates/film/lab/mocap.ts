import { canvas, log, still } from "live-studio/lab";
import { loadSource } from "mc-actor/clips";
import * as THREE from "three";

import { EDIT } from "../src/edit";
import { buildScene } from "../src/scene";
import type { LabSize } from "./stage";

export async function mocap(
  cfg: LabSize & { lab: Record<string, string> },
  format: "lab" | "sheet" = "lab",
) {
  const sheet = format === "sheet";
  const ref = cfg.lab.clip ?? "ual1/Idle_Talking_Loop";
  const fps = Number(cfg.lab.fps ?? (sheet ? 4 : 2));
  const t0 = Number(cfg.lab.t0 ?? 0);
  const origin = (cfg.lab.at ?? (sheet ? "3,3" : "2,1"))
    .split(",")
    .map((value) => (value.trim() ? Number(value) : NaN));
  if (!Number.isFinite(fps) || fps < 0.5 || fps > 12)
    throw new Error("fps must be between 0.5 and 12");
  if (!Number.isFinite(t0) || t0 < 0 || origin.length !== 2 || !origin.every(Number.isFinite))
    throw new Error("Give a nonnegative t0 and --lab at=x,z");
  const [x, z] = origin;
  const { duration } = (await loadSource(ref)).clip;
  const a = t0 + 1.5,
    blend = 0.5,
    b = a + Math.max(duration, 2);
  const samples = Math.floor((b + blend - t0) * fps) + 1;
  if (samples > 72) throw new Error("This preview exceeds 72 sample times. Lower --lab fps.");
  const at = [x, 0, z];
  const after = { t: b + blend, at: [...at], yaw: 0, pose: "stand", do: "stands again" };
  const edit = EDIT as {
    demo?: string;
    steve: { moves: unknown[]; hands: unknown[]; look: unknown[] };
  };
  edit.demo = undefined;
  edit.steve.moves = [
    { t: 0, at, yaw: 0, pose: "stand", do: "stands" },
    { t: a - blend, at, yaw: 0, pose: "stand", do: "stands" },
    { t: a, at, yaw: 0, clip: ref, blend, do: `plays ${ref}` },
    after,
  ];
  edit.steve.hands = [];
  edit.steve.look = [];
  const draw = await buildScene(canvas(), cfg.W, cfg.H, true);
  try {
    const { end } = draw.tools.clips[ref];
    after.at = [x + end.x, 0, z + end.z];
    after.yaw = end.ry;
    await log(
      `${ref}: ${duration.toFixed(2)} s, played ${a}-${b.toFixed(2)} s; root ends at x=${end.x.toFixed(3)} m, z=${end.z.toFixed(3)} m, turn=${end.ry.toFixed(1)}°`,
    );
    const { free, scene } = draw.tools;
    const actor = (scene as THREE.Scene).getObjectByName("Alex");
    if (!actor) throw new Error("The lab needs the Alex actor");
    const bounds = new THREE.Box3();
    const center = new THREE.Vector3();
    const size = new THREE.Vector3();
    const fov = 54;
    const heightPerMeter = Math.tan(THREE.MathUtils.degToRad(fov / 2));
    const widthPerMeter = heightPerMeter * (cfg.W / cfg.H) * (sheet ? 0.5 : 1);
    for (let i = 0; i < samples; i++) {
      const t = t0 + 0.5 + i / fps;
      free.on = false;
      await draw.renderFrame(t);
      bounds.setFromObject(actor, true);
      bounds.getCenter(center);
      bounds.getSize(size);
      free.on = true;
      free.fov = fov;
      free.l.copy(center);
      const frame = String(i).padStart(3, "0");
      for (const front of [true, false]) {
        const width = front ? size.x : size.z;
        const depth = front ? size.z : size.x;
        const distance =
          Math.max((size.y * 0.66) / heightPerMeter, (width * 0.64) / widthPerMeter) + depth / 2;
        free.p.set(center.x + (front ? 0 : distance), center.y + 0.08, center.z + (front ? distance : 0));
        await draw.renderFrame(t);
        const name = sheet
          ? `clip_${frame}_${front ? "front" : "left"}.jpg`
          : `mocap-${frame}-${front ? "front" : "side"}.png`;
        await still(name, canvas());
      }
    }
  } finally {
    draw.dispose();
  }
}
