import { cameraAt } from "film-stage/camera";

import { measure, report, turnReport, turns } from "../checks/motion.mjs";
import { ratioOf } from "./frame.ts";

const HZ = 60;

export const cameraMotionReport = (keys, { pkg, from, to } = {}) => {
  const [w, h] = ratioOf(pkg).split(":").map(Number);
  const start = from ?? keys[0].t;
  const end = to ?? keys.at(-1).t;
  if (!(end > start)) return [`camera: no motion to measure in ${start}-${end} s`];
  const samples = Array.from({ length: Math.round((end - start) * HZ) + 1 }, (_, i) => {
    const t = start + i / HZ;
    const { p, l, fov } = cameraAt(t, keys, { aspect: w / h });
    return { t, p: p.toArray(), l: l.toArray(), fov, aspect: w / h };
  });
  const cuts = keys.filter((key) => key.cut).map((key) => key.t);
  const moved = measure(samples, cuts);
  const turned = turns(samples, cuts);
  const faults = turned.pops.length + turned.fovPops.length + turned.fastPan + turned.fastFov;
  const attr = { camKeys: keys };
  const anchored = keys.filter((key) => !Array.isArray(key.p) || !Array.isArray(key.l)).length;
  return [
    ...(anchored
      ? [`${anchored} anchored keys are read without the scene: use render --check motion:cam`]
      : []),
    ...report("cam", samples, moved, faults, attr),
    ...turnReport(turned, attr),
  ];
};
