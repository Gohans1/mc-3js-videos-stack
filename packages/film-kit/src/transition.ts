export type Value = number | number[];
export type Part = { t: number; f: (t: number) => Value };

export function quintic(x0: number, v0: number, dur: number, t: number): number {
  if (dur <= 0 || t < 0 || (x0 === 0 && v0 === 0)) return t < 0 ? x0 : 0;
  const sign = x0 < 0 ? -1 : 1;
  x0 *= sign;
  v0 *= sign;
  if (v0 > 0) v0 = 0; // moving away from the new motion would overshoot: Bollo drops that speed
  let t1 = dur;
  if (v0 < 0) t1 = Math.min(t1, (-5 * x0) / v0);
  if (t >= t1 || t1 <= 1e-6) return 0;
  const t2 = t1 * t1,
    t3 = t2 * t1,
    t4 = t3 * t1,
    t5 = t4 * t1;
  const a0 = Math.max(0, (-8 * v0 * t1 - 20 * x0) / t2);
  const A = -(a0 * t2 + 6 * v0 * t1 + 12 * x0) / (2 * t5);
  const B = (3 * a0 * t2 + 16 * v0 * t1 + 30 * x0) / (2 * t4);
  const C = -(3 * a0 * t2 + 12 * v0 * t1 + 20 * x0) / (2 * t3);
  return sign * ((((A * t + B) * t + C) * t + a0 / 2) * t * t + v0 * t + x0);
}

const H = 1 / 240;

export function chain(input: Part[], dur = 0.3) {
  const parts = [...input].sort((a, b) => a.t - b.t);
  if (!parts.length) throw new Error("chain: no parts");
  const offsets: ({ x: number[]; v: number[] } | undefined)[] = [];
  const arr = (v: Value) => (Array.isArray(v) ? v : [v]);

  const outK = (k: number, t: number, out?: number[]): Value => {
    const base = parts[k].f(t);
    if (k === 0 && !out) return base;
    const o = k > 0 ? offsetOf(k) : null,
      s = t - parts[k].t;
    if (!Array.isArray(base)) return o ? base + quintic(o.x[0], o.v[0], dur, s) : base;
    const to = out ?? [];
    for (let d = 0; d < base.length; d++)
      to[d] = o ? base[d] + quintic(o.x[d], o.v[d], dur, s) : base[d];
    return to;
  };
  const offsetOf = (k: number) => {
    if (!offsets[k]) {
      const ts = parts[k].t;
      const before = arr(outK(k - 1, ts)),
        beforeH = arr(outK(k - 1, ts - H));
      const now = arr(parts[k].f(ts)),
        next = arr(parts[k].f(ts + H));
      offsets[k] = {
        x: before.map((b, d) => b - now[d]),
        v: before.map((b, d) => (b - beforeH[d]) / H - (next[d] - now[d]) / H),
      };
    }
    return offsets[k]!;
  };
  const indexAt = (t: number) => {
    let k = 0;
    while (k + 1 < parts.length && parts[k + 1].t <= t) k++;
    return k;
  };
  return (t: number, out?: number[]): Value => outK(indexAt(t), t, out);
}
