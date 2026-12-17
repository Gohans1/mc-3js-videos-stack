import * as THREE from "three";

import { scatterFurCoat, type FurCoat, type FurTuft, type MetricSkin } from "./fur";
import { fbm, lcgRandom, lerp, smooth } from "./noise";

const lum = (c: THREE.Color) => c.r * 0.3 + c.g * 0.6 + c.b * 0.1;
const inBox = (u: number, v: number, [u0, v0, u1, v1]: readonly number[]) =>
  u > u0 && u < u1 && v > v0 && v < v1;
const BEARD = [0.2, 0.34, 0.8, 0.62] as const;

export type Shade = (u: number, v: number) => number;

export interface HairSpec {
  color: string;
  seed: number;
  scalp?: {
    count: number;
    cut: (at: THREE.Vector3, crown: number, out: FurTuft) => void;
    from?: number;
    dark?: number;
    line?: Shade;
  };
  beard?: { count: number; cheek: number; chin: number };
  brows?: number;
}

export function fadeCut(at: THREE.Vector3, crown: number, out: FurTuft): void {
  const top = smooth(at.y, crown - 0.085, crown - 0.02);
  out.length = lerp(
    lerp(0.0028, 0.0058, smooth(at.y, crown - 0.16, crown - 0.1)),
    0.015,
    top * top,
  );
  out.flow.set(at.x * 2 + 0.15 * top, -0.9 + 0.9 * top, 0.15 + 0.55 * top);
  out.lift = lerp(0.4, 0.75, top);
  out.width = 0.00013;
  out.stiff = 0.8;
}

export function mopCut(length: number, fringe = 0.5) {
  return (at: THREE.Vector3, crown: number, out: FurTuft): void => {
    const top = smooth(at.y, crown - 0.12, crown - 0.01);
    out.length = length * lerp(1, 0.75, top);
    const front = smooth(at.z, 0.03, 0.09);
    out.flow.set(
      at.x * lerp(9, 22, front) + 0.15,
      -1 + 0.7 * top + 0.5 * front,
      lerp((at.z - 0.02) * 5, -0.9, front * (1 - fringe)),
    );
    out.lift = lerp(0.2, 0.42, top);
    out.length *= 1 - 0.62 * smooth(at.z, 0.045, 0.085);
    out.hang = 1.7 * (1 - 0.7 * front);
    out.width = 0.00016;
    out.stray = 1.1;
    out.stiff = 0.2;
  };
}

export const napeShade: Shade = (u, v) =>
  smooth(v + 0.03 * fbm(u * 70, v * 70, 3), 0.372, 0.282);

export const earShade: Shade = (u, v) =>
  smooth(Math.hypot((Math.abs(u - 0.5) - 0.258) / 0.038, (v - 0.362) / 0.063), 1.06, 0.96);

export const hairlineShade: Shade = (u, v) => {
  const across = Math.abs(u - 0.5) + 0.006 * fbm(u * 90, v * 90, 4);
  const top = 0.17 + 0.009 * fbm(u * 70, v * 40, 9) + 0.026 * smooth(across, 0.07, 0.16);
  const side = lerp(0.152, 0.205, THREE.MathUtils.clamp((v - 0.19) / 0.14, 0, 1));
  return (
    Math.max(smooth(v, top + 0.006, top - 0.019), smooth(across, side - 0.006, side + 0.024)) *
    napeShade(u, v) *
    (1 - earShade(u, v))
  );
};

export const browlineShade: Shade = (u, v) => {
  const along = (Math.abs(u - 0.5) - 0.024) / 0.094;
  if (along < 0 || along > 1) return 0;
  const middle = 0.2535 - 0.011 * Math.sin(along * 2.1) + 0.012 * along * along;
  const half = 0.0072 * smooth(along, -0.05, 0.22) * lerp(1, 0.25, along * along);
  return smooth(Math.abs(v - middle), half * 1.25, half * 0.15);
};

const EDGE: readonly (readonly [number, number])[] = [
  [0, 0.377],
  [0.03, 0.375],
  [0.055, 0.385],
  [0.075, 0.403],
  [0.09, 0.411],
  [0.108, 0.412],
  [0.135, 0.392],
  [0.155, 0.36],
  [0.17, 0.33],
  [0.24, 0.33],
];
const LIP = { half: 0.049, middle: 0.4065, upper: 0.0165, lower: 0.0195 };

export const beardShade: Shade = (u, v) => {
  const across = Math.abs(u - 0.5);
  if (!inBox(u, v, BEARD) || across > 0.232) return 0;
  const i = EDGE.findIndex(([a]) => a > across);
  if (i <= 0) return 0;
  const [a0, v0] = EDGE[i - 1]!;
  const [a1, v1] = EDGE[i]!;
  const edge = lerp(v0, v1, smooth(across, a0, a1)) + 0.011 * fbm(u * 46, v * 46, 5);
  const soft = lerp(0.007, 0.026, smooth(across, 0.05, 0.1));
  const bow = Math.max(0, 1 - (across / LIP.half) ** 2);
  const off = Math.max(
    LIP.middle - LIP.upper * bow ** 0.75 - v,
    v - LIP.middle - LIP.lower * bow,
    (across - LIP.half) * 0.6,
  );
  const jaw = smooth(v + across * 0.28, 0.578, 0.55);
  return (
    smooth(v, edge - 0.5 * soft, edge + soft) *
    smooth(off, 0, 0.0035) *
    jaw *
    (1 - earShade(u, v))
  );
};

export function growStrandHair(
  metric: MetricSkin,
  spec: HairSpec,
  into: THREE.Object3D,
): FurCoat[] {
  const g = metric.skin.geometry;
  g.computeBoundingBox();
  const crown = g.boundingBox!.max.y;
  const tint = new THREE.Color(spec.color);
  const next = lcgRandom(spec.seed + 100);
  const shade = new THREE.Color();
  const shared = {
    into,
    follows: true,
    seed: spec.seed,
    rootShade: 0.5,
    loose: 0.6,
    through: 0.35,
    sheen: 0.12,
    minPixels: 0.7,
  };
  const colour = (out: FurTuft) => {
    out.tint = shade.copy(tint).multiplyScalar(0.5 + 1.1 * next());
    out.root = 0.8;
    out.tip = 1.15;
  };
  const coats: FurCoat[] = [];
  try {
    if (spec.scalp) {
      const { cut, count, from = 0.17, dark = 0.075, line } = spec.scalp;
      coats.push(
        scatterFurCoat(metric.skin, {
          ...shared,
          name: "Hair",
          count,
          segments: 5,
          tries: 8,
          density: (p) => (p.y > crown - from ? 1 : 0),
          tuft({ at, color, u, v }, out) {
            const front = line
              ? line(u, v) > 0.15 + 0.7 * next()
              : v < 0.148 - 0.01 * next() && Math.abs(u - 0.5) < 0.17;
            if (
              v > 0.5 ||
              (line && earShade(u, v) > 0.5) ||
              (!front &&
                (inBox(u, v, [0.33, 0.2, 0.67, 0.5]) ||
                  lum(color) > dark * (line ? 0.4 + 1.4 * next() : 0.8 + 0.5 * next()) ||
                  (line && v < 0.3 && Math.abs(u - 0.5) < 0.25)))
            ) {
              return false;
            }
            cut(at, crown, out);
            if (line) out.length *= lerp(1, lerp(0.35, 1, line(u, v)), smooth(v, 0.345, 0.3));
            colour(out);
            return true;
          },
        }),
      );
    }
    if (spec.beard) {
      const { count, cheek, chin } = spec.beard;
      coats.push(
        scatterFurCoat(metric.skin, {
          ...shared,
          name: "Beard",
          count,
          segments: 4,
          tries: 14,
          density: (p) =>
            p.y < crown - 0.1 && p.z > -0.02
              ? 1 +
                7 *
                  smooth(Math.abs(p.y - crown + 0.186), 0.021, 0.013) *
                  smooth(Math.abs(p.x), 0.046, 0.036)
              : 0,
          tuft({ at, u, v }, out) {
            const full = beardShade(u, v);
            const low = smooth(v, 0.4, 0.49) * smooth(Math.abs(u - 0.5), 0.2, 0.06);
            const lip = smooth(v, 0.4, 0.385) * smooth(Math.abs(u - 0.5), 0.12, 0.08);
            if (full < lerp(0.08 + 0.85 * next(), 0.04 + 0.4 * next(), lip)) return false;
            out.length =
              lerp(cheek, chin, low) * lerp(1, 1.25, lip) * lerp(lerp(0.4, 0.62, lip), 1, full);
            out.flow.set(at.x * (4 + 8 * lip), -1, 0.25);
            out.lift = 0.45 + 0.2 * low;
            out.width = lerp(0.00009, 0.00012, lip);
            out.stray = 0.9;
            out.stiff = 0.7;
            colour(out);
            return true;
          },
        }),
      );
    }
    if (spec.brows) {
      coats.push(
        scatterFurCoat(metric.skin, {
          ...shared,
          name: "Brows",
          count: spec.brows,
          segments: 3,
          tries: 60,
          density: (p) => (p.y < crown - 0.05 && p.y > crown - 0.16 && p.z > 0.04 ? 1 : 0),
          tuft({ at, u, v }, out) {
            const full = browlineShade(u, v);
            if (full < 0.06 + 0.9 * next()) return false;
            out.length = 0.0062 * lerp(0.5, 1, full);
            out.flow.set(Math.sign(at.x), 0.35 - Math.abs(at.x) * 9, 0);
            out.lift = 0.22;
            out.width = 0.0001;
            out.stray = 0.5;
            out.stiff = 1;
            colour(out);
            return true;
          },
        }),
      );
    }
    return coats;
  } catch (err) {
    for (const c of coats) c.coat.dispose();
    throw err;
  }
}
