import { cameraAt } from "film-stage/camera";

import { measure, report, turnReport, turns } from "../checks/motion.mjs";
import { ratioOf } from "./frame.ts";

const HZ = 60;

const loose = (key) => !Array.isArray(key.p) || !Array.isArray(key.l);
// Without the scene an anchored key is only its offset, so no figure may come from a span that reads one.
const unreadSpans = (keys) => {
  const spans = [];
  keys.forEach((key, i) => {
    const next = keys[i + 1];
    if (!next || next.cut || !(loose(key) || loose(next))) return;
    if (spans.at(-1)?.to === key.t) spans.at(-1).to = next.t;
    else spans.push({ from: key.t, to: next.t });
  });
  return spans;
};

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
  const unread = unreadSpans(keys);
  const moved = measure(samples, cuts, unread);
  const turned = turns(samples, cuts, unread);
  const faults = turned.pops.length + turned.fovPops.length + turned.fastPan + turned.fastFov;
  const attr = { camKeys: keys };
  const left = unread.map((span) => `${span.from.toFixed(2)}-${span.to.toFixed(2)} s`).join(", ");
  return [
    ...(keys.some(loose)
      ? [`anchored keys need the scene${left ? `, so ${left} left out below` : ""}: use render --check motion:cam`]
      : []),
    ...report("cam", samples, { ...moved, impulses: [] }, faults, attr),
    ...turnReport(turned, attr),
  ];
};
