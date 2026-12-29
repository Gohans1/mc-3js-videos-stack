import type * as THREE from "three";

export interface CastFiles {
  model: string;
  beside(rel: string): string;
}

export interface CastActor {
  root: THREE.Object3D;
  coats: readonly THREE.Object3D[];
  pose(action: string, time: number): void;
  dispose(): void;
}

export interface ActorEntry {
  id: string;
  source: string;
  title: string;
  about: string;
  importPath: string;
  usedIn: RegExp;
  files?: readonly string[];
  actions: Readonly<Record<string, string>>;
  cast(files: CastFiles): Promise<CastActor>;
}

const LION_ACTIONS = { idle: "Standing", growl: "Growl", snarl: "Snarl", roar: "Roar", stalk: "Stalking", charge: "Charge", pounce: "Pounce", rivalFaceOff: "Face-off" } as const;
const WOLF_ACTIONS = { walk: "Walking", sit: "Sitting", lie: "Lying", raiseHead: "Head raised", lowerHead: "Head lowered", petted: "Being petted", nuzzle: "Nuzzling" } as const;
const CORGI_ACTIONS = { eyeContact: "Eye contact", wag: "Wagging", happy: "Happy, lying", wiggle: "Wiggling", pant: "Panting", wavePaws: "Waving paws", sit: "Sitting", lie: "Lying", walk: "Walking" } as const;
const HERD_ACTIONS = { Stand_Breathing_01: "Standing", Stand_Eating_01: "Grazing", Walk: "Walking", Trot: "Trotting", Run: "Running", Sneak: "Sneaking", Sprint: "Sprinting" } as const;
const CROW_ACTIONS = { peck: "Pecking and hopping" } as const;
const FLIGHT_SECONDS = 4;
const FLIGHT_ACTIONS = { flap: "Flapping" } as const;
const EGRET_ACTIONS = { stand: "Standing" } as const;
const CROCODILE_ACTIONS = { idle: "Resting", bask: "Basking, mouth open", walk: "High walk", swim: "Swimming", lunge: "Bite lunge", thrash: "Death roll" } as const;

const LION_TEXTURES = ["textures/lion/head.jpg", "textures/lion/body.jpg", "textures/lion/head-fur.png"];

const lion = (tone: "LION_MANE_GOLDEN" | "LION_MANE_DARK", options: { body?: number; seed?: number } = {}) => async (files: CastFiles): Promise<CastActor> => {
  const real = await import("real-actor/lion");
  const rig = await real.castLion("Lion", { tone: real[tone], ...options, modelUrl: files.model, textureBase: files.beside("textures/lion") });
  return {
    root: rig.root,
    coats: rig.coats,
    pose: (action, time) => real.poseLion(rig, real.lionPreset(action as keyof typeof LION_ACTIONS, time, { yaw: 0 })),
    dispose() {
      rig.dispose();
      real.releaseGltfAssets();
      real.releaseLionTextures();
    },
  };
};

const herdAnimal = (coat: "kudu" | "elk", bull: boolean) => async (files: CastFiles): Promise<CastActor> => {
  const real = await import("real-actor/kudu");
  const [rig] = await real.castHerd(1, bull ? [0] : [], { coat, modelUrl: files.model });
  return {
    root: rig!.root,
    coats: [],
    pose: (action, time) => real.poseKudu(rig!, { at: [0, 0, 0], yaw: 0, clip: action as keyof typeof HERD_ACTIONS, time }),
    dispose() {
      rig!.dispose();
      real.releaseGltfAssets();
    },
  };
};

const crocodile = (tone: "olive" | "dusky" | "pale" | "young") => async (files: CastFiles): Promise<CastActor> => {
  const real = await import("real-actor/crocodile");
  const animal = await real.loadCrocodile({ tone, modelUrl: files.model, inWater: false });
  const moves = (action: string, time: number) => {
    if (action === "walk") return { walk: 1, walked: time * 0.6 };
    if (action === "swim") return { swim: 1, swum: time * 0.6 };
    if (action === "bask") return { bask: 1, basked: 1.5 + Math.sin(time * 0.8) * 0.4 };
    if (action === "lunge") return { lunge: 1, lunged: time % 2 };
    if (action === "thrash") return { thrash: 1, thrashed: time };
    return { idle: time, breath: Math.sin(time * 1.4) };
  };
  return {
    root: animal.root,
    coats: [],
    pose: (action, time) => animal.pose({ x: 0, y: 0, z: 0, yaw: 0, ...moves(action, time) }),
    dispose() {
      animal.dispose();
      real.releaseGltfAssets();
    },
  };
};

const wolves = (pack: boolean) => async (files: CastFiles): Promise<CastActor> => {
  const [real, { poseCanine }, THREE] = await Promise.all([import("real-actor/canine"), import("real-actor/quadruped"), import("three")]);
  const first = await real.castCanine("Wolf", "wolf", { count: 150_000, seed: 7, modelUrl: files.model });
  const all = [first, ...(pack ? real.WOLF_PACK_TONES : []).map(({ share, tone }, i) => real.twinCanine(`Wolf ${i + 2}`, first, share, tone))];
  const root = new THREE.Group().add(...all.map((wolf) => wolf.root));
  return {
    root,
    coats: all.flatMap((wolf) => wolf.coats),
    pose: (action, time) =>
      all.forEach((wolf, i) => {
        const place = i - (all.length - 1) / 2;
        poseCanine(wolf, real.wolfAction(action as keyof typeof WOLF_ACTIONS, time + i * 1.7, { at: [place * 0.75, 0, -Math.abs(place) * 0.5], yaw: 0 }));
      }),
    dispose() {
      for (const wolf of all.toReversed()) wolf.dispose();
      real.releaseGltfAssets();
    },
  };
};

const corgi = async (files: CastFiles): Promise<CastActor> => {
  const [real, { poseCanine }] = await Promise.all([import("real-actor/canine"), import("real-actor/quadruped")]);
  const dog = await real.castCanine("Dog", "corgi", { count: 420_000, modelUrl: files.model });
  return {
    root: dog.root,
    coats: dog.coats,
    pose: (action, time) => poseCanine(dog, real.corgiAction(action as keyof typeof CORGI_ACTIONS, time, { yaw: 0 })),
    dispose() {
      dog.dispose();
      real.releaseGltfAssets();
    },
  };
};

const standingCrow = async (files: CastFiles): Promise<CastActor> => {
  const { createStandingCrows } = await import("film-stage/birds");
  const crows = await createStandingCrows({ count: 1, url: files.model, underwater: false });
  return { root: crows.group, coats: [], pose: (_, time) => crows.crows[0]!.pose(0, 0, 0, 0, time), dispose: crows.dispose };
};

const flyingCrow = async (files: CastFiles): Promise<CastActor> => {
  const { createFlyingCrow } = await import("film-stage/birds");
  const crow = await createFlyingCrow({ url: files.model });
  return { root: crow.group, coats: [], pose: (_, time) => crow.flap(time % FLIGHT_SECONDS), dispose: crow.dispose };
};

const egret = async (files: CastFiles): Promise<CastActor> => {
  const { createEgrets } = await import("film-stage/birds");
  const egrets = await createEgrets({ spots: [{ x: 0, z: 0, yaw: 0, tall: 0.95 }], groundAt: () => 0, url: files.model, underwater: false });
  return { root: egrets.group, coats: [], pose: () => {}, dispose: egrets.dispose };
};

const crocodileEntry = (tone: "olive" | "dusky" | "pale" | "young", id: string, title: string, about: string): ActorEntry => ({
  id,
  source: "nile-crocodile-model",
  title,
  about,
  importPath: `real-actor/crocodile loadCrocodile({ tone: "${tone}" })`,
  usedIn: /nile-crocodile-4k\.glb/,
  actions: CROCODILE_ACTIONS,
  cast: crocodile(tone),
});

export const ACTORS: readonly ActorEntry[] = [
  {
    id: "lion-model",
    source: "lion-model",
    title: "Lion, golden mane",
    about: "Grown mane, body fur and whiskers over the repainted skin, posed by the film presets",
    importPath: 'real-actor/lion castLion("Lion", { tone: LION_MANE_GOLDEN })',
    usedIn: /castLion\("Lion"\)/,
    files: LION_TEXTURES,
    actions: LION_ACTIONS,
    cast: lion("LION_MANE_GOLDEN"),
  },
  {
    id: "lion-dark-mane",
    source: "lion-model",
    title: "Lion, dark mane",
    about: "The rival: a fuller, near-black mane over the same skin and body fur",
    importPath: 'real-actor/lion castLion("Rival lion", { tone: LION_MANE_DARK, body: 220_000, seed: 31 })',
    usedIn: /castLion\("Rival lion"/,
    files: LION_TEXTURES,
    actions: LION_ACTIONS,
    cast: lion("LION_MANE_DARK", { body: 220_000, seed: 31 }),
  },
  {
    id: "corgi-model",
    source: "corgi-model",
    title: "Corgi",
    about: "Grown fur, wet nose and live eyes over the rigged puppy",
    importPath: 'real-actor/canine castCanine("Dog", "corgi", { count: 420_000 })',
    usedIn: /castCanine\([^)]*"corgi"/,
    actions: CORGI_ACTIONS,
    cast: corgi,
  },
  {
    id: "wolf-model",
    source: "wolf-model",
    title: "Wolf",
    about: "Grown fur, brush tail, wet nose and live eyes over the rigged gray wolf",
    importPath: 'real-actor/canine castCanine("Wolf", "wolf", { count: 150_000, seed: 7 })',
    usedIn: /castCanine\([^)]*"wolf"/,
    actions: WOLF_ACTIONS,
    cast: wolves(false),
  },
  {
    id: "wolf-pack",
    source: "wolf-model",
    title: "Wolf pack",
    about: "One wolf and four cheaper twins in the coat tones of WOLF_PACK_TONES",
    importPath: "real-actor/canine twinCanine(name, wolf, WOLF_PACK_TONES[i].share, WOLF_PACK_TONES[i].tone)",
    usedIn: /twinCanine\(/,
    actions: WOLF_ACTIONS,
    cast: wolves(true),
  },
  {
    id: "elk-kudu-model",
    source: "elk-kudu-model",
    title: "Kudu bull",
    about: "The elk model dyed with a kudu's striped hide and given corkscrew horns",
    importPath: 'real-actor/kudu castHerd(1, [0], { coat: "kudu" })',
    usedIn: /castHerd\((?![^;]*coat: "elk")/,
    actions: HERD_ACTIONS,
    cast: herdAnimal("kudu", true),
  },
  {
    id: "kudu-cow",
    source: "elk-kudu-model",
    title: "Kudu cow",
    about: "The hornless, smaller kudu of the same herd",
    importPath: 'real-actor/kudu castHerd(1, [], { coat: "kudu" })',
    usedIn: /castHerd\((?![^;]*coat: "elk")/,
    actions: HERD_ACTIONS,
    cast: herdAnimal("kudu", false),
  },
  {
    id: "elk-bull",
    source: "elk-kudu-model",
    title: "Elk bull",
    about: "The same model in its own elk coat and antlers",
    importPath: 'real-actor/kudu castHerd(1, [0], { coat: "elk" })',
    usedIn: /castHerd\([^;]*coat: "elk"[^;]*elk\.glb/,
    actions: HERD_ACTIONS,
    cast: herdAnimal("elk", true),
  },
  {
    id: "elk-cow",
    source: "https://sketchfab.com/3d-models/realistic-animated-doe-3d-model-b6172618aa304473a4cf7b9246c0a218",
    title: "Doe",
    about: "The rigged doe with the herd's elk coat, live eyes and film gaits",
    importPath: 'real-actor/kudu castHerd(1, [], { coat: "elk", modelUrl: "models/doe.glb" })',
    usedIn: /castHerd\([^;]*coat: "elk"[^;]*doe\.glb/,
    actions: HERD_ACTIONS,
    cast: herdAnimal("elk", false),
  },
  crocodileEntry("olive", "nile-crocodile-model", "Nile crocodile, olive", "The model scaled to metres with the olive hide, damp skin and film poses"),
  crocodileEntry("dusky", "nile-crocodile-dusky", "Nile crocodile, dusky", "The dusky hide of CROCODILE_TONES"),
  crocodileEntry("pale", "nile-crocodile-pale", "Nile crocodile, pale", "The pale hide of CROCODILE_TONES"),
  crocodileEntry("young", "nile-crocodile-young", "Nile crocodile, young", "The brighter hide of a young crocodile in CROCODILE_TONES"),
  {
    id: "crow",
    source: "crow",
    title: "Crow, standing",
    about: "The model repainted with blue-black feathers, pecking and hopping",
    importPath: "film-stage/birds createStandingCrows({ count: 1 })",
    usedIn: /loadModel\("models\/crow\.glb"/,
    actions: CROW_ACTIONS,
    cast: standingCrow,
  },
  {
    id: "flyingCrow",
    source: "flyingCrow",
    title: "Crow, flying",
    about: "The rigged bird repainted with blue-black feathers, flapping its own clip",
    importPath: "film-stage/birds createFlyingCrow()",
    usedIn: /loadModel\("models\/bird-crow\.glb"/,
    actions: FLIGHT_ACTIONS,
    cast: flyingCrow,
  },
  {
    id: "greatEgret",
    source: "greatEgret",
    title: "Great egret",
    about: "The scan with its white plumage lifted and a soft shade under its feet",
    importPath: "film-stage/birds createEgrets({ spots, groundAt })",
    usedIn: /loadModel\("models\/great-egret\.glb"/,
    actions: EGRET_ACTIONS,
    cast: egret,
  },
];
