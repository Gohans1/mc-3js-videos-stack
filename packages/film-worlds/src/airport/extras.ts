import { legReach } from "real-actor/ik";
import * as THREE from "three";

import type { Puppet } from "../office-tower/body";
import type { Daylight } from "./area";
import type { AreaName } from "./areas";
import { STAND } from "./areas/apron";
import { aboard737, aboardBunk, aboardBusiness, aboardDomestic, aboardFirst, aboardLonghaul, aboardPremium } from "./aboard";
import { ROWS } from "./areas/lounge";
import { CHECKIN, OVERSIZE } from "./areas/checkin";
import { PIER } from "./areas/concourse";
import { DEN } from "./areas/den";
import { SECURITY } from "./areas/security";
import { type Act, built, type Extra, newHandset, type RoleName, ROLES } from "./people";
import { AWAY, beside, CLIP_SEAT, gathers, grips, handsOn, LEFT, onLevel, PACE, place, queueing, RIGHT, sits, stands, texts, tows, walks } from "./casting";
import { boothX, gateX, PASSPORT } from "./areas/passport";
import { ARRIVE } from "./areas/arrivals";
import { BRIEFING_SEATS } from "./areas/briefing";
import { CONTROL } from "./areas/control";
import { FIRE, pegX } from "./areas/firestation";
import { FREIGHTER } from "./areas/freighter";
import { consoleX, RADAR } from "./areas/radar";
import { BAR, LOOP_CHAIRS, RECEPTION, SOFAS, STOOLS, TABLES, TUB_CHAIRS } from "./areas/vip";
import { RESTROOM } from "./areas/restroom";
import { BRIDGE } from "./areas/bridge";
import { INTERVIEW } from "./areas/interview";
import { CAB } from "./areas/tower";
import { BOOTH } from "./things/border";
import { SIM } from "./things/simulator";
import { STAFF } from "./areas/staffroom";
import { OFFICE } from "./things/cargo-office";
import { workingDog } from "./things/dog";
import { bag, BAGS, type BagSpec } from "./things/luggage";
import { DECK } from "./things/flightdeck";
import { DESK } from "./things/terminal";
import { LANE_TOP, XRAY } from "./things/security";
import { escalatorTrack, STEP } from "./things/walkways";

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

const handsUp = (b: Puppet) => {
  for (const [side, s] of [["Left", 1], ["Right", -1]] as const) b.hands[side].to(b.at(s * 0.2, 1.93, 0.08), new THREE.Vector3(0, 1, 0).addScaledVector(b.left, -s * 0.25), b.ahead.clone(), 1, b.at(s * 0.62, 1.55, 0.05));
};

export const LANE = SECURITY.lanes[1];
export const [ENTRY, LEAVE] = [SECURITY.xrayZ + XRAY.length / 2 + 0.28, SECURITY.xrayZ - XRAY.length / 2 - 0.28];
const atTheTray = (role: RoleName, lane: number, z: number, pack?: string): Extra =>
  stands(role, SECURITY.lanes[lane]! - 0.6, z, LEFT, "stand", { pack, pose: handsOn([SECURITY.lanes[lane]! - 0.27, LANE_TOP + 0.13, z - 0.14], [SECURITY.lanes[lane]! - 0.27, LANE_TOP + 0.13, z + 0.16], [1, -0.4, 0]) });
const TRAVELLERS = (Object.keys(ROLES) as RoleName[]).filter((role) => role.startsWith("passenger"));
const DESK_X = (i: number) => CHECKIN.width / 2 + (i - (CHECKIN.desks - 1) / 2) * DESK.pitch;
export const TASK = 0.53;

type Crowd = readonly Extra[] | ((hour: Daylight) => readonly Extra[]);

/** Who belongs in an area; aboard an airliner that depends on the hour. */
export const peopleOf = (area: AreaName, hour: Daylight = "day"): readonly Extra[] | undefined => {
  const crowd: Crowd | undefined = CROWDS[area];
  return typeof crowd === "function" ? crowd(hour) : crowd;
};

const inSeat = (role: RoleName, [x, z, yaw]: readonly [number, number, number], seat: number, act: Act = "sit", side = 0): Extra => sits(role, x + side * Math.cos(yaw), z - side * Math.sin(yaw), yaw, seat, act);

const CROWDS: Partial<Record<AreaName, Crowd>> = {
  radar: [
    ...(["towerController", "controller", "towerControllerTwo", "passenger38"] as const).map((role, i) => sits(role, consoleX(i) + [0.08, -0.1, 0.05, 0.12][i]! - 0.12, RADAR.chair - 0.04, AWAY, TASK, i === 1 ? "chat" : "drive")),
    sits("towerSupervisor", 0.05, 5.36, AWAY, TASK + RADAR.step, "sit"),
    stands("towerPlanner", consoleX(3) + 0.95, 2.15, AWAY - 0.5, "talk"),
    stands("towerControllerThree", 4.2, 7.3, 0.2, "arms"),
  ],
  briefing: [
    ...([["captain", 0, "chat"], ["copilot", 1, "sit"], ["steward", 2, "sit"], ["stewardess", 4, "sit"], ["checkinAgentFour", 5, "chat"], ["passenger39", 6, "sit"]] as const).map(([role, n, act]) => inSeat(role, BRIEFING_SEATS[n]!, TASK, act)),
    stands("hireAgentTwo", 3.4, -0.4, RIGHT, "arms"),
    walks("gateAgent", [-5.4, 4.3], [5.4, 4.3], { delay: 4 }),
  ],
  firestation: [
    stands("firefighter", pegX(2), FIRE.depth - 0.95, AWAY),
    stands("firefighterTwo", -3.7, 13.2, LEFT + 0.4, "talk"),
    stands("medic", 4.6, 9.2, RIGHT, "arms"),
    walks("medicTwo", [9.6, 4], [9.7, 13], { delay: 3 }),
    sits("towerSupervisor", (FIRE.watch.x0 + FIRE.watch.x1) / 2, FIRE.watch.z0 + 1.42, AWAY, TASK + FIRE.watch.floor),
  ],
  vip: [
    stands("checkinAgentFour", RECEPTION.x - 0.45, RECEPTION.z + 0.55, LEFT),
    stands("checkinAgentThree", RECEPTION.x - 0.45, RECEPTION.z - 0.6, LEFT, "talk"),
    tows(stands("passenger38", RECEPTION.x + 1.15, RECEPTION.z - 0.6, RIGHT), CREW_CASE),
    stands("barista", BAR.x + 0.5, BAR.z + 0.75, AWAY),
    stands("steward", BAR.x - 1.6, BAR.z + 0.85, 0.2),
    ...([["passenger30", LOOP_CHAIRS[0]!, "chat"], ["passenger25", LOOP_CHAIRS[1]!, "sit"], ["passenger16", LOOP_CHAIRS[6]!, "sit"], ["passenger39", LOOP_CHAIRS[9]!, "sit"], ["passenger20", TUB_CHAIRS[0]!, "chat"], ["passenger27", TUB_CHAIRS[1]!, "sit"], ["passenger28", TUB_CHAIRS[3]!, "sit"], ["passenger1", TUB_CHAIRS[4]!, "chat"], ["passenger22", TUB_CHAIRS[5]!, "sit"]] as const).map(([role, seat, act]) => inSeat(role, seat, 0.44, act)),
    inSeat("passenger12", SOFAS[0]!, 0.44, "chat", -0.6),
    inSeat("passenger26", SOFAS[0]!, 0.44, "sit", 0.05),
    inSeat("passenger24", SOFAS[2]!, 0.44, "sit", 0.6),
    ...([["passenger4", 0, -1, "chat"], ["passenger42", 0, 1, "sit"], ["passenger17", 2, 1, "sit"], ["passenger13", 4, -1, "sit"], ["passenger47", 4, 1, "chat"]] as const).map(([role, n, side, act]) => sits(role, TABLES[n]![0] + side * 0.7, TABLES[n]![1], side < 0 ? LEFT : RIGHT, 0.475, act)),
    ...([["passenger34", 0, "sit"], ["passenger50", 1, "chat"], ["passenger46", 4, "sit"]] as const).map(([role, n, act]) => inSeat(role, STOOLS[n]!, 0.785, act)),
    sits("passenger33", 11.75, -9.4, LEFT, 0.475, "drive"),
    stands("passenger31", -3.2, 1.95, 0),
    stands("shopkeeper", -6.6, 1.9, 0.3),
    beside(stands("passenger5", 3.9, -11.1, AWAY, "phone"), BAGS[0]!),
    walks("passenger44", [10.9, -10.6], [10.9, -1.6], { delay: 6 }),
  ],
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
    ...gathers(9, 33, ["passenger31", "passenger41", "passenger34"], 1),
    beside(texts(stands("passenger42", 14.6, 25.8, LEFT + 0.3)), BAGS[6]!),
    beside(stands("passenger33", 14.5, 53.4, RIGHT, "phone"), BAGS[1]!),
    tows(walks("passenger35", [9.4, 72], [9.2, 8], { delay: 5, speed: 1.3 }), BAGS[2]!),
    tows(walks("passenger46", [9.8, 8], [9.6, 72], { delay: 14, speed: 1.2 }), BAGS[7]!),
    walks("passenger37", [11.4, 72], [11.6, 8], { delay: 40, speed: 1.1 }),
    tows(walks("passenger47", [3.3, 72], [3.2, 6], { delay: 28, speed: 1.35 }), BAGS[4]!),
    walks("passenger36", [2.9, 8], [3, 72], { delay: 2, speed: 1.1 }),
    tows(walks("passenger48", [5, 8], [5.1, 72], { delay: 46, speed: 1.25 }), BAGS[0]!),
    walks("passenger44", [9.75, 20], [9.75, 66], { delay: 25 }),
    carried("passenger39", "walk", 28, { side: -0.2 }),
    carried("passenger45", "walk", 55, { side: 0.2 }),
    carried("passenger38", "back", 12, { side: -0.2, act: "walk" }),
    carried("passenger43", "down", 23, { side: -0.12 }),
    carried("passenger50", "up", 16, { side: 0.12 }),
    ...[
      tows(walks("passenger14", [11.2, 83], [11.6, 63], { delay: 3, speed: 1.2 }), BAGS[9]!),
      walks("passenger32", [13, 64], [12.6, 83], { delay: 7, speed: 1.1 }),
      tows(walks("passenger49", [9, 63.5], [9.3, 83], { delay: 15, speed: 1.25 }), BAGS[11]!),
      tows(walks("steward", [8, 82], [7.8, 63], { delay: 1 }), CREW_CASE),
      beside(texts(stands("passenger40", 6.7, 71.4, LEFT)), BAGS[5]!),
      ...gathers(15.8, 69.5, ["passenger2", "passenger6"], 2),
      stands("officerTwo", 17.4, 76.6, RIGHT, "arms"),
    ].map((x) => onLevel(-PIER.floor, x)),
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
    walks("firefighterTwo", [1.6, 12], [23, 11.6], { delay: 9 }),
    stands("mechanic", 24.4, 5.6, LEFT + 0.5, "arms"),
    stands("cleaner", 37.6, 7.9, LEFT, "talk"),
    stands("collector", 43.2, 5.9, 0.4),
    stands("agent", 5.3, 27.25, AWAY, "arms"),
    sits("officer", 1.3, 30.42, 0.05, TASK),
  ],
  checkin: [
    sits("checkinAgent", DESK_X(7) + DESK.counterX, CHECKIN.deskZ - 1.35, 0, TASK, "chat"),
    sits("gateAgent", DESK_X(5) + DESK.counterX, CHECKIN.deskZ - 1.35, 0, TASK),
    stands("passenger13", DESK_X(7) + DESK.counterX, CHECKIN.deskZ + 0.36, AWAY, "stand", { pose: handsOn([DESK_X(7) + DESK.counterX - 0.15, DESK.top + 0.03, CHECKIN.deskZ - 0.01], [DESK_X(7) + DESK.counterX + 0.17, DESK.top + 0.03, CHECKIN.deskZ - 0.03], [0.05, -0.1, -1]) }),
    stands("passenger6", DESK_X(5) + DESK.counterX, CHECKIN.deskZ + 0.75, AWAY),
    sits("checkinAgentTwo", DESK_X(9) + DESK.counterX, CHECKIN.deskZ - 1.35, 0, TASK),
    stands("passenger27", DESK_X(9) + DESK.counterX - 0.05, CHECKIN.deskZ + 0.62, AWAY + 0.1),
    sits("checkinAgentThree", DESK_X(11) + DESK.counterX, CHECKIN.deskZ - 1.35, 0, TASK, "chat"),
    stands("passenger20", DESK_X(11) + DESK.counterX + 0.08, CHECKIN.deskZ + 0.37, AWAY - 0.12, "stand", { pose: handsOn([DESK_X(11) + DESK.counterX - 0.15, DESK.top + 0.03, CHECKIN.deskZ - 0.01], [DESK_X(11) + DESK.counterX + 0.17, DESK.top + 0.03, CHECKIN.deskZ - 0.03], [0.05, -0.1, -1]) }),
    sits("checkinAgentFour", DESK_X(13) + DESK.counterX, CHECKIN.deskZ - 1.35, 0, TASK, "chat"),
    beside(stands("passenger31", DESK_X(13) + DESK.counterX, CHECKIN.deskZ + 0.62, AWAY + 0.08, "talk"), BAGS[5]!),
    sits("hireAgent", DESK_X(3) + DESK.counterX, CHECKIN.deskZ - 1.35, 0, TASK),
    beside(stands("passenger40", DESK_X(3) + DESK.counterX - 0.06, CHECKIN.deskZ + 0.64, AWAY - 0.1), BAGS[9]!, 1),
    sits("shopkeeper", DESK_X(0) + DESK.counterX, CHECKIN.deskZ - 1.35, 0, TASK, "chat"),
    beside(stands("passenger38", DESK_X(0) + DESK.counterX - 0.05, CHECKIN.deskZ + 0.64, AWAY + 0.08), BAGS[4]!),
    sits("hireAgentTwo", DESK_X(1) + DESK.counterX, CHECKIN.deskZ - 1.35, 0, TASK),
    tows(stands("passenger5", 6.1, 7.9, AWAY + 0.1), BAGS[7]!),
    stands("steward", 4.35, 11.7, 0.5),
    stands("loaderTwo", 1.15, OVERSIZE.z - 1.15, LEFT, "stand"),
    stands("passenger50", 2.75, OVERSIZE.z - 0.75, RIGHT + 0.1, "talk"),
    ...gathers(27.4, 14.9, ["passenger32", "passenger41", "passenger37", "passenger46"], 1),
    ...gathers(13.2, 15.6, ["passenger34", "passenger42"], 2),
    ...gathers(36.6, 15.8, ["passenger33", "passenger47"], 3),
    beside(texts(stands("passenger36", 20.8, 16.3, 0.5)), BAGS[1]!),
    beside(texts(stands("passenger45", 31.2, 12.9, AWAY - 0.4)), BAGS[6]!, 1),
    beside(stands("passenger23", 8.6, 13.2, RIGHT + 0.3, "phone"), BAGS[4]!),
    tows(walks("passenger44", [18, 22.4], [22.2, 9.4], { delay: 3 }), BAGS[2]!),
    tows(walks("passenger39", [33, 22.6], [29.6, 8.4], { delay: 7, speed: 1.25 }), BAGS[10]!),
    walks("passenger43", [42, 14.4], [6, 14.7], { delay: 12, speed: 1.1 }),
    walks("passenger35", [6, 20.1], [43, 19.7], { delay: 21, speed: 1.15 }),
    tows(walks("passenger48", [44, 16.9], [9, 17.1], { delay: 26, speed: 1.2 }), BAGS[7]!),
    beside(texts(stands("passenger49", 40.4, 9.6, LEFT + 0.4)), BAGS[0]!),
    walks("cleaner", [45, 12], [40, 18], { speed: 0.6, delay: 4 }),
    ...queueing(9.65, RIGHT, [[9.7, "passenger15", 8], [11.1, "passenger24"], [11.8, "child1"], [13.2, "passenger29", 3], [14.7, "passenger22", "#26303f"], [16.2, "passenger17", 10], [17.6, "passenger21", 0]]),
    ...queueing(11.15, LEFT, [[17.9, "passenger26", 10], [16.3, "passenger19", "#4a2430"], [14.7, "passenger30", 8], [13.1, "passenger25", 3]]),
    ...queueing(8.15, LEFT, [[38.4, "passenger28", 10], [36.8, "passenger14", 8], [35.2, "passenger16", "#2f3a2c"], [33.9, "passenger18", 3]]),
    stands("passenger10", 24.6, 7.2, AWAY),
    stands("child2", 25.3, 7.35, AWAY + 0.4),
    stands("passenger4", 23.1, 8.4, LEFT, "phone"),
    ...([[17.9, 8.15, LEFT, "passenger1"], [16.95, 8.1, LEFT + 0.1, "passenger8"], [14.6, 8.2, LEFT, "passenger7"], [13, 8.1, LEFT - 0.2, "passenger12"], [11.4, 8.2, LEFT, "passenger9"]] as const).map(([x, z, yaw, role], i) => stands(role, x, z, yaw, i === 2 ? "arms" : "stand")),
    tows(walks("passenger11", [38, 18.6], [10, 18.2]), BAGS[8]!),
    walks("passenger2", [8, 13.6], [34, 13.4], { act: "stroll", delay: 6 }),
    stands("passenger3", 6.95, 17.35, AWAY, "reach"),
    tows(walks("captain", [40, 21.4], [12, 21.2], { delay: 9 }), CREW_CASE),
    tows(walks("stewardess", [40.9, 20.7], [12.9, 20.5], { delay: 9 }), CREW_CASE),
  ],
  lounge: [
    stands("gateAgent", 24.35, -7.95, 0, "talk"),
    stands("stewardess", 25.5, -7.95, 0),
    ...([[1, 1, "passenger1"], [1, 2, "passenger18", "chat"], [2, 3, "passenger16"], [3, 0, "passenger24"], [4, 3, "passenger20"], [5, 1, "passenger5"], [7, 3, "passenger21", "chat"], [7, 4, "passenger2"], [8, 1, "passenger28"], [11, 0, "passenger8"], [12, 3, "passenger22"], [13, 2, "passenger12"], [13, 3, "child1"], [14, 1, "passenger3"], [15, 1, "passenger6"], [16, 2, "passenger10"], [17, 1, "passenger15", "chat"], [18, 0, "passenger14"], [19, 2, "passenger9"], [19, 3, "passenger7", "chat"], [21, 1, "passenger13"], [22, 2, "passenger29"]] as const).map(([row, seat, role, act]) => waits(role, row, seat, act)),
    ...([[-0.72, -7.45, "passenger19", "stand"], [-0.64, -6.55, "passenger25", "stand"], [-0.78, -5.6, "passenger17", "arms"], [-0.68, -4.7, "passenger26", "phone"], [-0.74, -3.7, "passenger47", "stand"], [0.7, -7.3, "passenger23", "stand"], [0.74, -6.2, "passenger39", "stand"]] as const).map(([x, z, role, act], i) => {
      const person = stands(role, 27 + x, z, AWAY + Math.sin(i * 2.1) * 0.16, act);
      return i % 3 === 0 ? tows(person, BAGS[(i * 3 + 1) % 14]!) : person;
    }),
    stands("barista", 0.9, 12.15, AWAY, "talk"),
    stands("baristaTwo", 4.2, 12.2, AWAY + 0.2),
    ...queueing(10.35, LEFT, [[1.1, "passenger31"], [-0.1, "passenger40", 3], [-1.2, "passenger37", undefined, "arms"]]),
    ...([[-2.18, 9.9, RIGHT, "passenger42", "chat"], [-3.42, 9.9, LEFT, "passenger34", "sit"], [7.02, 9.9, LEFT, "passenger47", "sit"], [8.62, 10.05, RIGHT, "passenger39", "sit"]] as const).slice(0, 2).map(([x, z, yaw, role, act]) => sits(role, x + 3, z, yaw, 0.44, act)),
    stands("shopkeeper", -11, 13.65, AWAY),
    stands("passenger41", -13.2, 10.7, 0.1),
    texts(stands("passenger33", -9, 10.6, 0.25)),
    stands("shopkeeperTwo", 17.5, 13.65, AWAY, "arms"),
    stands("passenger46", 15, 10.7, 0.15),
    stands("passenger36", 20.2, 10.8, -0.2),
    stands("shopkeeperThree", 33, 13.65, AWAY),
    stands("passenger44", 32.4, 12.2, 0.15),
    stands("passenger32", 35.6, 10.7, 0.1),
    ...gathers(12.3, 4.6, ["passenger35", "passenger45", "passenger43"], 2),
    beside(texts(stands("passenger38", 19.4, 1.3, 0.4)), BAGS[4]!),
    beside(stands("passenger50", 27.3, 1.2, AWAY - 0.3), BAGS[1]!),
    tows(walks("passenger48", [38, 5.6], [-14, 5.9], { delay: 11, speed: 1.2 }), BAGS[2]!),
    walks("passenger49", [-15, 6.9], [37, 6.6], { delay: 17, speed: 1.1 }),
    tows(walks("passenger30", [-12, 2.4], [36, 2.7], { delay: 24, speed: 1.3 }), BAGS[7]!),
    walks("passenger27", [36, 7.6], [-12, 7.7], { delay: 31 }),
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
  bunk: aboardBunk,
  business: aboardBusiness,
  domestic: aboardDomestic,
  first: aboardFirst,
  longhaul: aboardLonghaul,
  premium: aboardPremium,
  cabin: aboard737(TRAVELLERS),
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
    stands("sorter", 24.6, 21.6, LEFT + 0.6, "talk"),
    stands("loaderTwo", 25.6, 22.1, AWAY + 0.9, "arms"),
    stands("handler", 14.4, 27, 0.2),
    walks("sorterTwo", [28, 27.6], [9, 27.9], { delay: 8 }),
  ],
  control: [
    ...([[0, "controller", "drive"], [1, "agentThree", "chat"], [2, "agentTwo", "drive"], [4, "towerSupervisor", "sit"], [5, "passenger39", "drive"], [6, "policewoman", "sit"], [8, "passenger38", "chat"]] as const).map(([n, role, act]) =>
      sits(role, CONTROL.seats[n % 3]! + [0.1, -0.12, 0.05][n % 3]!, CONTROL.rows[Math.floor(n / 3)]! + 0.93 + (n % 4) * 0.05, AWAY, TASK + (n > 5 ? CONTROL.step : 0), act)),
    stands("agent", 1.9, 5.35, AWAY, "arms", { size: 2048 }),
    stands("police", -1.8, 7.95, AWAY + 0.5, "talk"),
    stands("passenger49", -2.35, 7.35, 0.9, "stand"),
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
    stands("hireAgent", ARRIVE.width - 1.55, 22.0, RIGHT, "talk"),
    beside(stands("passenger31", ARRIVE.width - 3.4, 22.3, LEFT), BAGS[5]!),
    stands("hireAgentTwo", ARRIVE.width - 1.55, 26.5, RIGHT),
    beside(stands("passenger40", ARRIVE.width - 3.4, 26.1, LEFT, "arms"), BAGS[9]!, 1),
    beside(texts(stands("passenger37", ARRIVE.width - 4.6, 26.5, LEFT + 0.3)), BAGS[1]!),
    beside(stands("passenger41", 1.35, 21.1, RIGHT), BAGS[3]!),
    beside(texts(stands("passenger33", 2.5, 22.2, RIGHT - 0.2)), BAGS[7]!, 1),
    ...gathers(8, 24.4, ["passenger34", "passenger42", "passenger46", "child2"], 1),
    ...gathers(21.8, 29.6, ["passenger32", "passenger47"], 2),
    beside(texts(stands("passenger36", 9.3, 30.6, 0.3)), BAGS[6]!),
    tows(walks("passenger44", [ARRIVE.green + 0.7, 2], [22.4, 33], { delay: 4, speed: 1.2 }), BAGS[10]!),
    tows(walks("passenger35", [ARRIVE.green - 0.3, 0], [8.4, 33], { delay: 19, speed: 1.25 }), BAGS[2]!),
    walks("passenger45", [24, 32], [5, 31.6], { delay: 9, speed: 1.05 }),
    stands("officerTwo", ARRIVE.green + 2.4, 5.4, LEFT, "arms"),
    stands("borderTwo", 3.6, 6.85, 0, "talk"),
    beside(stands("passenger43", 3.5, 8.75, AWAY, "arms"), BAGS[8]!),
    stands("officerThree", 5.4, 3.2, RIGHT),
    tows(walks("passenger48", [ARRIVE.red, 0.4], [ARRIVE.red - 1, 8.4], { delay: 5, act: "stroll" }), BAGS[4]!),
    beside(stands("passenger49", ARRIVE.red - 1.1, 7.6, RIGHT, "talk"), BAGS[1]!),
    tows(walks("passenger27", [ARRIVE.green + 1.5, 0], [ARRIVE.green + 0.6, 19], { delay: 24, speed: 1.2 }), BAGS[6]!),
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
    tows(walks("passenger5", [31, 26.2], [12, 25.4], { act: "stroll" }), BAGS[0]!),
    walks("passenger12", [44, 27.4], [12, 26.6], { delay: 8 }),
    stands("handler", 28, 28.45, 0, "stand", { indoors: true }),
    stands("passenger7", 28.5, 30.2, AWAY),
    stands("passenger3", 25.4, 43.4, 0, "phone"),
    ...gathers(17.2, 29.3, ["passenger31", "passenger41", "passenger37"], 1),
    ...gathers(34.6, 29.8, ["passenger34", "passenger42"], 2),
    beside(texts(stands("passenger36", 24.2, 28.8, AWAY + 0.4)), BAGS[6]!),
    beside(texts(stands("passenger45", 38.8, 29.6, 0.3)), BAGS[1]!),
    beside(stands("passenger33", 13.6, 30.1, 0.2, "phone"), BAGS[5]!),
    tows(walks("passenger44", [8, 28.2], [42, 28.4], { delay: 12, speed: 1.25 }), BAGS[2]!),
    tows(walks("passenger46", [40, 26], [6, 26.1], { delay: 22, speed: 1.2 }), BAGS[7]!),
    walks("passenger35", [12, 15.4], [40, 15.6], { delay: 9, speed: 1.1 }),
    tows(walks("passenger47", [36, 17.6], [9, 17.3], { delay: 17, speed: 1.15 }), BAGS[4]!),
    ...gathers(24, 14.2, ["passenger32", "passenger43", "passenger50"], 3),
    ...queueing(8.5, LEFT, [[19.2, "passenger38", 3], [17.8, "passenger48"], [16.4, "passenger39", 8], [14.9, "passenger49", "#26303f"]]),
    ...queueing(8.5, RIGHT, [[29.4, "passenger40", 0], [30.9, "passenger29"], [32.5, "passenger21", 10]]),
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
    stands("handler", -7.6, 23.2, 0.7, "stand"),
    stands("sorter", 6.2, 26.4, 2.6, "talk"),
    stands("loaderTwo", 7.3, 27.5, AWAY + 0.6, "arms"),
    walks("sorterTwo", [15.5, 12], [15.5, 44], { delay: 9 }),
    walks("loader", [-15, 46], [-15, 8]),
  ],
  freighter: [
    stands("loader", 8.95, -34.7, 0.5, "talk", { size: 2048 }),
    stands("sorterTwo", 7.15, -33.9, LEFT + 0.35, "arms"),
    stands("driver", 6.55, -38.3, 0.15),
    ...[
      stands("mechanic", 14.6, -27.4, AWAY + 0.4, "arms"),
      stands("loaderTwo", FREIGHTER.loader[0] + 6.7, FREIGHTER.loader[2] + 2.7, RIGHT, "stand"),
      stands("marshaller", 12.6, -23.2, 0.4, "talk"),
      stands("captain", 13.5, -22.6, RIGHT - 0.5, "arms"),
      tugDriver("handler", "Cargo tug"),
    ].map((x) => (x.rides ? x : onLevel(-FREIGHTER.floor, x))),
  ],
  staffroom: [
    { ...sits("handler", STAFF.table[0] - 0.7, STAFF.table[1] + 1, AWAY, 0.46, "chat"), size: 2048, indoors: true },
    { ...sits("sorter", STAFF.table[0] + 0.55, STAFF.table[1] - 0.58, 0.15, 0.46), indoors: true },
    stands("loader", 1.05, 2.7, RIGHT, "stand", { indoors: true }),
    { ...sits("driver", 1.55, STAFF.depth - 0.5, AWAY, 0.42), indoors: true },
    stands("sorterTwo", 5.5, 5.1, 0, "stand", { indoors: true }),
    texts(stands("loaderTwo", 7.7, 3.4, RIGHT)),
  ],
  restroom: [
    walks("cleaner", [1, 7], [4.6, 3.9], { speed: 0.9 }),
    stands("passenger34", RESTROOM.width - 0.78, 1.17, LEFT, "stand", { pose: grips([RESTROOM.width - 0.38, 1.0, 1.1], [RESTROOM.width - 0.38, 1.0, 1.22], [1, -0.35, 0]) }),
    beside(stands("passenger31", RESTROOM.width - 0.95, 2.87, LEFT), BAGS[1]!),
    texts(stands("passenger37", 2.7, 4.7, 0.6)),
  ],
  simulator: [
    stands("captain", -1.2, 5.6, RIGHT + 0.5, "talk", { at: [-1.2, SIM.floor, 7.4] }),
    stands("copilot", -2.1, 5.6, LEFT + 0.2, "arms", { at: [-2.1, SIM.floor, 7.2] }),
    stands("mechanic", -5.2, 2.2, RIGHT),
  ],
  runway: [stands("mechanic", 60, -52.5, RIGHT, "arms", { at: [60, -0.05, -52.5] })],
  tower: [
    ...(["towerController", "towerControllerTwo", "towerControllerThree"] as const).map((role, i): Extra => {
      const a = -Math.PI / 2 - CAB.seats[i]!;
      return sits(role, Math.sin(a) * 3.1, Math.cos(a) * 3.1, a, TASK, i ? "sit" : "chat");
    }),
    stands("towerSupervisor", 0.7, -0.9, RIGHT, "arms"),
    stands("towerPlanner", -2.55, 2.75, RIGHT + 0.5, "phone"),
  ],
  hilltop: [stands("agentThree", 5.4, 4.6, AWAY + 0.7, "phone", { at: [5.4, 0.07, 4.6] })],
  house: [walks("handlerOff", [0.9, -10.6], [0.9, -4.9], { speed: 0.9 })],
};
