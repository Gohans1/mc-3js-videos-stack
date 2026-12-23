import * as THREE from "three";

export interface FootFrame {
  toe: THREE.Vector3;
  heel: THREE.Vector3;
  hip: THREE.Vector3;
  lift: number;
  still: boolean;
}

export interface Frame {
  feet: [FootFrame, FootFrame];
  ground: number;
  facing: number;
  ok: boolean;
  terrain: boolean;
  travels: boolean;
  act: string;
}

export interface FootState {
  dx: number;
  dy: number;
  dz: number;
  yaw: number;
}

export const PLAN_HZ = 60;
export const PLAN_AHEAD = 36;
const TOUCH = 0.04;
const HELD_LIFT = 0.08;
const DRAGGED_LIFT = 0.03;
const DRAGGED_FAR = 0.07;
const DRAG_WARNING = 8;
const STRIDE_FAR = 0.3;
const SETTLED_SPEED = 0.1;
const SETTLE_LOOK = 6;
const LAND_SPEED = 1;
const SOON = 8;
const MIN_SWING = 18;
const MOVE_PER_FRAME = 0.04;
const TURN_PER_FRAME = 0.08;
const RISE_PER_FRAME = 0.015;
const LANDING_EASE = 0.35;
const STEP_OFF_SPEED = 2.5;
const MAX_LAG = 0.7;
const OWN_SIDE = 0.075;
const STORED = 4;

interface Pin {
  x: number;
  z: number;
  yaw: number;
}

interface Swing {
  from: Pin | null;
  x: number;
  z: number;
  yaw: number;
  start: number;
  frames: number;
  arc: number;
  landing: { x: number; z: number; start: number; frames: number; arc: number } | null;
}

interface Foot {
  pin: Pin | null;
  swing: Swing;
  rise: number | null;
  track: Float32Array;
}

const rest = (): Swing => ({
  from: null,
  x: 0,
  z: 0,
  yaw: 0,
  start: 0,
  frames: 1,
  arc: 0,
  landing: null,
});
const turnBetween = (from: number, to: number) =>
  Math.atan2(Math.sin(to - from), Math.cos(to - from));
const smooth = (u: number) => THREE.MathUtils.smoothstep(u, 0, 1);
const arcRaise = (arc: number, u: number, lift: number) =>
  arc ? Math.max(0, arc * Math.sin(Math.PI * u) ** 1.2 - Math.max(0, lift)) : 0;

export function footPlan(
  read: (i: number) => Frame,
  scale: number,
  reach: number,
  groundAt?: (x: number, z: number) => number,
) {
  const feet: Foot[] = [0, 1].map(() => ({
    pin: null,
    swing: rest(),
    rise: null,
    track: new Float32Array(STORED * 256),
  }));
  let next = 0;
  let walkingSince = 0;

  const arcFor = (away: number) =>
    Math.min(0.07, 0.03 + (0.1 * away) / scale) * scale * smooth((away / scale - 0.02) / 0.04);

  const overReach = (frame: Frame, side: number, pin: Pin) => {
    const { toe, heel, hip } = frame.feet[side]!;
    const ankle = new THREE.Vector3(pin.x, toe.y, pin.z).add(heel);
    const clip = hip.distanceTo(new THREE.Vector3().addVectors(toe, heel));
    return ankle.distanceTo(hip) > Math.max(reach * 0.99, clip + 0.04 * scale);
  };

  const holds = (frame: Frame, side: number, pin: Pin) => {
    const { still, lift, toe } = frame.feet[side]!;
    const inWay = ownSidePush(frame, side, pin.x - toe.x, pin.z - toe.z);
    if (Math.hypot(inWay.x, inWay.z) > 0.01 * scale) return false;
    if (overReach(frame, side, pin)) return false;
    if (still && lift < HELD_LIFT * scale) return true;
    const away = Math.hypot(toe.x - pin.x, toe.z - pin.z);
    return lift < DRAGGED_LIFT * scale && away < DRAGGED_FAR * scale;
  };

  const speedAt = (i: number, side: number, look: number) => {
    const a = read(i).feet[side]!.toe;
    const x = a.x;
    const z = a.z;
    const b = read(i + look).feet[side]!.toe;
    return (Math.hypot(b.x - x, b.z - z) * PLAN_HZ) / look;
  };

  const midStride = (i: number, side: number) =>
    i - walkingSince >= MIN_SWING &&
    read(i + PLAN_AHEAD - 1).travels &&
    read(i).feet[side]!.still;

  const aboutToDrag = (i: number, side: number, pin: Pin) => {
    const { toe, lift } = read(i + DRAG_WARNING).feet[side]!;
    const far = (midStride(i, side) ? STRIDE_FAR : DRAGGED_FAR) * scale;
    return lift < DRAGGED_LIFT * scale && Math.hypot(toe.x - pin.x, toe.z - pin.z) > far;
  };

  const framesToSettle = (i: number, side: number) => {
    let n = MIN_SWING;
    while (n < PLAN_AHEAD - SETTLE_LOOK && speedAt(i + n, side, SETTLE_LOOK) >= SETTLED_SPEED * scale) n++;
    return n;
  };

  const letGo = (i: number, side: number, pin: Pin): Swing => {
    const before = read(i - 1);
    const x = pin.x - before.feet[side]!.toe.x;
    const z = pin.z - before.feet[side]!.toe.z;
    const yaw = turnBetween(before.facing, pin.yaw);
    const settling = framesToSettle(i, side);
    const stepping = !read(i).travels && !read(i + settling).travels;
    const behind = Math.hypot(x, z);
    const turned = Math.ceil((1.5 * Math.abs(yaw)) / TURN_PER_FRAME);
    let away: number;
    let frames: number;
    if (stepping) {
      const there = read(i + settling).feet[side]!.toe;
      away = Math.max(behind, Math.hypot(there.x - pin.x, there.z - pin.z));
      frames = Math.max(settling, Math.ceil((1.5 * away) / (0.6 * MOVE_PER_FRAME * scale)), turned);
    } else {
      const soon = read(i + SOON).feet[side]!;
      const dragged =
        soon.lift < DRAGGED_LIFT * scale
          ? Math.hypot(soon.toe.x - x - pin.x, soon.toe.z - z - pin.z) + behind
          : 0;
      away = Math.max(behind, dragged);
      frames = Math.max(
        MIN_SWING,
        Math.ceil((1.5 * behind) / (MOVE_PER_FRAME * scale)),
        turned,
      );
    }
    const turning = Math.abs(turnBetween(read(i - 1).facing, read(i + SOON).facing)) > 0.05;
    const slow = speedAt(i, side, SOON) < STEP_OFF_SPEED * scale;
    const grounded = turning && slow && read(i).feet[side]!.lift < TOUCH * scale;
    const arc = arcFor(grounded ? Math.max(away, STRIDE_FAR * scale) : away);
    const from = stepping || grounded ? pin : null;
    return { from, x, z, yaw, start: i, frames, arc, landing: null };
  };

  const dragsOnLanding = (i: number, side: number) => {
    if (read(i).travels) return false;
    const settled = read(i + framesToSettle(i, side));
    return (
      !settled.travels &&
      read(i + SOON).feet[side]!.lift < TOUCH * scale &&
      speedAt(i, side, SOON) > LAND_SPEED * scale
    );
  };

  const landingFrom = (i: number, side: number) => {
    const { x, z } = read(i + framesToSettle(i, side)).feet[side]!.toe;
    const { toe } = read(i).feet[side]!;
    const paced = Math.ceil((1.5 * Math.hypot(x - toe.x, z - toe.z)) / (MOVE_PER_FRAME * scale));
    const arc = arcFor(Math.hypot(x - toe.x, z - toe.z));
    return { x, z, start: i, frames: Math.max(MIN_SWING, paced), arc };
  };

  const easeOut = (i: number, side: number): Swing => {
    const { track } = feet[side]!;
    const [x, , z, yaw] = track.subarray((i - 1) * STORED, i * STORED) as unknown as number[];
    const frames = Math.max(
      MIN_SWING,
      Math.ceil((1.5 * Math.hypot(x!, z!)) / (MOVE_PER_FRAME * scale)),
      Math.ceil((1.5 * Math.abs(yaw!)) / TURN_PER_FRAME),
    );
    return { ...rest(), x: x!, z: z!, yaw: yaw!, start: i, frames };
  };

  const turnWithBody = (frame: Frame, held: Pin) => {
    const over = turnBetween(frame.facing, held.yaw);
    const excess = over - THREE.MathUtils.clamp(over, -MAX_LAG, MAX_LAG);
    if (!excess) return;
    held.yaw -= excess;
    if (frame.travels) return;
    const [left, right] = frame.feet;
    const cx = (left.hip.x + right.hip.x) / 2;
    const cz = (left.hip.z + right.hip.z) / 2;
    const x = held.x - cx;
    const z = held.z - cz;
    held.x = cx + x * Math.cos(excess) - z * Math.sin(excess);
    held.z = cz + x * Math.sin(excess) + z * Math.cos(excess);
  };

  const ownSidePush = ({ feet: [l, r] }: Frame, side: number, dx: number, dz: number) => {
    const sign = side ? -1 : 1;
    let ax = l.hip.x - r.hip.x;
    let az = l.hip.z - r.hip.z;
    const length = Math.hypot(ax, az) || 1;
    ax = (sign * ax) / length;
    az = (sign * az) / length;
    const { toe } = side ? r : l;
    const clip = (toe.x - (l.hip.x + r.hip.x) / 2) * ax + (toe.z - (l.hip.z + r.hip.z) / 2) * az;
    const push = Math.max(0, Math.min(clip, OWN_SIDE * scale) - (clip + dx * ax + dz * az));
    return { x: push * ax, z: push * az };
  };

  const step = (i: number, side: number) => {
    const foot = feet[side]!;
    const other = feet[1 - side]!;
    const frame = read(i);
    const { pin, swing } = foot;
    if (!frame.ok) {
      if (pin || swing.from || swing.landing || swing.arc) {
        foot.swing = easeOut(i, side);
        foot.pin = null;
      }
    } else {
      if (pin) turnWithBody(frame, pin);
      if (swing.from) turnWithBody(frame, swing.from);
      if (
        pin &&
        (!holds(frame, side, pin) || ((other.pin || frame.travels) && aboutToDrag(i, side, pin)))
      ) {
        foot.swing = letGo(i, side, pin);
        foot.pin = null;
      }
      if (!foot.pin && !foot.swing.from && !foot.swing.landing && dragsOnLanding(i, side))
        foot.swing.landing = landingFrom(i, side);
    }

    const { toe, lift, still } = frame.feet[side]!;
    let dx = 0;
    let dz = 0;
    let yaw = 0;
    let raise = 0;
    let offGround = 1;
    if (!foot.pin) {
      const { swing } = foot;
      const u = Math.min(1, (i - swing.start + 1) / swing.frames);
      const { from } = swing;
      const left = 1 - (from ? smooth((u - 0.2) / 0.6) : smooth(u));
      dx = (from ? from.x - toe.x : swing.x) * left;
      dz = (from ? from.z - toe.z : swing.z) * left;
      yaw = (from ? turnBetween(frame.facing, from.yaw) : swing.yaw) * left;
      raise = arcRaise(swing.arc, u, lift);
      if (from) offGround = smooth(u * 4);
      const down = frame.ok && still && lift < TOUCH * scale && u >= 1;
      const { landing } = swing;
      if (landing) {
        const v = Math.min(1, (i - landing.start + 1) / landing.frames);
        const k = smooth(v);
        dx += (landing.x - toe.x - dx) * k;
        dz += (landing.z - toe.z - dz) * k;
        raise = Math.max(raise, arcRaise(landing.arc, v, lift));
        if (v >= 1) foot.pin = { x: landing.x, z: landing.z, yaw: frame.facing + yaw };
      } else if (down)
        foot.pin = { x: toe.x + dx, z: toe.z + dz, yaw: frame.facing + yaw };
    }
    if (foot.pin) {
      dx = foot.pin.x - toe.x;
      dz = foot.pin.z - toe.z;
      yaw = turnBetween(frame.facing, foot.pin.yaw);
    }
    if (!foot.pin) {
      const push = ownSidePush(frame, side, dx, dz);
      dx += push.x * offGround;
      dz += push.z * offGround;
    }

    const ground =
      frame.ok && frame.terrain && groundAt ? groundAt(toe.x + dx, toe.z + dz) - frame.ground : 0;
    const rate = RISE_PER_FRAME * scale;
    const gap = ground + raise - (foot.rise ?? ground + raise);
    foot.rise =
      foot.rise === null
        ? ground + raise
        : foot.rise + THREE.MathUtils.clamp(gap < 0 ? gap * LANDING_EASE : gap, -rate, rate);

    if ((i + 1) * STORED > foot.track.length) {
      const grown = new Float32Array(foot.track.length * 2);
      grown.set(foot.track);
      foot.track = grown;
    }
    foot.track.set([dx, foot.rise, dz, yaw], i * STORED);
  };

  return (i: number, side: number, out: FootState) => {
    for (; next <= i; next++) {
      const switched = next > 0 && read(next - 1).act !== read(next).act;
      if (!read(next).travels) walkingSince = next + 1;
      else if (switched) walkingSince = next;
      step(next, 0);
      step(next, 1);
    }
    const { track } = feet[side]!;
    out.dx = track[i * STORED]!;
    out.dy = track[i * STORED + 1]!;
    out.dz = track[i * STORED + 2]!;
    out.yaw = track[i * STORED + 3]!;
    return out;
  };
}
