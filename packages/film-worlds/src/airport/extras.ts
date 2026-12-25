import type { HandSide } from "real-actor/ik";
import * as THREE from "three";

import type { Puppet } from "../office-tower/body";
import type { AreaName } from "./areas";
import { STAND } from "./areas/apron";
import { HERO_SEAT, rowZ } from "./areas/cabin";
import { CHECKIN } from "./areas/checkin";
import { PIER } from "./areas/concourse";
import { DEN } from "./areas/den";
import { SECURITY } from "./areas/security";
import { type Act, built, type Extra, type RoleName } from "./people";
import { boothX, gateX, PASSPORT } from "./areas/passport";
import { ARRIVE } from "./areas/arrivals";
import { BRIDGE } from "./areas/bridge";
import { INTERVIEW } from "./areas/interview";
import { CAB } from "./areas/tower";
import { BOOTH } from "./things/border";
import { STAFF } from "./areas/staffroom";
import { OFFICE } from "./things/cargo-office";
import { workingDog } from "./things/dog";
import { bag, BAGS, type BagSpec } from "./things/luggage";
import { DECK } from "./things/flightdeck";
import { DESK } from "./things/terminal";
import { escalatorTrack, STEP } from "./things/walkways";

type Yaw = number;
const [AWAY, LEFT, RIGHT] = [Math.PI, Math.PI / 2, -Math.PI / 2];

const CLIP_SEAT = 0.47;
const sits = (role: RoleName, x: number, z: number, yaw: Yaw, seat: number, act: Act = "sit"): Extra => ({ role, at: [x, seat - CLIP_SEAT, z], yaw, act });
const stands = (role: RoleName, x: number, z: number, yaw: Yaw, act: Act = "stand", more: Partial<Extra> = {}): Extra => ({ role, at: [x, z], yaw, act, ...more });
function walks(role: RoleName, from: readonly [number, number], to: readonly [number, number], opts: { act?: Act; speed?: number; delay?: number } = {}): Extra {
  const far = Math.hypot(to[0] - from[0], to[1] - from[1]);
  const lasts = far / (opts.speed ?? 1.25);
  const act = opts.act ?? "walk";
  const cues: Extra["cues"] = [];
  for (let t = -(opts.delay ?? 0); t < 90; t += lasts) {
    cues.push({ t, at: [...from], act, jump: true }, { t: t + lasts - 0.05, at: [...to], act });
  }
  return { role, cues };
}

function downBridge(role: RoleName, x: number, delay = 0): Extra {
  const [top, foot] = [BRIDGE.a[0], BRIDGE.b[1]];
  const line = [[x, BRIDGE.gate, -1], [x, BRIDGE.gate, top], [x, 0, foot], [x, 0, -23.2]] as const;
  const cues: NonNullable<Extra["cues"]> = [];
  for (let start = -delay; start < 90; start += 0.05) for (const [i, at] of line.entries()) {
    if (i) start += (line[i - 1]![2] - at[2]) / 1.25;
    cues.push({ t: start, at: [...at], act: "walk", jump: !i });
  }
  return { role, cues };
}

function carried(role: RoleName, belt: "walk" | "back" | "down" | "up", step: number, opts: { act?: Act; side?: number } = {}): Extra {
  const { walks: [back, walk], walk: [near, far], stairs: [down, up], stairsFrom, floor } = PIER;
  const track = escalatorTrack(floor);
  const flat = belt === "walk" || belt === "back";
  const onward = belt === "back" || belt === "up";
  const length = flat ? far - near : track.length;
  const place = (s: number): [number, number, number] => {
    if (flat) return [(belt === "walk" ? walk : back) + (opts.side ?? 0), 0, near + s];
    const [z, y] = track.at(s);
    return [(belt === "down" ? down : up) + (opts.side ?? 0), y - floor, stairsFrom + track.run - z];
  };
  const act = opts.act ?? "stand";
  const speed = STEP.speed + (act === "stand" ? 0 : 1.1);
  const lasts = length / speed;
  const yaw = belt === "walk" || belt === "up" ? AWAY : 0;
  const cues: NonNullable<Extra["cues"]> = [];
  for (let start = -((step * STEP.pitch) / STEP.speed); start < 90; start += Math.ceil((lasts * STEP.speed) / STEP.pitch) * (STEP.pitch / STEP.speed))
    for (let i = 0; i <= (flat ? 1 : 24); i++) {
      const u = i / (flat ? 1 : 24);
      cues.push({ t: start + u * lasts, at: place((onward ? u : 1 - u) * length), yaw, act, jump: !i });
    }
  return { role, cues };
}

const drives = (role: RoleName, rides: string, seat: readonly [number, number, number]): Extra => ({ role, rides, at: [seat[0], seat[1] - CLIP_SEAT, seat[2]], yaw: 0, act: "drive" });
const [CAR_SEAT, BUS_SEAT] = [[0.36, 0.4, -0.12], [0.94, 0.85, 4.42]] as const;
const tugDriver = (role: RoleName, rides: string): Extra => ({ role, rides, at: [0, 0.39, -0.25], yaw: 0, act: "drive" });

const handsOn =
  (left: readonly [number, number, number], right: readonly [number, number, number], along: readonly [number, number, number], palm: readonly [number, number, number] = [0, -1, 0], curl = 0.25) =>
  (b: Puppet) => {
    for (const [side, at] of [["Left", left], ["Right", right]] as const satisfies readonly (readonly [HandSide, readonly [number, number, number]])[]) {
      b.hands[side].to(new THREE.Vector3(...at), new THREE.Vector3(...along), new THREE.Vector3(...palm));
      b.hands[side].curl(curl);
    }
  };

const grips =
  (left: readonly [number, number, number], right: readonly [number, number, number], along: readonly [number, number, number]) =>
  (b: Puppet) => {
    const across = new THREE.Vector3(...right).sub(new THREE.Vector3(...left)).normalize();
    for (const [side, at, inward] of [["Left", left, 1], ["Right", right, -1]] as const satisfies readonly (readonly [HandSide, readonly [number, number, number], number])[]) {
      b.hands[side].to(new THREE.Vector3(...at), new THREE.Vector3(...along), across.clone().multiplyScalar(inward));
      b.hands[side].curl(0.35);
    }
  };

const leads = (x: Extra, sniff = 0.55): Extra => ({
  ...x,
  async bring(person, parent) {
    const dog = await workingDog();
    parent.add(dog.object);
    const SEGMENTS = 20;
    const leash = new THREE.Mesh(new THREE.TubeGeometry(new THREE.LineCurve3(new THREE.Vector3(), new THREE.Vector3(0, 1, 0)), SEGMENTS, 0.006, 6), new THREE.MeshStandardMaterial({ color: "#1c1c1e", roughness: 0.8 }));
    leash.frustumCulled = false;
    leash.castShadow = true;
    parent.add(leash);
    const hand = person.getObjectByName("mixamorigLeftHand")!;
    const [at, ahead] = [new THREE.Vector3(), new THREE.Vector3()];
    return (_, t) => {
      person.getWorldPosition(at);
      ahead.set(0, 0, 1).applyQuaternion(person.getWorldQuaternion(new THREE.Quaternion())).setY(0).normalize();
      const yaw = Math.atan2(ahead.x, ahead.z);
      dog.object.position.copy(at).addScaledVector(ahead, 0.75).add(new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw)).multiplyScalar(0.42));
      dog.object.rotation.y = yaw;
      dog.object.updateMatrixWorld(true);
      dog.pose(t, x.cues ? at.dot(ahead) : null, sniff);
      const from = hand.getWorldPosition(new THREE.Vector3());
      const to = dog.ring.getWorldPosition(new THREE.Vector3());
      const sag = from.clone().lerp(to, 0.5);
      sag.y -= 0.22;
      const rope = new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(from, sag, to), SEGMENTS, 0.006, 6);
      leash.geometry.copy(rope);
      rope.dispose();
    };
  },
});

const CREW_CASE: BagSpec = { kind: "soft", size: [0.36, 0.52, 0.22], colour: "#17191d", seed: 77 };

const tows = (x: Extra, spec: BagSpec): Extra => ({
  ...x,
  async bring(_, parent) {
    const PULL = 0.42;
    const [, h, d] = spec.size;
    const thing = await built((k) => k.at(0, 0, d / 2 - 0.03, 0, () => bag(k, { ...spec, handle: PULL, tag: false })));
    parent.add(thing);
    const reach = h + PULL - 0.02;
    thing.rotation.order = "YXZ";
    return (b) => {
      const back = b.ahead.clone().negate();
      const down = new THREE.Vector3(0, -1, 0).addScaledVector(back, 0.25).normalize();
      const wrist = b.at(-0.27, 0.8, -0.14);
      b.hands.Right.to(wrist, down, back);
      b.hands.Right.curl(1.35);
      const grip = wrist.clone().addScaledVector(down, 0.085).addScaledVector(back, 0.03);
      const floor = b.at(0, 0, 0).y;
      const lean = Math.acos(Math.min(1, (grip.y - floor) / reach));
      thing.position.copy(grip).addScaledVector(back, reach * Math.sin(lean)).setY(floor);
      thing.rotation.set(-lean, Math.atan2(back.x, back.z), 0);
    };
  },
});

const LANE = SECURITY.lanes[1];
const DESK_X = (i: number) => CHECKIN.width / 2 + (i - (CHECKIN.desks - 1) / 2) * DESK.pitch;
const TASK = 0.53;

export const EXTRAS: Partial<Record<AreaName, readonly Extra[]>> = {
  concourse: [
    carried("passenger1", "walk", 22, { side: 0.25 }),
    tows(carried("passenger4", "walk", 40, { act: "walk", side: -0.2 }), BAGS[3]!),
    carried("passenger9", "back", 60, { side: -0.2 }),
    carried("passenger7", "down", 14),
    carried("passenger10", "down", 17, { side: 0.12 }),
    carried("stewardess", "up", 9),
    tows(walks("captain", [4.8, 70], [4.8, 4], { delay: 20 }), CREW_CASE),
    walks("passenger2", [11, 8], [11, 50.6], { delay: 24 }),
    tows(walks("passenger12", [10.4, 70], [10.6, 6], { delay: 12, speed: 1.4 }), BAGS[10]!),
    sits("passenger6", 1.15, 22.2, LEFT, 0.44),
    sits("passenger11", 13.5, 19.8, LEFT, 0.44),
    stands("gateAgent", 1.05, 10.4, LEFT),
    stands("passenger5", 15.9, 60.5, LEFT, "phone"),
  ],
  security: [
    sits("screener", LANE + 1.68, SECURITY.xrayZ - 0.05, RIGHT, TASK),
    stands("officer", LANE - 1.95, SECURITY.xrayZ - 2.1, 0),
    stands("passenger8", LANE - 0.78, SECURITY.xrayZ + 6.75, LEFT, "stand", { pose: handsOn([LANE - 0.22, 0.86, 21.12], [LANE - 0.22, 0.86, 21.42], [1, -0.25, 0]) }),
    stands("passenger2", LANE - 0.8, SECURITY.xrayZ - 5.4, LEFT, "stand"),
    walks("passenger5", [14.8 - 1.62, 20.4], [14.8 - 1.62, 9.6], { speed: 1.1 }),
    stands("passenger1", LANE - 1.62, SECURITY.xrayZ + 2.5, AWAY),
    stands("passenger10", 7.1, 24, LEFT),
    stands("passenger3", 8.6, 24.05, LEFT, "phone"),
    stands("passenger12", 10.2, 23.95, LEFT, "talk"),
    stands("passenger7", 11.1, 24.1, RIGHT, "arms"),
    stands("child1", 12.3, 24.15, LEFT),
    stands("passenger9", 12.9, 23.9, LEFT),
  ],
  baggage: [
    stands("handler", 6.9, 6.5, 0, "stand", { size: 2048, pose: handsOn([7.22, 0.93, 7.1], [6.58, 0.93, 7.1], [-0.05, -0.4, 1], [0, -1, 0.2], 0.5) }),
    stands("sorter", 11.4, 7.85, 0),
    stands("loader", 28.1, 4.45, 0, "lift"),
    walks("driver", [14, 12], [40, 12]),
    stands("agent", 5.8, 26.6, RIGHT, "arms"),
    sits("officer", 1.1, 30, AWAY - 0.1, TASK),
  ],
  checkin: [
    sits("checkinAgent", DESK_X(7) + DESK.counterX, CHECKIN.deskZ - 1.35, 0, TASK, "chat"),
    sits("gateAgent", DESK_X(5) + DESK.counterX, CHECKIN.deskZ - 1.35, 0, TASK),
    stands("passenger13", DESK_X(7) + DESK.counterX, CHECKIN.deskZ + 0.5, AWAY, "stand", { pose: handsOn([DESK_X(7) + DESK.counterX - 0.13, 1.135, CHECKIN.deskZ - 0.06], [DESK_X(7) + DESK.counterX + 0.2, 1.135, CHECKIN.deskZ - 0.02], [0.05, -0.1, -1]) }),
    stands("passenger6", DESK_X(5) + DESK.counterX, CHECKIN.deskZ + 0.75, AWAY),
    stands("passenger10", 24.6, 7.2, AWAY),
    stands("child2", 25.3, 7.35, AWAY + 0.4),
    stands("passenger4", 23.1, 8.4, LEFT, "phone"),
    ...([[17.9, 8.15, LEFT, "passenger1"], [16.2, 8.1, LEFT + 0.25, "passenger8"], [14.6, 8.2, LEFT, "passenger7"], [13, 8.1, LEFT - 0.2, "passenger12"], [11.4, 8.2, LEFT, "passenger9"]] as const).map(([x, z, yaw, role], i) => stands(role, x, z, yaw, i === 2 ? "arms" : "stand")),
    tows(walks("passenger11", [38, 18.6], [10, 18.2]), BAGS[8]!),
    walks("passenger2", [8, 13.6], [34, 13.4], { act: "stroll", delay: 6 }),
    stands("passenger3", 6.95, 17.35, AWAY, "reach"),
    tows(walks("captain", [40, 21.4], [12, 21.2], { delay: 9 }), CREW_CASE),
    tows(walks("stewardess", [40.9, 22], [12.9, 21.8], { delay: 9 }), CREW_CASE),
  ],
  lounge: [
    stands("gateAgent", 24.35, -7.95, 0, "talk"),
    stands("stewardess", 25.5, -7.95, 0),
    ...([[-12.8, -8, 0, "passenger1"], [-1.6, -3.6, 0, "passenger8"], [2.4, -3.6, 0, "passenger6"], [3, -8, 0, "passenger12"], [10.7, -3.6, 0, "passenger9"], [11.9, -3.6, 0, "passenger7"], [16.4, -8, 0, "passenger13"]] as const).map(([x, z, yaw, role], i) =>
      sits(role, x + 1 + (i % 2) * 0.6 - 0.3, z + 0.02, yaw, 0.455, i % 3 === 2 ? "chat" : "sit")),
    stands("passenger4", 6.4, -11.2, AWAY, "phone"),
    tows(walks("passenger11", [-4, -0.6], [22, -0.9]), BAGS[10]!),
    tows(walks("copilot", [30, 0.4], [4, 0.2], { delay: 5 }), CREW_CASE),
  ],
  reclaim: [
    stands("passenger3", 14.6, 9.6, AWAY, "arms"),
    stands("passenger8", 16.2, 9.7, AWAY),
    stands("child1", 16.9, 9.8, AWAY),
    stands("passenger6", 18.3, 9.55, AWAY, "phone"),
    stands("passenger10", 11.6, 9.7, AWAY),
    walks("passenger5", [26, 13], [21, 27]),
    stands("passenger9", 20.6, 9.75, AWAY),
    stands("passenger2", 9.8, 9.6, AWAY + 0.3, "arms"),
    tows(walks("passenger12", [12.4, 12.1], [15.4, 27], { delay: 6 }), BAGS[2]!),
    stands("passenger1", 18.2, 20.9, AWAY, "phone"),
    leads(walks("customs", [30, 11.2], [9, 11.4], { speed: 1.05 })),
  ],
  cabin: [
    ...([[8, 2, -1, "passenger2"], [9, 0, 1, "passenger11"], [11, 0, -1, "passenger12"], [11, 2, 1, "passenger4"], [13, 1, 1, "passenger8"], [14, 2, -1, "passenger6"], [16, 0, 1, "passenger7"]] as const).map(([row, seat, side, role]) =>
      sits(role, side * 1.015 + (seat - 1) * 0.48, rowZ(row) + 0.02, AWAY, 0.45)),
    { ...sits("hijacker", HERO_SEAT.x + (HERO_SEAT.seat - 1) * 0.48, rowZ(HERO_SEAT.row + 1) + 0.02, AWAY, 0.45), size: 2048 },
    walks("stewardess", [0, 9], [0, 20], { act: "stroll", speed: 0.8 }),
  ],
  cockpit: ([["captain", -1], ["copilot", 1]] as const).map(([role, s]) => ({
    ...sits(role, s * DECK.seatX, DECK.hip[1], AWAY, 0.42, "drive"),
    size: 2048,
  })),
  cargo: [
    stands("clerk", 2.2, OFFICE.counter - 0.62, 0, "talk", { size: 2048 }),
    stands("collector", 2.3, OFFICE.counter + 0.72, AWAY, "stand", { size: 2048, pose: handsOn([2.05, 1.07, 25.5], [2.55, 1.07, 25.5], [0, -0.15, -1]) }),
    sits("loader", 19.1, 23.2, 0, 1.02, "drive"),
    walks("driver", [30, 17], [10, 17.4]),
  ],
  control: [
    ...([[0, "controller"], [1, "agentThree"], [2, "agentTwo"]] as const).map(([i, role]) => sits(role, [-3.2, 0, 3.2][i]!, 4.3, AWAY, TASK)),
    stands("agent", 1.2, 6.4, AWAY, "arms", { size: 2048 }),
  ],
  office: [
    stands("agent", 1.35, 2.2, RIGHT, "arms", { size: 2048 }),
    stands("agentTwo", 1.5, 3.2, RIGHT + 0.3, "talk", { size: 2048 }),
  ],
  den: [{ ...sits("handlerOff", DEN.bench + 0.74, 1.95, RIGHT, TASK), size: 2048 }],
  apron: [
    stands("loader", -10.2, -30.4, LEFT, "lift"),
    stands("mechanic", 3.6, -44.6, 2.4, "arms"),
    stands("sorter", -9.2, -32.7, 0),
    stands("captain", 11.4, -23.4, AWAY),
    stands("sorter", -3.3, -51.2, RIGHT + 0.6, "lift"),
    tugDriver("driver", "Passing tug"),
    tugDriver("handler", "Baggage tug"),
  ],
  passport: [
    sits("border", boothX(1), PASSPORT.line - 1.15, 0, TASK + BOOTH.step, "chat"),
    sits("borderTwo", boothX(2), PASSPORT.line - 1.15, 0, TASK + BOOTH.step),
    stands("passenger4", boothX(1), PASSPORT.line + 0.62, AWAY),
    stands("passenger10", boothX(2) - 0.1, PASSPORT.line + 0.62, AWAY),
    stands("passenger13", boothX(2) + 0.45, PASSPORT.line + 1.95, AWAY, "arms"),
    stands("passenger7", gateX(1), PASSPORT.line + 0.5, AWAY),
    walks("passenger2", [gateX(4), 18], [gateX(4), 2], { act: "stroll" }),
    stands("officer", 17.2, 11.2, 0, "arms"),
    ...([[3, 13, "passenger3"], [6.4, 13.05, "passenger8"], [9.6, 12.95, "passenger12"], [12.4, 14.6, "passenger1"], [8, 14.55, "passenger9"]] as const).map(([x, z, role], i) => stands(role, x, z, i < 3 ? RIGHT : LEFT, i === 2 ? "phone" : "stand")),
  ],
  arrivals: [
    stands("customs", ARRIVE.red - 2.1, 7.4, LEFT),
    tows(walks("passenger5", [ARRIVE.green, 1], [ARRIVE.green, 19], { act: "stroll" }), BAGS[3]!),
    tows(walks("captain", [ARRIVE.green + 1, 0], [ARRIVE.green + 1, 20], { delay: 7 }), CREW_CASE),
    stands("passenger8", 16.4, 19.4, AWAY),
    stands("child1", 17, 19.3, AWAY),
    stands("passenger11", 21.6, 19.6, AWAY, "phone"),
    stands("steward", 14.8, 21.2, 0, "talk"),
    walks("passenger1", [6, 29.5], [24, 29.9], { delay: 3 }),
  ],
  bridge: [
    tows(downBridge("passenger6", 0.35), BAGS[8]!),
    downBridge("passenger9", -0.35, 2.6),
    stands("stewardess", -2.45, -24.55, LEFT, "stand", { size: 2048 }),
  ],
  interview: [
    { ...sits("handler", INTERVIEW.table[0] - 0.1, INTERVIEW.table[1] - 0.93, 0, 0.46), size: 2048, indoors: true },
    { ...sits("agent", INTERVIEW.table[0] - 0.25, INTERVIEW.table[1] + 0.93, AWAY, 0.46, "chat"), size: 2048 },
    { ...sits("agentTwo", INTERVIEW.table[0] + 0.45, INTERVIEW.table[1] + 1.03, AWAY + 0.2, 0.46), size: 2048 },
  ],
  kerb: [
    stands("passenger2", 21.6, 30.2, 0.4, "talk"),
    stands("passenger10", 20.2, 29.5, RIGHT + 0.6),
    tows(walks("passenger5", [30, 29.2], [12, 25.4], { act: "stroll" }), BAGS[0]!),
    walks("passenger12", [44, 27.4], [12, 26.6], { delay: 8 }),
    stands("handler", 28, 28.45, 0),
    stands("passenger7", 28.5, 30.2, AWAY),
    stands("passenger3", 25.4, 43.4, 0, "phone"),
    stands("policewoman", 8.2, 30, 0, "arms"),
    drives("passenger6", "Passing car", CAR_SEAT),
    drives("passenger4", "Taxi 214", CAR_SEAT),
    drives("gateAgent", "Passing coach", BUS_SEAT),
    drives("steward", "City bus", BUS_SEAT),
  ],
  hold: [{ role: "handler", at: [STAND.x + 0.15, STAND.noseZ - 8.7], yaw: 0, act: "kneel", size: 2048, pose: grips([STAND.x + 0.46, 0.13, STAND.noseZ - 8.22], [STAND.x - 0.16, 0.13, STAND.noseZ - 8.22], [0, -0.45, 1]) }],
  hangar: [
    stands("mechanic", 6.8, 24.6, LEFT, "arms"),
    stands("driver", -21.9, 30.6, LEFT, "stand"),
    walks("loader", [-15, 46], [-15, 8]),
  ],
  staffroom: [
    { ...sits("handler", STAFF.table[0] - 0.7, STAFF.table[1] + 1, AWAY, 0.46, "chat"), size: 2048, indoors: true },
    { ...sits("sorter", STAFF.table[0] + 0.55, STAFF.table[1] - 0.58, 0.15, 0.46), indoors: true },
    stands("loader", 1.05, 2.7, RIGHT, "stand", { indoors: true }),
  ],
  restroom: [walks("cleaner", [1, 7], [4.6, 3.9], { speed: 0.9 })],
  runway: [stands("mechanic", 60, -52.5, RIGHT, "arms")],
  tower: [
    ...(["towerController", "towerControllerTwo"] as const).map((role, i): Extra => {
      const a = -Math.PI / 2 - CAB.seats[i]!;
      return sits(role, Math.sin(a) * 3.1, Math.cos(a) * 3.1, a, TASK, i ? "sit" : "chat");
    }),
    stands("controller", 0.7, -0.9, RIGHT, "arms"),
  ],
  hilltop: [stands("agentThree", 5.4, 4.6, AWAY + 0.7, "phone")],
  house: [walks("handlerOff", [0.9, -10.6], [0.9, -4.9], { speed: 1.1 })],
};
