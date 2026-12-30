import { metreBox } from "film-stage/assets";
import * as THREE from "three";
import { unzipSync } from "three/addons/libs/fflate.module.js";

import { disposeTexture, disposeTree } from "../dispose";
import { fetchBytes, fileUrl } from "../files";
import type { ViewerRecord } from "../messages";
import { type OpenContext, type Opener, type ViewCommand, ViewerError } from "../session";
import { angleDirection } from "../stage";
import { type Surface, surfaceOf } from "../surface";
import { angleChoices, applyAngle, requireStage } from "./common";
import { download, range, still, unknownControl } from "./plain";

type Read = (name: string) => Promise<ArrayBuffer | Uint8Array<ArrayBuffer>>;
type Material = { surface: Surface; read: Read };

const PICTURE = /\.(png|jpe?g|webp|gif)$/i;
const MAPS = {
  normalMap: "normal",
  roughnessMap: "roughness",
  metalnessMap: "metalness",
  aoMap: "ambient occlusion",
  alphaMap: "opacity",
  emissiveMap: "glow",
} as const;
type Slot = keyof typeof MAPS;

function metreSphere(): THREE.BufferGeometry {
  const geometry = new THREE.SphereGeometry(0.5, 128, 96);
  const uv = geometry.attributes.uv!;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * Math.PI, uv.getY(i) * (Math.PI / 2));
  return geometry;
}

const SHAPES: Record<string, { label: string; build(): THREE.BufferGeometry }> = {
  sphere: { label: "Sphere, 1 m", build: metreSphere },
  cube: { label: "Cube, 0.8 m", build: () => metreBox(0.8, 0.8, 0.8) },
  flat: { label: "Flat, 1 m", build: () => new THREE.PlaneGeometry(1, 1) },
};

function tileOf({ about }: ViewerRecord): [number, number] | undefined {
  const size = /([\d.]+) x ([\d.]+) m/.exec(about ?? "");
  return size ? [Number(size[1]), Number(size[2])] : undefined;
}

async function materialOf(context: OpenContext): Promise<Material> {
  const { record, apiBase, signal } = context;
  const { file = "", files = [], tags = [] } = record;
  const decal = tags.some((tag) => /decal/i.test(tag));
  const told = (names: string[]): Surface => {
    const surface = surfaceOf(names, tileOf(record), decal);
    if (!surface) throw new ViewerError("This surface has no colour picture, so there is nothing to show.", { cause: names.join("\n") });
    return surface;
  };
  if (file.endsWith(".zip")) {
    const held = unzipSync(new Uint8Array(await download(context, "file")), { filter: ({ name }) => PICTURE.test(name) });
    return { surface: told(Object.keys(held)), read: async (name) => held[name] as Uint8Array<ArrayBuffer> };
  }
  const beside: Read = (name) => fetchBytes(fileUrl(apiBase, record.uid, "file", name), signal, () => {});
  const names = files.map((path) => path.slice(path.lastIndexOf("/") + 1));
  if (names.includes("surface.json")) return { surface: JSON.parse(new TextDecoder().decode(await beside("surface.json"))) as Surface, read: beside };
  if (names.length > 1) return { surface: told(names), read: beside };
  return { surface: { map: file }, read: () => download(context, "file") };
}

async function textureOf(read: Read, name: string, srgb: boolean): Promise<THREE.Texture> {
  let image: ImageBitmap;
  try {
    image = await createImageBitmap(new Blob([await read(name)]), { imageOrientation: "flipY", colorSpaceConversion: srgb ? "default" : "none" });
  } catch (error) {
    if (error instanceof ViewerError || (error as Error).name === "AbortError") throw error;
    throw new ViewerError("A picture of this surface could not be read: the file may be damaged.", { cause: name });
  }
  const map = new THREE.Texture(image);
  map.flipY = false;
  map.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.anisotropy = 8;
  map.needsUpdate = true;
  return map;
}

export const open: Opener = async (context) => {
  const stage = requireStage(context);
  const { surface, read } = await materialOf(context);
  const slots = (Object.keys(MAPS) as Slot[]).filter((slot) => surface[slot]);
  const shared = new Map<string, Promise<THREE.Texture>>();
  const once = (name: string, srgb: boolean) => {
    const held = shared.get(name) ?? textureOf(read, name, srgb);
    shared.set(name, held);
    return held;
  };
  const wanted = [once(surface.map, true), ...slots.map((slot) => once(surface[slot]!, slot === "emissiveMap"))];
  const release = () => shared.forEach((loading) => loading.then(disposeTexture, () => {}));
  const [colour, ...rest] = await Promise.all(wanted).catch((error) => {
    release();
    throw error;
  });
  if (context.signal.aborted) {
    release();
    context.signal.throwIfAborted();
  }
  const alone = slots.length === 0;
  const material = new THREE.MeshStandardMaterial({
    map: colour!,
    ...Object.fromEntries(slots.map((slot, i) => [slot, rest[i]])),
    emissive: surface.emissiveMap ? 0xffffff : 0,
    roughness: alone ? 0.7 : 1,
    metalness: surface.metalnessMap ? 1 : 0,
    alphaTest: surface.alphaMap && !surface.decal ? 0.5 : 0,
    transparent: Boolean(surface.decal),
    side: THREE.DoubleSide,
  });
  let repeat = 1;
  const tile = surface.tile ?? [1, 1];
  const scale = () => [colour!, ...rest].forEach((map) => map.repeat.set(repeat / tile[0], repeat / tile[1]));
  scale();

  let shape = surface.decal ? "flat" : "sphere";
  const mesh = new THREE.Mesh(SHAPES[shape]!.build(), material);
  mesh.position.y = 0.5;
  mesh.castShadow = mesh.receiveShadow = true;
  if (surface.decal) {
    mesh.scale.set(tile[0], tile[1], 1).divideScalar(Math.max(...tile));
    [colour!, ...rest].forEach((map) => map.repeat.set(1, 1));
  }

  const box = new THREE.Box3(new THREE.Vector3(-0.5, 0, -0.5), new THREE.Vector3(0.5, 1, 0.5));
  let angle = context.options.angle ?? "front";
  stage.content.add(mesh);
  const frame = () => stage.frameBox(box, angleDirection(angle));
  frame();
  stage.setView({});
  const image = colour!.image as ImageBitmap;
  const facts = [
    { key: "pixels", value: `${image.width} × ${image.height}` },
    { key: "one tile", value: surface.tile ? `${tile[0]} × ${tile[1]} m` : "size not given, shown as 1 m" },
    { key: "maps", value: ["colour", ...slots.map((slot) => MAPS[slot]), ...(surface.displacementMap ? ["displacement (not shown)"] : [])].join(", ") },
  ];

  return {
    snapshot: () => ({
      ...still,
      angle,
      angles: angleChoices(),
      controls: [
        ...(surface.decal
          ? []
          : [
              { type: "choice" as const, id: "shape", label: "Shape", value: shape, options: Object.entries(SHAPES).map(([id, { label }]) => ({ id, label })) },
              range("repeat", "Repeat", repeat, 1, 6, 1),
            ]),
        range("roughness", "Roughness", material.roughness, 0, 1, 0.05),
      ],
      facts,
    }),
    command(command: ViewCommand) {
      const applied = applyAngle(command, stage, box);
      if (applied) angle = applied;
      else if (command.type === "reset") frame();
      else if (command.type === "set") {
        const next = SHAPES[String(command.value)];
        if (command.id === "shape" && next) {
          shape = String(command.value);
          mesh.geometry.dispose();
          mesh.geometry = next.build();
        } else if (command.id === "repeat") {
          repeat = Number(command.value);
          scale();
        } else if (command.id === "roughness") material.roughness = Number(command.value);
        else unknownControl(command.id);
        stage.invalidateShadow();
      }
      stage.invalidate();
    },
    setTheme: () => {},
    setActive: (active) => active && stage.invalidate(),
    capture: () => stage.capture(),
    dispose() {
      disposeTree(mesh);
      release();
    },
  };
};
