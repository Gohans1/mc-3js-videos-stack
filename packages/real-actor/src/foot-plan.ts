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
  changing: boolean;
}

export interface FootState {
  dx: number;
  dy: number;
  dz: number;
  yaw: number;
  pin: Pin | null;
}

export interface Pin {
  x: number;
  z: number;
  floor: number | null;
  yaw: number;
}

type Mode =
  | { kind: "free"; since: number; from: Pin | null }
  | { kind: "planted"; pin: Pin }
  | { kind: "step"; start: number; end: number; from: Pin; to: Pin; arc: number };

export const PLAN_HZ = 60;
const TOUCH = 0.04;
const HELD_LIFT = 0.08;
const DRAGGED_LIFT = 0.03;
const DRAGGED_FAR = 0.07;
const NEAR = 0.06;
const FAR = 0.3;
const TWIST = 0.25;
const MAX_TWIST = 0.8;
const SETTLED_SPEED = 0.1;
const SETTLE_LOOK = 6;
const LAND_LOOK = 21;
const MAX_SWING = 90;
const RELEASE = 18;
const SHORT_SWING = 8;
const NONE: FootState = { dx: 0, dy: 0, dz: 0, yaw: 0, pin: null };

const arcFor = (away: number) => Math.min(0.09, 0.05 + 0.1 * away);
const smooth = (u: number) => THREE.MathUtils.smoothstep(u, 0, 1);
const turnBetween = (from: number, to: number) =>
  Math.atan2(Math.sin(to - from), Math.cos(to - from));

export function footPlan(
  read: (i: number) => Frame,
  scale: number,
  reach: number,
  groundAt?: (x: number, z: number) => number,
) {
  const states: [FootState[], FootState[]] = [[], []];
  const mode: Mode[] = [
    { kind: "free", since: 0, from: null },
    { kind: "free", since: 0, from: null },
  ];
  let next = 0;

  const pinAt = (i: number, side: number): Pin => {
    const frame = read(i);
    const { x, z } = frame.feet[side]!.toe;
    return { x, z, floor: groundAt ? groundAt(x, z) : null, yaw: frame.facing };
  };
  const speedAt = (i: number, side: number) => {
    const a = read(i).feet[side]!.toe;
    const b = read(i + SETTLE_LOOK).feet[side]!.toe;
    return (Math.hypot(b.x - a.x, b.z - a.z) * PLAN_HZ) / SETTLE_LOOK;
  };
  const restFrom = (i: number, side: number) => {
    for (let j = i; j < i + LAND_LOOK && read(j).feet[side]!.still; j++)
      if (speedAt(j, side) < SETTLED_SPEED * scale) return j;
    return i;
  };
  const lifted = (pin: Pin | null, frame: Frame) =>
    pin?.floor === null || !pin ? 0 : pin.floor - frame.ground;

  const planted = (i: number, side: number, pin: Pin) => {
    const frame = read(i);
    const toe = frame.feet[side]!.toe;
    states[side]![i] = {
      dx: pin.x - toe.x,
      dy: lifted(pin, frame),
      dz: pin.z - toe.z,
      yaw: THREE.MathUtils.clamp(turnBetween(frame.facing, pin.yaw), -MAX_TWIST, MAX_TWIST),
      pin,
    };
  };

  const swing = (side: number, since: number, land: number, from: Pin | null, to: Pin | null) => {
    if (!from && !to) {
      for (let i = since; i < land; i++) states[side]![i] = NONE;
      return;
    }
    const span = to ? land - since + 1 : Math.min(RELEASE, land - since + 1);
    const offset = (pin: Pin | null, i: number) => {
      if (!pin) return { x: 0, y: 0, z: 0, yaw: 0 };
      const frame = read(i);
      const toe = frame.feet[side]!.toe;
      return {
        x: pin.x - toe.x,
        y: lifted(pin, frame),
        z: pin.z - toe.z,
        yaw: THREE.MathUtils.clamp(turnBetween(frame.facing, pin.yaw), -MAX_TWIST, MAX_TWIST),
      };
    };
    const out = offset(from, Math.max(0, since - 1));
    const into = offset(to, land);
    const path = [];
    let drag = 0;
    let last: { x: number; z: number } | null = from;
    for (let i = since; i < land; i++) {
      const frame = read(i);
      const { toe, lift } = frame.feet[side]!;
      const k = smooth((i - since + 1) / span);
      const at = {
        x: toe.x + out.x + (into.x - out.x) * k,
        z: toe.z + out.z + (into.z - out.z) * k,
      };
      if (last && frame.changing && lift < DRAGGED_LIFT * scale)
        drag += Math.hypot(at.x - last.x, at.z - last.z);
      last = at;
      path.push({ ...at, k });
    }
    const wrong = Math.max(Math.hypot(out.x, out.z), Math.hypot(into.x, into.z), drag);
    const need = from && to ? smooth((wrong / scale - 0.05) / 0.05) : 0;
    const arc = arcFor(from && to ? Math.hypot(to.x - from.x, to.z - from.z) : 0);
    for (let i = since; i < land; i++) {
      const { toe, lift } = read(i).feet[side]!;
      const { x, z, k } = path[i - since]!;
      const u = (i - since + 1) / (land - since + 1);
      let dx = x - toe.x;
      let dz = z - toe.z;
      let raise = 0;
      if (need > 0) {
        const high = smooth((lift / scale - 0.02) / 0.08);
        const left = Math.max(high, smooth((u - 0.1) / 0.4));
        const coming = Math.max(high, smooth((0.9 - u) / 0.4));
        const hx = from!.x + (x - from!.x) * left;
        const hz = from!.z + (z - from!.z) * left;
        dx += (to!.x + (hx - to!.x) * coming - x) * need;
        dz += (to!.z + (hz - to!.z) * coming - z) * need;
        raise = Math.max(0, arc * scale * Math.sin(Math.PI * u) - lift) * need;
      }
      states[side]![i] = {
        dx,
        dy: out.y + (into.y - out.y) * k + raise,
        dz,
        yaw: out.yaw + (into.yaw - out.yaw) * k,
        pin: null,
      };
    }
  };

  const stepFrame = (i: number, side: number, step: Extract<Mode, { kind: "step" }>) => {
    const frame = read(i);
    const { toe, lift } = frame.feet[side]!;
    const u = (i - step.start + 1) / (step.end - step.start + 1);
    const along = smooth((u - 0.15) / 0.7);
    const { from, to } = step;
    const yaw = from.yaw + turnBetween(from.yaw, to.yaw) * along;
    states[side]![i] = {
      dx: from.x + (to.x - from.x) * along - toe.x,
      dy:
        lifted(from, frame) +
        (lifted(to, frame) - lifted(from, frame)) * along +
        Math.max(0, step.arc * Math.sin(Math.PI * u) - lift),
      dz: from.z + (to.z - from.z) * along - toe.z,
      yaw: THREE.MathUtils.clamp(turnBetween(frame.facing, yaw), -MAX_TWIST, MAX_TWIST),
      pin: null,
    };
  };

  const stepTo = (start: number, side: number, from: Pin, away: number) => {
    const end = start + Math.round(Math.min(0.4, 0.22 + 0.5 * away) * PLAN_HZ) - 1;
    const arc = arcFor(away) * scale;
    return { kind: "step" as const, start, end, from, to: pinAt(end, side), arc };
  };

  const stepOver = (i: number, side: number, from: Pin) => {
    const frame = read(i);
    const foot = frame.feet[side]!;
    const away = Math.hypot(foot.toe.x - from.x, foot.toe.z - from.z);
    const twisted = Math.abs(turnBetween(from.yaw, frame.facing));
    const strained = overReach(frame, side, from) > 0;
    const resting =
      (away > NEAR * scale || twisted > TWIST) && speedAt(i, side) < SETTLED_SPEED * scale;
    if (!strained && !resting && away <= FAR * scale && twisted <= MAX_TWIST) return null;
    if (!strained && !read(i + 8).feet[side]!.still) return null;
    return stepTo(i, side, from, away);
  };

  const touches = (frame: Frame, side: number) =>
    frame.ok && frame.feet[side]!.still && frame.feet[side]!.lift < TOUCH * scale;
  const overReach = (frame: Frame, side: number, pin: Pin) => {
    const { toe, heel, hip } = frame.feet[side]!;
    const ankle = new THREE.Vector3(pin.x, toe.y, pin.z).add(heel);
    const clip = hip.distanceTo(new THREE.Vector3().addVectors(toe, heel));
    return ankle.distanceTo(hip) - Math.max(reach * 0.99, clip + 0.04 * scale);
  };
  const holds = (frame: Frame, side: number, pin: Pin) => {
    const { still, lift, toe } = frame.feet[side]!;
    if (!frame.ok || overReach(frame, side, pin) > 0) return false;
    if (still && lift < HELD_LIFT * scale) return true;
    return lift < DRAGGED_LIFT * scale && Math.hypot(toe.x - pin.x, toe.z - pin.z) < DRAGGED_FAR * scale;
  };

  const land = (i: number, side: number, air: Extract<Mode, { kind: "free" }>) => {
    const { since, from } = air;
    const pin = pinAt(from || i - since >= SHORT_SWING ? restFrom(i, side) : i, side);
    const away = from ? Math.hypot(pin.x - from.x, pin.z - from.z) : 0;
    if (from && i - since < SHORT_SWING) {
      if (away < NEAR * scale) {
        for (let j = since; j <= i; j++) planted(j, side, from);
        mode[side] = { kind: "planted", pin: from };
        return;
      }
      const step = stepTo(since, side, from, away);
      for (let j = since; j <= Math.min(i, step.end); j++) stepFrame(j, side, step);
      mode[side] = i < step.end ? step : { kind: "planted", pin: step.to };
      if (i > step.end) for (let j = step.end + 1; j <= i; j++) planted(j, side, step.to);
      return;
    }
    swing(side, since, i, from, pin);
    mode[side] = { kind: "planted", pin };
    planted(i, side, pin);
  };

  const run = (i: number, side: number) => {
    const frame = read(i);
    const other = mode[1 - side]!;
    let now = mode[side]!;
    if (now.kind === "planted") {
      if (!holds(frame, side, now.pin)) {
        now = mode[side] = { kind: "free", since: i, from: now.pin };
      } else {
        const step = other.kind === "planted" ? stepOver(i, side, now.pin) : null;
        if (!step) {
          planted(i, side, now.pin);
          return;
        }
        now = mode[side] = step;
      }
    }
    if (now.kind === "step") {
      stepFrame(i, side, now);
      if (i >= now.end) mode[side] = { kind: "planted", pin: now.to };
      return;
    }
    if (touches(frame, side)) {
      land(i, side, now);
    } else if (i - now.since >= MAX_SWING || !frame.ok) {
      if (now.from && i - now.since < RELEASE) return;
      swing(side, now.since, i + 1, now.from, null);
      mode[side] = { kind: "free", since: i + 1, from: null };
    }
  };

  const settled = (side: number) => {
    const now = mode[side]!;
    return now.kind === "free" ? now.since : next;
  };

  return (i: number, side: number): FootState => {
    while (settled(0) <= i || settled(1) <= i) {
      run(next, 0);
      run(next, 1);
      next++;
    }
    return states[side]![i]!;
  };
}
