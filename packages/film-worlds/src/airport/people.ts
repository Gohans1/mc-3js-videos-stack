import { type ActSpec, castPerson, type Cue, type Feet, motionLibrary, perform, type Performer } from "real-actor/perform";
import { disposePersonClone } from "real-actor/person";
import { dyeTop, matchSkinTone, paintClothes, type RgbColor, swapHead } from "real-actor/wardrobe";
import * as THREE from "three";

import { puppet, type Puppet } from "../office-tower/body";
import { AIRLINE } from "./flights";
import { Kit } from "./kit";
import { loadMaterials } from "./materials";
import { earDefenders, lanyard } from "./things/props";
import { worldUrl } from "./url";

const lum = ([r, g, b]: RgbColor) => 0.3 * r + 0.59 * g + 0.11 * b;

/** High-visibility waistcoat with two silver bands, painted over whatever the trunk wears. */
function hiVis(person: THREE.Object3D, colour: RgbColor) {
  paintClothes(person, (p, rgb) => {
    if (p.y < 0.93 || p.y > 1.5 || Math.abs(p.x) > 0.235 - Math.max(0, p.y - 1.36) * 0.25) return null;
    if (p.z > 0 && Math.abs(p.x) < (p.y - 1.2) * 0.32) return null;
    const shade = Math.min(1.25, Math.max(0.55, lum(rgb) / 85));
    const band = Math.abs(p.y - 1.03) < 0.026 || Math.abs(p.y - 1.16) < 0.026 || (p.y > 1.16 && Math.abs(Math.abs(p.x) - 0.13) < 0.024);
    const c: RgbColor = band ? [205, 208, 210] : colour;
    return c.map((v) => Math.min(245, v * shade)) as RgbColor;
  });
}

interface Role {
  label: string;
  body: string;
  /** Someone else's head: Rocketbox workers wear hard hats, which airport staff do not. */
  head?: string;
  wear?: (person: THREE.Object3D) => void;
  hang?: "ears" | "pass";
}

const YELLOW: RgbColor = [214, 226, 42];
const ORANGE: RgbColor = [238, 104, 34];

export const ROLES = {
  handler: { label: "The dishonest baggage handler", body: "Construction_Male_08", head: "Male_Adult_09", hang: "ears" },
  loader: { label: "Baggage handler", body: "Construction_Male_07", head: "Male_Adult_16", hang: "ears" },
  sorter: { label: "Baggage handler", body: "Construction_Female_01", head: "Female_Adult_13", hang: "ears" },
  driver: { label: "Tug driver", body: "Construction_Male_02", head: "Male_Adult_07", wear: (p) => hiVis(p, ORANGE), hang: "ears" },
  officer: { label: "Security officer", body: "Security_Male_01" },
  screener: { label: "Security officer", body: "Security_Female_01" },
  captain: { label: "Captain", body: "Pilot_Male_01" },
  copilot: { label: "First officer", body: "Pilot_Female_01" },
  steward: { label: "Cabin crew", body: "Business_Male_02" },
  stewardess: { label: "Cabin crew", body: "Business_Female_03", wear: (p) => void dyeTop(p, { top: AIRLINE.navy, bottom: AIRLINE.navy, contrast: 0.7 }) },
  checkinAgent: { label: "Check-in agent", body: "Business_Female_02", wear: (p) => void dyeTop(p, { top: AIRLINE.navy, contrast: 0.7 }), hang: "pass" },
  gateAgent: { label: "Gate agent", body: "Business_Male_06", hang: "pass" },
  agent: { label: "Federal agent", body: "Business_Male_05" },
  agentTwo: { label: "Federal agent", body: "Business_Female_04" },
  agentThree: { label: "Federal agent", body: "Business_Male_04" },
  controller: { label: "Control room operator", body: "Business_Male_03" },
  clerk: { label: "Cargo clerk", body: "Business_Male_06", wear: (p) => hiVis(p, YELLOW), hang: "pass" },
  collector: { label: "Driver at the cargo counter", body: "Delivery_Male_01" },
  police: { label: "Airport police officer", body: "Police_Male_01" },
  policeTwo: { label: "Airport police officer", body: "Police_Male_04" },
  policewoman: { label: "Airport police officer", body: "Police_Female_01" },
  medic: { label: "Paramedic", body: "Medical_Male_01" },
  medicTwo: { label: "Paramedic", body: "Medical_Female_01" },
  firefighter: { label: "Airport firefighter", body: "Fire_Male_01" },
  firefighterTwo: { label: "Airport firefighter", body: "Fire_Male_03" },
  marshaller: { label: "Aircraft marshaller", body: "Construction_Male_02", head: "Male_Adult_08", wear: (p) => hiVis(p, YELLOW), hang: "ears" },
  border: { label: "Passport officer", body: "Security_Male_01", head: "Male_Adult_14" },
  borderTwo: { label: "Passport officer", body: "Security_Female_01", head: "Female_Adult_06" },
  customs: { label: "Customs officer", body: "Security_Male_01", head: "Male_Adult_17" },
  towerController: { label: "Tower controller", body: "Business_Male_06", head: "Male_Adult_12", hang: "pass" },
  towerControllerTwo: { label: "Tower controller", body: "Business_Female_04", hang: "pass" },
  mechanic: { label: "Aircraft mechanic", body: "Construction_Male_08", head: "Male_Adult_04", hang: "ears" },
  cleaner: { label: "Cleaner", body: "Construction_Female_01", head: "Female_Adult_09" },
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

async function built(draw: (k: Kit) => void) {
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

/** A person in uniform. `size` caps the pictures: 2048 for a face near the lens, 1024 for everyone else. */
export async function makePerson(name: RoleName, size = 1024): Promise<Performer> {
  const role: Role = ROLES[name];
  const look = { realism: { groomHair: true }, maxTextureSize: size };
  const person = await castPerson(worldUrl(`cast/${role.body}.glb`), look);
  if (role.head) {
    swapHead(person, await castPerson(worldUrl(`cast/${role.head}.glb`), look));
    matchSkinTone(person);
  }
  role.wear?.(person);
  person.name = role.label;
  if (role.hang === "ears") hang(person, "Head", await built((k) => earDefenders(k)), [0, 0.075, 0.015]);
  if (role.hang === "pass") hang(person, "Spine2", await built((k) => lanyard(k)), [0, 0.12, 0.13]);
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
      const person = await makePerson(x.role, x.size);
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
