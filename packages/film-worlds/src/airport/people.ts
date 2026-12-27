import { addMaterialHook } from "film-stage/material-hooks";
import { type ActSpec, castPerson, type Cue, type Feet, motionLibrary, perform, type Performer } from "real-actor/perform";
import { setFace } from "real-actor/face";
import { disposePersonClone } from "real-actor/person";
import { dyeTop, matchSkinTone, paintClothes, type RgbColor, swapHead } from "real-actor/wardrobe";
import * as THREE from "three";

import type { HandSide } from "real-actor/ik";
import { puppet, type Puppet } from "../office-tower/body";
import { AIRLINE } from "./flights";
import { Kit, type V3 } from "./kit";
import { loadMaterials } from "./materials";
import { bag } from "./things/luggage";
import { drawnKey, plateKey } from "./prints";
import { text } from "./signs";
import { badge, earDefenders, headset, type Holder } from "./things/props";
import { worldUrl } from "./url";

const lum = ([r, g, b]: RgbColor) => 0.3 * r + 0.59 * g + 0.11 * b;

const navyWorkwear = (rgb: RgbColor): RgbColor | null => (rgb[2] > rgb[0] * 1.35 && rgb[2] > rgb[1] * 1.1 ? ([0.6, 0.72, 1.12].map((v) => v * (6 + lum(rgb))) as RgbColor) : null);

function hiVis(person: THREE.Object3D, colour: RgbColor, waist = 0.93) {
  paintClothes(person, (p, rgb) => {
    if (p.y < waist || p.y > 1.5 || Math.abs(p.x) > 0.235 - Math.max(0, p.y - 1.36) * 0.25) return navyWorkwear(rgb);
    if (p.z > 0 && Math.abs(p.x) < (p.y - 1.2) * 0.32) return navyWorkwear(rgb);
    const shade = Math.min(1.25, Math.max(0.55, lum(rgb) / 85));
    const band = Math.abs(p.y - 1.03) < 0.026 || Math.abs(p.y - 1.16) < 0.026 || (p.y > 1.16 && Math.abs(Math.abs(p.x) - 0.13) < 0.024);
    const c: RgbColor = band ? [205, 208, 210] : colour;
    return c.map((v) => Math.min(245, v * shade)) as RgbColor;
  });
}

function brightVest(person: THREE.Object3D, colour: RgbColor) {
  paintClothes(person, (p, rgb) => {
    const [r, , b] = rgb;
    const navy = navyWorkwear(rgb);
    if (navy) return navy;
    if (p.y < 0.85 || p.y > 1.58 || Math.abs(p.x) > 0.3 || r - b < r * 0.17) return null;
    const shade = Math.min(1.12, Math.max(0.62, 0.35 + lum(rgb) / 230));
    return colour.map((v) => Math.min(245, v * shade)) as RgbColor;
  });
}

const boots = (person: THREE.Object3D) =>
  void paintClothes(person, (p, rgb) => (p.y < 0.115 ? ([1, 0.96, 0.92].map((v) => v * Math.min(52, 14 + lum(rgb) * 0.2)) as RgbColor) : null));

const dark = (person: THREE.Object3D, by: RgbColor) => void paintClothes(person, (_, rgb) => rgb.map((v, i) => v * by[i]!) as RgbColor, { materialMatch: /_(body|helmet|equipment)$/ });
const darkCap = (person: THREE.Object3D) => void paintClothes(person, (p, rgb) => (p.y > 1.66 && rgb[2] > rgb[0] * 1.06 ? (rgb.map((v, i) => v * [0.3, 0.32, 0.4][i]!) as RgbColor) : null), { materialMatch: /_head$/ });
const plainPatch = (person: THREE.Object3D) => {
  paintClothes(person, (p, rgb) => (p.y > 1.12 && Math.abs(p.x) < 0.22 && p.z > 0 && lum(rgb) > 95 ? [24, 25, 28] : null));
  paintClothes(person, (_, rgb) => (lum(rgb) > 60 ? [24, 25, 28] : null), { materialMatch: /_hat$/ });
};

const isSkin = ([r, , b]: RgbColor) => r > b * 1.18 + 4;
const firmMark = (p: THREE.Vector3) => (p.z > 0 && p.x > 0.05 && p.x < 0.14 && p.y > 1.385 && p.y < 1.435) || (Math.abs(p.x) > 0.235 && Math.abs(p.x) < 0.345 && p.y > 1.325 && p.y < 1.45 && p.z > -0.085 && p.z < 0.03);

function pilotShirt(person: THREE.Object3D, stripes: number) {
  paintClothes(person, (p, rgb) => {
    const [x, y, l] = [Math.abs(p.x), p.y, lum(rgb)];
    if (isSkin(rgb)) return null;
    if (y > 1.452 && x > 0.07 && x < 0.2 && l < 48) {
      const s = (x - 0.092) / 0.021;
      return s > 0 && s < stripes && s % 1 < 0.42 ? [196, 160, 78] : [20, 21, 24];
    }
    if (l < 48 && p.z > 0 && y > 0.97 && y < 1.512 && x < (y > 1.462 ? 0.04 : 0.02 + (1.462 - y) * 0.065)) return null;
    if (y < 1.02 && x < 0.24 && (y < 0.99 || l < 46)) return null;
    const plain = firmMark(p) || l > 112 || (l < 48 && p.z > 0 && y > 1.32 && y < 1.41 && x < 0.168);
    const shade = plain ? 0.94 : Math.min(1.06, Math.max(0.55, 0.3 + (0.7 * l) / 88));
    return [226 * shade, 228 * shade, 232 * shade];
  });
}

function pilotTie(person: THREE.Object3D) {
  paintClothes(person, (p, rgb) => {
    if (p.z <= 0 || p.y < 1.02 || p.y > 1.485) return null;
    const half = p.y > 1.44 ? 0.018 : 0.012 + (1.44 - p.y) * 0.05;
    if (Math.abs(p.x) > half) return null;
    const shade = Math.min(1.15, Math.max(0.7, 0.55 + lum(rgb) / 260));
    return [21 * shade, 22 * shade, 26 * shade];
  });
}

const serviceShirt = (person: THREE.Object3D, tint: RgbColor = [1, 1, 1]) =>
  void paintClothes(person, (p, rgb) => {
    if (isSkin(rgb)) return null;
    const c: RgbColor = firmMark(p) ? [80, 79, 85] : rgb;
    return c.map((v, i) => v * tint[i]!) as RgbColor;
  });

const noChestPrint = (person: THREE.Object3D) => void paintClothes(person, (p, rgb) => (p.z > 0 && p.x > 0.03 && p.x < 0.17 && p.y > 1.28 && p.y < 1.46 && rgb[0] > 40 ? [16, 20, 20] : null));

function navySkirt(person: THREE.Object3D) {
  dyeTop(person, { top: AIRLINE.navy, contrast: 0.7 });
  const navy = new THREE.Color(AIRLINE.navy).convertLinearToSRGB();
  paintClothes(person, (p, rgb) => {
    if (p.y < 0.4 || p.y > 1.02 || Math.abs(p.x) > 0.24 || lum(rgb) > 140) return null;
    const shade = 0.75 + Math.min(0.5, lum(rgb) / 200);
    return [navy.r, navy.g, navy.b].map((v) => v * 255 * shade) as RgbColor;
  });
}

interface Role {
  label: string;
  body: string;
  head?: string;
  wear?: (person: THREE.Object3D) => void;
  without?: readonly ("glasses" | "hat" | "pistol" | "helmet" | "equipment")[];
  ownHands?: true;
  hang?: "ears" | "headset";
  pass?: string;
  plate?: string;
}

const YELLOW: RgbColor = [214, 226, 42];
const ORANGE: RgbColor = [238, 104, 34];

const top = (colour: string) => (p: THREE.Object3D) => void dyeTop(p, { top: colour, contrast: 0.8 });

export const ROLES = {
  handler: { label: "The dishonest baggage handler", body: "Construction_Male_08", head: "Male_Adult_09", wear: (p) => (brightVest(p, YELLOW), boots(p)), hang: "ears" },
  handlerOff: { label: "The dishonest baggage handler, off duty", body: "Male_Adult_09" },
  loader: { label: "Baggage handler", body: "Construction_Male_07", head: "Male_Adult_16", wear: (p) => (brightVest(p, YELLOW), boots(p)), hang: "ears" },
  sorter: { label: "Baggage handler", body: "Construction_Female_01", head: "Female_Adult_13", wear: (p) => (brightVest(p, YELLOW), boots(p)), hang: "ears" },
  loaderTwo: { label: "Baggage handler", body: "Construction_Male_08", head: "Male_Adult_14", wear: (p) => (brightVest(p, YELLOW), boots(p)), hang: "ears" },
  sorterTwo: { label: "Baggage handler", body: "Construction_Female_01", head: "Female_Adult_05", wear: (p) => (brightVest(p, YELLOW), boots(p)), hang: "ears" },
  driver: { label: "Tug driver", body: "Construction_Male_02", head: "Male_Adult_07", wear: (p) => hiVis(p, ORANGE), hang: "ears" },
  officer: { label: "Security officer", body: "Security_Male_01" },
  screener: { label: "Security officer", body: "Security_Female_01", without: ["pistol"] },
  captain: { label: "Captain", body: "Pilot_Male_01", head: "Male_Adult_05" },
  captainFlying: { label: "Captain at the controls", body: "Security_Male_01", head: "Male_Adult_05", without: ["equipment"], wear: (p) => pilotShirt(p, 4), hang: "headset" },
  copilot: { label: "First officer", body: "Pilot_Female_01", without: ["hat"], wear: pilotTie },
  copilotFlying: { label: "First officer at the controls", body: "Pilot_Female_01", without: ["hat"], wear: pilotTie, hang: "headset" },
  steward: { label: "Cabin crew", body: "Business_Male_02" },
  stewardess: { label: "Cabin crew", body: "Business_Female_03", wear: navySkirt },
  checkinAgent: { label: "Check-in agent", body: "Business_Female_02", without: ["glasses"], wear: (p) => void dyeTop(p, { top: AIRLINE.navy, contrast: 0.7 }), pass: "M. SOLBERG" },
  checkinAgentTwo: { label: "Check-in agent", body: "Business_Female_02", head: "Female_Adult_09", ownHands: true, without: ["glasses"], wear: (p) => void dyeTop(p, { top: AIRLINE.navy, contrast: 0.7 }), pass: "L. HARTE" },
  checkinAgentThree: { label: "Check-in agent", body: "Business_Male_06", head: "Male_Adult_13", pass: "D. PETIT" },
  checkinAgentFour: { label: "Check-in agent", body: "Business_Female_03", head: "Female_Adult_09", ownHands: true, wear: navySkirt },
  barista: { label: "Coffee bar staff", body: "Female_Adult_08", head: "Female_Adult_07", ownHands: true, wear: top("#23352c") },
  baristaTwo: { label: "Coffee bar staff", body: "Male_Adult_06", head: "Male_Adult_05", ownHands: true, wear: top("#23352c") },
  shopkeeper: { label: "Shop assistant", body: "Business_Female_02", head: "Female_Adult_13", ownHands: true },
  shopkeeperTwo: { label: "Shop assistant", body: "Male_Adult_16", head: "Male_Adult_09", ownHands: true, wear: top("#1f2226") },
  shopkeeperThree: { label: "Shop assistant", body: "Female_Adult_04", head: "Female_Adult_17", ownHands: true, wear: top("#7c4a1a") },
  hireAgent: { label: "Car hire agent", body: "Business_Male_06", head: "Male_Adult_03", ownHands: true },
  hireAgentTwo: { label: "Car hire agent", body: "Business_Female_03", head: "Female_Adult_09", ownHands: true },
  gateAgent: { label: "Gate agent", body: "Business_Male_06", pass: "J. ABARA" },
  agent: { label: "Federal agent", body: "Business_Male_05" },
  agentTwo: { label: "Federal agent", body: "Business_Female_04" },
  agentThree: { label: "Federal agent", body: "Business_Male_04" },
  controller: { label: "Control room operator", body: "Business_Male_03" },
  clerk: { label: "Cargo clerk", body: "Business_Male_06", wear: (p) => hiVis(p, YELLOW, 1.0), pass: "T. KOVAC" },
  collector: { label: "Driver at the cargo counter", body: "Delivery_Male_01" },
  officerTwo: { label: "Security officer", body: "Security_Male_01", head: "Male_Adult_12" },
  officerThree: { label: "Security officer", body: "Security_Male_01", head: "Male_Adult_08" },
  officerFour: { label: "Security officer", body: "Security_Male_01", head: "Male_Adult_07" },
  officerFive: { label: "Security officer", body: "Security_Male_01", head: "Male_Adult_20" },
  screenerTwo: { label: "Security officer", body: "Security_Female_01", head: "Female_Adult_13", without: ["pistol", "hat"], wear: plainPatch },
  screenerThree: { label: "Security officer", body: "Security_Female_01", head: "Business_Female_04", without: ["pistol", "hat"], wear: plainPatch },
  police: { label: "Airport police officer", body: "Police_Male_01", wear: (p) => (dark(p, [0.4, 0.42, 0.5]), darkCap(p)) },
  policeTwo: { label: "Airport police sergeant", body: "Police_Male_03" },
  policewoman: { label: "Airport police officer", body: "Security_Female_01", head: "Female_Adult_01", without: ["hat"], wear: plainPatch },
  tactical: { label: "Armed response officer", body: "Police_Female_01" },
  agentVest: { label: "Federal agent in a police vest", body: "Police_Male_06" },
  medic: { label: "Paramedic", body: "Medical_Male_02" },
  medicTwo: { label: "Paramedic", body: "Medical_Female_03" },
  firefighter: { label: "Airport firefighter", body: "Fire_Male_01" },
  firefighterTwo: { label: "Airport firefighter", body: "Fire_Male_03" },
  marshaller: { label: "Aircraft marshaller", body: "Construction_Male_02", head: "Male_Adult_08", wear: (p) => hiVis(p, YELLOW), hang: "ears" },
  border: { label: "Passport officer", body: "Security_Male_01", head: "Male_Adult_14", wear: (p) => serviceShirt(p), plate: "BORDER CONTROL" },
  borderTwo: { label: "Passport officer", body: "Security_Female_01", head: "Business_Female_04", without: ["pistol", "hat"], wear: plainPatch, plate: "BORDER CONTROL" },
  customs: { label: "Customs officer", body: "Security_Male_01", head: "Male_Adult_16", wear: (p) => serviceShirt(p, [0.62, 0.68, 0.95]), plate: "CUSTOMS" },
  towerController: { label: "Tower controller", body: "Business_Male_06", head: "Male_Adult_12", pass: "S. LINDQVIST", hang: "headset" },
  towerControllerTwo: { label: "Tower controller", body: "Female_Adult_09", head: "Business_Female_04", pass: "E. MARSH", hang: "headset" },
  towerControllerThree: { label: "Tower controller", body: "Business_Male_03", head: "Male_Adult_16", pass: "P. OKAFOR", hang: "headset" },
  towerPlanner: { label: "Tower flight planner", body: "Business_Female_04", head: "Female_Adult_12", pass: "I. VARGA" },
  towerSupervisor: { label: "Tower supervisor", body: "Male_Adult_08", head: "Male_Adult_02" },
  mechanic: { label: "Aircraft mechanic", body: "Construction_Male_08", without: ["helmet"], head: "Male_Adult_04", wear: (p) => (brightVest(p, ORANGE), boots(p)) },
  cleaner: { label: "Cleaner", body: "Construction_Female_01", without: ["helmet"], head: "Female_Adult_09", wear: (p) => (brightVest(p, YELLOW), boots(p)) },
  hijacker: { label: "The hijacker", body: "Male_Adult_11" },
  passenger1: { label: "Passenger", body: "Male_Adult_02" },
  passenger2: { label: "Passenger", body: "Male_Adult_03" },
  passenger3: { label: "Passenger", body: "Male_Adult_04" },
  passenger4: { label: "Passenger", body: "Male_Adult_06" },
  passenger5: { label: "Passenger", body: "Male_Adult_12" },
  passenger6: { label: "Passenger", body: "Male_Adult_14" },
  passenger7: { label: "Passenger", body: "Male_Adult_17", wear: noChestPrint },
  passenger8: { label: "Passenger", body: "Female_Adult_01" },
  passenger9: { label: "Passenger", body: "Female_Adult_05" },
  passenger10: { label: "Passenger", body: "Female_Adult_06" },
  passenger11: { label: "Passenger", body: "Female_Adult_08" },
  passenger12: { label: "Passenger", body: "Female_Adult_09" },
  passenger13: { label: "Passenger", body: "Female_Adult_12" },
  passenger14: { label: "Passenger", body: "Female_Adult_13" },
  passenger15: { label: "Passenger", body: "Male_Adult_07" },
  passenger16: { label: "Passenger", body: "Male_Adult_08" },
  passenger17: { label: "Passenger", body: "Male_Adult_16" },
  passenger18: { label: "Passenger", body: "Female_Adult_02" },
  passenger19: { label: "Passenger", body: "Female_Adult_03" },
  passenger20: { label: "Passenger", body: "Female_Adult_04" },
  passenger21: { label: "Passenger", body: "Female_Adult_07" },
  passenger22: { label: "Passenger", body: "Female_Adult_11" },
  passenger23: { label: "Passenger", body: "Female_Adult_14" },
  passenger24: { label: "Passenger", body: "Female_Adult_15" },
  passenger25: { label: "Passenger", body: "Female_Adult_17" },
  passenger26: { label: "Passenger", body: "Male_Adult_01" },
  passenger27: { label: "Passenger", body: "Male_Adult_05", head: "Medical_Male_02" },
  passenger28: { label: "Passenger", body: "Male_Adult_20" },
  passenger29: { label: "Passenger", body: "Male_Adult_13" },
  passenger30: { label: "Passenger", body: "Business_Male_03" },
  passenger31: { label: "Passenger", body: "Male_Adult_02", head: "Male_Adult_01", ownHands: true, wear: top("#5b6b52") },
  passenger32: { label: "Passenger", body: "Male_Adult_14", head: "Male_Adult_06", ownHands: true, wear: top("#7a3f36") },
  passenger33: { label: "Passenger", body: "Male_Adult_03", head: "Male_Adult_13", ownHands: true, wear: top("#c9c2b2") },
  passenger34: { label: "Passenger", body: "Male_Adult_06", head: "Male_Adult_05", ownHands: true, wear: top("#2f4a63") },
  passenger35: { label: "Passenger", body: "Male_Adult_20", head: "Male_Adult_08", ownHands: true, wear: top("#8a7a5c") },
  passenger36: { label: "Passenger", body: "Male_Adult_16", head: "Male_Adult_09", ownHands: true, wear: top("#46505a") },
  passenger37: { label: "Passenger", body: "Male_Adult_08", head: "Male_Adult_20", ownHands: true, wear: top("#a8573a") },
  passenger38: { label: "Passenger", body: "Business_Male_06", head: "Male_Adult_03", ownHands: true },
  passenger39: { label: "Passenger", body: "Business_Male_02", head: "Male_Adult_06", ownHands: true },
  passenger40: { label: "Passenger", body: "Female_Adult_01", head: "Female_Adult_02", ownHands: true, wear: top("#a34b4b") },
  passenger41: { label: "Passenger", body: "Female_Adult_02", head: "Female_Adult_12", ownHands: true, wear: top("#3f5d6b") },
  passenger42: { label: "Passenger", body: "Female_Adult_04", head: "Female_Adult_17", ownHands: true, wear: top("#d2c7b0") },
  passenger43: { label: "Passenger", body: "Female_Adult_05", head: "Female_Adult_11", ownHands: true, wear: top("#5a4a63") },
  passenger44: { label: "Passenger", body: "Female_Adult_08", head: "Female_Adult_07", ownHands: true, wear: top("#6f7f56") },
  passenger45: { label: "Passenger", body: "Female_Adult_09", head: "Female_Adult_03", ownHands: true, wear: top("#2e3d4f") },
  passenger46: { label: "Passenger", body: "Female_Adult_11", head: "Female_Adult_15", ownHands: true, wear: top("#b9835a") },
  passenger47: { label: "Passenger", body: "Female_Adult_13", head: "Female_Adult_01", ownHands: true, wear: top("#7b8c94") },
  passenger48: { label: "Passenger", body: "Business_Female_02", head: "Female_Adult_13", ownHands: true },
  passenger49: { label: "Passenger", body: "Business_Female_03", head: "Female_Adult_09", ownHands: true },
  passenger50: { label: "Passenger", body: "Female_Adult_12", head: "Business_Female_02", ownHands: true, wear: top("#4d6a5a") },
  child1: { label: "Child", body: "Female_Child_01" },
  child2: { label: "Child", body: "Male_Child_01" },
} as const satisfies Record<string, Role>;
export type RoleName = keyof typeof ROLES;

const CLIPS = {
  stand: ["ual1", "Idle_Loop"],
  talk: ["ual1", "Idle_Talking_Loop"],
  phone: ["ual2", "Idle_TalkingPhone_Loop"],
  arms: ["ual2", "Idle_FoldArms_Loop"],
  walk: ["ual1", "Walk_Loop"],
  stroll: ["ual1", "Walk_Formal_Loop"],
  carry: ["ual2", "Walk_Carry_Loop"],
  push: ["ual1", "Push_Loop"],
  lift: ["ual1", "PickUp_Table"],
  kneel: ["ual1", "Fixing_Kneeling"],
  sit: ["ual1", "Sitting_Idle_Loop"],
  chat: ["ual1", "Sitting_Talking_Loop"],
  drive: ["ual1", "Driving_Loop"],
  reach: ["ual1", "Interact"],
} as const;
export type Act = keyof typeof CLIPS;
const SEATED: readonly Act[] = ["sit", "chat", "drive"];

async function acts(names: readonly Act[]): Promise<Record<string, ActSpec>> {
  const entries = names.map(async (name) => {
    const [file, clip] = CLIPS[name];
    const feet: Feet | undefined = SEATED.includes(name) ? "clip" : undefined;
    return [name, { motion: await motionLibrary(worldUrl(`motion/${file}.glb`)), clip, feet }] as const;
  });
  return Object.fromEntries(await Promise.all(entries));
}

export async function built(draw: (k: Kit) => void) {
  const k = new Kit();
  draw(k);
  const set = await loadMaterials(k.keys);
  return new THREE.Group().add(...k.build(set.get));
}

function hang(person: THREE.Object3D, boneName: string, thing: THREE.Object3D, at: readonly [number, number, number]) {
  const bone = person.getObjectByName(`mixamorig${boneName}`);
  if (!bone) throw new Error(`${person.name} has no bone ${boneName}`);
  person.updateMatrixWorld(true);
  const p = bone.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(...at));
  thing.position.copy(p);
  thing.updateMatrixWorld(true);
  bone.attach(thing);
}

async function wearPack(person: THREE.Object3D, colour: string) {
  person.updateMatrixWorld(true);
  const [neck, spine] = ["Neck", "Spine2"].map((name) => person.getObjectByName(`mixamorig${name}`)!);
  const body = person.getObjectsByProperty("isSkinnedMesh", true);
  const y0 = neck!.getWorldPosition(new THREE.Vector3()).y;
  const ray = new THREE.Raycaster();
  const touch = (from: V3, to: V3, otherwise: number, axis: "y" | "z") => {
    ray.set(new THREE.Vector3(...from), new THREE.Vector3(...to));
    return ray.intersectObjects(body, false)[0]?.point[axis] ?? otherwise;
  };
  const behind = Math.min(...[0.14, 0.24, 0.34].map((d) => touch([0, y0 - d, -1], [0, 0, 1], -0.12, "z")));
  const thing = await built((k) => {
    k.at(0, y0 - 0.53, behind - 0.1, Math.PI, () => bag(k, { kind: "backpack", size: [0.31, 0.49, 0.25], colour, seed: Math.round(y0 * 100) }));
    for (const s of [-1, 1]) {
      const line: V3[] = [];
      const face: V3[] = [];
      for (const [i, d] of [0.35, 0.28, 0.21, 0.14, 0.09].entries()) {
        const x = s * (0.135 - i * 0.012);
        line.push([x, y0 - d, touch([x, y0 - d, 1], [0, 0, -1], 0.12, "z") + 0.006]);
        face.push([0, 0, 1]);
      }
      for (const z of [0.03, -0.02, -0.06]) {
        const x = s * 0.09;
        line.push([x, touch([x, y0 + 0.4, z], [0, -1, 0], y0 - 0.03, "y") + 0.006, z]);
        face.push([0, 1, z < 0 ? -0.4 : 0.4]);
      }
      line.push([s * 0.08, y0 - 0.1, behind - 0.02]);
      face.push([0, 0, -1]);
      k.strap("fabric#17181a", line, 0.05, face, 0.008);
      k.pipe("fabric#17181a", [line[0]!, [s * 0.172, y0 - 0.41, 0.02], [s * 0.12, y0 - 0.46, behind - 0.03]], 0.008, { bend: 0.05, sides: 6 });
    }
  });
  person.updateMatrixWorld(true);
  spine!.attach(thing);
}

async function wearPass(person: THREE.Object3D, holder: Holder) {
  person.updateMatrixWorld(true);
  const [neck, spine] = ["Neck", "Spine2"].map((name) => person.getObjectByName(`mixamorig${name}`)!);
  const cloth = person.getObjectsByProperty("isSkinnedMesh", true).filter((o) => (o as unknown as THREE.SkinnedMesh<THREE.BufferGeometry, THREE.Material>).material.name.endsWith("_body"));
  const y0 = neck!.getWorldPosition(new THREE.Vector3()).y;
  const ray = new THREE.Raycaster();
  let z = 0.12;
  const chest = (x: number, y: number) => {
    ray.set(new THREE.Vector3(x, y, 1), new THREE.Vector3(0, 0, -1));
    z = ray.intersectObjects(cloth, false)[0]?.point.z ?? z;
    return new THREE.Vector3(x, y, z + 0.005 + Math.max(0, y0 - y - 0.1) * 0.12);
  };
  const DROP = 0.36;
  const half = (s: number) => Array.from({ length: 13 }, (_, i) => chest(s * (0.006 + 0.066 * (1 - i / 12) ** 0.8), y0 + 0.01 - (i / 12) * DROP));
  const ribbon = [...half(-1), ...half(1).reverse()];
  const card = chest(0, y0 - DROP - 0.085);
  const thing = await built((k) => {
    k.strap(`fabric${AIRLINE.navy}`, ribbon.map((p) => p.toArray()), 0.014, [0, 0, 1], 0.0012);
    k.with(new THREE.Matrix4().makeRotationX(Math.PI / 2).setPosition(card.x, card.y, card.z), () => badge(k, holder));
  });
  person.updateMatrixWorld(true);
  spine!.attach(thing);
}

async function wearPlate(person: THREE.Object3D, words: string) {
  const arm = person.getObjectByName("mixamorigLeftArm")!;
  const rest = arm.quaternion.clone();
  const shoulder = arm.parent!.getWorldQuaternion(new THREE.Quaternion());
  const down = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -0.95);
  arm.quaternion.premultiply(shoulder.clone().invert().multiply(down).multiply(shoulder));
  person.updateMatrixWorld(true);
  const [x, y] = [0.085, 1.41];
  const cloth = person.getObjectsByProperty("isSkinnedMesh", true).filter((o) => (o as unknown as THREE.SkinnedMesh<THREE.BufferGeometry, THREE.Material>).material.name.endsWith("_body"));
  const chest = (dx: number, dy: number) => new THREE.Raycaster(new THREE.Vector3(x + dx, y + dy, 1), new THREE.Vector3(0, 0, -1)).intersectObjects(cloth, false)[0]?.point;
  const under = [-1, -0.5, 0, 0.5, 1].flatMap((i) => [-1, 0, 1].map((j) => chest(i * 0.039, j * 0.011)));
  if (!under.every((p) => p)) throw new Error(`${person.name}: no chest to pin "${words}" on`);
  const [middle, left, right, low, high] = [7, 1, 13, 6, 8].map((i) => under[i]!) as [THREE.Vector3, THREE.Vector3, THREE.Vector3, THREE.Vector3, THREE.Vector3];
  const n = right.clone().sub(left).cross(high.clone().sub(low)).normalize();
  const at = middle.clone().addScaledVector(n, 0.0015 + Math.max(...under.map((p) => p!.clone().sub(middle).dot(n))));
  const thing = await built((k) =>
    k.with(new THREE.Matrix4().lookAt(n, new THREE.Vector3(), new THREE.Vector3(0, 1, 0)).setPosition(at), () => {
      k.box("paint#c9ccd0", 0.078, 0.022, 0.003, 0, -0.011, 0.002, { bevel: 0.001 });
      k.print(plateKey(words, 0.074, 0.018, "#16233a", "#f2f2ee"), 0.074, 0.018, 0, 0, 0.0037);
    }));
  person.getObjectByName("mixamorigSpine2")!.attach(thing);
  arm.quaternion.copy(rest);
}

export async function makePerson(name: RoleName, size = 1024, indoors = false): Promise<Performer> {
  const role: Role = ROLES[name];
  const look = { realism: { groomHair: true }, maxTextureSize: size };
  const person = await castPerson(worldUrl(`cast/${role.body}.glb`), look);
  if (role.head) {
    swapHead(person, await castPerson(worldUrl(`cast/${role.head}.glb`), look));
    if (!role.ownHands) matchSkinTone(person);
  }
  for (const without of role.without ?? (role.hang === "ears" ? ["helmet"] : [])) for (const o of person.getObjectsByProperty("isSkinnedMesh", true)) if ((o as unknown as THREE.SkinnedMesh<THREE.BufferGeometry, THREE.Material>).material.name.endsWith(`_${without}`)) o.removeFromParent();
  role.wear?.(person);
  person.name = role.label;
  if (role.hang === "ears" && !indoors) hang(person, "Head", await built((k) => earDefenders(k)), [0, 0.075, 0.015]);
  if (role.hang === "headset") hang(person, "Head", await built((k) => headset(k)), [0, 0.075, 0.015]);
  if (role.plate) await wearPlate(person, role.plate);
  if (role.pass) await wearPass(person, { face: name, name: role.pass, job: role.label });
  person.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    o.castShadow = o.receiveShadow = true;
    o.frustumCulled = false;
    if (/_(body|hat|equipment|helmet)$/.test((o as THREE.Mesh<THREE.BufferGeometry, THREE.Material>).material.name)) blackCloth(o.material as THREE.Material);
  });
  return person;
}

const blackCloth = (m: THREE.Material) =>
  void addMaterialHook(m, { id: "airport-black-cloth", key: "airport-black-cloth", onBeforeCompile: (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace("#include <map_fragment>", "#include <map_fragment>\ndiffuseColor.rgb = 0.026 + 0.974 * diffuseColor.rgb;");
  } });

/** Rocketbox heads frown at rest; everybody wears this unless a pose sets another face. */
export const CALM = { browInnerUp: 0.22, browDownLeft: -0.35, browDownRight: -0.35, mouthSmileLeft: 0.16, mouthSmileRight: 0.16 } as const;

export interface Extra {
  role: RoleName;
  at?: Cue["at"];
  yaw?: number;
  act?: Act;
  cues?: (Cue & { act: Act })[];
  seed?: number;
  size?: number;
  pack?: string;
  indoors?: boolean;
  rides?: string;
  pose?: (body: Puppet, t: number, person: Performer) => void;
  bring?: (person: Performer, parent: THREE.Object3D) => Promise<(body: Puppet, t: number) => void>;
  busy?: HandSide;
  /** On their back in bed: where the top of the head rests on the mattress, and the way the feet point (a yaw). Pose and `bring` still see them standing at 0, 0. */
  lying?: { at: V3; feet: number };
}

export interface People {
  group: THREE.Group;
  objects: [THREE.Object3D, string][];
  warnings: string[];
  update: (t: number) => void;
  dispose: () => void;
}

function chat(c: CanvasRenderingContext2D, w: number, h: number) {
  c.fillStyle = "#e9edf1";
  c.fillRect(0, 0, w, h);
  c.fillStyle = "#24486e";
  c.fillRect(0, 0, w, h * 0.13);
  text(c, "14:22", w * 0.05, h * 0.03, h * 0.026);
  text(c, "Family", w * 0.24, h * 0.085, h * 0.038, { weight: 700 });
  c.fillStyle = "#d9a37c";
  c.beginPath();
  c.arc(w * 0.13, h * 0.085, h * 0.028, 0, 7);
  c.fill();
  for (const [i, [mine, lines, wide]] of ([[0, 2, 0.62], [1, 1, 0.44], [0, 3, 0.7], [1, 2, 0.6], [0, 1, 0.36], [1, 1, 0.52]] as const).entries()) {
    const y = h * [0.16, 0.265, 0.34, 0.49, 0.605, 0.68][i]!;
    c.fillStyle = mine ? "#cfe6c9" : "#ffffff";
    c.beginPath();
    c.roundRect(mine ? w * (0.95 - wide) : w * 0.05, y, w * wide, h * (0.026 + lines * 0.032), w * 0.03);
    c.fill();
    c.fillStyle = "#5b6670";
    for (let l = 0; l < lines; l++) c.fillRect((mine ? w * (0.95 - wide) : w * 0.05) + w * 0.03, y + h * (0.02 + l * 0.032), w * (wide - 0.06) * (l === lines - 1 ? 0.7 : 1), h * 0.012);
  }
  c.fillStyle = "#ffffff";
  c.fillRect(0, h * 0.9, w, h * 0.1);
  c.fillStyle = "#dfe4e8";
  c.beginPath();
  c.roundRect(w * 0.05, h * 0.92, w * 0.74, h * 0.05, h * 0.025);
  c.fill();
}

let handset: Promise<THREE.Group> | undefined;
export const newHandset = async () =>
  (await (handset ??= built((k) => {
    k.box("gloss#15171a", 0.074, 0.152, 0.008, 0, -0.076, 0, { bevel: 0.003 });
    k.print(drawnKey("handset_chat", { w: 0.068, h: 0.146, lit: 0.7, pxPerM: 3400, roughness: 0.12, draw: chat }), 0.068, 0.146, 0, -0.076, 0.0044);
  }))).clone();

/** The idle clip holds the arms well away from the body, like somebody ready to run; people who wait let them hang. */
function hangs(body: Puppet, side: HandSide, s: number) {
  const { at } = body.hands[side].basis();
  const wrist = body.at(s * 0.245, 0, 0.03).setY(at.y - 0.02);
  body.hands[side].to(wrist, new THREE.Vector3(0, -1, 0).addScaledVector(body.ahead, 0.18), body.left.clone().multiplyScalar(-s).addScaledVector(body.ahead, -0.25), 1, body.at(s * 0.42, 1.1, -0.18));
  body.hands[side].curl([0.25, 0.4, 0.45, 0.5, 0.55]);
}

const SIDES: readonly [HandSide, number][] = [["Left", 1], ["Right", -1]];

async function onThePhone(person: THREE.Object3D, body: Puppet, parent: THREE.Object3D, busy?: HandSide) {
  const phone = await newHandset();
  parent.add(phone);
  const upright = body.head.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(person.getWorldQuaternion(new THREE.Quaternion()));
  const turn = new THREE.Quaternion();
  const joint = new THREE.Vector3();
  let near: readonly [HandSide, number] | undefined;
  return (talking: boolean) => {
    phone.visible = talking;
    if (!talking) return;
    body.head.getWorldPosition(joint);
    body.head.getWorldQuaternion(turn).multiply(upright);
    const [side, s] = (near ??= SIDES.filter(([hand]) => hand !== busy).sort((a, b) => body.hands[a[0]].basis().at.distanceTo(joint) - body.hands[b[0]].basis().at.distanceTo(joint))[0]!);
    const seen = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z).applyQuaternion(turn);
    const [up, inward] = [seen(-s * 0.1, 0.8, -0.58).normalize(), seen(-s, -0.12, 0).normalize()];
    const centre = seen(s * 0.094, 0.045, 0.05).add(joint);
    const fingers = seen(0, 0.86, -0.5).normalize();
    body.hands[side].to(centre.clone().addScaledVector(fingers, -0.1).addScaledVector(inward, -0.03), fingers, inward, 1, joint.clone().addScaledVector(body.left, s * 0.42).addScaledVector(body.ahead, 0.16).setY(joint.y - 0.52));
    body.hands[side].curl([0.35, 0.5, 0.55, 0.6, 0.6]);
    const across = new THREE.Vector3().crossVectors(up, inward).normalize();
    phone.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(across, up, new THREE.Vector3().crossVectors(across, up)));
    phone.position.copy(centre);
  };
}

const layDown = (matrix: THREE.Matrix4, { at, feet }: NonNullable<Extra["lying"]>, tall: number) => {
  const [up, crown] = [new THREE.Vector3(0, 1, 0), new THREE.Vector3(-Math.sin(feet), 0, -Math.cos(feet))];
  return matrix.makeBasis(new THREE.Vector3().crossVectors(crown, up), crown, up).setPosition(...at).multiply(new THREE.Matrix4().makeTranslation(0, -tall, 0));
};

export async function makePeople(extras: readonly Extra[], vehicles: readonly (readonly [THREE.Object3D, string])[] = []): Promise<People> {
  const group = new THREE.Group();
  group.name = "People";
  const everyone = await Promise.all(
    extras.map(async (x, i) => {
      const person = await makePerson(x.role, x.size, x.indoors);
      if (x.pack) await wearPack(person, x.pack);
      const vehicle = x.rides ? vehicles.find(([, label]) => label === x.rides)?.[0] : undefined;
      if (x.rides && !vehicle) throw new Error(`airport: ${person.name} rides "${x.rides}", which is not in this area`);
      const seat = new THREE.Group();
      seat.matrixAutoUpdate = false;
      group.add(seat.add(person));
      const cues = x.cues ?? [{ t: 0, at: x.at ?? [0, 0], yaw: x.yaw ?? 0, act: x.act ?? "stand" }];
      const playing = perform(person, await acts([...new Set(cues.map((c) => c.act as Act))]), cues, { seed: x.seed ?? i + 1 });
      const body = puppet(person);
      const now = (t: number) => (cues.findLast((c) => c.t <= t) ?? cues[0])?.act;
      const call = cues.some((c) => c.act === "phone") ? await onThePhone(person, body, group, x.busy) : undefined;
      const brought = await x.bring?.(person, group);
      return {
        person,
        warnings: playing.warnings.map((w) => `${person.name}: ${w}`),
        play(t: number) {
          if (vehicle) {
            vehicle.updateWorldMatrix(true, false);
            seat.matrix.copy(vehicle.matrixWorld);
            seat.matrixWorldNeedsUpdate = true;
          }
          if (x.lying) seat.matrix.identity();
          playing.at(t);
          setFace(person, CALM);
          body.begin();
          if (!x.pose && x.busy !== "Left" && now(t) === "stand") hangs(body, "Left", 1);
          if (!x.pose && x.busy !== "Right" && now(t) === "stand") hangs(body, "Right", -1);
          call?.(now(t) === "phone");
          x.pose?.(body, t, person);
          brought?.(body, t);
          if (x.lying) {
            layDown(seat.matrix, x.lying, body.head.getWorldPosition(new THREE.Vector3()).y + 0.19);
            seat.matrixWorldNeedsUpdate = true;
          }
        },
      };
    }),
  );
  return {
    group,
    objects: everyone.map(({ person }) => [person, person.name]),
    warnings: everyone.flatMap((e) => e.warnings),
    update(t) {
      for (const e of everyone) e.play(t);
    },
    dispose() {
      for (const e of everyone) disposePersonClone(e.person);
    },
  };
}
