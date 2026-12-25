export type Value = number | number[];
export type Key = { t: number; v: Value; stop?: boolean; hold?: boolean; linear?: boolean };
/** A curve of arrays writes into `out` when it gets one, and allocates nothing then. */
export type Curve = ((t: number, out?: number[]) => Value) & {
  vel: (t: number, out?: number[]) => Value;
  keys: Key[];
};

const arr = (v: Value) => (Array.isArray(v) ? v : [v]);
export const pchip = (h0: number, h1: number, s0: number, s1: number) =>
  s0 * s1 <= 0 ? 0 : (3 * (h0 + h1)) / ((2 * h1 + h0) / s0 + (h1 + 2 * h0) / s1);
export const hermite = (p0: number, p1: number, m0: number, m1: number, u: number) => {
  const u2 = u * u,
    u3 = u2 * u;
  return (
    (2 * u3 - 3 * u2 + 1) * p0 + (u3 - 2 * u2 + u) * m0 + (-2 * u3 + 3 * u2) * p1 + (u3 - u2) * m1
  );
};

export function through(
  vp: number | null,
  va: number,
  vb: number,
  vn: number | null,
  tp: number,
  ta: number,
  tb: number,
  tn: number,
  t: number,
) {
  const h = tb - ta;
  if (!(h > 0)) return t < ta ? va : vb;
  const u = Math.min(1, Math.max(0, (t - ta) / h)),
    s = (vb - va) / h;
  const m0 = vp == null || !(ta > tp) ? 0 : pchip(ta - tp, h, (va - vp) / (ta - tp), s);
  const m1 = vn == null || !(tn > tb) ? 0 : pchip(h, tn - tb, s, (vn - vb) / (tn - tb));
  return hermite(va, vb, m0 * h, m1 * h, u);
}

export function curve(input: Key[], { angle = false } = {}): Curve {
  if (!input.length) throw new Error("curve: no keys");
  const keys = [...input].sort((a, b) => a.t - b.t);
  const scalar = !Array.isArray(keys[0].v);
  const n = keys.length,
    dims = arr(keys[0].v).length;
  const T = keys.map((k) => k.t);
  const V = keys.map((k) => [...arr(k.v)]);
  if (angle)
    for (let i = 1; i < n; i++)
      for (let d = 0; d < dims; d++) V[i][d] += 360 * Math.round((V[i - 1][d] - V[i][d]) / 360);

  const S = Array.from({ length: n - 1 }, (_, i) =>
    V[i].map((v, d) => (V[i + 1][d] - v) / (T[i + 1] - T[i] || 1e-9)),
  );
  const M = keys.map((k, i) =>
    V[i].map((_, d) => {
      if (k.stop || i === 0 || i === n - 1) return 0;
      if (keys[i - 1].hold || k.hold) return 0;
      const s0 = S[i - 1][d],
        s1 = S[i][d];
      if (keys[i - 1].linear) return s0;
      if (k.linear) return s1;
      return pchip(T[i] - T[i - 1], T[i + 1] - T[i], s0, s1);
    }),
  );

  const find = (t: number) => {
    let lo = 0,
      hi = n - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (T[mid] <= t) lo = mid;
      else hi = mid;
    }
    return lo;
  };
  const component = (i: number, d: number, t: number, deriv: boolean, still: boolean) => {
    const k = keys[i],
      p0 = V[i][d];
    if (still || k.hold) return deriv ? 0 : p0;
    if (k.linear) return deriv ? S[i][d] : p0 + S[i][d] * (t - T[i]);
    const h = T[i + 1] - T[i],
      u = (t - T[i]) / h;
    const p1 = V[i + 1][d],
      m0 = M[i][d] * h,
      m1 = M[i + 1][d] * h;
    if (!deriv) return hermite(p0, p1, m0, m1, u);
    const u2 = u * u;
    return (
      ((6 * u2 - 6 * u) * p0 +
        (3 * u2 - 4 * u + 1) * m0 +
        (-6 * u2 + 6 * u) * p1 +
        (3 * u2 - 2 * u) * m1) /
      h
    );
  };
  const evalAt = (t: number, deriv: boolean, out?: number[]): Value => {
    const before = n === 1 || t <= T[0],
      still = before || t >= T[n - 1];
    const i = before ? 0 : still ? n - 1 : find(t);
    if (scalar) return component(i, 0, t, deriv, still);
    const to = out ?? [];
    for (let d = 0; d < V[i].length; d++) to[d] = component(i, d, t, deriv, still);
    return to;
  };
  return Object.assign((t: number, out?: number[]) => evalAt(t, false, out), {
    vel: (t: number, out?: number[]) => evalAt(t, true, out),
    keys,
  });
}
