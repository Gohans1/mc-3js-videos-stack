export type V3 = [number, number, number];

export const HALL = { x0: -14, x1: 14, z0: -5, z1: 13, h: 4.2 };
export const KITCHEN = { x0: -14, x1: 14, z0: -14, z1: -5, h: 3.2 };
export const BACK_OF_HOUSE_Z = -8.6;
export const SLATS = { x0: -5, x1: 8.2, z0: -3.6, z1: 11.4, y: 3.55 };
export const DOOR = { x0: 5.1, x1: 7.3, h: 2.5 };
export const AISLE_X = 6.2;
export const WOOD_FLOOR_LEFT = { x0: -14, x1: -5.6, z0: -1.6, z1: 13 };
export const WOOD_FLOOR_RIGHT = { x0: 8.6, x1: 14, z0: -2.6, z1: 13 };

export interface Spot {
  at: [number, number];
  yaw: number;
}
export const STATIONS = {
  plates: { at: [3.9, 10.3], yaw: 0 },
  fillers: { at: [2.6, 7.0], yaw: Math.PI / 2 },
  salad: { at: [2.6, 2.4], yaw: Math.PI / 2 },
  hot: { at: [-2.2, 2.4], yaw: Math.PI / 2 },
  dessert: { at: [-2.2, 7.0], yaw: Math.PI / 2 },
  carving: { at: [5.6, -3.5], yaw: 0 },
  seafood: { at: [0.6, -3.5], yaw: 0 },
  sushi: { at: [-3.4, -3.5], yaw: 0 },
  drinks: { at: [-9.9, -4.55], yaw: 0 },
} satisfies Record<string, Spot>;
export type StationName = keyof typeof STATIONS;

export const COUNTER_TOP = 0.88;
export const TABLE_TOP = 0.75;
export const SEAT = 0.46;

export const HERO_TABLE = { at: [9.7, 4.2] as [number, number], yaw: 0 };

export const STREET = {
  front: { walk0: 13.35, road0: 17.4, road1: 28.4, walk1: 32.4 },
  side: { walk0: 14.35, road0: 18.4, road1: 28.4, walk1: 32.4 },
  curb: 0.14,
};

export const DESK = { x: 8.75, z: 10.1, w: 2.3 };
