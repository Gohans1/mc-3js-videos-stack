import type { Particle, ParticleWorld, Sim, SpawnOptions, Vec3 } from "./particles";

type Layer = "opaque" | "translucent" | "none";

export interface Recipe {
  set?: string;
  layer: Layer;
  init: (p: Particle, pos: Vec3, vel: Vec3, o: SpawnOptions, sim: Sim) => void;
  tick?: (p: Particle, sim: Sim) => void;
  size?: (p: Particle, pt: number) => number;
  alpha?: (p: Particle, pt: number) => number;
  glow?: (p: Particle, pt: number) => number;
  blockEmission?: boolean;
  visible?: (p: Particle) => boolean;
}

export function setSize(p: Particle, w: number, h: number) {
  p.bbWidth = w;
  p.bbHeight = h;
}

export function base(p: Particle, [x, y, z]: Vec3) {
  setSize(p, 0.2, 0.2);
  p.x = p.xo = x;
  p.y = p.yo = y;
  p.z = p.zo = z;
  p.lifetime = Math.trunc(4 / (p.rng.nextFloat() * 0.9 + 0.1));
}

function baseMoving(p: Particle, pos: Vec3, [xa, ya, za]: Vec3) {
  base(p, pos);
  const r = p.rng;
  p.xd = xa + (r.nextFloat() * 2 - 1) * 0.4;
  p.yd = ya + (r.nextFloat() * 2 - 1) * 0.4;
  p.zd = za + (r.nextFloat() * 2 - 1) * 0.4;
  const speed = (r.nextFloat() + r.nextFloat() + 1) * 0.15;
  const len = Math.hypot(p.xd, p.yd, p.zd);
  p.xd = (p.xd / len) * speed * 0.4;
  p.yd = (p.yd / len) * speed * 0.4 + 0.1;
  p.zd = (p.zd / len) * speed * 0.4;
}

function quad(p: Particle) {
  p.quadSize = 0.1 * (p.rng.nextFloat() * 0.5 + 0.5) * 2;
}

export const still = (p: Particle, pos: Vec3) => {
  base(p, pos);
  quad(p);
};
export const moving = (p: Particle, pos: Vec3, vel: Vec3) => {
  baseMoving(p, pos, vel);
  quad(p);
};

export function setPower(p: Particle, power: number) {
  p.xd *= power;
  p.yd = (p.yd - 0.1) * power + 0.1;
  p.zd *= power;
}

export function scale(p: Particle, s: number) {
  p.quadSize *= s;
  setSize(p, 0.2 * s, 0.2 * s);
}

const EPS = 1e-7;

function collide(p: Particle, dx: number, dy: number, dz: number, world: ParticleWorld): Vec3 {
  const half = p.bbWidth / 2;
  const box = [p.x - half, p.y, p.z - half, p.x + half, p.y + p.bbHeight, p.z + half];
  const axis = (a: 0 | 1 | 2, d: number) => {
    if (d === 0) return 0;
    const lo = box[a]!;
    const hi = box[a + 3]!;
    if (
      a === 1 &&
      world.ground !== undefined &&
      d < 0 &&
      lo >= world.ground - EPS &&
      lo + d < world.ground
    )
      d = world.ground - lo;
    if (world.solid) {
      const [o1, o2] = ([0, 1, 2] as const).filter((o) => o !== a) as [0 | 1 | 2, 0 | 1 | 2];
      const span = (o: number) =>
        [Math.floor(box[o]! + EPS), Math.floor(box[o + 3]! - EPS)] as const;
      const [a1, b1] = span(o1);
      const [a2, b2] = span(o2);
      const cell = [0, 0, 0];
      const hit = (c: number) => {
        cell[a] = c;
        for (let i = a1; i <= b1; i++)
          for (let j = a2; j <= b2; j++) {
            cell[o1] = i;
            cell[o2] = j;
            if (world.solid!(cell[0]!, cell[1]!, cell[2]!)) return true;
          }
        return false;
      };
      if (d > 0) {
        for (let c = Math.ceil(hi - EPS); c < hi + d; c++)
          if (hit(c)) {
            d = Math.min(d, c - hi);
            break;
          }
      } else {
        for (let c = Math.floor(lo + EPS) - 1; c + 1 > lo + d; c--)
          if (hit(c)) {
            d = Math.max(d, c + 1 - lo);
            break;
          }
      }
    }
    box[a] = lo + d;
    box[a + 3] = hi + d;
    return d;
  };
  const y = axis(1, dy);
  let x = 0;
  let z = 0;
  if (Math.abs(dx) < Math.abs(dz)) {
    z = axis(2, dz);
    x = axis(0, dx);
  } else {
    x = axis(0, dx);
    z = axis(2, dz);
  }
  return [x, y, z];
}

export type Mover = (p: Particle, dx: number, dy: number, dz: number, world: ParticleWorld) => void;

export const move: Mover = (p, dx, dy, dz, world) => {
  if (p.stopped) return;
  const [ox, oy, oz] = [dx, dy, dz];
  if (p.hasPhysics && (dx || dy || dz) && dx * dx + dy * dy + dz * dz < 100 * 100)
    [dx, dy, dz] = collide(p, dx, dy, dz, world);
  p.x += dx;
  p.y += dy;
  p.z += dz;
  if (Math.abs(oy) >= 1e-5 && Math.abs(dy) < 1e-5) p.stopped = true;
  p.onGround = oy !== dy && oy < 0;
  if (ox !== dx) p.xd = 0;
  if (oz !== dz) p.zd = 0;
};

export const glide: Mover = (p, dx, dy, dz) => {
  p.x += dx;
  p.y += dy;
  p.z += dz;
};

export function remember(p: Particle) {
  p.xo = p.x;
  p.yo = p.y;
  p.zo = p.z;
}

export function baseTick(p: Particle, sim: Sim, mover: Mover = move) {
  remember(p);
  if (p.age++ >= p.lifetime) {
    p.removed = true;
    return;
  }
  p.yd -= 0.04 * p.gravity;
  mover(p, p.xd, p.yd, p.zd, sim.world);
  if (p.speedUp && p.y === p.yo) {
    p.xd *= 1.1;
    p.zd *= 1.1;
  }
  p.xd *= p.friction;
  p.yd *= p.friction;
  p.zd *= p.friction;
  if (p.onGround) {
    p.xd *= 0.7;
    p.zd *= 0.7;
  }
}

export function fromAge(p: Particle) {
  if (p.removed) return;
  p.frameAge = p.age;
  p.frameLife = p.lifetime;
}
export function randomFrame(p: Particle) {
  p.frameAge = -1;
  p.framePick = p.rng.nextFloat();
}

export function frameIndex(p: Particle, n: number): number {
  if (n <= 1) return 0;
  if (p.frameAge >= 0) return Math.min(n - 1, Math.trunc((p.frameAge * (n - 1)) / p.frameLife));
  return Math.min(n - 1, Math.floor(p.framePick * n));
}

export const ramp32 = (p: Particle, pt: number) =>
  p.quadSize * Math.min(1, Math.max(0, ((p.age + pt) / p.lifetime) * 32));

export function ashSmoke(
  p: Particle,
  pos: Vec3,
  vel: Vec3,
  mul: number,
  scaleBy: number,
  colorMul: number,
  lifetimeBase: number,
  gravity: number,
  physics: boolean,
  verticalMul = mul,
) {
  moving(p, pos, [0, 0, 0]);
  p.friction = 0.96;
  p.gravity = gravity;
  p.speedUp = true;
  p.xd = p.xd * mul + vel[0];
  p.yd = p.yd * verticalMul + vel[1];
  p.zd = p.zd * mul + vel[2];
  const c = p.rng.nextFloat() * colorMul;
  p.r = p.g = p.b = c;
  p.quadSize *= 0.75 * scaleBy;
  p.lifetime = Math.max(1, Math.trunc((lifetimeBase / (p.rng.nextFloat() * 0.8 + 0.2)) * scaleBy));
  p.hasPhysics = physics;
  fromAge(p);
}

export const smokeTick = (p: Particle, sim: Sim) => {
  baseTick(p, sim);
  fromAge(p);
};

export function animated(p: Particle, pos: Vec3, gravity: number) {
  still(p, pos);
  p.friction = 0.91;
  p.gravity = gravity;
}
export function setFade(p: Particle, rgb: number) {
  p.data.fadeR = ((rgb >> 16) & 255) / 255;
  p.data.fadeG = ((rgb >> 8) & 255) / 255;
  p.data.fadeB = (rgb & 255) / 255;
  p.data.hasFade = 1;
}
export function setRgb(p: Particle, rgb: number) {
  p.r = ((rgb >> 16) & 255) / 255;
  p.g = ((rgb >> 8) & 255) / 255;
  p.b = (rgb & 255) / 255;
}
export function animatedTick(p: Particle, sim: Sim, mover: Mover = move) {
  baseTick(p, sim, mover);
  fromAge(p);
  const half = Math.trunc(p.lifetime / 2);
  if (p.age > half) {
    p.a = 1 - (p.age - half) / p.lifetime;
    if (p.data.hasFade) {
      p.r += (p.data.fadeR! - p.r) * 0.2;
      p.g += (p.data.fadeG! - p.g) * 0.2;
      p.b += (p.data.fadeB! - p.b) * 0.2;
    }
  }
}

export const clampAge = (p: Particle, pt: number) =>
  Math.min(1, Math.max(0, (p.age + pt) / p.lifetime));
export const ageOnly = (p: Particle) => {
  remember(p);
  if (p.age++ >= p.lifetime) p.removed = true;
  else fromAge(p);
};
