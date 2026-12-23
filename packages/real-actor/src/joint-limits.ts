import * as THREE from "three";

const rad = THREE.MathUtils.degToRad;

export const WRIST = {
  flex: rad(80),
  extend: rad(70),
  radial: rad(25),
  ulnar: rad(40),
  turn: rad(95),
} as const;

export const NECK = {
  yaw: rad(80),
  down: rad(60),
  up: rad(65),
  roll: rad(40),
} as const;

export function soft(x: number, max: number, knee = 0.8): number {
  const free = knee * max;
  const size = Math.abs(x);
  if (size <= free) return x;
  return Math.sign(x) * (free + (max - free) * Math.tanh((size - free) / (max - free)));
}

const behind = (angle: number, from: number) =>
  1 - THREE.MathUtils.smoothstep(Math.abs(angle), from, Math.PI);

function lesser(a: number, b: number, ease: number) {
  const share = THREE.MathUtils.clamp(0.5 + (0.5 * (b - a)) / ease, 0, 1);
  return THREE.MathUtils.lerp(b, a, share) - ease * share * (1 - share);
}

const swing = new THREE.Quaternion();
const lean = new THREE.Vector3();

export function limitHand(
  side: 1 | -1,
  fore: THREE.Vector3,
  neutral: THREE.Vector3,
  along: THREE.Vector3,
  palm: THREE.Vector3,
): number {
  const bend = fore.angleTo(along);
  swing.setFromUnitVectors(fore, along);
  const flat = palm.clone().applyQuaternion(swing.clone().invert()).projectOnPlane(fore).normalize();
  const thumb = new THREE.Vector3().crossVectors(flat, fore).multiplyScalar(side);
  lean.copy(along).projectOnPlane(fore).normalize();
  const keep = behind(bend, rad(165));
  let flex = bend * lean.dot(flat) * keep;
  let tilt = bend * lean.dot(thumb) * keep;
  const out = Math.hypot(
    flex / (flex > 0 ? WRIST.flex : WRIST.extend),
    tilt / (tilt > 0 ? WRIST.radial : WRIST.ulnar),
  );
  if (out > 1e-9) {
    const k = soft(out, 1) / out;
    flex *= k;
    tilt *= k;
  }
  const asked = side * Math.atan2(new THREE.Vector3().crossVectors(neutral, flat).dot(fore), neutral.dot(flat));
  const unwound = lesser(Math.abs(soft(asked, WRIST.turn, 0.85)), 1.2 * (Math.PI - Math.abs(asked)), rad(15));
  const turn = Math.sign(asked) * unwound * keep;
  palm.copy(neutral).applyAxisAngle(fore, side * turn);
  thumb.crossVectors(palm, fore).multiplyScalar(side);
  const made = Math.hypot(flex, tilt);
  along.copy(fore);
  if (made > 1e-9) {
    lean.copy(palm).multiplyScalar(flex).addScaledVector(thumb, tilt).divideScalar(made);
    along.multiplyScalar(Math.cos(made)).addScaledVector(lean, Math.sin(made));
    palm.applyQuaternion(swing.setFromUnitVectors(fore, along));
  }
  return turn;
}

export function limitHead(yaw: number, pitch: number, roll: number) {
  const around = Math.atan2(Math.sin(yaw), Math.cos(yaw));
  return {
    yaw: soft(around, NECK.yaw, 0.85) * behind(around, rad(150)),
    pitch: soft(pitch, pitch > 0 ? NECK.down : NECK.up, 0.85),
    roll: soft(roll, NECK.roll, 0.85),
  };
}

export function aheadOnly(yaw: number): number {
  return yaw * behind(yaw, rad(120));
}
