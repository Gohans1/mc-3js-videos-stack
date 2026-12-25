import { castCanine, corgiAction, type CorgiActionName, twinCanine, WOLF_PACK_TONES, wolfAction, type WolfActionName } from "real-actor/canine";
import { CROCODILE_CLIPS, CROCODILE_TONES, type CrocodilePose, loadCrocodile } from "real-actor/crocodile";
import { setFurPixelScale, setFurTime } from "real-actor/fur";
import { castHerd, poseHerd } from "real-actor/kudu";
import { castLion, lionPreset, mouthOfLion, poseLion } from "real-actor/lion";
import { createAnimalEyeball, createAnimalEyelids, createEyeball, groundPaws, poseCanine } from "real-actor/quadruped";
import { travel } from "real-actor/travel";
import { deerStandIn } from "repo/packages/real-actor/test/animal-stand-ins";
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

import { area, each, eachTime, mesh, plain, shadowed, swatch, v, type V3 } from "../kit";
import { display } from "../shelf";
import type { Scene, Stage } from "../stage";
import { type Flesh, fleshed, type Joint, paired, skeletonOf, skinned, stick, swinging } from "../stand-in";

const at = (module: string) => area("real-actor", module);

type Act = (t: number) => void;
type Beast = { root: THREE.Object3D; act: Act };

const beast = (module: string, id: string, names: string[], cast: (stage: Stage) => Promise<Beast>, times = [0.4, 1.4], from: V3 = [0.9, 0.2, 0.6]) =>
  at(module)(id, names, async (stage) => {
    const { root, act } = await cast(stage);
    setFurPixelScale(stage.height);
    act(times[0]!);
    await display(stage, shadowed(root), { from });
    return eachTime(stage, (t) => {
      setFurTime(t);
      act(t);
    });
  }, times);

/** `[plan of the wolf or corgi]`: feet on 0, one unit is `size` metres, as `CANINE_SPECS` measures eyes and nose. */
const CANINES: Record<"wolf" | "corgi", { size: number; hide: number; joints: Joint[]; flesh: Flesh[] }> = {
  wolf: {
    size: 0.78,
    hide: 0xb8a48a,
    joints: [
      ["pelvis", null, [0, 0.7, -0.35]], ["spine_01", "pelvis", [0, 0.72, -0.15]], ["spine_02", "spine_01", [0, 0.73, 0.05]], ["chest", "spine_02", [0, 0.72, 0.25]],
      ["neck_01", "chest", [0, 0.8, 0.4]], ["neck_02", "neck_01", [0, 0.9, 0.52]], ["head", "neck_02", [0, 0.97, 0.63]], ["jaw", "head", [0, 0.93, 0.7]],
      ["tail_01", "pelvis", [0, 0.72, -0.5]], ["tail_02", "tail_01", [0, 0.64, -0.6]], ["tail_03", "tail_02", [0, 0.54, -0.68]], ["tail_04", "tail_03", [0, 0.44, -0.74]],
      ...paired<Joint>([
        ["ear#", "head", [0.07, 1.09, 0.62]],
        ["upperarm#", "chest", [0.11, 0.66, 0.27]], ["forearm#", "upperarm#", [0.11, 0.42, 0.22]], ["hand#", "forearm#", [0.11, 0.12, 0.26]], ["fore_toes#", "hand#", [0.11, 0.05, 0.31]],
        ["thigh#", "pelvis", [0.1, 0.66, -0.35]], ["shin#", "thigh#", [0.1, 0.4, -0.29]], ["foot#", "shin#", [0.1, 0.14, -0.4]], ["hind_toes#", "foot#", [0.1, 0.05, -0.34]],
      ]),
    ],
    flesh: [
      ["pelvis", [0, 0.7, -0.42], [0, 0.7, -0.15], 0.13, 0.13], ["spine_01", [0, 0.7, -0.18], [0, 0.69, 0.06], 0.13, 0.15], ["chest", [0, 0.68, 0.04], [0, 0.7, 0.3], 0.15, 0.16],
      ["neck_01", [0, 0.74, 0.3], [0, 0.9, 0.52], 0.14, 0.12], ["neck_02", [0, 0.88, 0.5], [0, 0.97, 0.63], 0.12, 0.11],
      ["head", [0, 0.99, 0.66], [0, 0.95, 0.89], 0.13, 0.05], ["jaw", [0, 0.91, 0.7], [0, 0.9, 0.86], 0.05, 0.03],
      ["tail_01", [0, 0.72, -0.5], [0, 0.64, -0.6], 0.045], ["tail_02", [0, 0.64, -0.6], [0, 0.54, -0.68], 0.05], ["tail_03", [0, 0.54, -0.68], [0, 0.44, -0.74], 0.05], ["tail_04", [0, 0.44, -0.74], [0, 0.34, -0.78], 0.045, 0.02],
      ...paired<Flesh>([
        ["ear#", [0.07, 1.07, 0.63], [0.085, 1.21, 0.62], 0.035, 0.01],
        ["upperarm#", [0.11, 0.66, 0.27], [0.11, 0.42, 0.22], 0.075, 0.05], ["forearm#", [0.11, 0.42, 0.22], [0.11, 0.12, 0.26], 0.045, 0.032], ["hand#", [0.11, 0.12, 0.26], [0.11, 0.05, 0.31], 0.035, 0.045],
        ["thigh#", [0.1, 0.66, -0.35], [0.1, 0.4, -0.29], 0.1, 0.06], ["shin#", [0.1, 0.4, -0.29], [0.1, 0.14, -0.4], 0.055, 0.034], ["foot#", [0.1, 0.14, -0.4], [0.1, 0.05, -0.34], 0.034, 0.045],
      ]),
    ],
  },
  corgi: {
    size: 0.25,
    hide: 0xc98a50,
    joints: [
      ["pelvis", null, [0, 0.86, -0.5]], ["spine_01", "pelvis", [0, 0.87, -0.2]], ["spine_02", "spine_01", [0, 0.87, 0.05]], ["chest", "spine_02", [0, 0.88, 0.3]],
      ["neck_01", "chest", [0, 1.08, 0.5]], ["neck_02", "neck_01", [0, 1.27, 0.6]], ["head", "neck_02", [0, 1.45, 0.7]], ["jaw", "head", [0, 1.34, 0.86]],
      ["tail_01", "pelvis", [0, 0.91, -0.72]], ["tail_02", "tail_01", [0, 1.05, -0.98]], ["tail_03", "tail_02", [0, 1.29, -1.14]], ["tail_04", "tail_03", [0, 1.55, -1.1]],
      ...paired<Joint>([
        ["ear#", "head", [0.17, 1.72, 0.7]],
        ["upperarm#", "chest", [0.2, 0.74, 0.32]], ["forearm#", "upperarm#", [0.2, 0.46, 0.27]], ["hand#", "forearm#", [0.2, 0.17, 0.32]], ["fore_toes#", "hand#", [0.2, 0.08, 0.4]],
        ["thigh#", "pelvis", [0.2, 0.76, -0.5]], ["shin#", "thigh#", [0.2, 0.48, -0.42]], ["foot#", "shin#", [0.2, 0.18, -0.55]], ["hind_toes#", "foot#", [0.2, 0.08, -0.46]],
      ]),
    ],
    flesh: [
      ["pelvis", [0, 0.86, -0.55], [0, 0.85, -0.2], 0.27, 0.29], ["spine_01", [0, 0.85, -0.2], [0, 0.84, 0.1], 0.29, 0.3], ["chest", [0, 0.84, 0.08], [0, 0.88, 0.36], 0.3, 0.29],
      ["neck_01", [0, 0.95, 0.4], [0, 1.27, 0.6], 0.26, 0.23], ["neck_02", [0, 1.25, 0.58], [0, 1.45, 0.7], 0.23, 0.22],
      ["head", [0, 1.52, 0.72], [0, 1.52, 1.08], 0.28, 0.1], ["jaw", [0, 1.36, 0.86], [0, 1.39, 1.06], 0.09, 0.06],
      ...paired<Flesh>([
        ["ear#", [0.17, 1.72, 0.7], [0.24, 2.02, 0.68], 0.08, 0.025],
        ["upperarm#", [0.2, 0.74, 0.32], [0.2, 0.46, 0.27], 0.13, 0.1], ["forearm#", [0.2, 0.46, 0.27], [0.2, 0.17, 0.32], 0.09, 0.075], ["hand#", [0.2, 0.17, 0.32], [0.2, 0.08, 0.4], 0.075, 0.08],
        ["thigh#", [0.2, 0.76, -0.5], [0.2, 0.48, -0.42], 0.18, 0.11], ["shin#", [0.2, 0.48, -0.42], [0.2, 0.18, -0.55], 0.1, 0.075], ["foot#", [0.2, 0.18, -0.55], [0.2, 0.08, -0.46], 0.075, 0.08],
      ]),
    ],
  },
};

const sized = (size: number, [x, y, z]: V3): V3 => [x * size, y * size, z * size];

async function canine(kind: "wolf" | "corgi") {
  const { size, hide, joints, flesh } = CANINES[kind];
  const model = skeletonOf(joints.map(([name, parent, spot]) => [name, parent, sized(size, spot)]));
  const skin = fleshed(model, flesh.map(([bone, from, to, thick, thin = thick]) => [bone, sized(size, from), sized(size, to), thick * size, thin * size]), Object.assign(plain(hide, 0.9), { name: `${kind}_body` }));
  skin.name = "Body";
  return castCanine(kind, kind, { loadModel: async () => model });
}

/** Lion bones carry a number at the end, as the model's exporter left them; the package takes it off again. */
const LION_JOINTS: Joint[] = [
  ["pelvis", null, [0, 0.82, -0.5]], ["spine_01", "pelvis", [0, 0.84, -0.15]], ["chest", "spine_01", [0, 0.84, 0.3]],
  ["neck_01", "chest", [0, 0.92, 0.5]], ["neck_02", "neck_01", [0, 0.99, 0.65]], ["neck_03", "neck_02", [0, 1.04, 0.78]], ["head", "neck_03", [0, 1.08, 0.9]],
  ["jaw", "head", [0, 1.02, 0.97]], ["lip_lower", "head", [0, 0.99, 1.15]], ["muzzle_snarl", "head", [0, 1.06, 1.12]],
  ...Array.from({ length: 9 }, (_, i): Joint => [`tail_0${i + 1}`, i ? `tail_0${i}` : "pelvis", [0, 0.84 - i * 0.055, -0.72 - i * 0.06]]),
  ...paired<Joint>([
    ["eye#", "head", [0.066, 1.165, 1.03]], ["eyelid_upper#", "head", [0.066, 1.18, 1.03]], ["eyelid_lower#", "head", [0.066, 1.15, 1.03]],
    ["ear_01#", "head", [0.12, 1.22, 0.9]], ["lip_upper#", "head", [0.04, 1.03, 1.17]], ["cheek#", "head", [0.07, 1.06, 1.1]],
    ["upperarm#", "chest", [0.15, 0.72, 0.42]], ["forearm#", "upperarm#", [0.15, 0.42, 0.36]], ["hand#", "forearm#", [0.15, 0.1, 0.42]],
    ["thigh#", "pelvis", [0.14, 0.74, -0.5]], ["shin#", "thigh#", [0.14, 0.44, -0.4]], ["foot#", "shin#", [0.14, 0.12, -0.56]],
  ]),
];
const LION_BODY: Flesh[] = [
  ["pelvis", [0, 0.78, -0.58], [0, 0.79, -0.2], 0.17, 0.18], ["spine_01", [0, 0.79, -0.2], [0, 0.78, 0.12], 0.18, 0.21], ["chest", [0, 0.78, 0.1], [0, 0.8, 0.42], 0.21, 0.22],
  ["neck_01", [0, 0.86, 0.42], [0, 0.99, 0.65], 0.2, 0.17], ["neck_02", [0, 0.98, 0.63], [0, 1.05, 0.8], 0.17, 0.15],
  ...Array.from({ length: 9 }, (_, i): Flesh => [`tail_0${i + 1}`, [0, 0.84 - i * 0.055, -0.72 - i * 0.06], [0, 0.785 - i * 0.055, -0.78 - i * 0.06], 0.03 - i * 0.0015]),
  ...paired<Flesh>([
    ["upperarm#", [0.15, 0.72, 0.42], [0.15, 0.42, 0.36], 0.11, 0.075], ["forearm#", [0.15, 0.42, 0.36], [0.15, 0.1, 0.42], 0.07, 0.05], ["hand#", [0.15, 0.09, 0.42], [0.15, 0.06, 0.52], 0.055, 0.06],
    ["thigh#", [0.14, 0.74, -0.5], [0.14, 0.44, -0.4], 0.15, 0.08], ["shin#", [0.14, 0.44, -0.4], [0.14, 0.12, -0.56], 0.07, 0.048], ["foot#", [0.14, 0.1, -0.56], [0.14, 0.06, -0.45], 0.05, 0.058],
  ]),
];
const LION_HEAD: Flesh[] = [
  ["head", [0, 1.11, 0.93], [0, 1.07, 1.08], 0.15, 0.1], ["muzzle_snarl", [0, 1.065, 1.06], [0, 1.045, 1.16], 0.08, 0.07], ["jaw", [0, 0.99, 0.98], [0, 0.965, 1.14], 0.06, 0.045],
  ...paired<Flesh>([["ear_01#", [0.11, 1.21, 0.9], [0.15, 1.28, 0.89], 0.045, 0.03]]),
];

/** Flat hair cards round the neck, eight rows from root to tip: the mane grows one lock along each. */
function maneCards(): THREE.BufferGeometry {
  const cards = Array.from({ length: 180 }, (_, i) => {
    const along = (i * 0.618) % 1;
    const turn = i * 2.39996;
    const out = v(Math.sin(turn), Math.cos(turn), 0);
    const root = v(0, 0.9 + 0.17 * along, 0.42 + 0.46 * along).addScaledVector(out, 0.19 - 0.03 * along);
    const way = out.clone().multiplyScalar(0.55).add(v(0, -0.55, -0.6)).normalize();
    const across = v(0, 0, 0).crossVectors(way, out).normalize();
    const card = new THREE.PlaneGeometry(1, 1, 1, 7);
    const [spots, uv] = [card.getAttribute("position"), card.getAttribute("uv")];
    for (let k = 0; k < spots.count; k++) {
      const down = uv.getY(k);
      const spot = root.clone().addScaledVector(way, down * (0.2 + 0.08 * ((i * 0.37) % 1))).addScaledVector(across, spots.getX(k) * 0.05);
      spots.setXYZ(k, spot.x, spot.y, spot.z);
      uv.setY(k, down * 0.499);
    }
    card.computeVertexNormals();
    return card;
  });
  return mergeGeometries(cards);
}

async function lion() {
  const numbered = (name: string) => `${name}_0`;
  const model = skeletonOf(LION_JOINTS.map(([name, parent, spot]) => [numbered(name), parent && numbered(parent), spot]));
  const hide = (part: string, colour: number) => new THREE.MeshPhysicalMaterial({ name: `male_lion_${part}`, color: colour, roughness: 0.9 });
  const onLion = (flesh: Flesh[]) => flesh.map(([bone, ...rest]): Flesh => [numbered(bone), ...rest]);
  fleshed(model, onLion(LION_HEAD), hide("head", 0xffffff));
  fleshed(model, onLion(LION_BODY), hide("body", 0xffffff));
  skinned(model, paired<Joint>([["eye#", null, [0.066, 1.165, 1.03]]]).map(([bone, , spot]) => [numbered(bone), new THREE.SphereGeometry(0.024, 24, 16).translate(...spot)]), hide("eye", 0xb07a2a));
  skinned(model, [[numbered("neck_02"), maneCards()]], hide("mane_cards", 0x6a4526));
  const step = (angle: number) => Object.fromEntries([["upperarmL", 0], ["upperarmR", 0.5], ["thighL", 0.5], ["thighR", 0]].map(([bone, phase]) => [numbered(String(bone)), [angle, Number(phase)] as [number, number]]));
  model.animations = [swinging("Idle_Breathe", 2, { [numbered("chest")]: [0.03] }), swinging("Walk", 1, step(0.4)), swinging("Run_Gallop", 0.6, step(0.8)), swinging("Attack_Pounce", 3, step(0.6))];
  const colours: Record<string, string> = { "head.jpg": "#b98d5c", "body.jpg": "#b48655", "head-fur.png": "#ffffff" };
  return castLion("lion", {
    loadModel: async () => model,
    loadTexture: async (url) => swatch(colours[url.split("/").at(-1)!]!),
  });
}

/** The package's own stand-in deer has the bones and gaits; here it gets a body, a head and antlers. */
function kudu() {
  const { model } = deerStandIn();
  const hide = (name: string, color: number) => new THREE.MeshPhysicalMaterial({ name, color, roughness: 0.95 });
  const legs = [["LF", "015", "016", "017", 0.2, 0.5], ["RF", "031", "032", "033", -0.2, 0.5], ["LB", "03", "04", "05", 0.2, -0.5], ["RB", "07", "08", "09", -0.2, -0.5]] as const;
  fleshed(model, [
    ["RigPelvis_02", [0, 1.02, -0.55], [0, 1, 0.1], 0.21, 0.22], ["RigChest_013", [0, 1, 0.05], [0, 1.04, 0.5], 0.22, 0.21], ["RigNeck1_019", [0, 1.1, 0.6], [0, 1.4, 1.05], 0.13, 0.09],
    ...legs.flatMap(([leg, upper, lower, end, x, z]): Flesh[] => [
      [`Rig${leg}Leg1_${upper}`, [x, 1, z], [x, 0.2, z], 0.1, 0.05], [`Rig${leg}Leg2_${lower}`, [x, 0.2, z], [x, -0.6, z], 0.05, 0.035], [`Rig${leg}Leg3_${end}`, [x, -0.6, z], [x, -0.6, z + 0.08], 0.045],
    ]),
  ], hide("Body", 0x9c7f63));
  fleshed(model, [["RigHead_00", [0, 1.42, 1.08], [0, 1.36, 1.38], 0.1, 0.055], ["RigHead_00", [0.09, 1.5, 1.04], [0.24, 1.56, 1.0], 0.045, 0.02], ["RigHead_00", [-0.09, 1.5, 1.04], [-0.24, 1.56, 1.0], 0.045, 0.02]], hide("Head", 0x8f7359));
  const antlers = mesh(mergeGeometries([stick([0.06, 0.1, 0], [0.07, 0.2, -0.03], 0.02), stick([-0.06, 0.1, 0], [-0.07, 0.2, -0.03], 0.02)]), hide("Chifre", 0x4a3828));
  model.getObjectByName("RigHead_00")!.add(antlers);
  return model;
}
const herd = (count: number, bulls: number[], coat: "kudu" | "elk" = "kudu") => castHerd(count, bulls, { coat, loadModel: async () => kudu() });

/** In the model's own units: 4.69 of them make the metres of a real animal. */
function crocodile() {
  const down = (i: number) => 0.1 - i * 0.006;
  const model = skeletonOf([
    ["Root", null, [0, 0, 0]], ["Sacrum", "Root", [0, 0.1, -0.08]],
    ["Dorsal_01", "Sacrum", [0, 0.105, 0]], ["Dorsal_02", "Dorsal_01", [0, 0.105, 0.06]], ["Dorsal_03", "Dorsal_02", [0, 0.105, 0.12]],
    ["Cervical_01", "Dorsal_03", [0, 0.105, 0.17]], ["Cervical_02", "Cervical_01", [0, 0.103, 0.21]], ["Skull", "Cervical_02", [0, 0.1, 0.25]], ["Mandible", "Skull", [0, 0.088, 0.26]],
    ...Array.from({ length: 10 }, (_, i): Joint => [`Caudal_${String(i + 1).padStart(2, "0")}`, i ? `Caudal_${String(i).padStart(2, "0")}` : "Sacrum", [0, down(i), -0.12 - i * 0.042]]),
    ...paired<Joint>([
      ["Ribs#", "Dorsal_02", [0.03, 0.1, 0.06]], ["Eyelid_Upper#", "Skull", [0.024, 0.125, 0.28]], ["Nictitating_Membrane#", "Skull", [0.024, 0.122, 0.28]],
      ["Humerus#", "Dorsal_03", [0.05, 0.09, 0.12]], ["Radius_Ulna#", "Humerus#", [0.09, 0.055, 0.11]], ["Manus#", "Radius_Ulna#", [0.1, 0.018, 0.12]],
      ["Femur#", "Sacrum", [0.05, 0.09, -0.07]], ["Tibia_Fibula#", "Femur#", [0.095, 0.055, -0.06]], ["Pes#", "Tibia_Fibula#", [0.105, 0.018, -0.08]],
    ]),
  ]);
  const part = (name: string, color: number) => new THREE.MeshStandardMaterial({ name: `Nile_Crocodile_${name}`, color, roughness: 0.8 });
  fleshed(model, [
    ["Sacrum", [0, 0.09, -0.12], [0, 0.088, 0], 0.052, 0.066], ["Dorsal_02", [0, 0.088, -0.01], [0, 0.09, 0.1], 0.066, 0.064], ["Dorsal_03", [0, 0.09, 0.09], [0, 0.096, 0.17], 0.064, 0.05],
    ["Cervical_01", [0, 0.096, 0.16], [0, 0.1, 0.25], 0.05, 0.042], ["Skull", [0, 0.105, 0.26], [0, 0.098, 0.43], 0.036, 0.015], ["Mandible", [0, 0.082, 0.26], [0, 0.081, 0.42], 0.026, 0.011],
    ...Array.from({ length: 10 }, (_, i): Flesh => [`Caudal_${String(i + 1).padStart(2, "0")}`, [0, down(i) - 0.01, -0.11 - i * 0.042], [0, down(i + 1) - 0.01, -0.16 - i * 0.042], 0.05 - i * 0.0044, 0.046 - i * 0.0044]),
    ...paired<Flesh>([
      ["Eyelid_Upper#", [0.022, 0.128, 0.27], [0.022, 0.127, 0.29], 0.011],
      ["Humerus#", [0.045, 0.09, 0.12], [0.09, 0.055, 0.11], 0.024, 0.018], ["Radius_Ulna#", [0.09, 0.055, 0.11], [0.1, 0.018, 0.12], 0.018, 0.013], ["Manus#", [0.1, 0.012, 0.12], [0.112, 0.01, 0.155], 0.014, 0.01],
      ["Femur#", [0.045, 0.09, -0.07], [0.095, 0.055, -0.06], 0.028, 0.02], ["Tibia_Fibula#", [0.095, 0.055, -0.06], [0.105, 0.018, -0.08], 0.02, 0.014], ["Pes#", [0.105, 0.012, -0.08], [0.12, 0.01, -0.04], 0.015, 0.01],
    ]),
  ], part("Body", 0x6e7846));
  skinned(model, paired<Joint>([["Skull", null, [0.029, 0.124, 0.283]]]).map(([bone, , spot]) => [bone, new THREE.SphereGeometry(0.009, 20, 14).translate(...spot)]), part("Eye", 0x3a3518));
  fleshed(model, [["Mandible", [0, 0.09, 0.28], [0, 0.088, 0.39], 0.014, 0.008]], part("Tongue", 0xc08a7a));
  const lids = { Nictitating_MembraneL: [0.1], Nictitating_MembraneR: [0.1] } as Record<string, [number, number?]>;
  const gait = { HumerusL: [0.45], HumerusR: [0.45, 0.5], FemurL: [0.45, 0.5], FemurR: [0.45] } as Record<string, [number, number?]>;
  model.animations = [
    swinging(CROCODILE_CLIPS.idle, 8, { Sacrum: [0.02], ...lids }),
    swinging(CROCODILE_CLIPS.walk, 1.3333, { ...gait, ...lids }),
    swinging(CROCODILE_CLIPS.swim, 1, { Sacrum: [0.12], Caudal_03: [0.25, 0.2], Caudal_06: [0.35, 0.4] }, [0, 1, 0]),
    swinging(CROCODILE_CLIPS.bask, 6, { Mandible: [0.3] }),
    swinging(CROCODILE_CLIPS.lunge, 2, { Cervical_01: [-0.25], Mandible: [0.4] }),
    swinging(CROCODILE_CLIPS.thrash, 2, { Sacrum: [1.2] }, [0, 0, 1]),
  ];
  return model;
}

const croc = (id: string, tone: keyof typeof CROCODILE_TONES, pose: (t: number) => Partial<CrocodilePose>, times?: number[]) =>
  beast("crocodile", id, ["loadCrocodile", "CROCODILE_TONES", "CROCODILE_CLIPS"], async () => {
    const made = await loadCrocodile({ tone, loadModel: async () => crocodile() });
    return { root: made.root, act: (t) => made.pose({ x: 0, y: 0, z: 0, yaw: 0, ...pose(t) }) };
  }, times, [0.8, 0.45, 0.7]);

const WOLF_ACTIONS: WolfActionName[] = ["walk", "sit", "lie", "raiseHead"];
const CORGI_ACTIONS: CorgiActionName[] = ["happy", "wag", "sit"];
const LION_POSES = ["snarl", "roar", "stalk", "charge", "idle"] as const;

export const scenes: Scene[] = [
  ...each(WOLF_ACTIONS, (action) =>
    beast("canine", `wolf/${action}`, ["castCanine", "CANINE_SPECS", "wolfAction", "real-actor/quadruped#poseCanine"], async () => {
      const wolf = await canine("wolf");
      return { root: wolf.root, act: (t) => poseCanine(wolf, wolfAction(action, t)) };
    }),
  ),
  ...each(CORGI_ACTIONS, (action) =>
    beast("canine", `corgi/${action}`, ["castCanine", "CANINE_SPECS", "corgiAction", "growBrush", "real-actor/quadruped#poseCanine"], async () => {
      const corgi = await canine("corgi");
      return { root: corgi.root, act: (t) => poseCanine(corgi, corgiAction(action, t)) };
    }),
  ),
  beast("canine", "pack", ["twinCanine", "WOLF_PACK_TONES", "real-actor/quadruped#groundPaws"], async () => {
    const leader = await canine("wolf");
    const pack = [leader, ...WOLF_PACK_TONES.slice(0, 2).map(({ share, tone }, i) => twinCanine(`wolf ${i + 2}`, leader, share, tone))];
    const under = groundPaws(pack, () => 0);
    return {
      root: new THREE.Group().add(...pack.map(({ root }) => root), under.mesh),
      act: (t) => {
        pack.forEach((wolf, i) => poseCanine(wolf, wolfAction("walk", t + i * 0.3, { at: [i * 0.7, 0, i * -0.5] })));
        under.update();
      },
    };
  }),

  ...each(LION_POSES, (pose) =>
    beast("lion", pose, ["castLion", "poseLion", "lionPreset", "growLionMane", "growLionNape", "growLionBodyFur", "growLionFaceFur", "growLionWhiskers", "LION_MANE_GOLDEN"], async () => {
      const cat = await lion();
      return { root: cat.root, act: (t) => poseLion(cat, lionPreset(pose, t)) };
    }),
  ),
  beast("lion", "mouth", ["mouthOfLion"], async () => {
    const cat = await lion();
    const held = mesh(new THREE.SphereGeometry(0.05, 32, 24), plain(0xc0392b));
    return {
      root: new THREE.Group().add(cat.root, held),
      act: (t) => {
        poseLion(cat, lionPreset("roar", t));
        held.position.copy(mouthOfLion(cat));
      },
    };
  }),

  ...(["kudu", "elk"] as const).map((coat) =>
    beast("kudu", `herd/${coat}`, ["castHerd", "poseHerd", "poseKudu", "dressKudu"], async () => {
      const all = await herd(3, [0], coat);
      const clips = ["Walk", "Stand_Breathing_01", "Stand_Eating_01"] as const;
      return {
        root: new THREE.Group().add(...all.map(({ root }) => root)),
        act: (time) => poseHerd(all, (_, i) => ({ at: [i * 1.4, 0, i * -1.1], yaw: 0.3 * i, clip: clips[i]!, time, earFlick: 0.4, tail: [0.2, 0.3] })),
      };
    }),
  ),
  beast("travel", "kudu-crosses", ["travel"], async () => {
    const [one] = await herd(1, [0]);
    const way = travel(one!, [{ t: 0, at: [-1.5, -1] }, { t: 2.5, at: [0.8, 0.6] }, { t: 5, at: [1.4, 1.2], act: "graze" }], { seed: 4 });
    return { root: one!.root, act: (t) => void way.at(t) };
  }, [1.2, 2, 4.4]),

  ...each(Object.keys(CROCODILE_TONES) as (keyof typeof CROCODILE_TONES)[], (tone) => croc(`tone/${tone}`, tone, (t) => ({ walk: 1, walked: t * 0.6, bend: 0.3 * Math.sin(t) }))),
  croc("pose/swim", "olive", (t) => ({ swim: 1, swum: t, tailSway: 1, tailPhase: t * 5, waterLevel: 0.4 })),
  croc("pose/gape", "olive", (t) => ({ bask: 1, basked: t, gape: t / 1.4, headUp: 0.3, breath: t })),
  croc("pose/lunge", "dusky", (t) => ({ lunge: 1, lunged: t, headTurn: 0.4 })),
  croc("pose/death-roll", "dusky", (t) => ({ thrash: 1, thrashed: t, roll: t })),
  croc("pose/asleep", "pale", (t) => ({ sleep: t, sprawl: 1, headTurn: -0.5 }), [0, 1]),

  at("quadruped")("eyeballs", ["createEyeball", "createAnimalEyeball", "createAnimalEyelids"], async (stage) => {
    const left = createEyeball(0.5, 0xc8902a).eye;
    const right = createAnimalEyeball(0.5, 0x4a7a3a, { pupil: 0.4 });
    const lids = createAnimalEyelids(0.52, 0x5a4634, { upper: 0.5, lower: 0.3 });
    left.position.x = -0.65;
    const lidded = new THREE.Group().add(right, lids.group);
    lidded.position.x = 0.65;
    await display(stage, new THREE.Group().add(left, lidded), { from: [0, 0.1, 1], ground: false });
    return eachTime(stage, (blink) => lids.set(blink));
  }, [0, 0.6]),
];
