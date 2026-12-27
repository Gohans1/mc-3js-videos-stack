import { createPostPipeline } from "film-stage/post";
import { drawScene, present } from "golden/side";
import * as THREE from "three";
import { bakeDoorFall, bakePaperBurst, sampleBallisticArc, sampleImpactShake, sampleSurfaceJolt } from "film-physics/analytical";
import { bindInstancedMesh, bindMeshes, createPhysicsTrack } from "film-physics/play";
import { createViewer, type ShowOptions, type ViewerCommand, type ViewerEvent, type ViewerRecord } from "repo/packages/blood-studio/viewer/src/blood-viewer";
import { ASSETS_CATALOG } from "repo/packages/camera-lab/src/assets/catalog";
import { DANCE_CATALOG } from "repo/packages/camera-lab/src/dances/catalog.generated";
import { CameraLabEngine } from "repo/packages/camera-lab/src/engine/CameraLabEngine";
import { PRESETS } from "repo/packages/camera-lab/src/presets";
import type { CameraLabState } from "repo/packages/camera-lab/src/types";
import { makeAccumulator } from "repo/packages/live-studio/render/accum";
import { chart, hue, mark } from "repo/packages/live-studio/render/target";

import { area, daySky, demo, eachTime, frameOn, mesh, plotted, yard } from "../kit";
import { settled } from "../settle";
import type { Draw, Scene, Stage } from "../stage";

const lab = area("camera-lab", "engine/CameraLabEngine");
const labCanvas = ({ width, height }: Stage) => {
  const canvas = document.createElement("canvas");
  canvas.style.cssText = `display:block;width:${width}px;height:${height}px`;
  document.body.append(canvas);
  return canvas;
};
const frames = (count: number) => new Promise<void>((done) => {
  const next = () => (count-- > 0 ? requestAnimationFrame(next) : done());
  next();
});

/** Waits for the lab's own telemetry to say the thing it shows is loaded. */
async function shown(engine: CameraLabEngine, of: "danceTelemetry" | "assetTelemetry") {
  for (let quiet = 0; quiet < 4; ) {
    await frames(1);
    const told = engine.getTelemetry()[of] as { error?: string | null; loading: boolean; streaming?: boolean } | null | undefined;
    if (told?.error) throw new Error(told.error);
    quiet = told && !told.loading && !told.streaming ? quiet + 1 : 0;
  }
  await settled();
}

const inLab = (state: Partial<CameraLabState>, prepare: (engine: CameraLabEngine) => void | Promise<void>, seek: (t: number) => number): Scene["build"] => async (stage) => {
  const canvas = labCanvas(stage);
  const engine = new CameraLabEngine(canvas, { playing: false, viewMode: "cam", ...state });
  engine.setGuides([]);
  await engine.warmUp();
  await prepare(engine);
  return (t) => {
    engine.seek(seek(t));
    engine.renderFrameNow();
    return canvas;
  };
};

const DARK_THINGS = new Set(["street-neon-sign", "outdoor-campfire", "outdoor-candles", "home-table-lamp", "home-floor-lamp", "construction-work-lamp", "street-traffic-signal"]);

type Files = Record<string, string>;
const VIEWER = area("blood-studio", "viewer/blood-viewer");

/** The viewer asks its server for files by record; here a record's files are names on the page's shelves. */
function serveRecords(records: ViewerRecord[], siblings: Files = {}) {
  const real = window.fetch;
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input), location.href);
    if (url.pathname !== "/api/file") return real(input, init);
    const asked = url.searchParams;
    const record = records.find(({ uid }) => uid === asked.get("uid"));
    const part = asked.get("part") ?? "file";
    const rel = asked.get("rel");
    const file = rel ? siblings[rel] : part === "file" ? record?.file : (record?.preview as Files | undefined)?.[part];
    if (!file) throw new Error(`the viewer asked for ${url.search}, which this scene does not hold`);
    return real(file, init);
  }) as typeof fetch;
}

type Show = Omit<ShowOptions, "autoplay"> & { siblings?: Files; at?: number; commands?: ViewerCommand[] };
const inViewer = (record: Omit<ViewerRecord, "title">, { siblings, at, commands = [], ...options }: Show = {}): Scene["build"] => async (stage) => {
  const shownRecord: ViewerRecord = { title: record.uid, ...record };
  serveRecords([shownRecord, options.actor, options.motion].filter((one) => one !== undefined), siblings);
  const host = document.createElement("div");
  host.style.cssText = `position:relative;width:${stage.width}px;height:${stage.height}px`;
  document.body.append(host);
  let hear: (event: ViewerEvent) => void = () => {};
  const viewer = createViewer(host, { transport: false, onEvent: (event) => hear(event) });
  const heard = <T>(pick: (event: ViewerEvent) => T | undefined) =>
    new Promise<T>((resolve, reject) => {
      hear = (event) => {
        if (event.type === "error" || event.type === "warning") reject(new Error(event.reason));
        const found = pick(event);
        if (found !== undefined) resolve(found);
      };
    });
  const opened = heard((event) => (event.type === "state" && event.state ? event.state : undefined));
  viewer.send({ type: "show", record: shownRecord, options: { ...options, autoplay: false } });
  const state = await opened;
  if (at !== undefined) viewer.send({ type: "seek", time: state.duration * at });
  for (const command of commands) viewer.send(command);
  await frames(3);
  return async () => {
    const captured = heard((event) => (event.type === "captured" ? event.dataUrl : undefined));
    viewer.send({ type: "capture" });
    const picture = new Image();
    picture.src = await captured;
    await picture.decode();
    const sheet = document.createElement("canvas");
    [sheet.width, sheet.height] = [picture.width, picture.height];
    sheet.getContext("2d")!.drawImage(picture, 0, 0);
    return sheet;
  };
};
const UAL = "motion/ual1/AnimationLibrary_Godot_Standard";
const UAL_FILES = { "AnimationLibrary_Godot_Standard.bin": `${UAL}.bin` };
const cast: ViewerRecord = { uid: "rocketbox:Male_Adult_08", kind: "avatar", title: "Male Adult 08", preview: { loader: "gltf", model: "cast/Male_Adult_08.glb" } };
const barrel = { uid: "polyhaven:barrel", kind: "model", preview: { loader: "gltf", model: "demo/barrel.glb" } };

type Template = { buildScene(canvas: HTMLCanvasElement, w: number, h: number): Promise<{ renderFrame(t: number): Promise<void> }> };
const film = (load: () => Promise<unknown>): Scene["build"] => async ({ width, height }): Promise<Draw> => {
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [width, height];
  const { renderFrame } = await ((await load()) as Template).buildScene(canvas, width, height);
  return async (t) => {
    await renderFrame(t);
    return canvas;
  };
};

export const scenes: Scene[] = [
  ...PRESETS.map(({ id }) => lab(`preset/${id}`, ["CameraLabEngine", "createCameraLabEngine"], inLab({ presetId: id }, () => {}, (t) => t), [0.1, 0.45, 0.9])),
  ...(["split", "director"] as const).map((viewMode) => lab(`view/${viewMode}`, ["CameraLabEngine"], inLab({ presetId: "dolly-zoom", viewMode }, () => {}, (t) => t), [0.45])),
  lab("compare", ["CameraLabEngine"], inLab({ presetId: "dolly-zoom" }, (engine) => engine.setCompare(true, "crane"), (t) => t), [0.45]),
  ...DANCE_CATALOG.map(({ id }) =>
    lab(`dance/${id}`, ["CameraLabEngine", "camera-lab/dances/DanceMannequin#DanceMannequin", "camera-lab/dances/DancesStageController#DancesStageController"], inLab({}, async (engine) => {
      await engine.setDomain("dances");
      engine.setSkyPreset("golden");
      engine.setPlaying(false);
      await engine.selectDance(id);
      await shown(engine, "danceTelemetry");
    }, (t) => t), [0.35, 0.7]),
  ),
  ...ASSETS_CATALOG.map(({ id }) =>
    lab(`asset/${id}`, ["CameraLabEngine", "camera-lab/assets/AssetsStageController#AssetsStageController", "camera-lab/assets/AssetsStageController#createAssetsStageController"], inLab({}, async (engine) => {
      await engine.setDomain("assets");
      engine.setAssetAngle("three-quarter");
      engine.setAssetCutaway(true);
      engine.setPlaying(false);
      engine.setSkyPreset(DARK_THINGS.has(id) ? "twilight" : "morning");
      await engine.selectAsset(id);
      await shown(engine, "assetTelemetry");
    }, () => 0)),
  ),

  VIEWER("part/material", ["createViewer"], inViewer({ uid: "part:wood", kind: "part", import_path: "film-props/home createTableLamp", preview: { loader: "prop" } })),
  VIEWER("part/sample", ["createViewer"], inViewer({ uid: "part:lights", kind: "part", import_path: "film-props/home createStringLights", preview: { loader: "prop" } })),
  VIEWER("part/light-theme", ["createViewer"], inViewer({ uid: "part:lamp", kind: "part", import_path: "film-props/home createTableLamp", preview: { loader: "prop" } }, { commands: [{ type: "theme", theme: "light" }] })),
  VIEWER("model", ["createViewer"], inViewer(barrel)),
  ...(["front", "side", "back", "top"] as const).map((angle) => VIEWER(`model/${angle}`, ["createViewer"], inViewer(barrel, { angle }))),
  VIEWER("hdri", ["createViewer"], inViewer({ uid: "polyhaven:sky", kind: "hdri", preview: { loader: "hdri", model: "demo/sky.hdr" } })),
  ...(["sphere", "cube", "flat"] as const).map((shape) =>
    VIEWER(`texture/${shape}`, ["createViewer"], inViewer({ uid: "film-props:asphalt", kind: "texture", file: "repo/packages/film-props/assets/textures/asphalt_diff.jpg" }, { commands: [{ type: "set", id: "shape", value: shape }] })),
  ),
  VIEWER("avatar", ["createViewer"], inViewer(cast)),
  VIEWER("mannequin/clip", ["createViewer"], inViewer({ uid: "mocap:ual1/Idle_Loop", kind: "mocap", preview: { loader: "ual-clip", model: `${UAL}.gltf` } }, { siblings: UAL_FILES, at: 0.4 })),
  VIEWER("mannequin/dance", ["createViewer"], inViewer({ uid: "dance:floss", kind: "dance", preview: { loader: "dance", model: "dances/floss.bin" } }, { at: 0.4 })),
  VIEWER("avatar/dance", ["createViewer"], inViewer({ uid: "dance:floss", kind: "dance", preview: { loader: "dance", model: "dances/floss.bin" } }, { actor: cast, at: 0.4 })),
  VIEWER("prop", ["createViewer"], inViewer({ uid: "film-props:office-executive-desk", kind: "prop", preview: { loader: "film-prop" } })),
  VIEWER("prop/set", ["createViewer"], inViewer({ uid: "film-props:set-executive-office", kind: "prop", preview: { loader: "film-prop" } })),
  VIEWER("camera", ["createViewer"], inViewer({ uid: "camera:dolly-in", kind: "camera", preview: { loader: "camera" } }, { at: 0.5 })),
  VIEWER("shader", ["createViewer"], inViewer({ uid: "shader:golden/study", kind: "shader", preview: { loader: "shader", model: "golden/study.glsl" } })),

  area("live-studio", "render/accum")("motion-blur", ["makeAccumulator"], async (stage) => {
    const { barrel: thrown } = await demo();
    yard(stage);
    stage.scene.background = await daySky();
    stage.scene.add(thrown);
    frameOn(stage.camera, thrown, 1.8);
    const sums = makeAccumulator(stage.width, stage.height);
    return (t) => {
      sums.reset();
      for (let i = 0; i < 16; i++) {
        thrown.position.x = t + (i / 16) * 0.35;
        drawScene(stage.renderer, stage.scene, stage.camera);
        sums.add(present(stage.renderer));
      }
      return sums.resolve();
    };
  }, [0, 0.4]),
  // The same blur over a whole film picture: glow, focus and grain are summed sample by sample.
  area("live-studio", "render/accum")("motion-blur-with-post", ["makeAccumulator"], async (stage) => {
    const { renderer, scene, camera, width, height } = stage;
    renderer.toneMapping = THREE.NoToneMapping;
    const { barrel: thrown } = await demo();
    const { box } = yard(stage);
    box.visible = false;
    const lamp = mesh(new THREE.SphereGeometry(0.07, 24, 16), new THREE.MeshBasicMaterial({ color: new THREE.Color(60, 48, 30) }), [0, 1.15, 0.2]);
    thrown.add(lamp);
    scene.add(thrown);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    const pipeline = await createPostPipeline(renderer, scene, camera, { width, height, profile: "photoreal", dof: true, bloom: { intensity: 1.2, luminanceThreshold: 1 }, opticalFinish: { vignette: 0.6, grain: 0.08 } });
    pipeline.dof!.update({ fstop: 2, focusDistance: 5, mm: 85, widthPx: width, heightPx: height });
    const sums = makeAccumulator(width, height);
    return (t) => {
      sums.reset();
      for (let i = 0; i < 16; i++) {
        thrown.position.x = t + (i / 16) * 0.35;
        pipeline.setTime(t + i / 16 / 30);
        pipeline.render(camera);
        sums.add(present(renderer));
      }
      return sums.resolve();
    };
  }, [0, 0.4]),

  area("live-studio", "render/target")("chart", ["chart", "mark", "label", "hue"], (stage) => {
    const { width, height } = stage;
    const made = chart(width, height, { from: 0, to: 6, top: 1, title: "seen", unit: "" });
    const { canvas, g, X, Y } = made;
    if (!g) throw new Error("chart has no 2d context");
    for (let i = 0; i < 60; i++) {
      const level = 0.5 + 0.45 * Math.sin(i / 7);
      g.fillStyle = hue(level);
      g.fillRect(X(i / 10), Y(level), X(0.08) - X(0), Y(0) - Y(level));
    }
    // target.ts is @ts-nocheck, so its default `dash = []` is typed never[].
    const dash = [6, 4] as never[];
    mark(made, 2, "#ffcc33", "cut", 0);
    mark(made, 4.2, "#66ddff", "hit", 1, dash);
    return () => canvas;
  }),

  area("film-physics", "play")("scatter", ["createPhysicsTrack", "bindMeshes", "bindInstancedMesh", "film-physics/analytical#sampleBallisticArc"], (stage) => {
    const { box, ball } = yard(stage);
    ball.visible = false;
    const [hz, seconds] = [60, 2];
    const poses = (velocity: [number, number, number], spin: number) =>
      Array.from({ length: hz * seconds + 1 }, (_, i) => {
        const { position, spinRad } = sampleBallisticArc({ start: 0, origin: [-1.6, 0.2, 0], velocity, groundY: 0.12, restitution: 0.5, friction: 0.2, spinSpeed: spin }, i / hz);
        return [...position, 0, 0, Math.sin(spinRad / 2), Math.cos(spinRad / 2)];
      }).flat();
    const shards = Array.from({ length: 24 }, (_, i) => [`shard_${i}`, { group: "shards", scale: [0.6 + (i % 5) * 0.2, 1, 0.8], poses: poses([1.2 + (i % 6) * 0.35, 2 + (i % 4) * 0.7, ((i * 7) % 9) / 4 - 1], 6 + i), restAt: null }] as const);
    const track = createPhysicsTrack({ version: 1, hz, duration: seconds, frames: hz * seconds + 1, seed: 1, events: [], bodies: { crate: { poses: poses([1.6, 3.4, 0.4], 4), restAt: null }, ...Object.fromEntries(shards) } } as never);
    box.scale.setScalar(0.35);
    const pile = new THREE.InstancedMesh(new THREE.BoxGeometry(0.14, 0.14, 0.14), new THREE.MeshStandardMaterial({ color: 0xd9b25c, roughness: 0.6 }), shards.length);
    pile.castShadow = pile.receiveShadow = true;
    stage.scene.add(pile);
    const [moveCrate, moveShards] = [bindMeshes(track, { crate: box }), bindInstancedMesh(track, "shards", pile)];
    return eachTime(stage, (t) => {
      moveCrate(t);
      moveShards(t);
    });
  }, [0.4, 0.9, 1.8]),
  area("film-physics", "analytical")("door-fall", ["bakeDoorFall", "sampleImpactShake", "sampleSurfaceJolt"], (stage) => {
    const door = bakeDoorFall({ height: 2 });
    const { slamTime, duration } = door;
    return plotted(stage, [
      { at: (u) => door.angleAt(u * duration), color: "#ff7a6b" },
      { at: (u) => sampleImpactShake({ start: slamTime, rockAngle: 1 }, u * duration).rockRad, color: "#7fd38a" },
      { at: (u) => sampleSurfaceJolt({ index: 1, seed: 1, hopHeight: 1 }, u * duration - slamTime).offset[1], color: "#6ea8ff" },
    ]);
  }),
  area("film-physics", "analytical")("paper-burst", ["bakePaperBurst", "samplePaperFlutter"], (stage) => {
    const { box, ball } = yard(stage);
    box.visible = ball.visible = false;
    const burst = bakePaperBurst({ count: 10, seed: 2, origin: [0, 0.9, 0], distanceRange: [0.6, 1.8], spreadRad: 5 });
    const sheets = burst.specs.map(() => mesh(new THREE.PlaneGeometry(0.42, 0.6).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0xf2eee2, side: THREE.DoubleSide })));
    stage.scene.add(...sheets);
    return eachTime(stage, (t) =>
      burst.sampleAll(t).forEach(({ position, rotationOffset }, i) => {
        sheets[i]!.position.set(...position);
        sheets[i]!.rotation.set(...rotationOffset);
      }),
    );
  }, [0.3, 0.8, 2]),

  area("templates", "real-film/scene")("shots", ["buildScene", "templates/real-film/world#buildWorld"], film(() => import("repo/templates/real-film/src/scene")), [0.5, 2.5, 4.5, 7, 9]),
];
