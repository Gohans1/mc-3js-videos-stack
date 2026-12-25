import { roundNum } from "../materials.ts";
import type { PhysicsEvent, PhysicsEventKind } from "../types.ts";

/** Appends one pose to a track of 7 numbers a frame, on the same side of the quaternion sphere
 *  as the pose before it, so that playback never turns the long way round. */
export function pushPose(
  poses: number[],
  x: number,
  y: number,
  z: number,
  qx: number,
  qy: number,
  qz: number,
  qw: number,
  precision: number,
): void {
  const len = Math.hypot(qx, qy, qz, qw);
  let inv = 1 / len;
  if (len <= 1e-12) {
    qx = qy = qz = 0;
    qw = inv = 1;
  }
  qx *= inv;
  qy *= inv;
  qz *= inv;
  qw *= inv;
  const last = poses.length - 7;
  let side = 1;
  if (last >= 0) {
    const dot =
      poses[last + 3]! * qx + poses[last + 4]! * qy + poses[last + 5]! * qz + poses[last + 6]! * qw;
    if (dot < 0) side = -1;
  }
  poses.push(
    roundNum(x, precision),
    roundNum(y, precision),
    roundNum(z, precision),
    roundNum(side * qx, precision),
    roundNum(side * qy, precision),
    roundNum(side * qz, precision),
    roundNum(side * qw, precision),
  );
}

/** Drops the last poses while they repeat: playback holds the last one. */
export function trimTrailingRest(poses: number[]): void {
  while (poses.length >= 14) {
    const last = poses.length - 7;
    const prev = last - 7;
    let same = true;
    for (let i = 0; i < 7; i++) {
      if (poses[last + i] !== poses[prev + i]) {
        same = false;
        break;
      }
    }
    if (!same) break;
    poses.length = last;
  }
}

export function makeEvent(
  t: number,
  kind: PhysicsEventKind,
  body: string,
  other: string | undefined,
  speed: number,
  impulse: number,
  pos: readonly [number, number, number],
  precision: number,
): PhysicsEvent {
  return {
    t: roundNum(t, 4),
    kind,
    body,
    ...(other === undefined ? undefined : { other }),
    speed: roundNum(speed, 4),
    impulse: roundNum(impulse, 4),
    pos: [roundNum(pos[0], precision), roundNum(pos[1], precision), roundNum(pos[2], precision)],
  };
}
