import { setFace } from "real-actor/face";
import { type HandSide, legReach } from "real-actor/ik";
import * as THREE from "three";

import type { Puppet } from "../office-tower/body";
import type { Daylight } from "./area";
import { BUSINESS, businessSeats } from "./areas/business";
import { berthAt, BUNK } from "./areas/bunk";
import { HERO_SEAT, rowZ } from "./areas/cabin";
import { DOMESTIC, domesticSeats } from "./areas/domestic";
import { FIRST, firstSeats } from "./areas/first";
import { LONGHAUL, longhaulSeats } from "./areas/longhaul";
import { PREMIUM_CABIN, premiumSeats } from "./areas/premium";
import { AWAY, sits, stands, walks } from "./casting";
import { built, CALM, type Extra, newHandset, type RoleName } from "./people";
import { creased } from "./things/bedding";
import { CABIN } from "./things/cabin";
import type { FrontSeat, Guest } from "./things/guests";
import { RECLINER } from "./things/recliner";
import { SEAT_ROW } from "./things/seat";
import { grid } from "./things/shell";

type Mood = "ahead" | "phone" | "window" | "asleep" | "chat" | "screen" | "meal";
const MOODS: readonly Mood[] = ["screen", "phone", "ahead", "window", "asleep", "chat", "phone", "screen", "ahead"];

/** The backrest somebody leans on: its hinge on the floor plan, how far it is tilted, and how far its front stands out. */
interface Backrest {
  at: readonly [x: number, z: number];
  tilt: number;
  front: number;
  /** Which way the nearest window is, in the sitter's own left (1) or right (-1). */
  window?: number;
  /** Feet on a raised leg rest instead of the floor: ankles this far ahead of the hinge and this high. */
  feet?: readonly [ahead: number, y: number];
  /** Covered with the airline's blanket from the lap down. */
  blanket?: boolean;
}

let kept: Promise<{ belt: THREE.Group; handset: THREE.Group; cutlery: THREE.Group; blanket: THREE.Group }> | undefined;
const lapThings = () =>
  (kept ??= Promise.all([
    built((k) => {
      for (const s of [-1, 1]) k.strap("fabric#98a0a6", [[s * 0.19, 0.5, 0], [s * 0.165, 0.6, 0.085], [s * 0.09, 0.645, 0.15], [s * 0.01, 0.65, 0.165]], 0.046, [0, 0.75, 0.65], 0.002);
      k.at(0, 0.652, 0.169, 0, () => k.box("steel#d5d8d9", 0.062, 0.05, 0.014, 0, -0.025, 0, { rx: -0.85, bevel: 0.004 }));
    }),
    newHandset(),
    built((k) => {
      k.box("chrome#e2e4e4", 0.007, 0.0028, 0.13, 0, -0.0014, 0.02, { bevel: 0.001 });
      k.geo("chrome#e2e4e4", new THREE.SphereGeometry(1, 16, 10).scale(0.0095, 0.0022, 0.03), new THREE.Matrix4().setPosition(0, 0, 0.105));
    }),
    built((k) => {
      const v = new THREE.Vector3();
      const drop: (readonly [number, number])[] = [[0.72, 0.09], [0.705, 0.13], [0.69, 0.2], [0.675, 0.3], [0.675, 0.4], [0.672, 0.5], [0.65, 0.57], [0.59, 0.62], [0.48, 0.645], [0.36, 0.655], [0.24, 0.66]];
      const rows = drop.map(([y, z], j) => Array.from({ length: 33 }, (_, i) => {
        const u = i / 16 - 1;
        const fall = 0.17 * Math.max(0, Math.abs(u) - 0.72) ** 1.2 * 3.2;
        v.set(u * 0.29, y, z);
        const fold = creased(v, 3, 0.007) + 0.012 * Math.sin(u * 9 + j * 0.7) * (j / 10);
        return [u * 0.27 - 0.02 * u * Math.abs(u), y - fall - 0.03 * Math.exp(-((u / 0.16) ** 2)) * (j > 1 ? 1 : 0.3) + fold, z + fold * (j > 6 ? 1 : 0)] as const;
      }));
      grid(k, "fabric#54627a", rows, true);
      grid(k, "fabric#54627a", rows.map((r) => r.map(([x, y, z]) => [x, y - 0.004, z - 0.003] as const)), false);
    }),
  ]).then(([belt, handset, cutlery, blanket]) => ({ belt, handset, cutlery, blanket })));

const TRUNK = 0.125;

export const settled = (x: Extra, mood: Mood, n: number, seat: Backrest): Extra => ({
  ...x,
  async bring(person, parent) {
    const things = await lapThings();
    const lap = (seat.blanket ? things.blanket : things.belt).clone();
    const held = mood === "phone" ? things.handset.clone() : null;
    const tools = mood === "meal" ? [things.cutlery.clone(), things.cutlery.clone()] : [];
    for (const thing of [lap, held, ...tools]) if (thing) parent.add(thing);
    const legs = seat.feet && (["Left", "Right"] as const).map((side) => ({ side, reach: legReach(person, side) }));
    const sway = (t: number, rate: number) => Math.sin(t * rate + n * 2.1);
    const back = seat.tilt - 0.2;
    const window = seat.window ?? 0;
    return (b, t) => {
      b.leanTo({ ahead: -0.2, phone: -0.15, window: -0.19, asleep: -0.21, chat: -0.13, screen: -0.2, meal: 0.02 }[mood] - (mood === "meal" ? 0 : back) + 0.01 * sway(t, 1.3));
      const hips = b.hips();
      const along = (hips.x - seat.at[0]) * b.ahead.x + (hips.z - seat.at[1]) * b.ahead.z;
      const wanted = seat.front + TRUNK - Math.tan(seat.tilt) * (hips.y - 0.43) + (mood === "meal" ? 0.05 : 0);
      person.position.addScaledVector(b.ahead, wanted - along);
      person.updateMatrixWorld(true);
      lap.position.copy(person.position);
      lap.rotation.y = person.rotation.y;
      for (const [i, { side, reach }] of (legs || []).entries()) {
        const s = i ? -1 : 1;
        const foot = new THREE.Vector3(seat.at[0], seat.feet![1], seat.at[1]).addScaledVector(b.ahead, seat.feet![0]).addScaledVector(b.left, s * 0.09);
        reach(foot, foot.clone().addScaledVector(b.ahead, -0.3).setY(1.4));
        const ankle = person.getObjectByName(`mixamorig${side}Foot`)!;
        const toe = person.getObjectByName(`mixamorig${side}ToeBase`)!;
        const now = toe.getWorldPosition(new THREE.Vector3()).sub(ankle.getWorldPosition(new THREE.Vector3())).normalize();
        const turn = new THREE.Quaternion().setFromUnitVectors(now, b.ahead.clone().multiplyScalar(0.45).setY(0.85).addScaledVector(b.left, s * 0.2).normalize());
        ankle.quaternion.copy(ankle.parent!.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(turn.multiply(ankle.getWorldQuaternion(new THREE.Quaternion()))));
        ankle.updateMatrixWorld(true);
      }
      const [yaw, pitch, roll] = {
        ahead: [0.1 * sway(t, 0.31), -0.08, 0],
        phone: [-0.06, 0.28 + 0.03 * sway(t, 0.4), 0],
        window: [(window || 0.4) * 0.95, 0, 0],
        asleep: [(window || 0.5) * 0.25, -0.06, (window || (n % 2 ? 1 : -1)) * -0.26],
        chat: [(n % 2 ? 0.6 : -0.6) + 0.08 * sway(t, 0.5), -0.06, 0],
        screen: [0, 0.03 + 0.02 * sway(t, 0.37), 0],
        meal: [0.05 * sway(t, 0.4), 0.36 + 0.05 * sway(t, 0.5), 0],
      }[mood] as [number, number, number];
      b.headTo(yaw, pitch, roll, 0.9);
      if (mood === "asleep") setFace(person, { ...CALM, eyeBlinkLeft: 1, eyeBlinkRight: 1 });
      if (mood === "meal") return void eats(b, tools, sway(t, 0.9));
      const elbow = (s: number) => b.at(s * 0.34, 0.66, -0.12);
      const rests = (side: HandSide, s: number, over: number) => {
        b.hands[side].to(b.at(s * over, 0.665, 0.27), b.ahead.clone().addScaledVector(b.left, -s * 0.35).setY(-0.12), new THREE.Vector3(0, -1, 0), 1, elbow(s));
        b.hands[side].curl(0.4);
      };
      const apart = 0.07 + 0.05 * ((n * 7) % 3);
      rests("Left", 1, apart);
      if (!held) return void rests("Right", -1, apart);
      b.hands.Right.to(b.at(-0.07, 0.82, 0.27), b.ahead.clone().setY(1.1).addScaledVector(b.left, 0.2), b.ahead.clone().negate().setY(0.7), 1, elbow(-1));
      b.hands.Right.curl([0.5, 0.55, 0.6, 0.6, 0.55]);
      const { at, along: up, palm } = b.hands.Right.basis();
      held.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3().crossVectors(up, palm), up, palm));
      held.position.copy(at).addScaledVector(up, 0.115).addScaledVector(palm, 0.03);
    };
  },
});

function eats(b: Puppet, tools: readonly THREE.Object3D[], move: number) {
  for (const [i, side] of (["Left", "Right"] as const).entries()) {
    const s = i ? -1 : 1;
    const wrist = b.at(s * 0.155, 0.845 + (s < 0 ? 0.012 * move : 0), 0.33);
    b.hands[side].to(wrist, b.ahead.clone().addScaledVector(b.left, -s * 0.55).setY(-0.35), new THREE.Vector3(0, -0.8, 0).addScaledVector(b.left, -s * 0.6), 1, b.at(s * 0.4, 0.78, 0));
    b.hands[side].curl([0.5, 0.45, 0.95, 1.05, 1.1]);
    const { at, along, palm } = b.hands[side].basis();
    const tip = b.ahead.clone().addScaledVector(b.left, -s * 0.75).setY(-0.42).normalize();
    tools[i]!.position.copy(at).addScaledVector(along, 0.095).addScaledVector(palm, 0.03);
    tools[i]!.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), tip);
  }
}

/** Asleep on their back in a bed under a quilt. `at` is the hinge the bed was unfolded from, `yaw` the way the seat faces. */
export const sleeps = (role: RoleName, at: readonly [x: number, z: number], yaw: number, n: number, opts: { head?: number; y?: number } = {}): Extra => {
  const { head = 0.05, y = 0.5 } = opts;
  return {
    role,
    size: 512,
    seed: n * 3 + 1,
    lying: { at: [at[0] - Math.sin(yaw) * head, y + 0.105, at[1] - Math.cos(yaw) * head], feet: yaw },
    async bring(person) {
      return (b, t) => {
        const breath = 0.006 * Math.sin(t * 1.4 + n);
        for (const [side, s] of [["Left", 1], ["Right", -1]] as const) {
          b.hands[side].to(b.at(s * 0.075, 1.06 + s * 0.035, 0.125 + breath), b.left.clone().multiplyScalar(-s).setY(-0.35), b.ahead.clone().negate(), 1, b.at(s * 0.3, 1.02, -0.03));
          b.hands[side].curl(0.35);
        }
        b.headTo([0.32, -0.45, 0.08][n % 3]!, 0.2, [0.12, -0.1, 0][n % 3]!, 1);
        setFace(person, { ...CALM, eyeBlinkLeft: 1, eyeBlinkRight: 1, jawOpen: n % 4 === 1 ? 0.12 : 0.02 });
      };
    },
  };
};

const TRAVELLERS: readonly RoleName[] = ["passenger30", "passenger10", "passenger4", "passenger21", "passenger27", "passenger9", "agentThree", "passenger24", "passenger15", "passenger13", "passenger28", "passenger19", "passenger1", "passenger22", "passenger29", "passenger11", "passenger16", "passenger25", "passenger6", "passenger8", "passenger26", "passenger18", "passenger12", "passenger17"];

const CROWD: readonly RoleName[] = Array.from({ length: 30 }, (_, i) => `passenger${i + 1}` as RoleName);

interface Couch {
  /** Seat height of the sitter. */
  seat: number;
  front: number;
  feet: readonly [ahead: number, y: number];
  bed: { head: number; y: number };
}

const inSeat = ({ n, guest, hinge, yaw }: FrontSeat, role: RoleName, couch: Couch): Extra | null => {
  if (guest === "absent" || guest === "left the bed") return null;
  if (guest === "asleep") return sleeps(role, hinge, yaw, n, couch.bed);
  const moods: Record<Exclude<Guest, "absent" | "left the bed" | "asleep">, Mood> = { boarded: n % 2 ? "phone" : "ahead", screen: n % 3 ? "screen" : "phone", lounge: n % 3 === 1 ? "phone" : "screen", meal: "meal" };
  const tilt = guest === "lounge" ? 0.62 : 0.3;
  return settled({ ...sits(role, hinge[0], hinge[1], yaw, couch.seat), size: 512, seed: n * 3 + 1 }, moods[guest], n, { at: hinge, tilt, front: couch.front, feet: guest === "lounge" ? couch.feet : undefined });
};

const COUCH: Couch = { seat: 0.47, front: 0.1, feet: [1.02, 0.42], bed: { head: 0.17, y: 0.5 } };

export const aboardBusiness = (hour: Daylight): Extra[] => [
  ...businessSeats(hour).flatMap((seat) => inSeat(seat, TRAVELLERS[(seat.n * 5 + 2) % TRAVELLERS.length]!, COUCH) ?? []),
  ...(hour === "night" ? [] : [{ ...walks("stewardess", [BUSINESS.aisle, 0.6], [BUSINESS.aisle, 6.8], { act: "stroll", speed: 0.7, delay: 3 }), size: 2048 }]),
];

export const aboardFirst = (hour: Daylight): Extra[] => [
  ...firstSeats(hour).flatMap((seat) => inSeat(seat, TRAVELLERS[(seat.n * 7 + 5) % TRAVELLERS.length]!, COUCH) ?? []),
  { ...stands("stewardess", hour === "night" ? 0.3 : FIRST.aisle, hour === "night" ? -1.4 : 0.55, hour === "night" ? 0 : 0.2), size: 2048 },
];

const RECLINERS: Record<Exclude<Guest, "absent" | "left the bed">, readonly Mood[]> = { boarded: ["ahead", "phone", "chat"], screen: ["screen"], lounge: ["phone", "screen", "chat"], meal: ["meal"], asleep: ["asleep"] };

const inRow = (seats: readonly FrontSeat[], width: number, seat: number, front: number, tilt: number, further: number): Extra[] =>
  seats.flatMap(({ n, guest, hinge, yaw }) => {
    if (guest === "absent" || guest === "left the bed") return [];
    const mood = RECLINERS[guest][n % RECLINERS[guest].length]!;
    const window = Math.abs(hinge[0]) > width ? (hinge[0] < 0 ? 1 : -1) : 0;
    const role = CROWD[(n * 11 + Math.floor(n / CROWD.length)) % CROWD.length]!;
    return settled({ ...sits(role, hinge[0], hinge[1], yaw, seat, mood === "chat" ? "chat" : "sit"), size: 512, seed: n * 3 + 1 }, mood, n, { at: hinge, tilt: tilt + (guest === "lounge" || guest === "asleep" ? further : 0), front, window, blanket: guest === "asleep" });
  });

export const aboardPremium = (hour: Daylight): Extra[] => [
  ...inRow(premiumSeats(hour), 2.4, 0.46, 0.09, RECLINER.tilt, 0.2),
  { ...walks("steward", [PREMIUM_CABIN.aisle, 0.5], [PREMIUM_CABIN.aisle, 5.2], { act: "stroll", speed: 0.7 }), size: 2048 },
];

export const aboardLonghaul = (hour: Daylight): Extra[] => [
  ...inRow(longhaulSeats(hour), 2.6, 0.45, 0.045, SEAT_ROW.tilt, 0),
  { ...walks("stewardess", [LONGHAUL.aisle, 0.6], [LONGHAUL.aisle, 8.6], { act: "stroll", speed: 0.7, delay: 4 }), size: 2048 },
];

export const aboardDomestic = (hour: Daylight): Extra[] => {
  const seats = domesticSeats(hour);
  return [
    ...inRow(seats.slice(0, DOMESTIC.rows * 4), 1.1, 0.46, 0.09, RECLINER.tilt, 0.2),
    ...inRow(seats.slice(DOMESTIC.rows * 4), 1.3, 0.45, 0.045, SEAT_ROW.tilt, 0),
    { ...walks("stewardess", [0, 6.4], [0, 12.6], { act: "stroll", speed: 0.7, delay: 2 }), size: 2048 },
  ];
};

export const aboardBunk: readonly Extra[] = BUNK.sleepers.map((n, i) => sleeps((["steward", "passenger20", "passenger28"] as const)[i]!, [(n % 2 ? 1 : -1) * BUNK.bedX, berthAt(n) + 0.1], 0, n, { head: 0, y: 0.275 }));

export const aboard737 = (list: readonly RoleName[]): Extra[] => [
  ...Array.from({ length: CABIN.rows * 6 }, (_, i) => [1 + Math.floor(i / 6), i % 6] as const)
    .filter(([row, seat]) => !(row === HERO_SEAT.row + 1 && seat === HERO_SEAT.seat) && (row * 7 + seat * 5 + (row % 3) * seat) % 9 > 1)
    .map(([row, seat], n): Extra => {
      const x = (seat < 3 ? -1.015 : 1.015) + ((seat % 3) - 1) * 0.48;
      const window = seat === 0 ? 1 : seat === 5 ? -1 : 0;
      const picked = MOODS[(row * 5 + seat * 4) % MOODS.length]!;
      const mood = picked === "window" && !window ? "ahead" : picked;
      return settled({ ...sits(list[(n * 11 + Math.floor(n / list.length)) % list.length]!, x, rowZ(row) + 0.02, AWAY, 0.45, mood === "chat" ? "chat" : "sit"), size: 512, seed: n * 3 + 1 }, mood, n, economyBack(x, row, window));
    }),
  settled({ ...sits("hijacker", HERO_SEAT.x + (HERO_SEAT.seat - 1) * 0.48, rowZ(HERO_SEAT.row + 1) + 0.02, AWAY, 0.45), size: 2048 }, "ahead", 5, economyBack(HERO_SEAT.x + (HERO_SEAT.seat - 1) * 0.48, HERO_SEAT.row + 1, 0)),
  walks("stewardess", [0, 9], [0, 20], { act: "stroll", speed: 0.8 }),
];

const economyBack = (x: number, row: number, window: number): Backrest => ({ at: [x, rowZ(row)], tilt: SEAT_ROW.tilt, front: 0.045, window });
