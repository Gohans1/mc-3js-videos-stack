import DATA from "../data/shakify.json";

export type ShakeName = keyof typeof DATA;
export const SHAKES = Object.keys(DATA) as ShakeName[];

const centred = (v?: number[]) => {
  if (!v) return null;
  const m = v.reduce((a, b) => a + b, 0) / v.length;
  return v.map((x) => x - m);
};

type CachedTrack = {
  fps: number;
  n: number;
  loc: (number[] | null)[];
  rot: (number[] | null)[];
};

const trackCache = new Map<ShakeName, CachedTrack>();

const loadTrack = (kind: ShakeName): CachedTrack => {
  const cached = trackCache.get(kind);
  if (cached) return cached;
  const s = DATA[kind] as Record<string, unknown> & { fps: number };
  if (!s) throw new Error(`handheld: no shake ${kind}; one of ${SHAKES.join(", ")}`);
  const loc = [0, 1, 2].map((i) => centred(s[`location${i}`] as number[] | undefined));
  const rot = [0, 1, 2].map((i) => centred(s[`rotation_euler${i}`] as number[] | undefined));
  const track: CachedTrack = { fps: s.fps, n: rot[0]!.length, loc, rot };
  trackCache.set(kind, track);
  return track;
};

const sample = (v: number[] | null, f: number, n: number) => {
  if (!v) return 0;
  const i = Math.floor(f),
    u = f - i;
  const p0 = v[(((i - 1) % n) + n) % n],
    p1 = v[((i % n) + n) % n],
    p2 = v[(((i + 1) % n) + n) % n],
    p3 = v[(((i + 2) % n) + n) % n];
  return (
    p1 + 0.5 * u * (p2 - p0 + u * (2 * p0 - 5 * p1 + 4 * p2 - p3 + u * (3 * (p1 - p2) + p3 - p0)))
  );
};

export type HandheldPose = {
  pos: [number, number, number];
  rot: [number, number, number];
  quat: [number, number, number, number];
};
export function handheld(
  kind: ShakeName = "THE_CLOSEUP",
  { amount = 1, move = 1, speed = 1, offset = 0 } = {},
) {
  const { fps, n, loc, rot } = loadTrack(kind);
  return (
    t: number,
    out: HandheldPose = { pos: [0, 0, 0], rot: [0, 0, 0], quat: [0, 0, 0, 1] },
  ): HandheldPose => {
    const f = (t * speed + offset) * fps;
    const x = sample(rot[0], f, n) * amount,
      y = sample(rot[1], f, n) * amount,
      z = sample(rot[2], f, n) * amount;
    for (let i = 0; i < 3; i++) out.pos[i] = sample(loc[i], f, n) * amount * move;
    out.rot[0] = (x * 180) / Math.PI;
    out.rot[1] = (y * 180) / Math.PI;
    out.rot[2] = (z * 180) / Math.PI;
    // Blender XYZ euler: x first, then y, then z, about fixed axes = qz * qy * qx
    const cx = Math.cos(x / 2),
      cy = Math.cos(y / 2),
      cz = Math.cos(z / 2),
      sx = Math.sin(x / 2),
      sy = Math.sin(y / 2),
      sz = Math.sin(z / 2);
    out.quat[0] = sx * cy * cz - cx * sy * sz;
    out.quat[1] = cx * sy * cz + sx * cy * sz;
    out.quat[2] = cx * cy * sz - sx * sy * cz;
    out.quat[3] = cx * cy * cz + sx * sy * sz;
    return out;
  };
}
