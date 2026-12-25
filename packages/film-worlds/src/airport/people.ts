import { type ActSpec, castPerson, type Cue, type Feet, motionLibrary, perform, type Performer } from "real-actor/perform";
import { disposePersonClone } from "real-actor/person";
import { dyeTop, matchSkinTone, paintClothes, type RgbColor, swapHead } from "real-actor/wardrobe";
import * as THREE from "three";

import { puppet, type Puppet } from "../office-tower/body";
import { AIRLINE } from "./flights";
import { Kit } from "./kit";
import { loadMaterials } from "./materials";
import { badge, earDefenders, type Holder } from "./things/props";
import { worldUrl } from "./url";

const lum = ([r, g, b]: RgbColor) => 0.3 * r + 0.59 * g + 0.11 * b;

/** High-visibility waistcoat with two silver bands, painted over whatever the trunk wears. */
function hiVis(person: THREE.Object3D, colour: RgbColor, waist = 0.93) {
  paintClothes(person, (p, rgb) => {
    if (p.y < waist || p.y > 1.5 || Math.abs(p.x) > 0.235 - Math.max(0, p.y - 1.36) * 0.25) return null;
    if (p.z > 0 && Math.abs(p.x) < (p.y - 1.2) * 0.32) return null;
    const shade = Math.min(1.25, Math.max(0.55, lum(rgb) / 85));
    const band = Math.abs(p.y - 1.03) < 0.026 || Math.abs(p.y - 1.16) < 0.026 || (p.y > 1.16 && Math.abs(Math.abs(p.x) - 0.13) < 0.024);
    const c: RgbColor = band ? [205, 208, 210] : colour;
    return c.map((v) => Math.min(245, v * shade)) as RgbColor;
  });
}

/** The waistcoat Rocketbox workers already wear is a washed-out tan: its cloth becomes fluorescent, its silver bands stay. */
function brightVest(person: THREE.Object3D, colour: RgbColor) {
  paintClothes(person, (p, rgb) => {
    const [r, , b] = rgb;
    if (p.y < 0.85 || p.y > 1.58 || Math.abs(p.x) > 0.3 || r - b < r * 0.17) return null;
    const shade = Math.min(1.12, Math.max(0.62, 0.35 + lum(rgb) / 230));
    return colour.map((v) => Math.min(245, v * shade)) as RgbColor;
  });
}

/** Black safety boots. */
const boots = (person: THREE.Object3D) =>
  void paintClothes(person, (p, rgb) => (p.y < 0.115 ? ([1, 0.96, 0.92].map((v) => v * Math.min(52, 14 + lum(rgb) * 0.2)) as RgbColor) : null));

/** Every cloth and hat pixel darkened: a light blue foreign uniform becomes a midnight blue one. */
const dark = (person: THREE.Object3D, by: RgbColor) => void paintClothes(person, (_, rgb) => rgb.map((v, i) => v * by[i]!) as RgbColor, { materialMatch: /_(body|helmet|equipment)$/ });
/** The cap is painted on the head's picture: its light blue cloth goes dark too. */
const darkCap = (person: THREE.Object3D) => void paintClothes(person, (p, rgb) => (p.y > 1.66 && rgb[2] > rgb[0] * 1.06 ? (rgb.map((v, i) => v * [0.3, 0.32, 0.4][i]!) as RgbColor) : null), { materialMatch: /_head$/ });
/** The words on the chest and the cap go. */
const plainPatch = (person: THREE.Object3D) => {
  paintClothes(person, (p, rgb) => (p.y > 1.12 && Math.abs(p.x) < 0.22 && p.z > 0 && lum(rgb) > 95 ? [24, 25, 28] : null));
  paintClothes(person, (_, rgb) => (lum(rgb) > 60 ? [24, 25, 28] : null), { materialMatch: /_hat$/ });
};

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
  /** Someone else's head. */
  head?: string;
  wear?: (person: THREE.Object3D) => void;
  /** Left at home: pieces of the body's own file, by the end of their material's name. */
  without?: "glasses" | "hat" | "pistol" | "helmet";
  hang?: "ears";
  /** Wears a staff pass with this name on it. */
  pass?: string;
}

const YELLOW: RgbColor = [214, 226, 42];
const ORANGE: RgbColor = [238, 104, 34];

export const ROLES = {
  handler: { label: "The dishonest baggage handler", body: "Construction_Male_08", head: "Male_Adult_09", wear: (p) => (brightVest(p, YELLOW), boots(p)), hang: "ears" },
  loader: { label: "Baggage handler", body: "Construction_Male_07", head: "Male_Adult_16", wear: (p) => (brightVest(p, YELLOW), boots(p)), hang: "ears" },
  sorter: { label: "Baggage handler", body: "Construction_Female_01", head: "Female_Adult_13", wear: (p) => (brightVest(p, YELLOW), boots(p)), hang: "ears" },
  driver: { label: "Tug driver", body: "Construction_Male_02", head: "Male_Adult_07", wear: (p) => hiVis(p, ORANGE), hang: "ears" },
  officer: { label: "Security officer", body: "Security_Male_01" },
  screener: { label: "Security officer", body: "Security_Female_01", without: "pistol" },
  captain: { label: "Captain", body: "Pilot_Male_01" },
  copilot: { label: "First officer", body: "Pilot_Female_01", without: "hat" },
  steward: { label: "Cabin crew", body: "Business_Male_02" },
  stewardess: { label: "Cabin crew", body: "Business_Female_03", wear: navySkirt },
  checkinAgent: { label: "Check-in agent", body: "Business_Female_02", without: "glasses", wear: (p) => void dyeTop(p, { top: AIRLINE.navy, contrast: 0.7 }), pass: "M. SOLBERG" },
  gateAgent: { label: "Gate agent", body: "Business_Male_06", pass: "J. ABARA" },
  agent: { label: "Federal agent", body: "Business_Male_05" },
  agentTwo: { label: "Federal agent", body: "Business_Female_04" },
  agentThree: { label: "Federal agent", body: "Business_Male_04" },
  controller: { label: "Control room operator", body: "Business_Male_03" },
  clerk: { label: "Cargo clerk", body: "Business_Male_06", wear: (p) => hiVis(p, YELLOW, 1.0), pass: "T. KOVAC" },
  collector: { label: "Driver at the cargo counter", body: "Delivery_Male_01" },
  police: { label: "Airport police officer", body: "Police_Male_01", wear: (p) => (dark(p, [0.4, 0.42, 0.5]), darkCap(p)) },
  policeTwo: { label: "Airport police sergeant", body: "Police_Male_03" },
  policewoman: { label: "Airport police officer", body: "Security_Female_01", head: "Female_Adult_12", wear: plainPatch },
  tactical: { label: "Armed response officer", body: "Police_Female_01" },
  agentVest: { label: "Federal agent in a police vest", body: "Police_Male_06" },
  medic: { label: "Paramedic", body: "Medical_Male_02" },
  medicTwo: { label: "Paramedic", body: "Medical_Female_03" },
  firefighter: { label: "Airport firefighter", body: "Fire_Male_01" },
  firefighterTwo: { label: "Airport firefighter", body: "Fire_Male_03" },
  marshaller: { label: "Aircraft marshaller", body: "Construction_Male_02", head: "Male_Adult_08", wear: (p) => hiVis(p, YELLOW), hang: "ears" },
  border: { label: "Passport officer", body: "Security_Male_01", head: "Male_Adult_14" },
  borderTwo: { label: "Passport officer", body: "Security_Female_01", head: "Female_Adult_08", without: "pistol", wear: plainPatch },
  customs: { label: "Customs officer", body: "Security_Male_01", head: "Male_Adult_17" },
  towerController: { label: "Tower controller", body: "Business_Male_06", head: "Male_Adult_12", pass: "S. LINDQVIST" },
  towerControllerTwo: { label: "Tower controller", body: "Business_Female_04", pass: "E. MARSH" },
  mechanic: { label: "Aircraft mechanic", body: "Construction_Male_08", without: "helmet", head: "Male_Adult_04", wear: (p) => (brightVest(p, ORANGE), boots(p)) },
  cleaner: { label: "Cleaner", body: "Construction_Female_01", without: "helmet", head: "Female_Adult_09", wear: (p) => (brightVest(p, YELLOW), boots(p)) },
  hijacker: { label: "The hijacker", body: "Male_Adult_11" },
  passenger1: { label: "Passenger", body: "Male_Adult_02" },
  passenger2: { label: "Passenger", body: "Male_Adult_03" },
  passenger3: { label: "Passenger", body: "Male_Adult_04" },
  passenger4: { label: "Passenger", body: "Male_Adult_06" },
  passenger5: { label: "Passenger", body: "Male_Adult_12" },
  passenger6: { label: "Passenger", body: "Male_Adult_14" },
  passenger7: { label: "Passenger", body: "Male_Adult_17" },
  passenger8: { label: "Passenger", body: "Female_Adult_01" },
  passenger9: { label: "Passenger", body: "Female_Adult_05" },
  passenger10: { label: "Passenger", body: "Female_Adult_06" },
  passenger11: { label: "Passenger", body: "Female_Adult_08" },
  passenger12: { label: "Passenger", body: "Female_Adult_09" },
  passenger13: { label: "Passenger", body: "Female_Adult_12" },
  child1: { label: "Child", body: "Female_Child_01" },
  child2: { label: "Child", body: "Male_Child_01" },
} as const satisfies Record<string, Role>;
export type RoleName = keyof typeof ROLES;

/** Free UAL motion clips, by what a person is doing. */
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

/** Kit pieces as one movable group, for something a person carries. */
export async function built(draw: (k: Kit) => void) {
  const k = new Kit();
  draw(k);
  const set = await loadMaterials(k.keys);
  return new THREE.Group().add(...k.build(set.get));
}

/** Hangs a thing on a bone, `at` in metres from it along the body's own left, up and forward while it stands in its bind pose. */
function hang(person: THREE.Object3D, boneName: string, thing: THREE.Object3D, at: readonly [number, number, number]) {
  const bone = person.getObjectByName(`mixamorig${boneName}`);
  if (!bone) throw new Error(`${person.name} has no bone ${boneName}`);
  person.updateMatrixWorld(true);
  const p = bone.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(...at));
  thing.position.copy(p);
  thing.updateMatrixWorld(true);
  bone.attach(thing);
}

/** Staff pass on a ribbon round the neck, laid on the chest wherever this body's cloth is. */
async function wearPass(person: THREE.Object3D, holder: Holder) {
  person.updateMatrixWorld(true);
  const [neck, spine] = ["Neck", "Spine2"].map((name) => person.getObjectByName(`mixamorig${name}`)!);
  const cloth = person.getObjectsByProperty("isSkinnedMesh", true).filter((o) => /_body$/.test((o as unknown as THREE.SkinnedMesh<THREE.BufferGeometry, THREE.Material>).material.name));
  const y0 = neck!.getWorldPosition(new THREE.Vector3()).y;
  const ray = new THREE.Raycaster();
  let z = 0.12;
  const chest = (x: number, y: number) => {
    ray.set(new THREE.Vector3(x, y, 1), new THREE.Vector3(0, 0, -1));
    z = ray.intersectObjects(cloth, false)[0]?.point.z ?? z;
    // The belly comes forward once the body leaves its bind pose, so the ribbon hangs further out the lower it gets.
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

/** A person in uniform. `size` caps the pictures: 2048 for a face near the lens, 1024 for everyone else. `indoors` leaves the ear defenders off. */
export async function makePerson(name: RoleName, size = 1024, indoors = false): Promise<Performer> {
  const role: Role = ROLES[name];
  const look = { realism: { groomHair: true }, maxTextureSize: size };
  const person = await castPerson(worldUrl(`cast/${role.body}.glb`), look);
  if (role.head) {
    swapHead(person, await castPerson(worldUrl(`cast/${role.head}.glb`), look));
    matchSkinTone(person);
  }
  // Ground staff wear ear defenders, not the hard hats Rocketbox gives its workers.
  const without = role.without ?? (role.hang === "ears" ? "helmet" : undefined);
  if (without) for (const o of person.getObjectsByProperty("isSkinnedMesh", true)) if ((o as unknown as THREE.SkinnedMesh<THREE.BufferGeometry, THREE.Material>).material.name.endsWith(`_${without}`)) o.removeFromParent();
  role.wear?.(person);
  person.name = role.label;
  if (role.hang === "ears" && !indoors) hang(person, "Head", await built((k) => earDefenders(k)), [0, 0.075, 0.015]);
  if (role.pass) await wearPass(person, { face: name, name: role.pass, job: role.label });
  person.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    o.castShadow = o.receiveShadow = true;
    o.frustumCulled = false;
  });
  return person;
}

export interface Extra {
  role: RoleName;
  /** Standing or sitting: where, facing (0 is +z) and what they do. Give `cues` instead for a walk. */
  at?: Cue["at"];
  yaw?: number;
  act?: Act;
  cues?: (Cue & { act: Act })[];
  seed?: number;
  size?: number;
  /** Ear defenders left off. */
  indoors?: boolean;
  /** Label of the vehicle this person moves with; `at` and `yaw` are then in its own metres. */
  rides?: string;
  /** Runs after the motion clip: hands onto things, eyes onto someone, things into hands. */
  pose?: (body: Puppet, t: number, person: Performer) => void;
  /** Built once with the person, for `pose` to move. */
  bring?: (person: Performer, parent: THREE.Object3D) => Promise<(body: Puppet, t: number) => void>;
}

export interface People {
  group: THREE.Group;
  objects: [THREE.Object3D, string][];
  warnings: string[];
  update: (t: number) => void;
  dispose: () => void;
}

/** `vehicles` are the objects an extra may ride, by label. */
export async function makePeople(extras: readonly Extra[], vehicles: readonly (readonly [THREE.Object3D, string])[] = []): Promise<People> {
  const group = new THREE.Group();
  group.name = "People";
  const everyone = await Promise.all(
    extras.map(async (x, i) => {
      const person = await makePerson(x.role, x.size, x.indoors);
      const vehicle = x.rides ? vehicles.find(([, label]) => label === x.rides)?.[0] : undefined;
      if (x.rides && !vehicle) throw new Error(`airport: ${person.name} rides "${x.rides}", which is not in this area`);
      const seat = new THREE.Group();
      seat.matrixAutoUpdate = false;
      group.add(seat.add(person));
      const cues = x.cues ?? [{ t: 0, at: x.at ?? [0, 0], yaw: x.yaw ?? 0, act: x.act ?? "stand" }];
      const playing = perform(person, await acts([...new Set(cues.map((c) => c.act as Act))]), cues, { seed: x.seed ?? i + 1 });
      const body = puppet(person);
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
          playing.at(t);
          body.begin();
          x.pose?.(body, t, person);
          brought?.(body, t);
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
