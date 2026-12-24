import { createViewer, type ShowOptions, type ViewerCommand, type ViewerEvent, type ViewerRecord } from "repo/packages/blood-studio/viewer/src/blood-viewer";
import { ASSETS_CATALOG } from "repo/packages/camera-lab/src/assets/catalog";
import { DANCE_CATALOG } from "repo/packages/camera-lab/src/dances/catalog.generated";
import { CameraLabEngine } from "repo/packages/camera-lab/src/engine/CameraLabEngine";
import { PRESETS } from "repo/packages/camera-lab/src/presets";
import type { CameraLabState } from "repo/packages/camera-lab/src/types";
import facesPage from "repo/packages/film-kit-demo/faces.html?raw";
import demoPage from "repo/packages/film-kit-demo/index.html?raw";
import { makeAccumulator } from "repo/packages/live-studio/render/accum";

import { area, daySky, demo, frameOn, yard } from "../kit";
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

/** Shows a page's own markup, then runs its script with the address it expects. */
async function wholePage(html: string, query: string, run: () => Promise<unknown>): Promise<void> {
  const page = new DOMParser().parseFromString(html, "text/html");
  document.head.append(...page.querySelectorAll("style"));
  document.body.innerHTML = page.body.innerHTML;
  const address = location.href;
  history.replaceState(null, "", `/?${query}`);
  try {
    await run();
  } finally {
    history.replaceState(null, "", address);
  }
}

const kitDemo = (query: string, times: number[], extra = ""): [Scene["build"], number[]] => [
  async () => {
    await wholePage(demoPage, `scene=${query}&t=${times[0]}${extra}`, () => import("repo/packages/film-kit-demo/main"));
    const { draw } = (window as unknown as { demo: { draw(t: number): void } }).demo;
    return (t) => {
      draw(t);
      return document.querySelector<HTMLCanvasElement>("body > canvas")!;
    };
  },
  times,
];
const kit = area("film-kit-demo", "main");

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
const STUDY = "vault/glsl-studies";
const cast: ViewerRecord = { uid: "rocketbox:Male_Adult_08", kind: "avatar", title: "Male Adult 08", preview: { loader: "gltf", model: "cast/Male_Adult_08.glb" } };
const barrel = { uid: "polyhaven:barrel", kind: "model", preview: { loader: "gltf", model: "demo/barrel.glb" } };

/** The asset sheet is a page script that asks `/config` and posts its picture. */
const assetSheet = (items: string[]): Scene["build"] => async () => {
  const real = window.fetch;
  let sheet: HTMLCanvasElement | undefined;
  const said: string[] = [];
  let finish = () => {};
  const finished = new Promise<void>((resolve) => (finish = resolve));
  window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === "/config") return Response.json({ lab: { preview_spec: JSON.stringify({ items, out: "sheet.png", skipPicked: true }) } });
    if (url.startsWith("/still/")) {
      const picture = await createImageBitmap(init!.body as Blob);
      sheet = document.createElement("canvas");
      [sheet.width, sheet.height] = [picture.width, picture.height];
      sheet.getContext("2d")!.drawImage(picture, 0, 0);
    } else if (url === "/log") {
      said.push(String(init?.body));
      if (/^ERROR/.test(said.at(-1)!)) finish();
    } else if (url === "/done") finish();
    else return real(input, init);
    return new Response("");
  }) as typeof fetch;
  await import("repo/packages/live-studio/render/asset-preview");
  await finished;
  if (!sheet) throw new Error(said.join("\n"));
  const drawn = sheet;
  return () => drawn;
};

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

  kit("dig", ["main"], ...kitDemo("dig", [82, 86, 90])),
  kit("idle", ["main"], ...kitDemo("idle", [1, 4])),
  kit("walk", ["main"], ...kitDemo("walk", [1, 3])),
  kit("reach", ["main"], ...kitDemo("reach", [1, 3])),
  kit("scare", ["main"], ...kitDemo("scare", [1, 3])),
  kit("wake", ["main"], ...kitDemo("wake", [1, 5])),
  kit("life", ["main"], ...kitDemo("life", [2, 6])),
  kit("minecraft", ["main"], ...kitDemo("mc", [1, 3])),
  kit("face", ["main"], ...kitDemo("dig", [85], "&view=face")),
  kit("tense-bust", ["main"], ...kitDemo("dig", [85], "&view=bust&mood=tense")),
  kit("keys-and-clips", ["main"], ...kitDemo("mocap", [1])),
  kit("life-keys-and-clips", ["main"], ...kitDemo("lifeMocap", [1])),
  ...(["ref", "close", "medium"] as const).map((shot) =>
    area("film-kit-demo", "faces")(shot, ["faces"], async () => {
      await wholePage(facesPage, `still&face=smile&shot=${shot}`, () => import("repo/packages/film-kit-demo/faces"));
      return async () => {
        await frames(2);
        return document.querySelector<HTMLCanvasElement>("#stage canvas")!;
      };
    }),
  ),

  VIEWER("part/material", ["createViewer"], inViewer({ uid: "part:wood", kind: "part", import_path: "film-props/home createTableLamp", preview: { loader: "prop" } })),
  VIEWER("part/sample", ["createViewer"], inViewer({ uid: "part:lights", kind: "part", import_path: "film-props/outdoor-kit createStringLights", preview: { loader: "prop" } })),
  VIEWER("part/light-theme", ["createViewer"], inViewer({ uid: "part:lamp", kind: "part", import_path: "film-props/home createTableLamp", preview: { loader: "prop" } }, { commands: [{ type: "theme", theme: "light" }] })),
  VIEWER("model", ["createViewer"], inViewer(barrel)),
  ...(["front", "side", "back", "top"] as const).map((angle) => VIEWER(`model/${angle}`, ["createViewer"], inViewer(barrel, { angle }))),
  VIEWER("hdri", ["createViewer"], inViewer({ uid: "polyhaven:sky", kind: "hdri", preview: { loader: "hdri", model: "demo/sky.hdr" } })),
  ...(["sphere", "cube", "flat"] as const).map((shape) =>
    VIEWER(`texture/${shape}`, ["createViewer"], inViewer({ uid: "mc:bricks", kind: "texture", file: "mcasset/1.21.11/assets/minecraft/textures/block/bricks.png" }, { commands: [{ type: "set", id: "shape", value: shape }] })),
  ),
  VIEWER("avatar", ["createViewer"], inViewer(cast)),
  VIEWER("mannequin/clip", ["createViewer"], inViewer({ uid: "mocap:ual1/Idle_Loop", kind: "mocap", preview: { loader: "ual-clip", model: `${UAL}.gltf` } }, { siblings: UAL_FILES, at: 0.4 })),
  VIEWER("mannequin/dance", ["createViewer"], inViewer({ uid: "dance:floss", kind: "dance", preview: { loader: "dance", model: "dances/floss.bin" } }, { at: 0.4 })),
  VIEWER("avatar/dance", ["createViewer"], inViewer({ uid: "dance:floss", kind: "dance", preview: { loader: "dance", model: "dances/floss.bin" } }, { actor: cast, at: 0.4 })),
  VIEWER("prop", ["createViewer"], inViewer({ uid: "film-props:office-executive-desk", kind: "prop", preview: { loader: "film-prop" } })),
  VIEWER("prop/set", ["createViewer"], inViewer({ uid: "film-props:set-executive-office", kind: "prop", preview: { loader: "film-prop" } })),
  VIEWER("camera", ["createViewer"], inViewer({ uid: "camera:dolly-in", kind: "camera", preview: { loader: "camera" } }, { at: 0.5 })),
  VIEWER("shader", ["createViewer"], inViewer({ uid: "shader:animal/01", kind: "shader", preview: { loader: "shader", model: `${STUDY}/animal/lib/01_human_iris_fibres_responding_to_pupil_dilation.glsl` } })),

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
        stage.renderer.render(stage.scene, stage.camera);
        sums.add(stage.renderer.domElement as HTMLCanvasElement);
      }
      return sums.resolve();
    };
  }, [0, 0.4]),
  area("live-studio", "render/asset-preview")("sheet", ["asset-preview"], assetSheet(["block:oak_log", "block:chest", "item:diamond_sword", "item:apple"])),

  area("templates", "real-film/scene")("shots", ["buildScene", "templates/real-film/world#buildWorld"], film(() => import("repo/templates/real-film/src/scene")), [0.5, 2.5, 4.5, 7, 9]),
  area("templates", "film/scene")("shots", ["buildScene", "templates/film/world#buildWorld", "templates/film/float-valve#makeFloatValve", "templates/film/lookdev#setupLookdev"], film(() => import("repo/templates/film/src/scene")), [0.5, 5, 10, 15, 17]),
];
