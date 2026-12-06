import type { AssetsInput, CreateSceneOptions, SpecialPose } from "block-model-renderer";
import { type BlockBox, read, type ReadOptions, type Source } from "minecraft-block-reader";
import { type Object3D, Vector3 } from "three";

type WorldBox = Required<Pick<BlockBox, "x0" | "y0" | "z0" | "x1" | "y1" | "z1">>;

interface MinecraftSetOptions {
  box?: WorldBox;
  anchor?: [number, number, number];
  units?: "blocks" | "pixels";
  reader?: ReadOptions;
  scene?: Omit<CreateSceneOptions, "animate">;
}

type SpecialPoseAt = (object: Object3D, t: number) => SpecialPose | undefined;

function defaultSpecialPose(kind: string, tick: number, phase: number): SpecialPose {
  if (kind === "banner") return { phase: ((((phase + tick) % 100) + 100) % 100) / 100 };
  if (kind === "dragon_head") return { openness: (1 + Math.sin(tick * Math.PI * 0.2)) / 2 };
  if (kind === "piglin_head") {
    const theta = tick * Math.PI * 0.2;
    return { left: (1 - Math.cos(theta * 1.2)) / 2, right: (1 - Math.cos(theta)) / 2 };
  }
  return { time: tick };
}

export async function createMinecraftSet(
  assets: AssetsInput,
  file: Source,
  { box, anchor, units = "blocks", reader, scene }: MinecraftSetOptions = {},
) {
  if (
    box &&
    (![box.x0, box.y0, box.z0, box.x1, box.y1, box.z1].every(Number.isSafeInteger) ||
      box.x0 > box.x1 ||
      box.y0 > box.y1 ||
      box.z0 > box.z1)
  )
    throw new Error("createMinecraftSet(): give box its inclusive integer min and max coordinates");
  const unitsPerBlock = units === "pixels" ? 16 : 1;
  const lighting = scene?.lighting ?? (units === "pixels" ? "world" : "scene");
  const optimize = scene?.optimize ?? false;
  if (units === "blocks" && (lighting === "world" || typeof lighting === "object"))
    throw new Error('createMinecraftSet(): native world lighting uses units: "pixels"');

  const source = await read(file, reader);
  const isWorld = "chunks" in source;
  if (isWorld && !box)
    throw new Error("createMinecraftSet(): a world save needs an explicit box around the set");
  if (!isWorld && box)
    throw new Error("createMinecraftSet(): a structure file already defines its extent; omit box");
  const data = isWorld && box ? await source.blocks(box, reader?.onProgress) : source;
  if (!("raw" in data) || !data.raw.length)
    throw new Error("createMinecraftSet(): the selected set contains no blocks");

  const { createScene, collectAnimated, buildSchedules, evaluateAnimation, poseSpecial } =
    await import("block-model-renderer");
  const handle = await createScene(assets, data, {
    ...scene,
    defaults: scene?.defaults ?? "game",
    lighting,
    optimize,
    animate: false,
  });
  if (!handle) return null;

  const origin = anchor ?? (box ? [box.x0, box.y0, box.z0] : ([0, 0, 0] as const));
  const { textures, shaders, dynamics } = collectAnimated(handle.group);
  const schedules = buildSchedules(textures);
  const automatic = new Set(dynamics);
  const parts: {
    node: Object3D;
    kind: string;
    animated: boolean;
    phase: number;
    rest: SpecialPose;
  }[] = [];
  const pos = new Vector3();
  handle.group.updateMatrixWorld(true);
  handle.group.traverse((node) => {
    const kind = node.userData.dynamic;
    if (typeof kind !== "string") return;
    node.getWorldPosition(pos);
    const phase =
      Math.floor(pos.x / 16) * 7 + Math.floor(pos.y / 16) * 9 + Math.floor(pos.z / 16) * 13;
    parts.push({
      node,
      kind,
      phase,
      animated: automatic.has(node),
      rest: node.userData.model?.pose ?? {},
    });
  });
  if (optimize && parts.length) {
    handle.dispose();
    throw new Error(
      "createMinecraftSet(): this set has dynamic blocks; use scene.optimize: false for film-time poses",
    );
  }
  handle.group.scale.setScalar(unitsPerBlock / 16);
  handle.group.position.set(...origin).multiplyScalar(-unitsPerBlock);
  if (!(typeof lighting === "object" && typeof lighting.light === "object"))
    handle.light?.setOffset(handle.group.position);

  const draw = (t: number, poseAt?: SpecialPoseAt) => {
    const tick = t * 20;
    evaluateAnimation(schedules, shaders, tick);
    for (const { node, kind, animated, phase, rest } of parts) {
      const sampled = animated ? defaultSpecialPose(kind, tick, phase) : rest;
      poseSpecial(node, poseAt?.(node, t) ?? sampled);
    }
  };
  draw(0);
  return {
    group: handle.group,
    handle,
    data,
    origin,
    unitsPerBlock,
    draw,
    dispose: () => {
      handle.group.removeFromParent();
      handle.dispose();
    },
  };
}
