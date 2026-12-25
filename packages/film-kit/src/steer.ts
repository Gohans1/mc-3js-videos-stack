export const STEER = {
  lead: 0.4,
  ahead: 1.5,
  drop: 20,
  headDrop: 5,
  eye: 1.5,
  walk: [0.2, 0.7],
  near: 1,
};

const smooth = (x: number) => {
  const u = Math.min(1, Math.max(0, x));
  return u * u * (3 - 2 * u);
};
const tan = (deg: number) => Math.tan((deg * Math.PI) / 180);

export type Steering = {
  at: [number, number, number];
  head: [number, number, number];
  w: number;
};
export function steer(
  path: (t: number) => { x: number; z: number; speed: number },
  opts: Partial<typeof STEER> = {},
) {
  const o = { ...STEER, ...opts };
  return (
    t: number,
    out: Steering = { at: [0, 0, 0], head: [0, 0, 0], w: 0 },
  ): Steering | null => {
    const { x: px, z: pz, speed } = path(t),
      w = smooth((speed - o.walk[0]) / (o.walk[1] - o.walk[0]));
    if (w <= 0) return null;
    const q = path(t + 2 * o.lead),
      dx = q.x - px,
      dz = q.z - pz,
      d = Math.hypot(dx, dz);
    if (d < 1e-4) return null;
    const far = Math.max(o.near, speed * o.ahead);
    out.at[0] = out.head[0] = px + (dx / d) * far;
    out.at[1] = o.eye - far * tan(o.drop);
    out.head[1] = o.eye - far * tan(o.headDrop);
    out.at[2] = out.head[2] = pz + (dz / d) * far;
    out.w = w;
    return out;
  };
}
