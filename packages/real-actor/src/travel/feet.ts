import * as THREE from "three";

export interface FootSamples {
  paws: Float32Array[];
  lifted: Uint8Array[];
}

export interface FootOptions {
  ground: (x: number, z: number) => number;
  stand: readonly number[];
  give: number;
  radius: number;
  step: number;
  lift: number;
}

export interface Stance {
  from: number;
  to: number;
  x: number;
  z: number;
  stepped: boolean;
}

const DIAGONAL = [3, 2, 1, 0];

export function stances(samples: FootSamples, { radius, step }: Pick<FootOptions, "radius" | "step">): Stance[][] {
  const legs = samples.paws.length;
  const n = samples.lifted[0]!.length;
  const out: Stance[][] = samples.paws.map(() => []);
  const down = samples.paws.map(() => ({ from: -1, minX: 0, maxX: 0, minZ: 0, maxZ: 0, stepped: false, until: -1 }));
  const close = (k: number, to: number) => {
    const s = down[k]!;
    if (s.from >= 0 && (to > s.from || !out[k]!.length)) out[k]!.push({ from: s.from, to, x: (s.minX + s.maxX) / 2, z: (s.minZ + s.maxZ) / 2, stepped: s.stepped });
    s.from = -1;
  };
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < legs; k++) {
      const s = down[k]!;
      const x = samples.paws[k]![i * 3]!;
      const z = samples.paws[k]![i * 3 + 2]!;
      const open = () => Object.assign(s, { from: i, minX: x, maxX: x, minZ: z, maxZ: z });
      if (samples.lifted[k]![i]) {
        close(k, i - 1);
        s.stepped = false;
        s.until = -1;
        continue;
      }
      if (i < s.until) continue;
      if (s.from < 0) {
        open();
        continue;
      }
      const minX = Math.min(s.minX, x);
      const maxX = Math.max(s.maxX, x);
      const minZ = Math.min(s.minZ, z);
      const maxZ = Math.max(s.maxZ, z);
      const stray = Math.hypot(maxX - minX, maxZ - minZ) / 2;
      const others = down.some((o, j) => j !== k && j !== DIAGONAL[k] && i < o.until);
      if (stray <= radius || (others && stray <= 1.8 * radius)) {
        Object.assign(s, { minX, maxX, minZ, maxZ });
        continue;
      }
      close(k, i - 1);
      s.stepped = true;
      s.until = i + step;
    }
  }
  for (let k = 0; k < legs; k++) close(k, n - 1);
  return out;
}

export function plantFeet(samples: FootSamples, o: FootOptions) {
  const held = stances(samples, o);
  const height = (leg: number, x: number, y: number, z: number) => o.stand[leg]! + THREE.MathUtils.clamp(y - o.ground(x, z) - o.stand[leg]!, 0, o.give);
  const off = (leg: number, s: Stance, x: number, y: number, z: number, out: THREE.Vector3) =>
    out.set(s.x - x, o.ground(s.x, s.z) + height(leg, x, y, z) - y, s.z - z);
  const at = (leg: number, i: number, s: Stance, out: THREE.Vector3) => {
    const p = samples.paws[leg]!;
    return off(leg, s, p[i * 3]!, p[i * 3 + 1]!, p[i * 3 + 2]!, out);
  };
  const before = new THREE.Vector3();
  const after = new THREE.Vector3();

  return (leg: number, f: number, paw: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 => {
    const list = held[leg]!;
    let lo = 0;
    let hi = list.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (list[mid]!.to < f) lo = mid + 1;
      else hi = mid;
    }
    const next = list[lo];
    const prev = list[lo - 1];
    if (next && f >= next.from) return off(leg, next, paw.x, paw.y, paw.z, out).add(paw);
    if (!next && !prev) return out.copy(paw);
    const s = next && prev ? THREE.MathUtils.smoothstep(f, prev.to, next.from) : 0;
    if (prev) at(leg, prev.to, prev, before);
    if (next) at(leg, next.from, next, after);
    out.copy(prev ? before : after);
    if (prev && next) out.lerp(after, s);
    out.add(paw);
    const arc = Math.sin(Math.PI * s);
    if (next?.stepped && prev) out.y += o.lift * arc;
    out.y = Math.max(out.y, o.ground(out.x, out.z) + o.stand[leg]! + 0.5 * o.lift * arc);
    return out;
  };
}
