export type Area = "owen" | "left" | "right" | "corridor" | "boss" | "outside";

export const DRIVE_AT = { x: 0.31, z: -1.99 };
export const SET_TARGET: [number, number, number] = [2.5, 1, -1];

export const CEILING = 2.8;
export const SILL = 0.55;
export const WINDOW_TOP = 2.62;
export const WINDOW_Z = -4.4;
export const CORRIDOR = { x0: -9, x1: 4.5, z0: 0, z1: 2.3 };
export const PARTITION_TOP = 2.28;
export const ROOMS = { left: [-7, -2.3], owen: [-2.3, 2.3], right: [2.3, 4.5] } as const;
export const BOSS_ROOM = { x0: 4.5, x1: 10.6, z0: WINDOW_Z, z1: 3.3 };
export const BOSS_DOOR = { z0: 0.5, z1: 1.75, h: 2.2 };

export const DESK_TOP = 0.74;
export const OWEN_SEAT: [number, number] = [0, -1.28];
export const OWEN_DESK = { x0: -1.5, x1: 1.35, z0: -2.5, z1: -1.66 };
export const LAPTOP_AT: [number, number, number] = [0, DESK_TOP, -1.93];

export const BOSS_DESK = { x0: 7.35, x1: 8.4, z0: -2.75, z1: 0.35 };
export const BOSS_SEAT: [number, number] = [8.66, -0.75];
export const PAPERS = { x: 7.86, z0: -1.22, step: 0.2, w: 0.21, h: 0.297 };
export const SLAM_AT: [number, number] = [8.08, BOSS_SEAT[1] - 0.22];
export const BOSS_KIT = {
  coffee: { x: 7.54, z: -0.72, ry: 2.6 },
  diary: { x: 7.53, z: -0.34, ry: Math.PI / 2 + 0.12 },
  photo: { x: 7.58, z: -1.72, ry: Math.PI / 2 + 0.25 },
  memo: { x: 7.62, z: 0.02, ry: -Math.PI / 2 + 0.12 },
  pen: { x: 7.62, z: 0.02, ry: 0.5 },
  water: { x: 8.2, z: -1.95, ry: 0 },
  laptop: { x: 7.98, z: -1.55, ry: Math.PI / 2 - 0.08 },
  phone: { x: 8.02, z: -2.2, ry: Math.PI / 2 + 0.2 },
  vase: { x: 7.56, z: -2.05, ry: 0 },
  books: { x: 8.16, z: BOSS_DESK.z0 + 0.34, ry: 0.15 },
  nameplate: { x: 7.44, z: -1.3, ry: -Math.PI / 2 + 0.1 },
  folders: { x: 8.2, z: 0.02, ry: 0.06 },
} as const;

export const PRISON_X = 500;
export const TOWER_X = 300;
export const FLOOR_PITCH = 3.5;
export const STAFF_ROOM = { w: 4.4, h: 2.75, d: 4.2 };
