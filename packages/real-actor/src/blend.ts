import * as THREE from "three";

export type BlendMode = "dead" | "inertial" | "crossfade";

export interface RigPose {
  pos: Float32Array;
  quat: Float32Array;
}

export interface BoundaryState {
  pose: RigPose;
  vel: Float32Array;
  angVel: Float32Array;
}

const EPS = 1e-8;
const HALFLIFE_SCALE = 0.3;
const HALFLIFE_MIN = 0.02;
const HALFLIFE_MAX = 0.4;
const MAX_LINEAR_SPEED = 10.0;
const MAX_ANGULAR_SPEED = 2 * Math.PI;

export function createRigPose(boneCount: number): RigPose {
  const pos = new Float32Array(boneCount * 3);
  const quat = new Float32Array(boneCount * 4);
  for (let i = 0; i < boneCount; i++) {
    quat[i * 4 + 3] = 1;
  }
  return { pos, quat };
}

export function capturePose(bones: readonly THREE.Object3D[], out?: RigPose): RigPose {
  const count = bones.length;
  const dst = out ?? createRigPose(count);
  if (dst.pos.length < count * 3 || dst.quat.length < count * 4) {
    throw new Error(`RigPose buffer too small for ${count} bones`);
  }
  const { pos, quat } = dst;
  for (let i = 0; i < count; i++) {
    const b = bones[i]!;
    const p3 = i * 3;
    pos[p3] = b.position.x;
    pos[p3 + 1] = b.position.y;
    pos[p3 + 2] = b.position.z;

    const q = b.quaternion;
    const len = Math.hypot(q.x, q.y, q.z, q.w);
    const q4 = i * 4;
    if (len > EPS) {
      const inv = 1 / len;
      quat[q4] = q.x * inv;
      quat[q4 + 1] = q.y * inv;
      quat[q4 + 2] = q.z * inv;
      quat[q4 + 3] = q.w * inv;
    } else {
      quat[q4] = 0;
      quat[q4 + 1] = 0;
      quat[q4 + 2] = 0;
      quat[q4 + 3] = 1;
    }
  }
  return dst;
}

export function applyPose(bones: readonly THREE.Object3D[], pose: RigPose): void {
  const count = bones.length;
  if (pose.pos.length < count * 3 || pose.quat.length < count * 4) {
    throw new Error(`RigPose buffer too small for ${count} bones`);
  }
  const { pos, quat } = pose;
  for (let i = 0; i < count; i++) {
    const b = bones[i]!;
    const p3 = i * 3;
    const q4 = i * 4;
    b.position.set(pos[p3]!, pos[p3 + 1]!, pos[p3 + 2]!);
    b.quaternion.set(quat[q4]!, quat[q4 + 1]!, quat[q4 + 2]!, quat[q4 + 3]!);
  }
}

export function computeBoundary(prev: RigPose, at: RigPose, dt: number): BoundaryState {
  const boneCount = at.pos.length / 3;
  if (prev.pos.length !== at.pos.length || prev.quat.length !== at.quat.length) {
    throw new Error("computeBoundary: prev and at RigPose bone counts do not match");
  }
  const pose: RigPose = {
    pos: new Float32Array(at.pos),
    quat: new Float32Array(at.quat),
  };
  const vel = new Float32Array(boneCount * 3);
  const angVel = new Float32Array(boneCount * 3);

  if (!Number.isFinite(dt) || !(dt > EPS)) {
    return { pose, vel, angVel };
  }

  const invDt = 1 / dt;
  for (let i = 0; i < boneCount; i++) {
    const p3 = i * 3;
    vel[p3] = (at.pos[p3]! - prev.pos[p3]!) * invDt;
    vel[p3 + 1] = (at.pos[p3 + 1]! - prev.pos[p3 + 1]!) * invDt;
    vel[p3 + 2] = (at.pos[p3 + 2]! - prev.pos[p3 + 2]!) * invDt;

    const q4 = i * 4;
    let px = prev.quat[q4]!;
    let py = prev.quat[q4 + 1]!;
    let pz = prev.quat[q4 + 2]!;
    let pw = prev.quat[q4 + 3]!;
    const pLen = Math.hypot(px, py, pz, pw);
    if (pLen > EPS) {
      const inv = 1 / pLen;
      px *= inv;
      py *= inv;
      pz *= inv;
      pw *= inv;
    } else {
      px = 0;
      py = 0;
      pz = 0;
      pw = 1;
    }

    let ax = at.quat[q4]!;
    let ay = at.quat[q4 + 1]!;
    let az = at.quat[q4 + 2]!;
    let aw = at.quat[q4 + 3]!;
    const aLen = Math.hypot(ax, ay, az, aw);
    if (aLen > EPS) {
      const inv = 1 / aLen;
      ax *= inv;
      ay *= inv;
      az *= inv;
      aw *= inv;
      pose.quat[q4] = ax;
      pose.quat[q4 + 1] = ay;
      pose.quat[q4 + 2] = az;
      pose.quat[q4 + 3] = aw;
    } else {
      ax = 0;
      ay = 0;
      az = 0;
      aw = 1;
      pose.quat[q4] = 0;
      pose.quat[q4 + 1] = 0;
      pose.quat[q4 + 2] = 0;
      pose.quat[q4 + 3] = 1;
    }

    let dqx = -aw * px + ax * pw - ay * pz + az * py;
    let dqy = -aw * py + ax * pz + ay * pw - az * px;
    let dqz = -aw * pz - ax * py + ay * px + az * pw;
    let dqw = aw * pw + ax * px + ay * py + az * pz;
    if (dqw < 0) {
      dqx = -dqx;
      dqy = -dqy;
      dqz = -dqz;
      dqw = -dqw;
    }

    const sinHalf = Math.hypot(dqx, dqy, dqz);
    if (sinHalf > EPS) {
      const scale = ((2 * Math.atan2(sinHalf, dqw)) / sinHalf) * invDt;
      angVel[p3] = dqx * scale;
      angVel[p3 + 1] = dqy * scale;
      angVel[p3 + 2] = dqz * scale;
    }
  }

  return { pose, vel, angVel };
}

function copyPose(src: RigPose, dst: RigPose): void {
  if (src === dst) return;
  dst.pos.set(src.pos);
  dst.quat.set(src.quat);
}

function smoothstep01(u: number): number {
  const c = u <= 0 ? 0 : u >= 1 ? 1 : u;
  return c * c * (3 - 2 * c);
}

function writeSlerp(
  dst: Float32Array,
  q4: number,
  ax: number,
  ay: number,
  az: number,
  aw: number,
  bx: number,
  by: number,
  bz: number,
  bw: number,
  alpha: number,
  shortestArc: boolean,
): void {
  let dot = ax * bx + ay * by + az * bz + aw * bw;
  if ((shortestArc && dot < 0) || dot < -0.9999) {
    dot = -dot;
    bx = -bx;
    by = -by;
    bz = -bz;
    bw = -bw;
  }

  let rx: number;
  let ry: number;
  let rz: number;
  let rw: number;
  if (dot > 0.9995) {
    const wA = 1 - alpha;
    rx = ax * wA + bx * alpha;
    ry = ay * wA + by * alpha;
    rz = az * wA + bz * alpha;
    rw = aw * wA + bw * alpha;
  } else {
    const clamped = dot < -1 ? -1 : dot > 1 ? 1 : dot;
    const halfTheta = Math.acos(clamped);
    const sinHalf = Math.sin(halfTheta);
    const wA = Math.sin((1 - alpha) * halfTheta) / sinHalf;
    const wB = Math.sin(alpha * halfTheta) / sinHalf;
    rx = ax * wA + bx * wB;
    ry = ay * wA + by * wB;
    rz = az * wA + bz * wB;
    rw = aw * wA + bw * wB;
  }

  const len = Math.hypot(rx, ry, rz, rw);
  if (len > EPS) {
    const inv = 1 / len;
    dst[q4] = rx * inv;
    dst[q4 + 1] = ry * inv;
    dst[q4 + 2] = rz * inv;
    dst[q4 + 3] = rw * inv;
  } else {
    dst[q4] = 0;
    dst[q4 + 1] = 0;
    dst[q4 + 2] = 0;
    dst[q4 + 3] = 1;
  }
}

function evalBolloQuintic(x0: number, v0: number, t: number, duration: number): number {
  if (!Number.isFinite(duration) || duration <= 0 || Number.isNaN(t) || t >= duration) return 0;
  if (t <= 0) return x0;

  let sign = 1;
  if (x0 < 0) {
    x0 = -x0;
    v0 = -v0;
    sign = -1;
  }
  if (x0 <= EPS) return 0;

  if (v0 > 0) v0 = 0;

  let t1 = duration;
  if (v0 < -EPS) {
    const tMax = (-5 * x0) / v0;
    if (tMax < t1) t1 = tMax;
  }
  if (t >= t1 || t1 <= EPS) return 0;

  const t2 = t1 * t1;
  let a0 = (-8 * v0 * t1 - 20 * x0) / t2;
  if (a0 < 0) a0 = 0;

  const t3 = t2 * t1;
  const t4 = t3 * t1;
  const t5 = t4 * t1;

  const a0t2 = a0 * t2;
  const v0t1 = v0 * t1;
  const A = -(a0t2 + 6 * v0t1 + 12 * x0) / (2 * t5);
  const B = (3 * a0t2 + 16 * v0t1 + 30 * x0) / (2 * t4);
  const C = -(3 * a0t2 + 12 * v0t1 + 20 * x0) / (2 * t3);
  const D = 0.5 * a0;

  const val = ((((A * t + B) * t + C) * t + D) * t + v0) * t + x0;
  return sign * val;
}

function adaptiveHalfLife(
  dx: number,
  dy: number,
  dz: number,
  vx: number,
  vy: number,
  vz: number,
): number {
  const vSq = vx * vx + vy * vy + vz * vz;
  if (vSq <= 1e-12) return HALFLIFE_MIN;
  const closing = dx * vx + dy * vy + dz * vz;
  if (closing <= 0) return HALFLIFE_MIN;
  const hl = HALFLIFE_SCALE * (closing / vSq);
  return hl < HALFLIFE_MIN ? HALFLIFE_MIN : hl > HALFLIFE_MAX ? HALFLIFE_MAX : hl;
}

function decayIntegral(elapsed: number, halflife: number): number {
  const k = Math.LN2 / halflife;
  return (1 - Math.exp(-k * elapsed)) / k;
}

export function blendRigPose(
  mode: BlendMode,
  outgoing: BoundaryState,
  targetAtSwitch: RigPose | null,
  targetNow: RigPose,
  elapsed: number,
  duration: number,
  dst?: RigPose,
): RigPose {
  const boneCount = targetNow.pos.length / 3;
  if (outgoing.pose.pos.length !== targetNow.pos.length) {
    throw new Error("blendRigPose: outgoing and targetNow bone counts do not match");
  }
  if (targetAtSwitch !== null && targetAtSwitch.pos.length !== targetNow.pos.length) {
    throw new Error("blendRigPose: targetAtSwitch and targetNow bone counts do not match");
  }
  const out = dst ?? createRigPose(boneCount);
  if (out.pos.length < boneCount * 3 || out.quat.length < boneCount * 4) {
    throw new Error(`blendRigPose: dst buffer too small for ${boneCount} bones`);
  }

  if (
    !Number.isFinite(duration) ||
    !(duration > 0) ||
    Number.isNaN(elapsed) ||
    elapsed >= duration
  ) {
    copyPose(targetNow, out);
    return out;
  }
  if (elapsed <= 0) {
    copyPose(outgoing.pose, out);
    return out;
  }

  const outPos = outgoing.pose.pos;
  const outQuat = outgoing.pose.quat;
  const outVel = outgoing.vel;
  const outAngVel = outgoing.angVel;
  const nowPos = targetNow.pos;
  const nowQuat = targetNow.quat;
  const refPose = targetAtSwitch ?? targetNow;
  const refPos = refPose.pos;
  const refQuat = refPose.quat;
  const dstPos = out.pos;
  const dstQuat = out.quat;

  if (mode === "crossfade") {
    const alpha = smoothstep01(elapsed / duration);
    const invAlpha = 1 - alpha;
    for (let i = 0; i < boneCount; i++) {
      const p3 = i * 3;
      dstPos[p3] = outPos[p3]! * invAlpha + nowPos[p3]! * alpha;
      dstPos[p3 + 1] = outPos[p3 + 1]! * invAlpha + nowPos[p3 + 1]! * alpha;
      dstPos[p3 + 2] = outPos[p3 + 2]! * invAlpha + nowPos[p3 + 2]! * alpha;

      const q4 = i * 4;
      writeSlerp(
        dstQuat,
        q4,
        outQuat[q4]!,
        outQuat[q4 + 1]!,
        outQuat[q4 + 2]!,
        outQuat[q4 + 3]!,
        nowQuat[q4]!,
        nowQuat[q4 + 1]!,
        nowQuat[q4 + 2]!,
        nowQuat[q4 + 3]!,
        alpha,
        true,
      );
    }
    return out;
  }

  if (mode === "inertial") {
    for (let i = 0; i < boneCount; i++) {
      const p3 = i * 3;
      const opx = outPos[p3]!;
      const opy = outPos[p3 + 1]!;
      const opz = outPos[p3 + 2]!;
      const npx = nowPos[p3]!;
      const npy = nowPos[p3 + 1]!;
      const npz = nowPos[p3 + 2]!;

      const dx = opx - refPos[p3]!;
      const dy = opy - refPos[p3 + 1]!;
      const dz = opz - refPos[p3 + 2]!;
      const dist = Math.hypot(dx, dy, dz);
      if (dist > EPS) {
        const invDist = 1 / dist;
        const ux = dx * invDist;
        const uy = dy * invDist;
        const uz = dz * invDist;
        const v0 = outVel[p3]! * ux + outVel[p3 + 1]! * uy + outVel[p3 + 2]! * uz;
        const m = evalBolloQuintic(dist, v0, elapsed, duration);
        dstPos[p3] = npx + ux * m;
        dstPos[p3 + 1] = npy + uy * m;
        dstPos[p3 + 2] = npz + uz * m;
      } else {
        dstPos[p3] = npx;
        dstPos[p3 + 1] = npy;
        dstPos[p3 + 2] = npz;
      }

      const q4 = i * 4;
      const oqx = outQuat[q4]!;
      const oqy = outQuat[q4 + 1]!;
      const oqz = outQuat[q4 + 2]!;
      const oqw = outQuat[q4 + 3]!;
      const rqx = refQuat[q4]!;
      const rqy = refQuat[q4 + 1]!;
      const rqz = refQuat[q4 + 2]!;
      const rqw = refQuat[q4 + 3]!;
      const nqx = nowQuat[q4]!;
      const nqy = nowQuat[q4 + 1]!;
      const nqz = nowQuat[q4 + 2]!;
      const nqw = nowQuat[q4 + 3]!;

      let offX = -oqw * rqx + oqx * rqw - oqy * rqz + oqz * rqy;
      let offY = -oqw * rqy + oqx * rqz + oqy * rqw - oqz * rqx;
      let offZ = -oqw * rqz - oqx * rqy + oqy * rqx + oqz * rqw;
      let offW = oqw * rqw + oqx * rqx + oqy * rqy + oqz * rqz;
      if (offW < 0) {
        offX = -offX;
        offY = -offY;
        offZ = -offZ;
        offW = -offW;
      }

      const sinHalf = Math.hypot(offX, offY, offZ);
      if (sinHalf > EPS) {
        const angle0 = 2 * Math.atan2(sinHalf, offW);
        const invSin = 1 / sinHalf;
        const ax = offX * invSin;
        const ay = offY * invSin;
        const az = offZ * invSin;
        const v0 = outAngVel[p3]! * ax + outAngVel[p3 + 1]! * ay + outAngVel[p3 + 2]! * az;
        const angle = evalBolloQuintic(angle0, v0, elapsed, duration);

        const half = 0.5 * angle;
        const s = Math.sin(half);
        const dqx = ax * s;
        const dqy = ay * s;
        const dqz = az * s;
        const dqw = Math.cos(half);

        const rx = dqw * nqx + dqx * nqw + dqy * nqz - dqz * nqy;
        const ry = dqw * nqy - dqx * nqz + dqy * nqw + dqz * nqx;
        const rz = dqw * nqz + dqx * nqy - dqy * nqx + dqz * nqw;
        const rw = dqw * nqw - dqx * nqx - dqy * nqy - dqz * nqz;
        const len = Math.hypot(rx, ry, rz, rw);
        if (len > EPS) {
          const inv = 1 / len;
          dstQuat[q4] = rx * inv;
          dstQuat[q4 + 1] = ry * inv;
          dstQuat[q4 + 2] = rz * inv;
          dstQuat[q4 + 3] = rw * inv;
        } else {
          dstQuat[q4] = nqx;
          dstQuat[q4 + 1] = nqy;
          dstQuat[q4 + 2] = nqz;
          dstQuat[q4 + 3] = nqw;
        }
      } else {
        const len = Math.hypot(nqx, nqy, nqz, nqw);
        if (len > EPS) {
          const inv = 1 / len;
          dstQuat[q4] = nqx * inv;
          dstQuat[q4 + 1] = nqy * inv;
          dstQuat[q4 + 2] = nqz * inv;
          dstQuat[q4 + 3] = nqw * inv;
        } else {
          dstQuat[q4] = 0;
          dstQuat[q4 + 1] = 0;
          dstQuat[q4 + 2] = 0;
          dstQuat[q4 + 3] = 1;
        }
      }
    }
    return out;
  }

  const alpha = smoothstep01(elapsed / duration);
  const invAlpha = 1 - alpha;
  for (let i = 0; i < boneCount; i++) {
    const p3 = i * 3;
    const opx = outPos[p3]!;
    const opy = outPos[p3 + 1]!;
    const opz = outPos[p3 + 2]!;
    const rpx = refPos[p3]!;
    const rpy = refPos[p3 + 1]!;
    const rpz = refPos[p3 + 2]!;
    const npx = nowPos[p3]!;
    const npy = nowPos[p3 + 1]!;
    const npz = nowPos[p3 + 2]!;

    let vx = outVel[p3]!;
    let vy = outVel[p3 + 1]!;
    let vz = outVel[p3 + 2]!;
    const linHl = adaptiveHalfLife(rpx - opx, rpy - opy, rpz - opz, vx, vy, vz);
    const linSpeed = Math.hypot(vx, vy, vz);
    if (linSpeed > MAX_LINEAR_SPEED) {
      const cap = MAX_LINEAR_SPEED / linSpeed;
      vx *= cap;
      vy *= cap;
      vz *= cap;
    }
    const linScale = decayIntegral(elapsed, linHl);
    const ex = opx + vx * linScale;
    const ey = opy + vy * linScale;
    const ez = opz + vz * linScale;

    dstPos[p3] = ex * invAlpha + npx * alpha;
    dstPos[p3 + 1] = ey * invAlpha + npy * alpha;
    dstPos[p3 + 2] = ez * invAlpha + npz * alpha;

    const q4 = i * 4;
    const oqx = outQuat[q4]!;
    const oqy = outQuat[q4 + 1]!;
    const oqz = outQuat[q4 + 2]!;
    const oqw = outQuat[q4 + 3]!;
    let rqx = refQuat[q4]!;
    let rqy = refQuat[q4 + 1]!;
    let rqz = refQuat[q4 + 2]!;
    let rqw = refQuat[q4 + 3]!;
    let nqx = nowQuat[q4]!;
    let nqy = nowQuat[q4 + 1]!;
    let nqz = nowQuat[q4 + 2]!;
    let nqw = nowQuat[q4 + 3]!;

    if (oqx * rqx + oqy * rqy + oqz * rqz + oqw * rqw < 0) {
      rqx = -rqx;
      rqy = -rqy;
      rqz = -rqz;
      rqw = -rqw;
    }
    if (rqx * nqx + rqy * nqy + rqz * nqz + rqw * nqw < 0) {
      nqx = -nqx;
      nqy = -nqy;
      nqz = -nqz;
      nqw = -nqw;
    }

    let tqx = -rqw * oqx + rqx * oqw - rqy * oqz + rqz * oqy;
    let tqy = -rqw * oqy + rqx * oqz + rqy * oqw - rqz * oqx;
    let tqz = -rqw * oqz - rqx * oqy + rqy * oqx + rqz * oqw;
    let tqw = rqw * oqw + rqx * oqx + rqy * oqy + rqz * oqz;
    if (tqw < 0) {
      tqx = -tqx;
      tqy = -tqy;
      tqz = -tqz;
      tqw = -tqw;
    }

    let toTx = 0;
    let toTy = 0;
    let toTz = 0;
    const sinHalf = Math.hypot(tqx, tqy, tqz);
    if (sinHalf > EPS) {
      const s = (2 * Math.atan2(sinHalf, tqw)) / sinHalf;
      toTx = tqx * s;
      toTy = tqy * s;
      toTz = tqz * s;
    }

    let wx = outAngVel[p3]!;
    let wy = outAngVel[p3 + 1]!;
    let wz = outAngVel[p3 + 2]!;
    const angHl = adaptiveHalfLife(toTx, toTy, toTz, wx, wy, wz);
    const angSpeed = Math.hypot(wx, wy, wz);
    if (angSpeed > MAX_ANGULAR_SPEED) {
      const cap = MAX_ANGULAR_SPEED / angSpeed;
      wx *= cap;
      wy *= cap;
      wz *= cap;
    }
    const angScale = decayIntegral(elapsed, angHl);
    const rx = wx * angScale;
    const ry = wy * angScale;
    const rz = wz * angScale;

    const rAngle = Math.hypot(rx, ry, rz);
    let dqx: number;
    let dqy: number;
    let dqz: number;
    let dqw: number;
    if (rAngle > EPS) {
      const half = 0.5 * rAngle;
      const s = Math.sin(half) / rAngle;
      dqx = rx * s;
      dqy = ry * s;
      dqz = rz * s;
      dqw = Math.cos(half);
    } else {
      dqx = 0.5 * rx;
      dqy = 0.5 * ry;
      dqz = 0.5 * rz;
      dqw = 1;
    }

    let eqx = dqw * oqx + dqx * oqw + dqy * oqz - dqz * oqy;
    let eqy = dqw * oqy - dqx * oqz + dqy * oqw + dqz * oqx;
    let eqz = dqw * oqz + dqx * oqy - dqy * oqx + dqz * oqw;
    let eqw = dqw * oqw - dqx * oqx - dqy * oqy - dqz * oqz;
    const eLen = Math.hypot(eqx, eqy, eqz, eqw);
    if (eLen > EPS) {
      const inv = 1 / eLen;
      eqx *= inv;
      eqy *= inv;
      eqz *= inv;
      eqw *= inv;
    }

    writeSlerp(dstQuat, q4, eqx, eqy, eqz, eqw, nqx, nqy, nqz, nqw, alpha, false);
  }

  return out;
}

export function mixPose(
  into: RigPose,
  other: RigPose,
  share: number,
  split?: { bones: ReadonlySet<number>; share: number },
) {
  const to = into.quat as unknown as number[];
  for (let bone = 0; bone * 4 < to.length; bone++) {
    const by = split?.bones.has(bone) ? split.share : share;
    if (!by) continue;
    for (let i = bone * 3; i < bone * 3 + 3; i++) into.pos[i]! += (other.pos[i]! - into.pos[i]!) * by;
    THREE.Quaternion.slerpFlat(to, bone * 4, to, bone * 4, other.quat as unknown as number[], bone * 4, by);
  }
}
