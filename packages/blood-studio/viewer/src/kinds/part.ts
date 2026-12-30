import { setModelTextureLoader } from "film-stage/assets";
import * as THREE from "three";
import type { KTX2Loader } from "three/addons/loaders/KTX2Loader.js";

import { Clock } from "../clock";
import { disposeTree, releaseTree } from "../dispose";
import { decoderPath } from "../gltf";
import type { ViewerRecord } from "../messages";
import { type Opener, type ViewCommand, ViewerError } from "../session";
import { angleDirection } from "../stage";
import { FACES_DOWN, PART_MOVES, PART_SAMPLES, PART_VIEWS } from "./part-samples";
import { angleChoices, applyAngle, boundsOf, castShadows, meshFacts, preciseBox, requireStage, sizeFact } from "./common";
import { unknownControl } from "./plain";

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
  "film-props/sets/mangrove-river": () => import("film-props/sets/mangrove-river"),
  "film-props/street": () => import("film-props/street"),
  "film-props/swarm": () => import("film-props/swarm"),
  "film-props/urban": () => import("film-props/urban"),
  "film-props/wildlife": () => import("film-props/wildlife"),
  "film-stage/birds": () => import("film-stage/birds"),
  "film-stage/nature": () => import("film-stage/nature"),
  "film-stage/particles": () => import("film-stage/particles"),
  "film-stage/volumetric-fx": () => import("film-stage/volumetric-fx"),
  "film-stage/water-fft": () => import("film-stage/water-fft"),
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
  const members = Object.values(value);
  const shapes = members.filter((inner) => !(inner instanceof THREE.Material));
  const found = shapes.flatMap((inner) => objectsIn(inner, depth + 1));
  return found.length > 0 ? found : members.flatMap((inner) => objectsIn(inner, depth + 1));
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
  const handle = await create(...((await PART_SAMPLES[call]?.(renderer)) ?? []));
  const object = whole(handle, record.title);
  if (FACES_DOWN.has(call)) object.rotation.x = -Math.PI / 2;
  const moves = PART_MOVES[call];
  if (moves) object.userData.update = (time: number) => moves(handle, time);
  return object;
}

type Update = (time: number, camera: THREE.Camera) => void;
type Surroundings = {
  map: THREE.Texture | null;
  rotation: THREE.Euler;
  intensity: number;
  exposure: number;
  background?: THREE.Texture;
  backgroundIntensity?: number;
};

const SECONDS = 8;
const INDOORS = 1.6;
const UP = new THREE.Vector3(0, 1, 0);

const lightsUp = (root: THREE.Object3D) => {
  let lights = false;
  let shapes = false;
  root.traverse((object) => {
    lights ||= (object as THREE.Light).isLight;
    shapes ||= Boolean((object as THREE.Mesh).geometry);
  });
  return lights && !shapes;
};

function opening(root: THREE.Object3D): Update | undefined {
  const { setOpen, draw } = root.userData;
  const swing = (time: number) => 0.5 - 0.5 * Math.cos((time / SECONDS) * Math.PI * 2);
  if (setOpen) return (time) => setOpen(swing(time));
  if (!draw) return undefined;
  const { min, max } = preciseBox(root);
  return (time) => draw(THREE.MathUtils.lerp(min.x, max.x - 0.5, swing(time)));
}

function standIns(): THREE.Group {
  const paint = (color: number, roughness: number, metalness = 0) => new THREE.MeshStandardMaterial({ color, roughness, metalness });
  const group = new THREE.Group();
  const ball = new THREE.SphereGeometry(0.45, 64, 48);
  [paint(0xffffff, 0.02, 1), paint(0x757575, 0.75), paint(0xe4e4e4, 0.45)].forEach((material, i) => {
    const mesh = new THREE.Mesh(ball, material);
    mesh.position.set((i - 1) * 1.1, 0.45, 0);
    group.add(mesh);
  });
  return group;
}

function ground(size: number, color: number): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.CircleGeometry(size, 96), new THREE.MeshStandardMaterial({ color, roughness: 0.9 }));
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = -0.004;
  mesh.receiveShadow = true;
  return mesh;
}

function facing(root: THREE.Object3D): THREE.Vector3 | undefined {
  const sides: Record<string, THREE.Vector3[]> = { Left: [], Right: [] };
  root.updateWorldMatrix(true, true);
  root.traverse((object) => {
    const side = /^mixamorig(Left|Right)UpLeg$/.exec(object.name)?.[1];
    if (side) sides[side]!.push(object.getWorldPosition(new THREE.Vector3()));
  });
  const ahead = new THREE.Vector3();
  sides.Left!.forEach((left, i) => ahead.add(left.sub(sides.Right![i]!).cross(UP).normalize()));
  if (ahead.length() < 0.5) return undefined;
  return ahead.setY(0).normalize().applyAxisAngle(UP, 0.6).setY(0.16).normalize();
}

function liftRoof(root: THREE.Object3D, height: number) {
  root.updateWorldMatrix(true, true);
  root.traverse((object) => {
    if ((object as THREE.Mesh).isMesh && new THREE.Box3().setFromObject(object).min.y >= height) object.visible = false;
  });
}

export const open: Opener = async (context) => {
  const stage = requireStage(context);
  context.progress("prepare", 0, 0);
  const made = await build(context.record, stage.renderer);
  if (context.signal.aborted) {
    releaseTree(made);
    context.signal.throwIfAborted();
  }
  const view = PART_VIEWS[context.record.uid] ?? {};
  const { ground: floor, bounds, seconds = SECONDS } = view;
  const around = made.userData.environment as Surroundings | undefined;
  const lamps = lightsUp(made);
  const update = (made.userData.update ?? opening(made)) as Update | undefined;
  const walker = update ? made.getObjectByName("mixamorigHips") : undefined;
  const lens = stage.camera.fov;
  const clock = new Clock(update ? seconds : 0, context.options.autoplay !== false);
  const props = new THREE.Group();
  const holder = new THREE.Group().add(made);
  update?.(0, stage.camera);
  const from = view.from ? new THREE.Vector3(...view.from).normalize() : facing(made);
  let angle = context.options.angle ?? (around || lamps ? "front" : "three-quarter");
  let asListed = (from !== undefined || view.eye !== undefined) && context.options.angle === undefined;
  const direction = () => (asListed ? from! : angleDirection(angle));
  stage.content.add(holder, props);

  if (around || lamps) {
    props.add(standIns());
    if (lamps) props.add(ground(12, 0x8d8a84));
    castShadows(props);
    stage.setLights(false);
    const exposure = view.exposure ?? around?.exposure ?? (made.userData.spec as { exposure?: number } | undefined)?.exposure;
    if (exposure) stage.renderer.toneMappingExposure = exposure;
    if (around) {
      stage.scene.environment = around.map;
      stage.scene.environmentRotation.copy(around.rotation);
      stage.scene.environmentIntensity = around.intensity;
      if (around.background) {
        stage.scene.background = around.background;
        stage.scene.backgroundRotation.copy(around.rotation);
        stage.scene.backgroundIntensity = around.backgroundIntensity ?? 1;
      }
    } else stage.scene.environmentIntensity = 0.15;
  } else castShadows(made);
  if (view.roofAbove) liftRoof(made, view.roofAbove);
  if (view.eye) stage.scene.environmentIntensity = INDOORS;
  if (view.backdrop) stage.scene.background = new THREE.Color(view.backdrop);

  const settle = update && !walker ? [0, seconds * 0.4, seconds * 0.8] : [0];
  const box = new THREE.Box3();
  const measure = () => {
    if (around || lamps) return box.copy(preciseBox(props.children[0]!));
    for (const time of settle) {
      stage.camera.updateMatrixWorld();
      update?.(time, stage.camera);
      if (!bounds) box.union(preciseBox(made));
    }
    if (bounds) box.set(new THREE.Vector3(...bounds[0]), new THREE.Vector3(...bounds[1]));
    else {
      holder.position.set(-(box.min.x + box.max.x) / 2, -box.min.y, -(box.min.z + box.max.z) / 2);
      box.translate(holder.position);
    }
    if (floor) props.add(ground(box.getSize(new THREE.Vector3()).length(), floor));
    return box;
  };
  const placed = measure();
  const reach = around ? boundsOf(made).getSize(new THREE.Vector3()).length() : 0;
  const inside = () => asListed && view.eye !== undefined;
  const showsFloor = () => !around && !lamps && !inside() && !view.backdrop && !(asListed && from && from.y < 0);
  const frame = () => {
    stage.setFloor(showsFloor());
    stage.frameBox(placed, around ? new THREE.Vector3(0, 0.02, 1).normalize() : inside() ? angleDirection(angle) : direction());
    if (inside()) {
      stage.camera.fov = view.fov ?? lens;
      stage.camera.near = 0.05;
      stage.camera.position.set(...view.eye!).add(holder.position);
      stage.controls.target.set(...view.look!).add(holder.position);
      stage.camera.updateProjectionMatrix();
      stage.controls.update();
    }
    if (stage.camera.far < reach) {
      stage.camera.far = reach;
      stage.camera.updateProjectionMatrix();
    }
  };
  const pose = () => {
    stage.camera.updateMatrixWorld();
    update?.(clock.time, stage.camera);
    if (walker) {
      const now = walker.getWorldPosition(new THREE.Vector3()).setY(0);
      stage.follow(now.clone().sub(stood));
      stood.copy(now);
    }
    stage.invalidateShadow();
  };
  const stood = walker?.getWorldPosition(new THREE.Vector3()).setY(0) ?? new THREE.Vector3();
  frame();
  pose();
  stage.setView({
    tick(elapsed) {
      if (!clock.playing) return false;
      if (clock.advance(elapsed)) context.changed();
      pose();
      context.ticked(clock.time, clock.playing);
      return clock.playing;
    },
  });
  const facts = around || lamps ? [] : [sizeFact(placed), ...meshFacts(made)];

  return {
    snapshot: () => ({
      ...clock.playback(),
      angle,
      angles: angleChoices(),
      controls: [],
      facts,
    }),
    command(command: ViewCommand) {
      if (clock.apply(command)) {
        pose();
        return;
      }
      const applied = applyAngle(command, stage, placed);
      if (applied) {
        angle = applied;
        asListed = false;
        stage.camera.fov = lens;
        stage.camera.updateProjectionMatrix();
        stage.setFloor(showsFloor());
      } else if (command.type === "reset") frame();
      else if (command.type === "set") unknownControl(command.id);
      stage.invalidate();
    },
    setTheme: () => {},
    setActive: (active) => active && stage.invalidate(),
    capture: () => stage.capture(),
    dispose() {
      stage.setView({});
      stage.camera.fov = lens;
      stage.renderer.localClippingEnabled = false;
      releaseTree(made);
      disposeTree(props);
      holder.removeFromParent();
    },
  };
};
