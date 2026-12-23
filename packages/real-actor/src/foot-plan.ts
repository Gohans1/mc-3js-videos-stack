import * as THREE from "three";

export interface FootFrame {
  toe: THREE.Vector3;
  heel: THREE.Vector3;
  hip: THREE.Vector3;
  lift: number;
  above: number;
  sunk: number;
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
  step: { lead: number; land: number; end: number | null; low: boolean } | null;
  ramping: boolean;
  clears: boolean;
  plants: boolean;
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
const TURNS_SLOWLY = 0.5;
const STORED = 4;
const SUNK = 0.005;
const STEP_AFTER = 1;
const FIRST_STEP_FRAMES = 30;
const LIFTS = 0.08;
const ARRIVES = 0.85;
const LONG_ARC = { share: 0.1, most: 0.18 };
const STEP_FRAMES = { least: 15, most: 40 };
const CLOSING_STEP = 0.036;
const SWING_REACH = 0.93;
const CLEARS = { height: 0.04, from: 0.8, fully: 2, ahead: 5 };
const COMES_DOWN = 0.5;
const COASTS = 3;
export const LEANS = 0.8;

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
  released: boolean;
  to: Pin | null;
  warp: { from: Pin; by: Pin; low: boolean } | null;
  drift: { x: number; z: number };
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
  released: false,
  to: null,
  warp: null,
  drift: { x: 0, z: 0 },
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
  pivots: boolean,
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
    const { toe, heel, hip, sunk } = frame.feet[side]!;
    const ankle = new THREE.Vector3(pin.x, toe.y + sunk, pin.z).add(heel);
    const clip = hip.distanceTo(new THREE.Vector3().addVectors(toe, heel));
    return ankle.distanceTo(hip) > Math.max(reach * 0.99, clip + 0.04 * scale);
  };

  const clearance = (i: number, side: number) => {
    let raise = 0;
    for (let k = 0; k < CLEARS.ahead; k++) {
      const { feet: legs, clears } = read(i + k);
      const { above } = legs[side]!;
      if (!clears) continue;
      const swift = THREE.MathUtils.smoothstep(speedAt(i + k, side, 2) / scale, CLEARS.from, CLEARS.fully);
      raise = Math.max(raise, (CLEARS.height * swift - k * RISE_PER_FRAME) * scale - above);
    }
    return raise;
  };

  const overStep = (frame: Frame, side: number, dx: number, dz: number, dy: number, u: number) => {
    const { toe, heel, hip } = frame.feet[side]!;
    const ankle = new THREE.Vector3(toe.x + dx, toe.y + dy, toe.z + dz).add(heel).sub(hip);
    const flat = Math.hypot(ankle.x, ankle.z);
    const drawn = hip.distanceTo(new THREE.Vector3().addVectors(toe, heel));
    const length = Math.max(drawn, reach * THREE.MathUtils.lerp(SWING_REACH, 1, smooth(u)));
    const over = Math.max(0, flat - Math.sqrt(Math.max(0, length ** 2 - ankle.y ** 2))) / (flat || 1);
    return { x: ankle.x * over, z: ankle.z * over };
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

  const swingsOn = (i: number, side: number, low: boolean) =>
    (low || read(i).clears) && speedAt(i, side, 1) > LAND_SPEED * scale;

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
    return { ...rest(), from, x, z, yaw, start: i, frames, arc };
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

  const underHips = ({ feet: legs }: Frame) =>
    legs.every(
      ({ toe, hip, lift }) =>
        lift < TOUCH * scale && Math.hypot(toe.x - hip.x, toe.z - hip.z) < LEANS * reach,
    );

  const easeOut = (i: number, side: number): Swing => {
    const { track, pin } = feet[side]!;
    const [x, , z, yaw] = track.subarray((i - 1) * STORED, i * STORED) as unknown as number[];
    const frames = Math.max(
      MIN_SWING,
      Math.ceil((1.5 * Math.hypot(x!, z!)) / (MOVE_PER_FRAME * scale)),
      Math.ceil((1.5 * Math.abs(yaw!)) / TURN_PER_FRAME),
    );
    const steps = pivots && !read(i).travels && underHips(read(i + MIN_SWING));
    const from = steps ? pin : null;
    const arc = from ? arcFor(Math.hypot(x!, z!)) : 0;
    return { ...rest(), from, x: x!, z: z!, yaw: yaw!, start: i, frames, arc, released: true };
  };

  const slowly = (i: number) => {
    const { facing } = read(i);
    return Math.abs(turnBetween(facing, read(i + MIN_SWING).facing)) < TURNS_SLOWLY;
  };

  const turnWithBody = (i: number, held: Pin) => {
    const frame = read(i);
    const lag = turnBetween(frame.facing, held.yaw);
    const excess = lag - THREE.MathUtils.clamp(lag, -MAX_LAG, MAX_LAG);
    if (!excess) return;
    held.yaw -= excess;
    if (frame.travels || pivots) return;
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

  const goals = new Map<number, Pin[]>();
  const plannedAt = (i: number) => {
    const { step } = read(i);
    if (!step) return null;
    const land = i + Math.round(step.land);
    const end = step.end === null ? null : i + Math.round(step.end);
    let at = goals.get(land);
    if (!at) {
      const last = read(end ?? land);
      at = last.feet.map(({ toe }) => ({ x: toe.x, z: toe.z, yaw: last.facing }));
      goals.set(land, at);
    }
    return { lead: step.lead, land, end, at, low: step.low };
  };

  const stepIn = (i: number, side: number, goal: NonNullable<ReturnType<typeof plannedAt>>) => {
    const foot = feet[side]!;
    const to = goal.at[side]!;
    if (foot.swing.to === to) return;
    const lead = side === goal.lead;
    if (lead && goal.end === null && goal.land - i > FIRST_STEP_FRAMES) return;
    if (lead && goal.end !== null && read(i).feet[side]!.still && goal.land - i > STEP_FRAMES.least) return;
    const before = read(i - 1);
    const { toe } = before.feet[side]!;
    const [x, , z, yaw] = foot.track.subarray((i - 1) * STORED, i * STORED) as unknown as number[];
    const from = foot.pin ?? { x: toe.x + x!, z: toe.z + z!, yaw: before.facing + yaw! };
    const away = Math.hypot(to.x - from.x, to.z - from.z);
    const least = lead ? STEP_FRAMES.least : Math.max(STEP_FRAMES.least, Math.ceil(away / (CLOSING_STEP * scale)));
    const frames = THREE.MathUtils.clamp((lead ? goal.land : goal.end!) - i, least, STEP_FRAMES.most);
    let warp: Swing["warp"] = null;
    const drift = { x: 0, z: 0 };
    if (lead) {
      const offset = { x: from.x - toe.x, z: from.z - toe.z, yaw: turnBetween(before.facing, from.yaw) };
      const landed = read(i + frames - 1);
      const end = landed.feet[side]!.toe;
      warp = { from: offset, by: { x: to.x - end.x, z: to.z - end.z, yaw: turnBetween(landed.facing, to.yaw) }, low: goal.low };
    } else if (!foot.pin && (before.feet[side]!.lift > TOUCH * scale || swingsOn(i, side, goal.low))) {
      const earlier = read(i - 2).feet[side]!.toe;
      const [ex, , ez] = foot.track.subarray((i - 2) * STORED, (i - 1) * STORED) as unknown as number[];
      const [vx, vz] = [from.x - earlier.x - ex!, from.z - earlier.z - ez!];
      const coasts = Math.min(frames, (COASTS * away) / (Math.hypot(vx, vz) || 1));
      drift.x = vx * coasts;
      drift.z = vz * coasts;
    }
    const arc = Math.max(arcFor(away), Math.min(LONG_ARC.most * scale, LONG_ARC.share * away));
    foot.swing = { ...rest(), from, to, warp, drift, start: i, frames, arc };
    foot.pin = null;
  };

  const pinWhereDown = (i: number, side: number) => {
    const { toe, lift } = read(i).feet[side]!;
    if (lift >= TOUCH * scale) return;
    const foot = feet[side]!;
    const [x, , z, yaw] = foot.track.subarray((i - 1) * STORED, i * STORED) as unknown as number[];
    const pin = { x: toe.x + x!, z: toe.z + z!, yaw: read(i).facing + yaw! };
    if (overReach(read(i), side, pin)) return;
    foot.pin = pin;
    foot.swing = rest();
  };

  const step = (i: number, side: number) => {
    const foot = feet[side]!;
    const other = feet[1 - side]!;
    const goal = plannedAt(i);
    const stretched = Boolean(foot.pin && overReach(read(i), side, foot.pin));
    const leaves = Boolean(goal && goal.end !== null && i >= goal.land && stretched);
    const waits = Boolean(goal && side !== goal.lead && !leaves && (goal.end === null || i < goal.land + STEP_AFTER));
    if (waits && !foot.pin && (!read(i).plants || (goal!.end !== null && i >= goal!.land)) && !swingsOn(i, side, goal!.low)) pinWhereDown(i, side);
    const holdsOn = waits && foot.pin !== null && !stretched;
    const planned = goal && (!waits || holdsOn) ? goal : null;
    if (planned && !waits) stepIn(i, side, planned);
    const frame = read(i);
    const { swing } = foot;
    let { pin } = foot;
    if (planned && pin) turnWithBody(i, pin);
    const closing = !pin && swing.to !== null && i < swing.start + swing.frames;
    if (!planned && !frame.ok && !closing) {
      const soon = read(i + SOON).feet[side]!.lift;
      const footfall = soon < Math.min(TOUCH * scale, frame.feet[side]!.lift + SUNK * scale);
      if (frame.ramping && !pin && footfall) pinWhereDown(i, side);
      const onFloor = frame.travels && frame.feet[side]!.lift < TOUCH * scale;
      if (!(pin && onFloor && !overReach(frame, side, pin)) && (pin || !swing.released) && (pin || swing.from || swing.landing || swing.arc)) {
        foot.swing = easeOut(i, side);
        foot.pin = null;
      }
    } else if (!planned && frame.ok) {
      const lag = pin ? Math.abs(turnBetween(frame.facing, pin.yaw)) : 0;
      const stepsRound = !frame.travels && Boolean(other.pin) && lag > MAX_LAG && slowly(i);
      if (pin && !stepsRound) turnWithBody(i, pin);
      if (swing.from) turnWithBody(i, swing.from);
      if (
        pin &&
        (stepsRound ||
          !holds(frame, side, pin) ||
          ((other.pin || frame.travels) && aboutToDrag(i, side, pin)))
      ) {
        foot.swing = letGo(i, side, pin);
        foot.pin = null;
      }
      if (!foot.pin && !foot.swing.from && !foot.swing.landing && dragsOnLanding(i, side))
        foot.swing.landing = landingFrom(i, side);
    }

    const { toe, lift, sunk, still } = frame.feet[side]!;
    let dx = 0;
    let dz = 0;
    let yaw = 0;
    let raise = 0;
    let offGround = 1;
    if (!foot.pin) {
      const { swing } = foot;
      const u = Math.min(1, (i - swing.start + 1) / swing.frames);
      const { from, to } = swing;
      const left = 1 - (from ? smooth((u - 0.2) / 0.6) : smooth(u));
      dx = (from ? from.x - toe.x : swing.x) * left;
      dz = (from ? from.z - toe.z : swing.z) * left;
      yaw = (from ? turnBetween(frame.facing, from.yaw) : swing.yaw) * left;
      raise = arcRaise(swing.arc, u, lift);
      offGround = smooth(u * 4);
      const down = frame.ok && still && lift < TOUCH * scale && u >= 1;
      const { landing } = swing;
      if (from && to) {
        const s = smooth((u - LIFTS) / (ARRIVES - LIFTS));
        const { warp } = swing;
        if (warp) {
          dx = warp.from.x + (warp.by.x - warp.from.x) * s;
          dz = warp.from.z + (warp.by.z - warp.from.z) * s;
          yaw = warp.from.yaw + (warp.by.yaw - warp.from.yaw) * s;
          if (warp.low) {
            const down = smooth((u - COMES_DOWN) / (ARRIVES - COMES_DOWN));
            const [ahead, across] = [Math.cos(frame.facing), Math.sin(frame.facing)];
            const past = down * Math.max(0, (toe.x + dx - to.x) * across + (toe.z + dz - to.z) * ahead);
            dx -= past * across;
            dz -= past * ahead;
            const tooFar = overStep(frame, side, dx, dz, Math.max(raise, sunk), u);
            dx -= tooFar.x;
            dz -= tooFar.z;
          }
        } else {
          const coast = u * (1 - u) ** 2;
          dx = from.x + (to.x - from.x) * s + swing.drift.x * coast - toe.x;
          dz = from.z + (to.z - from.z) * s + swing.drift.z * coast - toe.z;
          yaw = turnBetween(frame.facing, from.yaw) * (1 - s) + turnBetween(frame.facing, to.yaw) * s;
        }
        offGround = 0;
        if (u >= 1) foot.pin = { x: toe.x + dx, z: toe.z + dz, yaw: to.yaw };
      } else if (landing) {
        const v = Math.min(1, (i - landing.start + 1) / landing.frames);
        const k = smooth(v);
        dx += (landing.x - toe.x - dx) * k;
        dz += (landing.z - toe.z - dz) * k;
        raise = Math.max(raise, arcRaise(landing.arc, v, lift));
        if (v >= 1) foot.pin = { x: landing.x, z: landing.z, yaw: frame.facing + yaw };
      } else if (down)
        foot.pin = { x: toe.x + dx, z: toe.z + dz, yaw: frame.facing + yaw };
      if (frame.clears && !(from && to)) raise = Math.max(raise, clearance(i, side));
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
      (frame.ok || planned) && frame.terrain && groundAt
        ? groundAt(toe.x + dx, toe.z + dz) - frame.ground
        : 0;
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
    const floored = ground + sunk + (foot.swing.to ? raise : 0);
    const dy = sunk > SUNK * scale ? Math.max(foot.rise, floored) : foot.rise;
    foot.track.set([dx, dy, dz, yaw], i * STORED);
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
