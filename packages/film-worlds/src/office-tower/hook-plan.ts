import { CORRIDOR, ROOMS } from "./layout";

export const HOOK = 4.0;
export const KICK = 0.48 - HOOK;
export const SWING = 0.27;
export const TURN_TO_DOOR = KICK + 0.05;
export const JOLT = KICK + 0.5;
export const KNEES = JOLT + 0.07;
export const GRAB = KICK + 1.15;

export const DESK_KIT = {
  nameplate: { x: 0.42, z: -2.43, ry: Math.PI - 0.12 },
  pencilCup: { x: 0.66, z: -2.18, ry: 0 },
  letterTray: { x: 1.08, z: -2.2, ry: -0.1 },
  deskPhone: { x: -1.12, z: -2.12, ry: Math.PI - 2.5 },
  notebook: { x: -0.7, z: -1.98, ry: 0.35 },
  calculator: { x: 0.5, z: -1.86, ry: 0 },
  penBlue: { x: -0.02, z: -2.36, ry: 0.5 },
  penFancy: { x: 0.33, z: -1.8, ry: 1.2 },
  paperStack: { x: -0.32, z: -2.32, ry: Math.PI + 0.3 },
  mug: { x: 0.3, z: -2.16, ry: 0.9 },
  photo: { x: -0.72, z: -2.36, ry: 0.35 },
} as const;
export type DeskItem = keyof typeof DESK_KIT;

const PENCIL_LEAN = 0.2;
export const PENCILS = [
  { part: "pencil_new_a", length: 0.194 },
  { part: "pencil_new_b", length: 0.17 },
  { part: "pen_blue", length: 0.161 },
  { part: "pen_red", length: 0.141 },
  { part: "pencil_used", length: 0.12 },
].map((p, i, all) => {
  const a = (i / all.length) * Math.PI * 2;
  return {
    ...p,
    at: [Math.cos(a) * 0.018, 0.09, Math.sin(a) * 0.018] as [number, number, number],
    tilt: [Math.sin(a) * PENCIL_LEAN, 0, -Math.cos(a) * PENCIL_LEAN] as [number, number, number],
  };
});

export const LAPTOP_HINGE = { y: 0.009, z: -0.123 };
export const LAPTOP_BUILT_OPEN = 103;
export const LAPTOP_OPEN = 108;
export const LAMPS = [
  [0, -1.3],
  [0, -3.1],
] as const;
export const HANGING = {
  hallPrint: { at: [-2.2, 1.5, CORRIDOR.z1 - 0.052], w: 0.66, h: 0.86, yaw: Math.PI, mass: 2.5 },
  clock: { at: [-0.5, 2.53, -0.052], w: 0.3, h: 0.3, yaw: Math.PI, mass: 0.7 },
  sidePrint: { at: [ROOMS.owen[0] + 0.062, 1.6, -0.52], w: 0.46, h: 0.6, yaw: Math.PI / 2, mass: 1.4 },
} as const;
export type Hanging = keyof typeof HANGING;
