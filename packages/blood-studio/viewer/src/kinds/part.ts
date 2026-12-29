import { setModelTextureLoader } from "film-stage/assets";
import * as THREE from "three";
import type { KTX2Loader } from "three/addons/loaders/KTX2Loader.js";

import { disposeTree } from "../dispose";
import { decoderPath } from "../gltf";
import type { ViewerRecord } from "../messages";
import { type Opener, type ViewCommand, ViewerError } from "../session";
import { angleDirection } from "../stage";
import { FACES_DOWN, PART_SAMPLES } from "./part-samples";
import { angleChoices, applyAngle, castShadows, meshFacts, preciseBox, requireStage, sizeFact } from "./common";
import { still, unknownControl } from "./plain";

type Module = Record<string, unknown>;
type LoadPart = (renderer: THREE.WebGLRenderer, id: string) => Promise<THREE.Object3D>;

const MODULES: Record<string, () => Promise<Module>> = {
  "film-worlds/airport": () => import("../../../../film-worlds/src/airport"),
  "film-worlds/grand-buffet": () => import("../../../../film-worlds/src/grand-buffet"),
  "film-worlds/korea-border": () => import("../../../../film-worlds/src/korea-border"),
  "film-worlds/office-tower": () => import("../../../../film-worlds/src/office-tower"),
  "film-worlds/savanna-highway": () => import("../../../../film-worlds/src/savanna-highway"),
  "film-props/cloth": () => import("film-props/cloth"),
  "film-props/coastal-kit": () => import("film-props/coastal-kit"),
  "film-props/construction": () => import("film-props/construction"),
  "film-props/documents": () => import("film-props/documents"),
  "film-props/electronics": () => import("film-props/electronics"),
  "film-props/farm": () => import("film-props/farm"),
  "film-props/food": () => import("film-props/food"),
  "film-props/hardware": () => import("film-props/hardware"),
  "film-props/home": () => import("film-props/home"),
  "film-props/lab-glassware": () => import("film-props/lab-glassware"),
  "film-props/office": () => import("film-props/office"),
  "film-props/outdoor-kit": () => import("film-props/outdoor-kit"),
  "film-props/street": () => import("film-props/street"),
  "film-props/swarm": () => import("film-props/swarm"),
  "film-props/urban": () => import("film-props/urban"),
  "film-props/wildlife": () => import("film-props/wildlife"),
};

function onSample(material: THREE.Material): THREE.Object3D {
  const sample = new THREE.Mesh(new THREE.SphereGeometry(0.5, 64, 48), material);
  sample.position.y = 0.5;
  return sample;
}

function objectsIn(value: unknown, depth = 0): THREE.Object3D[] {
  if (value instanceof THREE.Object3D) return [value];
  if (value instanceof THREE.BufferGeometry)
    return [new THREE.Mesh(value, new THREE.MeshStandardMaterial({ color: 0x8fa35c, roughness: 0.8, side: THREE.DoubleSide, vertexColors: "color" in value.attributes }))];
  if (value instanceof THREE.Material) return [onSample(value)];
  if (typeof value !== "object" || value === null) return [];
  const { group, root, object, geometry, material } = value as Module;
  if (geometry instanceof THREE.BufferGeometry && material instanceof THREE.Material) return [new THREE.Mesh(geometry, material)];
  if (depth > 1) return [];
  for (const whole of [group, root, object]) if (whole instanceof THREE.Object3D) return [whole];
  return Object.values(value).flatMap((inner) => objectsIn(inner, depth + 1));
}

function whole(value: unknown, title: string): THREE.Object3D {
  const surroundings = (value as Module | null)?.texture;
  if (surroundings instanceof THREE.Texture && surroundings.isRenderTargetTexture)
    return onSample(new THREE.MeshStandardMaterial({ metalness: 1, roughness: 0.12, envMap: surroundings }));
  const roots = [...new Set(objectsIn(value))].filter((object) => object.parent === null);
  if (roots.length === 0) throw new ViewerError(`${title} makes nothing that can be seen on its own.`);
  if (roots.length === 1) return roots[0]!;
  return new THREE.Group().add(...roots);
}

let compressed: Promise<KTX2Loader> | undefined;
async function readCompressedTextures(renderer: THREE.WebGLRenderer) {
  compressed ??= import("three/addons/loaders/KTX2Loader.js").then(({ KTX2Loader }) => new KTX2Loader().setTranscoderPath(decoderPath()));
  setModelTextureLoader((await compressed).detectSupport(renderer));
}

async function build(record: ViewerRecord, renderer: THREE.WebGLRenderer): Promise<THREE.Object3D> {
  const [path = "", call = ""] = (record.import_path ?? "").split(" ");
  const load = MODULES[path] ?? MODULES[path.split("/").slice(0, 2).join("/")];
  if (!load) throw new ViewerError("There is no 3D view of this yet.", { cause: path });
  const module = await load();
  await readCompressedTextures(renderer);
  if (record.preview?.loader === "world-part") {
    const id = record.uid.slice(record.uid.lastIndexOf(":") + 1);
    return (module.loadPart as LoadPart)(renderer, id);
  }
  const create = module[call] as ((...sample: unknown[]) => unknown) | undefined;
  if (typeof create !== "function") throw new ViewerError("This is no longer in its package.", { cause: `${path} exports no ${call}` });
  const made = whole(await create(...((await PART_SAMPLES[call]?.(renderer)) ?? [])), record.title);
  if (FACES_DOWN.has(call)) made.rotation.x = -Math.PI / 2;
  return made;
}

export const open: Opener = async (context) => {
  const stage = requireStage(context);
  context.progress("prepare", 0, 0);
  const made = await build(context.record, stage.renderer);
  if (context.signal.aborted) {
    disposeTree(made);
    context.signal.throwIfAborted();
  }
  castShadows(made);
  const box = preciseBox(made);
  made.position.sub(new THREE.Vector3((box.min.x + box.max.x) / 2, box.min.y, (box.min.z + box.max.z) / 2));
  const placed = preciseBox(made);
  let angle = context.options.angle ?? "three-quarter";
  stage.content.add(made);
  stage.frameBox(placed, angleDirection(angle));
  stage.setView({});
  const facts = [sizeFact(placed), ...meshFacts(made)];

  return {
    snapshot: () => ({
      ...still,
      angle,
      angles: angleChoices(),
      controls: [],
      facts,
    }),
    command(command: ViewCommand) {
      const applied = applyAngle(command, stage, placed);
      if (applied) angle = applied;
      else if (command.type === "reset") stage.frameBox(placed, angleDirection(angle));
      else if (command.type === "set") unknownControl(command.id);
      stage.invalidate();
    },
    setTheme: () => {},
    setActive: (active) => active && stage.invalidate(),
    capture: () => stage.capture(),
    dispose() {
      stage.setView({});
      stage.renderer.localClippingEnabled = false;
      made.removeFromParent();
    },
  };
};
