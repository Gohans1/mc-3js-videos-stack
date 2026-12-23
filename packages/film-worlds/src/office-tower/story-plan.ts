export const SCENE = {
  email: 0,
  monday: 15.05,
  floors: 21.6,
  staff: 25.25,
  boss: 27.3,
  prison: 32.25,
  end: 35.5,
} as const;

export const MAIL_BEATS = { pick: 4.5, shock: 4.75, lookUp: 5.1, scared: 5.3, rejected: [6.05, 6.85] as const } as const;

export const PANIC = { shove: [6.45, 6.62] as const, rise: 6.62, run: 7.2, grab: 7.78, release: 8.82, back: 8.9, sit: 9.5, seated: 10.3, rollIn: [10.3, 10.55] as const } as const;
export const PULL = { x0: 1.85, x1: -1.55, z: -0.6 } as const;
export const CURTAIN = { open: 2.06, closed: -2.22, end: 2.27, z: -0.2 } as const;

export const PLUG = { reach: 10.7, in: 11.1 } as const;
export const COPY = { code: 11.78, customers: 12.56, everything: 13.42, done: 14.8 } as const;
export const GLANCES = { left: [13.2, 14.0] as const, right: [14.0, 14.75] as const, behind: [14.75, 15.2] as const } as const;

export const DREAM = { eyesShut: 15.45, bubble: [16.2, 17.35] as const, grab: 17.95, feetDown: 18.1, look: [18.05, 18.4, 18.75] as const, handsUp: 18.7, rise: 19.3, walk: 20.15 } as const;
export const DOOR_BROKEN = 17.8;
export const RECLINE = { hips: [-0.06, -0.97] as const, heels: [-0.4, -1.8] as const };

export const SLAM = 28.05;
export const POINT = 28.45;
export const LEAD = { grab: 28.75, turn: 29.47, walk: 30.22, quiet: 29.55 } as const;
