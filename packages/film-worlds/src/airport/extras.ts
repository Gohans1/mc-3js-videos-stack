import { setFace } from "real-actor/face";
import { type HandSide, legReach } from "real-actor/ik";
import * as THREE from "three";

import type { Puppet } from "../office-tower/body";
import type { AreaName } from "./areas";
import { STAND } from "./areas/apron";
import { HERO_SEAT, rowZ } from "./areas/cabin";
import { ROWS } from "./areas/lounge";
import { CHECKIN } from "./areas/checkin";
import { PIER } from "./areas/concourse";
import { DEN } from "./areas/den";
import { SECURITY } from "./areas/security";
import { type Act, built, type Extra, newHandset, type RoleName, ROLES } from "./people";
import { boothX, gateX, PASSPORT } from "./areas/passport";
import { ARRIVE } from "./areas/arrivals";
import { BRIDGE } from "./areas/bridge";
import { INTERVIEW } from "./areas/interview";
import { CAB } from "./areas/tower";
import { BOOTH } from "./things/border";
import { STAFF } from "./areas/staffroom";
import { OFFICE } from "./things/cargo-office";
import { CABIN } from "./things/cabin";
import { workingDog } from "./things/dog";
import { bag, BAGS, type BagSpec } from "./things/luggage";
import { DECK } from "./things/flightdeck";
import { SEAT_ROW } from "./things/seat";
import { DESK } from "./things/terminal";
import { LANE_TOP, XRAY } from "./things/security";
import { escalatorTrack, STEP } from "./things/walkways";

type Yaw = number;
export const [AWAY, LEFT, RIGHT] = [Math.PI, Math.PI / 2, -Math.PI / 2];

const CLIP_SEAT = 0.47;
export const sits = (role: RoleName, x: number, z: number, yaw: Yaw, seat: number, act: Act = "sit"): Extra => ({ role, at: [x, seat - CLIP_SEAT, z], yaw, act });
export const stands = (role: RoleName, x: number, z: number, yaw: Yaw, act: Act = "stand", more: Partial<Extra> = {}): Extra => ({ role, at: [x, z], yaw, act, ...more });
const PACE = 0.9;
function walks(role: RoleName, from: readonly [number, number], to: readonly [number, number], opts: { act?: Act; speed?: number; delay?: number } = {}): Extra {
  const far = Math.hypot(to[0] - from[0], to[1] - from[1]);
  const lasts = far / (opts.speed ?? PACE);
  const act = opts.act ?? "walk";
  const cues: Extra["cues"] = [];
  let t = -(opts.delay ?? 0);
  let at: readonly [number, number] = from;
  cues.push({ t, at: [...from], act, jump: true });
  while (t + lasts < 90) {
    t += lasts;
    at = at === from ? to : from;
    if (t + lasts < 90) cues.push({ t: t - 0.05, at: [...at], act });
  }
  cues.push({ t, at: [...at], act: "stand" });
  return { role, cues };
}

function downBridge(role: RoleName, x: number, delay = 0): Extra {
  const [top, foot] = [BRIDGE.a[0], BRIDGE.b[1]];
  const line = [[x, BRIDGE.gate, -1], [x, BRIDGE.gate, top], [x, 0, foot], [x, 0, -23.2]] as const;
  const cues: NonNullable<Extra["cues"]> = [];
  const order = [0, 1, 2, 3, 2, 1];
  let t = -delay;
  let end = 0;
  for (let k = 0; t < 90; k++) {
    const i = order[k % order.length]!;
    const next = order[(k + 1) % order.length]!;
    cues.push({ t, at: [...line[i]!], act: "walk", jump: k === 0 });
    t += Math.abs(line[i]![2] - line[next]![2]) / PACE;
    end = next;
  }
  cues.push({ t, at: [...line[end]!], act: "stand" });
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
  const n = flat ? 1 : 24;
  let t = -((step * STEP.pitch) / STEP.speed);
  let dir = 1;
  let first = true;
  let lastAt: [number, number, number] = place(0);
  while (t < 90) {
    for (let i = 0; i <= n; i++) {
      const u = dir > 0 ? i / n : 1 - i / n;
      lastAt = place((onward ? u : 1 - u) * length);
      cues.push({ t: t + (i / n) * lasts, at: lastAt, yaw, act, jump: first });
      first = false;
    }
    t += lasts;
    dir = -dir;
  }
  cues.push({ t, at: lastAt, act: "stand" });
  return { role, cues };
}

function waits(role: RoleName, row: number, seat: number, act?: Act): Extra {
  const { x, z, ry, n } = ROWS[row]!;
  return sits(role, x + 1 + (seat - (n - 1) / 2) * 0.6 * Math.cos(ry), z + 0.02 * Math.cos(ry), ry, 0.455, act);
}

export const drives = (role: RoleName, rides: string, seat: readonly [number, number, number]): Extra => ({ role, rides, at: [seat[0], seat[1] - CLIP_SEAT, seat[2]], yaw: 0, act: "drive" });
export const [CAR_SEAT, BUS_SEAT] = [[0.36, 0.4, -0.12], [0.94, 0.85, 4.42]] as const;
const tugDriver = (role: RoleName, rides: string): Extra => ({ role, rides, at: [0, 0.39, -0.25], yaw: 0, act: "drive" });

type Way = readonly [number, number, number];
const place = (b: Puppet, side: HandSide, wrist: Way, along: Way, palm: Way, curl: number) => {
  b.hands[side].to(new THREE.Vector3(...wrist), new THREE.Vector3(...along), new THREE.Vector3(...palm));
  b.hands[side].curl(curl);
};

export const handsOn = (left: Way, right: Way, along: Way, palm: Way = [0, -1, 0], curl = 0.25) => (b: Puppet) => {
  place(b, "Left", left, along, palm, curl);
  place(b, "Right", right, along, palm, curl);
};

const grips = (left: Way, right: Way, along: Way) => (b: Puppet) => {
  const across = new THREE.Vector3(...right).sub(new THREE.Vector3(...left)).normalize();
  place(b, "Left", left, along, across.toArray(), 0.35);
  place(b, "Right", right, along, across.negate().toArray(), 0.35);
};

const lifts = (role: RoleName, x: number, z: number): Extra => ({
  ...sits(role, x, z - 0.86, 0, 1.01, "drive"),
  pose(b) {
    place(b, "Left", [x + 0.225, 1.24, z - 0.5], [-0.1, 0.45, 0.9], [-1, 0, 0], 0.9);
    place(b, "Right", [x - 0.15, 1.25, z - 0.66], [0, -0.3, 0.95], [0, -1, -0.3], 0.7);
  },
  async bring(person) {
    const legs = (["Left", "Right"] as const).map((side) => ({ foot: person.getObjectByName(`mixamorig${side}Foot`)!, knee: person.getObjectByName(`mixamorig${side}Leg`)!, reach: legReach(person, side) }));
    return (b) => {
      for (const { foot, knee, reach } of legs) {
        const turned = foot.getWorldQuaternion(new THREE.Quaternion());
        reach(foot.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(0, 0.11, 0)).addScaledVector(b.ahead, 0.06), knee.getWorldPosition(new THREE.Vector3()).addScaledVector(b.ahead, 0.5));
        foot.quaternion.copy(foot.parent!.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(turned));
        foot.updateMatrixWorld(true);
      }
    };
  },
});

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

export const tows = (x: Extra, spec: BagSpec): Extra => ({
  ...x,
  busy: "Right",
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

type Luggage = `#${string}` | number | undefined;
type InLine = readonly [x: number, role: RoleName, luggage?: Luggage, act?: Act];
export const queueing = (z: number, yaw: Yaw, people: readonly InLine[]): Extra[] =>
  people.map(([x, role, luggage, act], i) => {
    const wobble = Math.sin(x * 7.3 + z);
    const person = stands(role, x, z + wobble * 0.12, yaw + wobble * 0.22, act ?? (["stand", "phone", "stand", "arms"] as const)[(i * 3 + Math.round(z)) % 4]!, typeof luggage === "string" ? { pack: luggage } : {});
    return typeof luggage === "number" ? tows(person, BAGS[luggage]!) : person;
  });

const handsUp = (b: Puppet) => {
  for (const [side, s] of [["Left", 1], ["Right", -1]] as const) b.hands[side].to(b.at(s * 0.2, 1.93, 0.08), new THREE.Vector3(0, 1, 0).addScaledVector(b.left, -s * 0.25), b.ahead.clone(), 1, b.at(s * 0.62, 1.55, 0.05));
};

type Mood = "ahead" | "phone" | "window" | "asleep" | "chat" | "screen";
const MOODS: readonly Mood[] = ["screen", "phone", "ahead", "window", "asleep", "chat", "phone", "screen", "ahead"];
let kept: Promise<{ belt: THREE.Group; handset: THREE.Group }> | undefined;
const lapThings = () =>
  (kept ??= Promise.all([
    built((k) => {
      for (const s of [-1, 1]) k.strap("fabric#98a0a6", [[s * 0.19, 0.5, 0], [s * 0.165, 0.6, 0.085], [s * 0.09, 0.645, 0.15], [s * 0.01, 0.65, 0.165]], 0.046, [0, 0.75, 0.65], 0.002);
      k.at(0, 0.652, 0.169, 0, () => k.box("steel#d5d8d9", 0.062, 0.05, 0.014, 0, -0.025, 0, { rx: -0.85, bevel: 0.004 }));
    }),
    newHandset(),
  ]).then(([belt, handset]) => ({ belt, handset })));

const seatBack = (row: number, y: number) => rowZ(row) - 0.045 + Math.tan(SEAT_ROW.tilt) * (y - 0.43);
const buckled = (x: Extra, mood: Mood, n: number, window: number, row: number): Extra => ({
  ...x,
  async bring(person, parent) {
    const { belt, handset } = await lapThings();
    const lap = belt.clone();
    const held = mood === "phone" ? handset.clone() : null;
    parent.add(lap);
    if (held) parent.add(held);
    const sway = (t: number, rate: number) => Math.sin(t * rate + n * 2.1);
    return (b, t) => {
      b.leanTo({ ahead: -0.2, phone: -0.15, window: -0.19, asleep: -0.21, chat: -0.13, screen: -0.2 }[mood] + 0.01 * sway(t, 1.3));
      const hips = b.hips();
      person.position.z += seatBack(row, hips.y) - 0.125 - hips.z;
      person.updateMatrixWorld(true);
      lap.position.copy(person.position);
      lap.rotation.y = person.rotation.y;
      const [yaw, pitch, roll] = {
        ahead: [0.1 * sway(t, 0.31), -0.08, 0],
        phone: [-0.06, 0.28 + 0.03 * sway(t, 0.4), 0],
        window: [(window || 0.4) * 0.95, 0, 0],
        asleep: [(window || 0.5) * 0.25, -0.06, (window || (n % 2 ? 1 : -1)) * -0.26],
        chat: [(n % 2 ? 0.6 : -0.6) + 0.08 * sway(t, 0.5), -0.06, 0],
        screen: [0, 0.03 + 0.02 * sway(t, 0.37), 0],
      }[mood] as [number, number, number];
      b.headTo(yaw, pitch, roll, 0.9);
      if (mood === "asleep") setFace(person, { eyeBlinkLeft: 1, eyeBlinkRight: 1 });
      const elbow = (s: number) => b.at(s * 0.34, 0.66, -0.12);
      const rests = (side: HandSide, s: number, over: number) => {
        b.hands[side].to(b.at(s * over, 0.665, 0.27), b.ahead.clone().addScaledVector(b.left, -s * 0.35).setY(-0.12), new THREE.Vector3(0, -1, 0), 1, elbow(s));
        b.hands[side].curl(0.4);
      };
      const apart = 0.07 + 0.05 * ((n * 7) % 3);
      if (mood !== "chat") rests("Left", 1, apart);
      if (!held) {
        if (mood !== "chat") rests("Right", -1, apart);
        return;
      }
      b.hands.Right.to(b.at(-0.07, 0.82, 0.27), b.ahead.clone().setY(1.1).addScaledVector(b.left, 0.2), b.ahead.clone().negate().setY(0.7), 1, elbow(-1));
      b.hands.Right.curl([0.5, 0.55, 0.6, 0.6, 0.55]);
      const { at, along, palm } = b.hands.Right.basis();
      held.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3().crossVectors(along, palm), along, palm));
      held.position.copy(at).addScaledVector(along, 0.115).addScaledVector(palm, 0.03);
    };
  },
});

const seated = (list: readonly RoleName[]): Extra[] =>
  Array.from({ length: CABIN.rows * 6 }, (_, i) => [1 + Math.floor(i / 6), i % 6] as const)
    .filter(([row, seat]) => !(row === HERO_SEAT.row + 1 && seat === HERO_SEAT.seat) && (row * 7 + seat * 5 + (row % 3) * seat) % 9 > 1)
    .map(([row, seat], n): Extra => {
      const x = (seat < 3 ? -1.015 : 1.015) + ((seat % 3) - 1) * 0.48;
      const window = seat === 0 ? 1 : seat === 5 ? -1 : 0;
      const picked = MOODS[(row * 5 + seat * 4) % MOODS.length]!;
      const mood = picked === "window" && !window ? "ahead" : picked;
      return buckled({ ...sits(list[(n * 11 + Math.floor(n / list.length)) % list.length]!, x, rowZ(row) + 0.02, AWAY, 0.45, mood === "chat" ? "chat" : "sit"), size: 512, seed: n * 3 + 1 }, mood, n, window, row);
    });

export const LANE = SECURITY.lanes[1];
export const [ENTRY, LEAVE] = [SECURITY.xrayZ + XRAY.length / 2 + 0.28, SECURITY.xrayZ - XRAY.length / 2 - 0.28];
const atTheTray = (role: RoleName, lane: number, z: number, pack?: string): Extra =>
  stands(role, SECURITY.lanes[lane]! - 0.6, z, LEFT, "stand", { pack, pose: handsOn([SECURITY.lanes[lane]! - 0.27, LANE_TOP + 0.13, z - 0.14], [SECURITY.lanes[lane]! - 0.27, LANE_TOP + 0.13, z + 0.16], [1, -0.4, 0]) });
const TRAVELLERS = (Object.keys(ROLES) as RoleName[]).filter((role) => role.startsWith("passenger"));
const DESK_X = (i: number) => CHECKIN.width / 2 + (i - (CHECKIN.desks - 1) / 2) * DESK.pitch;
export const TASK = 0.53;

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
    ...([[12.75, 20.1, "passenger20"], [12.75, 30.4, "passenger22"], [12.75, 47.6, "passenger24", "chat"], [12.75, 48.2, "passenger25"]] as const).map(([x, z, role, act]) => sits(role, x, z, RIGHT, 0.44, act)),
    ...([[13.5, 31, "passenger21"], [1.15, 36.1, "passenger26"], [1.15, 46, "passenger27"], [1.15, 46.6, "passenger28", "chat"]] as const).map(([x, z, role, act]) => sits(role, x, z, LEFT, 0.44, act)),
    walks("passenger13", [11.85, 6], [11.85, 50], { delay: 10 }),
    walks("child1", [11.35, 6.1], [11.35, 50.1], { delay: 10 }),
    tows(walks("passenger15", [10.2, 50], [10.2, 6], { delay: 30 }), BAGS[5]!),
    walks("passenger16", [3.9, 6], [3.9, 60], { delay: 16 }),
    tows(walks("passenger17", [4.4, 60], [4.4, 6], { delay: 34 }), BAGS[8]!),
    carried("passenger18", "walk", 12, { side: 0.2 }),
    carried("passenger19", "back", 30, { side: 0.2 }),
    carried("passenger30", "back", 85, { act: "walk", side: -0.2 }),
    stands("passenger23", 14.3, 43.2, AWAY),
    stands("passenger29", 15.1, 43, AWAY + 0.15, "arms"),
    stands("passenger3", 2.75, 10.35, RIGHT),
    stands("passenger8", 3.7, 10.6, RIGHT, "phone"),
  ],
  security: [
    sits("screener", LANE + 1.68, SECURITY.xrayZ - 0.05, RIGHT, TASK),
    stands("officer", LANE - 1.95, SECURITY.xrayZ - 2.1, 0),
    stands("passenger8", LANE - 0.62, SECURITY.xrayZ + 6.75, LEFT, "stand", { pose: handsOn([LANE - 0.3, 0.84, 21.12], [LANE - 0.3, 0.84, 21.42], [1, -0.4, 0]) }),
    atTheTray("passenger14", 1, ENTRY + 2.2),
    atTheTray("passenger19", 1, LEAVE - 2.1),
    stands("passenger2", LANE - 0.8, SECURITY.xrayZ - 5.4, LEFT, "stand"),
    stands("passenger1", LANE - 1.7, SECURITY.xrayZ + 2.45, AWAY),
    { ...stands("passenger16", 0, 0, LEFT, "stand", { pose: handsUp }), at: [LANE - 1.95, 0.05, SECURITY.xrayZ - 0.1] },
    stands("officerThree", LANE + 0.95, ENTRY + 3, RIGHT, "talk"),
    stands("screenerThree", LANE + 1.86, LEAVE - 2.42, RIGHT, "stand", { pose: handsOn([LANE + 1.3, 1.0, LEAVE - 2.56], [LANE + 1.3, 1.0, LEAVE - 2.28], [-1, -0.35, 0]) }),
    sits("officerTwo", SECURITY.lanes[2] + 1.68, SECURITY.xrayZ - 0.05, RIGHT, TASK),
    stands("officerFive", SECURITY.lanes[2] - 2.5, LEAVE + 0.1, 0.35),
    walks("passenger5", [SECURITY.lanes[2] - 1.62, 20.4], [SECURITY.lanes[2] - 1.62, 9.6], { speed: 0.9 }),
    atTheTray("passenger20", 2, ENTRY + 1.45),
    atTheTray("passenger26", 2, ENTRY + 2.95, "#2b3f38"),
    atTheTray("passenger27", 2, LEAVE - 1.35),
    sits("screenerTwo", SECURITY.lanes[3] + 1.68, SECURITY.xrayZ - 0.05, RIGHT, TASK),
    atTheTray("passenger21", 3, ENTRY + 2.2),
    atTheTray("passenger28", 3, LEAVE - 0.55),
    stands("officerFour", SECURITY.lanes[3] - 1.95, SECURITY.xrayZ - 2.1, 0),
    ...queueing(24, LEFT, [[18.3, "passenger22", 8], [17.2, "passenger15", "#1d2836"], [15.9, "passenger29", 10], [14.6, "passenger23"], [13.7, "passenger7", "#23262b"], [12.4, "child1"], [11.8, "passenger9", 3], [10.5, "passenger12", 8, "talk"], [9.5, "passenger3", "#4a2430"], [8.4, "passenger10", 10], [7.2, "passenger17", "#2f3a2c"], [6, "passenger18", 3]]),
    ...queueing(25.6, RIGHT, [[5.1, "passenger6", 0], [6.4, "passenger24", "#7a3b34"], [7.6, "passenger13", "#26303f"], [8.7, "passenger4", 8], [10, "passenger25", 10], [11.3, "passenger30", 3]]),
  ],
  baggage: [
    stands("handler", 6.9, 6.5, 0, "stand", { size: 2048, pose: handsOn([7.22, 0.93, 7.1], [6.58, 0.93, 7.1], [-0.05, -0.4, 1], [0, -1, 0.2], 0.5) }),
    stands("sorter", 9.2, 8.65, 0),
    stands("loader", 28.1, 4.45, 0, "lift"),
    stands("loaderTwo", 32.4, 4.45, AWAY, "lift"),
    stands("sorterTwo", 18.6, 8.68, 0, "stand", { pose: grips([18.86, 1.1, 9.26], [18.34, 1.1, 9.26], [0, -0.1, 1]) }),
    walks("driver", [25.5, 12.55], [43, 12.55]),
    stands("agent", 5.3, 27.25, AWAY, "arms"),
    sits("officer", 1.3, 30.42, 0.05, TASK),
  ],
  checkin: [
    sits("checkinAgent", DESK_X(7) + DESK.counterX, CHECKIN.deskZ - 1.35, 0, TASK, "chat"),
    sits("gateAgent", DESK_X(5) + DESK.counterX, CHECKIN.deskZ - 1.35, 0, TASK),
    stands("passenger13", DESK_X(7) + DESK.counterX, CHECKIN.deskZ + 0.5, AWAY, "stand", { pose: handsOn([DESK_X(7) + DESK.counterX - 0.13, DESK.top + 0.02, CHECKIN.deskZ - 0.06], [DESK_X(7) + DESK.counterX + 0.2, DESK.top + 0.02, CHECKIN.deskZ - 0.02], [0.05, -0.1, -1]) }),
    stands("passenger6", DESK_X(5) + DESK.counterX, CHECKIN.deskZ + 0.75, AWAY),
    sits("checkinAgentTwo", DESK_X(9) + DESK.counterX, CHECKIN.deskZ - 1.35, 0, TASK),
    stands("passenger27", DESK_X(9) + DESK.counterX - 0.05, CHECKIN.deskZ + 0.62, AWAY + 0.1),
    sits("checkinAgentThree", DESK_X(11) + DESK.counterX, CHECKIN.deskZ - 1.35, 0, TASK, "chat"),
    stands("passenger20", DESK_X(11) + DESK.counterX + 0.08, CHECKIN.deskZ + 0.58, AWAY - 0.12, "stand", { pose: handsOn([DESK_X(11) + DESK.counterX - 0.05, DESK.top + 0.02, CHECKIN.deskZ - 0.04], [DESK_X(11) + DESK.counterX + 0.25, DESK.top + 0.02, CHECKIN.deskZ - 0.02], [0.05, -0.1, -1]) }),
    ...queueing(9.65, RIGHT, [[9.7, "passenger15", 8], [11.1, "passenger24"], [11.8, "child1"], [13.2, "passenger29", 3], [14.7, "passenger22", "#26303f"], [16.2, "passenger17", 10], [17.6, "passenger21", 0]]),
    ...queueing(11.15, LEFT, [[17.9, "passenger26", 10], [16.3, "passenger19", "#4a2430"], [14.7, "passenger30", 8], [13.1, "passenger25", 3]]),
    ...queueing(8.15, LEFT, [[38.4, "passenger28", 10], [36.8, "passenger14", 8], [35.2, "passenger16", "#2f3a2c"], [33.9, "passenger18", 3], [32.4, "passenger23", 0]]),
    stands("passenger10", 24.6, 7.2, AWAY),
    stands("child2", 25.3, 7.35, AWAY + 0.4),
    stands("passenger4", 23.1, 8.4, LEFT, "phone"),
    ...([[17.9, 8.15, LEFT, "passenger1"], [16.95, 8.1, LEFT + 0.1, "passenger8"], [14.6, 8.2, LEFT, "passenger7"], [13, 8.1, LEFT - 0.2, "passenger12"], [11.4, 8.2, LEFT, "passenger9"]] as const).map(([x, z, yaw, role], i) => stands(role, x, z, yaw, i === 2 ? "arms" : "stand")),
    tows(walks("passenger11", [38, 18.6], [10, 18.2]), BAGS[8]!),
    walks("passenger2", [8, 13.6], [34, 13.4], { act: "stroll", delay: 6 }),
    stands("passenger3", 6.95, 17.35, AWAY, "reach"),
    tows(walks("captain", [40, 21.4], [12, 21.2], { delay: 9 }), CREW_CASE),
    tows(walks("stewardess", [40.9, 22], [12.9, 21.8], { delay: 9 }), CREW_CASE),
  ],
  lounge: [
    stands("gateAgent", 24.35, -7.95, 0, "talk"),
    stands("stewardess", 25.5, -7.95, 0),
    ...([[1, 1, "passenger1"], [1, 2, "passenger18", "chat"], [2, 3, "passenger16"], [3, 0, "passenger24"], [4, 3, "passenger20"], [5, 1, "passenger5"], [7, 3, "passenger21", "chat"], [7, 4, "passenger2"], [8, 1, "passenger28"], [9, 2, "passenger17"], [11, 0, "passenger8"], [11, 1, "passenger26"], [12, 3, "passenger22"], [13, 2, "passenger12"], [13, 3, "child1"], [14, 1, "passenger3"], [15, 1, "passenger6"], [16, 2, "passenger10"], [17, 1, "passenger15", "chat"], [18, 0, "passenger14"], [19, 2, "passenger9"], [19, 3, "passenger7", "chat"], [21, 1, "passenger13"], [22, 2, "passenger29"]] as const).map(([row, seat, role, act]) => waits(role, row, seat, act)),
    stands("passenger4", 8.4, -11.2, AWAY, "phone"),
    tows(walks("passenger11", [-4, -0.6], [22, -0.9]), BAGS[10]!),
    tows(walks("copilot", [30, 0.4], [4, 0.2], { delay: 5 }), CREW_CASE),
  ],
  reclaim: [
    ...([[14.6, 10.7, "passenger3", "arms"], [16.2, 10.66, "passenger8", "stand"], [16.85, 10.78, "child1", "stand"], [18.4, 10.72, "passenger15", "phone"], [11.7, 10.68, "passenger10", "stand"], [20.5, 10.45, "passenger9", "stand"], [9.7, 10.55, "passenger2", "arms"], [13.1, 11.5, "passenger22", "talk"], [12.3, 11.65, "passenger26", "stand"], [17.4, 11.7, "passenger29", "stand"]] as const).map(([x, z, role, act], i) =>
      stands(role, x, z, AWAY + Math.sin(i * 2.4) * 0.35, act)),
    ...([[15.2, 4.1, "passenger19"], [17.6, 4.05, "passenger27"], [11.9, 4.15, "passenger14"]] as const).map(([x, z, role]) => stands(role, x, z, 0.1)),
    walks("passenger5", [27, 12.2], [21.6, 27.2]),
    tows(walks("passenger12", [26.4, 9.4], [20.4, 27.2], { delay: 9 }), BAGS[2]!),
    stands("passenger1", 18.2, 21.75, AWAY, "phone"),
    stands("passenger23", 14.4, 21.8, AWAY),
    leads(walks("customs", [30, 12.6], [7, 12.9], { speed: 1.05 })),
    walks("cleaner", [31, 23.6], [24, 23.2], { speed: 0.8 }),
    tows(walks("passenger25", [28, 9], [21.4, 27.2], { delay: 14 }), BAGS[7]!),
    tows(walks("passenger30", [24.8, 16.4], [16.2, 27.2], { delay: 3 }), BAGS[0]!),
    tows(walks("passenger16", [22.4, 21.8], [15.4, 27.2], { delay: 5 }), BAGS[5]!),
    stands("passenger24", 25.6, 19.9, 0.4),
    stands("child2", 26.2, 20.25, -0.9),
    stands("passenger20", 23.7, 21.9, 2.6, "phone"),
  ],
  cabin: [
    ...seated(TRAVELLERS),
    buckled({ ...sits("hijacker", HERO_SEAT.x + (HERO_SEAT.seat - 1) * 0.48, rowZ(HERO_SEAT.row + 1) + 0.02, AWAY, 0.45), size: 2048 }, "ahead", 5, 0, HERO_SEAT.row + 1),
    walks("stewardess", [0, 9], [0, 20], { act: "stroll", speed: 0.8 }),
  ],
  cockpit: [
    {
      ...sits("captainFlying", -DECK.seatX, DECK.hip[1], AWAY, 0.42, "drive"),
      size: 2048,
      pose: (b) => {
        place(b, "Left", [-DECK.yoke[0] - DECK.horn - 0.035, DECK.yoke[1], DECK.yoke[2] + 0.085], [0.15, 0.1, -1], [1, 0, 0.1], 1.25);
        place(b, "Right", [-0.045, DECK.thrust[0] + 0.05, DECK.thrust[1] + 0.085], [0.05, -0.2, -1], [0, -1, 0], 0.9);
      },
    },
    {
      ...sits("copilotFlying", DECK.seatX, DECK.hip[1], AWAY, 0.42, "drive"),
      size: 2048,
      pose: handsOn([DECK.seatX - 0.13, 0.63, 2.5], [DECK.seatX + 0.13, 0.63, 2.5], [0, -0.15, -1]),
    },
  ],
  cargo: [
    { ...sits("clerk", 2.1, OFFICE.counter - 1.55, 0.15, TASK, "chat"), size: 2048 },
    stands("collector", 2.3, OFFICE.counter + 0.72, AWAY, "stand", { size: 2048, pose: handsOn([2.05, 1.07, 25.5], [2.55, 1.07, 25.5], [0, -0.15, -1]) }),
    lifts("loader", 19.1, 23.6),
    walks("driver", [30, 17], [10, 17.4]),
  ],
  control: [
    ...([[0, "controller"], [1, "agentThree"], [2, "agentTwo"]] as const).map(([i, role]) => sits(role, [-3.2, 0, 3.2][i]!, 4.3, AWAY, TASK)),
    stands("agent", 1.2, 7.9, AWAY, "arms", { size: 2048 }),
  ],
  office: [
    stands("agent", 1.35, 2.2, RIGHT, "arms", { size: 2048 }),
    stands("agentTwo", 1.5, 3.2, RIGHT + 0.3, "talk", { size: 2048 }),
  ],
  den: [{ ...sits("handlerOff", DEN.bench + 0.74, 1.95, RIGHT, TASK), size: 2048 }],
  apron: [
    stands("loader", -3.08, -33.1, RIGHT, "stand", { pose: handsOn([-3.65, 1.08, -32.95], [-3.65, 1.08, -33.25], [-1, -0.2, 0]) }),
    stands("mechanic", 3.6, -44.6, 2.4, "arms"),
    stands("sorter", -2.15, -32.67, LEFT, "stand", { pose: grips([-1.52, 0.9, -32.88], [-1.52, 0.9, -32.46], [1, -0.15, 0]) }),
    stands("captain", 11.4, -23.4, AWAY),
    stands("sorterTwo", -2.15, -52.09, LEFT, "stand", { pose: grips([-1.52, 0.91, -52.3], [-1.52, 0.91, -51.88], [1, -0.15, 0]) }),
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
    ...queueing(13, LEFT, [[14.6, "passenger3", "#2b3f38"], [13.5, "passenger8", 3], [12.1, "passenger15", "#1d2836"], [11, "passenger21", 10], [9.6, "passenger12", 8], [8.4, "passenger26", "#4a2430"], [7.3, "passenger22"], [6.2, "passenger29", 3], [4.9, "passenger19", "#26303f"], [3.6, "passenger17", 10]]),
    ...queueing(14.6, RIGHT, [[2.5, "passenger24", 8], [3.8, "passenger1", "#23262b"], [5, "passenger9", 3], [6.3, "passenger28"], [7.4, "passenger25", 10]]),
    ...queueing(13, LEFT, [[23.4, "passenger23", 8], [22, "passenger16", "#2f3a2c"], [20.7, "passenger30", 3]]),
  ],
  arrivals: [
    stands("customs", ARRIVE.red - 2.1, 7.4, LEFT),
    tows(walks("passenger5", [ARRIVE.green, 1], [ARRIVE.green, 19], { act: "stroll" }), BAGS[3]!),
    tows(walks("captain", [ARRIVE.green + 1, 0], [ARRIVE.green + 1, 20], { delay: 7 }), CREW_CASE),
    stands("passenger8", 16.4, 19.4, AWAY),
    stands("child1", 17, 19.3, AWAY),
    stands("passenger11", 21.6, 19.6, AWAY, "phone"),
    stands("steward", 14.8, 22.05, 0, "talk"),
    stands("passenger30", 20.35, 20.1, AWAY + 0.05, "stand", { pose: grips([20.16, 1.16, 19.78], [20.54, 1.16, 19.76], [0, 0.6, -0.8]) }),
    stands("passenger26", 23.2, 19.2, AWAY + 0.5),
    stands("passenger19", 23.8, 19.5, AWAY + 0.35, "arms"),
    stands("passenger29", 15.3, 19.9, AWAY - 0.35, "arms"),
    stands("passenger21", 17.9, 20.3, AWAY - 0.1),
    stands("passenger2", 11.2, 19.6, AWAY + 0.3, "phone"),
    ...([[12.3, 26.62, 0, "passenger22"], [13.5, 28.08, AWAY, "passenger17"], [17.7, 26.62, 0, "passenger12"], [18.3, 26.62, 0, "passenger7"], [16.5, 28.08, AWAY, "passenger24"]] as const).map(([x, z, yaw, role], i) => sits(role, x, z, yaw, 0.44, i === 3 ? "chat" : "sit")),
    tows(walks("passenger25", [ARRIVE.green - 0.6, 12.6], [15.2, 33], { delay: 11 }), BAGS[8]!),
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
    stands("handler", 28, 28.45, 0, "stand", { indoors: true }),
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
    stands("mechanic", 6.8, 24.6, LEFT, "arms", { at: [6.8, 1.05, 24.6] }),
    stands("driver", -21.9, 30.6, LEFT, "stand"),
    walks("loader", [-15, 46], [-15, 8]),
  ],
  staffroom: [
    { ...sits("handler", STAFF.table[0] - 0.7, STAFF.table[1] + 1, AWAY, 0.46, "chat"), size: 2048, indoors: true },
    { ...sits("sorter", STAFF.table[0] + 0.55, STAFF.table[1] - 0.58, 0.15, 0.46), indoors: true },
    stands("loader", 1.05, 2.7, RIGHT, "stand", { indoors: true }),
  ],
  restroom: [walks("cleaner", [1, 7], [4.6, 3.9], { speed: 0.9 })],
  runway: [stands("mechanic", 60, -52.5, RIGHT, "arms", { at: [60, -0.05, -52.5] })],
  tower: [
    ...(["towerController", "towerControllerTwo"] as const).map((role, i): Extra => {
      const a = -Math.PI / 2 - CAB.seats[i]!;
      return sits(role, Math.sin(a) * 3.1, Math.cos(a) * 3.1, a, TASK, i ? "sit" : "chat");
    }),
    stands("towerSupervisor", 0.7, -0.9, RIGHT, "arms"),
  ],
  hilltop: [stands("agentThree", 5.4, 4.6, AWAY + 0.7, "phone", { at: [5.4, 0.07, 4.6] })],
  house: [walks("handlerOff", [0.9, -10.6], [0.9, -4.9], { speed: 0.9 })],
};
