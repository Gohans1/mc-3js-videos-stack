import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { createServer } from "vite";
import { filmPlugin } from "../src/vite_film.mjs";
import { createSwiftShaderWebView } from "./helpers/webview.mjs";

const STUDIO = resolve(import.meta.dir, "..");

const ENTRY = `
import { EDIT } from "film/edit";
import { cameraAt } from "film-stage/camera";
import { BoxGeometry, Mesh, MeshBasicMaterial, PerspectiveCamera, Scene, Vector3 } from "three";
import { registerEngine } from "/core/engine.ts";
import { flushDocs, redo, undo } from "/core/doc.ts";
import { setFilmSource, SHOTS_OUT } from "/core/filmMeta.ts";
import { S, wake } from "/core/state.ts";
import { get, invalidatePictures, set } from "/core/store.ts";
import { refreshTimedDocs } from "/core/timed-doc.ts";
import { mergeShotBefore, addKeyHere, applyPinnedFraming, keys as camKeys, loadCam, opticsOfKey, removeKey, retime, rollCut, setKey, setLens, splitShot } from "/camera/cam.ts";
import { shownShot } from "/camera/anim.ts";
import { camLine } from "/camera/camline.ts";
import { plotCameraGraph, scaleGraphValues } from "/camera/camera-graph.ts";
import { sampleEditedPath } from "/camera/campath.ts";
import { applyCameraPick, fitCameraBox, startCameraPick } from "/camera/camera-framing.ts";
import { editOpticsLane } from "/camera/camera-optics-track.ts";
import { files as keyFiles, keysOf, loadKeys as loadStudioKeys, pickKeys } from "/keys/keys.ts";
import { loadShots, shotsDoc } from "/camera/shots.ts";
import { noteFreeView } from "/notes/note-card-meta.ts";
import { goToNote, nowPicture, openNote, returnFromNote, saveNote, setDraft, setReview } from "/notes/notes.ts";
import { holdFilmCamera } from "/picture/film-camera.ts";
import { finalCanvas, readSceneFrame, render as renderStudio, setFinal } from "/picture/render.ts";
import { loadWholeMix, MIX_URL, seekExact } from "/playback/transport.ts";
import { editSource, itemOf, loadSound } from "/sound/sound.ts";
import { setShotSpeed, timingDoc } from "/timeline/timing.ts";
import {
  applyFreeToKeyframe, axisView, defaultFreeFov, flyCam, flyFree, isCustomFreeFov,
  moveCam, orbitFree, rememberFreeView, resetFreeFov, resetFreeLensAll, restoreFreeView,
  setFree, setFreeBob, setFreeFocus, setFreeFov, setFreeFstop, setFreeHandheld,
  setFreeLock, setFreeLook, setFreeMm, setFreePoseCoordinate, setFreeRoll, setFreeWave,
} from "/picture/freecam.ts";
import { copy, cut, paste } from "/timeline/clipboard.ts";
import { refreshTimes } from "/timeline/timeline.ts";
import { cameraTimesAt, setTiming, timing, timingClock } from "../src/timing-state.mjs";
import { warp } from "../src/warp.mjs";

const INITIAL_CAM = () => [
  { t: 0, p: [0, 2, 6], l: [0, 1, 0], fov: 50 },
  { t: 3, p: [2, 2, 6], l: [0, 1, 0], fov: 50 },
  { t: 6, p: [4, 2, 6], l: [0, 1, 0], fov: 50 },
];
let camData = INITIAL_CAM(), camVer = 1, propData = { Lantern: [{ t: 0, visible: true }] }, propVer = 1, shotsData = [{ t: 0, name: "Intro" }], shotsVer = 1, savedNotes = [], timingVersion = 0, timingFixture = {}, soundFixture = { beds: [], sfx: [], tracks: [] }, soundVersion = 0;
const origFetch = globalThis.fetch.bind(globalThis);
globalThis.fetch = async (input, init) => {
  const path = (typeof input === "string" ? input : input instanceof URL ? input.pathname : input.url).replace(/^https?:\\/\\/[^/]+/, "").split("?")[0];
  if (path === "/api/together" && init?.method === "POST") {
    const versions = {}, saved = {};
    for (const { name, data } of JSON.parse(String(init.body)).files) {
      if (name === "cam") { camData = data; versions.cam = "v" + ++camVer; }
      else if (name === "shots") { shotsData = data; versions.shots = "sv" + ++shotsVer; }
      else return new Response(null, { status: 400 });
      saved[name] = data;
    }
    return Response.json({ versions, files: saved });
  }
  if (path === "/api/cam") {
    if (init?.method === "POST") { const b = JSON.parse(String(init.body || "{}")); if (Array.isArray(b.data)) camData = b.data; camVer += 1; }
    return Response.json({ version: "v" + camVer, data: camData });
  }
  if (path === "/api/shots") {
    if (init?.method === "POST") { const b = JSON.parse(String(init.body || "{}")); if (Array.isArray(b.data)) shotsData = b.data; shotsVer += 1; }
    return Response.json({ version: "sv" + shotsVer, data: shotsData });
  }
  if (path === "/api/notes" && init?.method === "POST") {
    const b = JSON.parse(String(init.body || "{}"));
    if (b.note) savedNotes.push(b.note);
    return Response.json({ ok: true });
  }
  if (path === "/api/notes") return Response.json(savedNotes);
  if (path === "/api/timing") {
    if (init?.method === "POST") { timingFixture = JSON.parse(String(init.body)).data; timingVersion++; }
    return Response.json({ version: "timing-" + timingVersion, data: timingFixture });
  }
  if (path === "/api/sound") {
    if (init?.method === "POST") { soundFixture = JSON.parse(String(init.body)).data; soundVersion++; }
    return Response.json({ version: "s" + soundVersion, data: soundFixture, library: [{ name: "tail-tone", seconds: 2 }], live: true });
  }
  if (path === "/api/keys") return Response.json([{ file: "src/placed.json", edit: "placed", requiredRows: [] }, { file: "src/props.json", edit: "props", requiredRows: [] }]);
  if (path === "/api/keys/0") return Response.json({ version: "k1", data: { HeroCube: { what: "minecraft:stone", keys: [{ t: 0, at: [0, 1, 0] }] } } });
  if (path === "/api/keys/1") {
    if (init?.method === "POST") { propData = JSON.parse(String(init.body)).data; propVer++; }
    return Response.json({ version: "p" + propVer, data: propData });
  }
  return origFetch(input, init);
};

setTiming({}, 10);
setFilmSource({ DURATION: 10, SHOTS: [{ t: 0, name: "Intro" }], SHOTS_OUT: [{ t: 0, name: "Intro" }], applyEdit() {} });
S.render = Object.assign(() => ({}), { eases: { smooth: (x) => x * x * (3 - 2 * x), linear: (x) => x, out: (x) => 1 - (1 - x) ** 2, in: (x) => x * x } });
const testScene = new Scene(), testBox = new Mesh(new BoxGeometry(2, 2, 2), new MeshBasicMaterial()), testCam = new PerspectiveCamera(50, 16 / 9, 0.1, 100);
testBox.position.set(0, 1, 0); testBox.name = "HeroCube"; testBox.updateMatrixWorld(true); testScene.add(testBox);
testCam.position.set(0, 2, 6); testCam.lookAt(0, 1, 0); testCam.updateMatrixWorld(true);
S.tools = {
  free: { on: false, fov: 50, roll: 0, wave: 0, p: new Vector3(0, 2, 6), l: new Vector3(0, 1, 0) },
  scene: testScene, camera: testCam, objects: [[testBox, "HeroCube"]], bones: {}, look: new Vector3(0, 1, 0),
  placed: { key: "placed", root: testScene, hold: null, sync: async () => {}, draw: () => {}, objectOf: (n) => (n === "HeroCube" ? testBox : null), nameOf: (o) => (o === testBox ? "HeroCube" : null), clipsOf: () => [], clipAt: () => null, pathOf: () => ({ frames: [], keys: [] }), catalog: async () => [], icon: async () => null },
};
const noop = async () => {};
const baseEngineRender = async (t, rf, recordedView) => {
  if (recordedView !== undefined) return renderStudio(t, rf, recordedView);
  await (S.render?.renderFrame ? S.render.renderFrame(t) : S.render?.(t));
  rf?.();
};
registerEngine({
  render: baseEngineRender,
  finalCanvas: () => null, setFinal: async (on) => set({ final: on }), setFree, flyFree, applyPinnedFraming,
  setFov: () => {}, setGizmo: () => {}, cancelPreviewTransform: () => {},
  loadCam: noop, loadKeys: noop, loadShots: noop, loadSound: noop, loadText: noop, loadLayers: noop, loadTiming: noop, loadTrials: noop, loadFavorites: noop, loadActivity: noop, fit: () => {},
});
const mkEl = (tag = "div") => document.createElement(tag);
const stageEl = mkEl(), canvasEl = mkEl("canvas"), finalEl = mkEl("canvas"), timelineEl = mkEl();
canvasEl.width = finalEl.width = 760; canvasEl.height = finalEl.height = 428;
stageEl.append(canvasEl, finalEl);
const rulerEl = mkEl("canvas"), detailEl = mkEl("canvas"), audioEl = mkEl("audio");
timelineEl.append(rulerEl, detailEl);
document.body.append(stageEl, timelineEl, audioEl);
S.el = { stage: stageEl, canvas: canvasEl, final: finalEl, ruler: rulerEl, detail: detailEl, timeline: timelineEl, audio: audioEl };

window.__UX_TEST__ = {
  S, get, set, wake, seekExact, camLine, noteFreeView, saveNote, setDraft, removeKey, loadStudioKeys,
  keyFiles: () => keyFiles, keysOf, pickKeys, savedNotes: () => savedNotes, resetNotes: () => { savedNotes = []; },
  camKeys: () => camKeys, setVoiceWarp: (w) => { EDIT.voice.warp = w; },
  refreshProjection: (value) => { setTiming(value, 10); refreshTimes(); refreshTimedDocs(); },
  shotsData: () => shotsDoc.data ?? shotsData, shotTimes: () => SHOTS_OUT.map((s) => s.t),
  loadShots: async (next = [{ t: 0, name: "Intro" }]) => {
    await flushDocs(); shotsData = next;
    let scene = next, output = next;
    setFilmSource({
      DURATION: 10, get SHOTS() { return scene; }, get SHOTS_OUT() { return output; },
      applyEdit() {
        scene = (EDIT.shots ?? next).map((s) => ({ ...s, t: warp(EDIT.voice.warp, s.t, 0, 1) }));
        setTiming(timing, 10, scene);
        output = scene.map((s) => ({ ...s, t: timingClock.outputAt(s.t, "before") }));
      },
    });
    shotsVer += 1; await loadShots();
  },
  goToNote, invalidatePictures, nowPicture, openNote, returnFromNote, saveNote, setDraft, setReview,
  registerEngine, baseEngineRender,
  renderStudio, setFinal, finalCanvas, readSceneFrame, holdFilmCamera, loadWholeMix, MIX_URL,
  loadSound, editSource, itemOf, timingDoc, setShotSpeed,
  setSoundFixture: async (sfx, tracks = [{ id: "t1", name: "SFX" }], extra = {}) => {
    soundFixture = { beds: [], sfx, tracks, ...extra }; soundVersion++; await loadSound({ usedOnly: true });
  },
  setKey, undo, redo, copy, cut, paste, splitShot, mergeShotBefore, retime, rollCut, opticsOfKey,
  startCameraPick, applyCameraPick, addKeyHere, cameraAt, cameraTimesAt,
  plotCameraGraph, scaleGraphValues, sampleEditedPath, fitCameraBox, setLens,
  shownShot, editOpticsLane, applyPinnedFraming, sourceCamKeys: () => EDIT.cam,
  sampleOptics: (times) => times.map((time) => {
    const { world, camera } = cameraTimesAt(time);
    const shot = (shotsDoc.data ?? shotsData).findLast((r) => r.t <= world);
    const cam = cameraAt(camera, EDIT.cam, { optics: shot.optics });
    const focus = typeof cam.focus === "number" ? cam.focus : cam.focus.from + (cam.focus.to - cam.focus.from) * cam.focus.u;
    return [cam.mm, focus];
  }),
  freecam: {
    applyFreeToKeyframe, axisView, defaultFreeFov, flyCam, flyFree, isCustomFreeFov,
    moveCam, orbitFree, rememberFreeView, resetFreeFov, resetFreeLensAll, restoreFreeView,
    setFree, setFreeBob, setFreeFocus, setFreeFov, setFreeFstop, setFreeHandheld,
    setFreeLock, setFreeLook, setFreeMm, setFreePoseCoordinate, setFreeRoll, setFreeWave,
  },
  setCamData: async (next, selectIdx = 1) => {
    await flushDocs(); camData = next; camVer += 1; await loadCam(); S.t = next[selectIdx]?.t ?? 0; setKey(selectIdx);
  },
};
`;

let dir, vite, page;
const waitUntil = async (expr) => {
  const end = Date.now() + 3000;
  while (Date.now() < end) {
    if (await page.evaluate(`Boolean(${expr})`)) return;
    await Bun.sleep(20);
  }
  throw new Error(`Timed out waiting for: ${expr}`);
};

beforeAll(async () => {
  const cache = resolve(STUDIO, "node_modules/.cache");
  mkdirSync(cache, { recursive: true });
  dir = mkdtempSync(join(cache, "studio-ui-ux-"));
  const src = join(dir, "src"),
    timingFile = join(dir, "timing.json");
  writeFileSync(timingFile, "{}");
  mkdirSync(src, { recursive: true });
  writeFileSync(
    join(src, "scene.ts"),
    `export const SHOTS = [{ t: 0, name: "Intro" }], SHOTS_OUT = SHOTS, DURATION = 10; export const applyEdit = () => {}; export const buildScene = async () => { await window.finalBuild?.(); return Object.assign(() => ({}), { tools: { free: { on: false } } }); };`,
  );
  writeFileSync(
    join(src, "edit.ts"),
    `import { warp } from ${JSON.stringify(join(STUDIO, "src", "warp.mjs").replaceAll("\\", "/"))}; export const EDIT = { beats: {}, voice: { edits: [], warp: [] } }; export const fromSource = t => warp(EDIT.voice.warp, t, 0, 1); export const toSource = t => warp(EDIT.voice.warp, t, 1, 0);`,
  );
  const entry = join(STUDIO, "app/__ux_fixture__.ts").replaceAll("\\", "/");
  vite = await createServer({
    configFile: false,
    logLevel: "silent",
    root: join(STUDIO, "app"),
    cacheDir: join(dir, ".vite"),
    optimizeDeps: { exclude: ["loudness-worklet"] },
    resolve: { alias: [{ find: "@", replacement: join(STUDIO, "app") }] },
    plugins: [
      {
        name: "studio-ui-ux-fixture",
        enforce: "pre",
        resolveId: (id) =>
          id === "/ux-fixture.ts"
            ? entry
            : id.startsWith("loudness-worklet/worklet")
              ? "\0ux-worklet"
              : undefined,
        load: (id) =>
          id.replaceAll("\\", "/") === entry
            ? ENTRY
            : id === "\0ux-worklet"
              ? 'export default "/unused-worklet.js"'
              : undefined,
        configureServer(server) {
          server.middlewares.use(async (req, res, next) => {
            if (req.url === "/unused-worklet.js") {
              res.setHeader("Content-Type", "application/javascript");
              res.end("");
              return;
            }
            if (req.url !== "/") return next();
            res.setHeader("Content-Type", "text/html");
            res.end(
              await server.transformIndexHtml(
                "/",
                `<!doctype html><html class="dark"><script>window.errors=[];window.__STUDIO_BOOT={features:{},tags:{},small:false};addEventListener('error',e=>{if(!String(e.message).includes('ResizeObserver loop'))errors.push(e.message)});addEventListener('unhandledrejection',e=>errors.push(String(e.reason)))</script><body></body><script type="module" src="/ux-fixture.ts"></script></html>`,
              ),
            );
          });
        },
      },
      filmPlugin({ SRC: src, threeFrom: STUDIO, timing: { FILE: timingFile } }),
    ],
    server: { host: "127.0.0.1", port: 0, hmr: false, fs: { strict: false } },
  });
  await vite.listen();
  page = await createSwiftShaderWebView({ width: 1280, height: 800 });
  await page.navigate(vite.resolvedUrls.local[0]);
  await waitUntil("window.__UX_TEST__");
}, 60000);

afterAll(async () => {
  page?.close();
  await vite?.close();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await page.evaluate(`(() => {
    localStorage.removeItem("filmView"); localStorage.removeItem("filmViewWidth");
    const u = window.__UX_TEST__;
    u.resetNotes();
    u.set({ notes: [], composeState: { status: "closed" }, ink: null, inkSaid: "", free: false, ratio: "16:9", filmView: "s", filmViewWidth: null, camKey: null, camPicks: [], cameraTrackLocked: false, keyPicks: [], object: null, text: false, modal: null, pickFocus: null });
    u.S.t = 0;
    if (u.S.tools?.free) u.S.tools.free.on = false;
    window.scrollTo(0, 0);
  })()`);
});

afterEach(async () => {
  expect(await page.evaluate("window.errors")).toEqual([]);
});

test("camera graph/path follow renderer rig capabilities, close on outgoing pose, and support Fit box + cut-key lens edit", async () => {
  const result = await page.evaluate(`(async () => {
    const u = window.__UX_TEST__, tools = u.S.tools;
    const orig = [tools.cameraRig, tools.cameraRails, tools.sampleCameraTrack, tools.sampleCameraPath];
    const keys = [0, 4].map(t => ({ t, p: [t, 2, 6], l: [0, 1, 0], fov: 50, motion: "linear", ease: "linear" }));
    try {
      await u.loadShots([{ id: "rig", t: 0, camera: { rail: [[0, 2, 6], [40, 2, 6]], fovAxis: { mode: "horizontal", aspect: 1 } } }]);
      await u.setCamData(keys);
      const stats = () => {
        const at = (ch) => u.plotCameraGraph([0, 1], "value", ch, 0).find((p) => p.t === 2).value;
        const path = u.sampleEditedPath([2])[0];
        return [at("position"), at("lens"), path.p.x, path.fov];
      };
      tools.sampleCameraPath = tools.sampleCameraTrack = tools.cameraRig = tools.cameraRails = undefined;
      const legacy = stats();
      tools.cameraRig = tools.cameraRails = true;
      const supported = stats();
      tools.cameraRig = tools.cameraRails = undefined;
      u.freecam.flyFree({ p: [7, 2, 6], l: [0, 1, 0], fov: 42 });
      u.freecam.applyFreeToKeyframe(1);
      const key = u.sourceCamKeys()[1];
      u.freecam.setFree(false);

      tools.cameraRig = true;
      await u.loadShots([{ id: "a", t: 0 }, { id: "b", t: 2, camera: { fovAxis: { mode: "horizontal", aspect: 1 } } }]);
      await u.setCamData([
        { t: 0, p: [0, 2, 6], l: [0, 1, 0], fov: 50 },
        { t: 2, p: [2, 2, 6], l: [0, 1, 0], fov: 40, motion: "linear", ease: "linear" },
        { t: 2, p: [100, 2, 6], l: [0, 1, 0], fov: 50, cut: true },
      ], 1);
      const val = u.plotCameraGraph([0, 1], "value", "position", 0).at(-1);
      const spd = u.plotCameraGraph([0, 1], "speed", "position", 0).at(-1);
      u.scaleGraphValues([0, 1], "lens", 0, 0.8);
      const scaledFov = u.sourceCamKeys()[1].fov;

      const fovAxis = { mode: "horizontal", aspect: 1 };
      await u.loadShots([{ id: "a", t: 0 }, { id: "b", t: 4, camera: { fovAxis } }]);
      await u.setCamData([{ id: "first", t: 0, p: [0, 2, 6], l: [0, 1, 0], fov: 45 }, { id: "second", t: 4, p: [0, 2, 8], l: [0, 1, 0], fov: 45, cut: true }]);
      u.set({ timing: true });
      u.refreshProjection({ freezes: [{ at: 4, frame: 2, duration: 2 }] });
      const ci = u.camKeys().findIndex((k) => k.id === "second");
      const marker = u.camKeys()[ci].t;
      u.setLens(ci, "fov", 50);
      return { legacy, supported, key, val, spd, scaledFov, cutWorld: u.cameraTimesAt(marker).world, cutFov: u.cameraAt(4, u.sourceCamKeys(), { fovAxis }).fov };
    } finally {
      [tools.cameraRig, tools.cameraRails, tools.sampleCameraTrack, tools.sampleCameraPath] = orig;
      u.set({ timing: false }); u.refreshProjection({}); u.freecam.setFree(false);
    }
  })()`);
  expect(result.legacy).toEqual([2, 50, 2, 50]);
  expect(result.supported[0]).toBeCloseTo(20, 5);
  expect(result.supported[1]).toBeCloseTo(29.395, 2);
  expect(result.supported[2]).toBeCloseTo(result.supported[0], 5);
  expect(result.supported[3]).toBeCloseTo(result.supported[1], 5);
  expect([result.key.p[0], result.key.railU]).toEqual([7, undefined]);
  expect(result.val.t).toBe(2);
  expect(result.val.value).toBeCloseTo(2, 5);
  expect(result.spd.value).toBeCloseTo(1, 4);
  expect(result.scaledFov).toBeCloseTo(42, 3);
  expect(result.cutWorld).toBe(2);
  expect(result.cutFov).toBeCloseTo(50, 2);

  await page.evaluate(`(async () => {
    const u = window.__UX_TEST__;
    await u.loadShots([{ id: "a", t: 0 }, { id: "b", t: 4 }]);
    await u.setCamData([{ id: "first", t: 1, p: [0, 2, 6], l: [0, 1, 0] }, { id: "second", t: 5, p: [0, 2, 8], l: [0, 1, 0], cut: true }]);
    u.set({ timing: true, camKey: null, shotPick: null });
    u.refreshProjection({ main: [{ id: "later", kind: "clip", sourceFrom: 4, sourceTo: 8 }, { id: "earlier", kind: "clip", sourceFrom: 0, sourceTo: 4 }] });
    const key = u.camKeys().findIndex((k) => k.id === "second");
    u.S.t = 1;
    if (u.shownShot() !== 1) throw new Error("Expected visible second shot");
    u.fitCameraBox(key, ["HeroCube"], "CU");
  })()`);
  try {
    await waitUntil(`window.__UX_TEST__.shotsData().some(s => s.size === "CU")`);
    expect(await page.evaluate(`window.__UX_TEST__.shotsData().map(s => s.size)`)).toEqual([
      null,
      "CU",
    ]);
  } finally {
    await page.evaluate(
      `(() => { window.__UX_TEST__.set({ timing: false }); window.__UX_TEST__.refreshProjection({}); })()`,
    );
  }
});

test("output-clock optics survive Split/Merge (including exact Freeze boundary) without duplicating keys", async () => {
  const result = await page.evaluate(`(async () => {
    const u = window.__UX_TEST__, priorSample = u.S.tools.cameraSample;
    const optics = {
      focus: { far: { t: 0, value: 2 }, near: { t: 10, value: 10, ease: "linear" } },
      focalLength: { wide: { t: 0, value: 24 }, long: { t: 10, value: 80, ease: "linear" } },
    };
    try {
      await u.loadShots([{ id: "one", t: 0, name: "Intro", cameraClock: "output", optics }]);
      await u.setCamData([{ t: 0, p: [0, 2, 6], l: [0, 1, 0], fov: 40 }, { t: 10, p: [10, 2, 6], l: [0, 1, 0], fov: 40, motion: "linear" }], 0);
      u.set({ timing: true });
      u.refreshProjection({ freezes: [{ at: 2, duration: 3 }] });
      u.S.tools.cameraSample = () => u.cameraAt(u.cameraTimesAt(u.S.t).camera, u.sourceCamKeys()).sample;
      const times = [1, 3, 6, 7, 8, 10, 12.9];
      const before = u.sampleOptics(times);
      u.seekExact(7);
      await u.splitShot();
      if (u.shotsData().length !== 2) throw new Error("Split failed: " + u.get().status);
      const after = u.sampleOptics(times);
      u.removeKey(u.get().camKey);
      const merged = u.sampleOptics(times);
      u.undo();
      u.editOpticsLane(u.shotsData()[1], "focalLength", (r) => { r.long.value = 50; });
      u.removeKey(u.camKeys().findIndex((k, i) => i > 0 && k.cut));
      const track = u.shotsData()[0].optics.focalLength;
      const last = u.cameraAt(9.9999, u.sourceCamKeys(), { optics: u.shotsData()[0].optics }).mm;
      u.undo();
      u.editOpticsLane(u.shotsData()[1], "focalLength", (r) => { delete r.long; });
      u.removeKey(u.camKeys().findIndex((k, i) => i > 0 && k.cut));
      const afterDelete = Object.keys(u.shotsData()[0].optics.focalLength);

      await u.loadShots([{ id: "one", t: 0, cameraClock: "output", optics }]);
      await u.setCamData([{ id: "k0", t: 0, p: [0, 2, 6], l: [0, 1, 0], fov: 40 }, { id: "k1", t: 10, p: [10, 2, 6], l: [0, 1, 0], fov: 40, motion: "linear" }], 0);
      u.refreshProjection({ freezes: [{ at: 2, duration: 3 }] });
      const bProbes = [0.5, 1.5, 2, 3.5, 6, 9], frBefore = u.sampleOptics(bProbes);
      u.seekExact(2);
      await u.splitShot();
      return { before, after, merged, track, last, afterDelete, frShots: u.shotsData().map((r) => r.t), frOut: u.shotTimes(), frBefore, frAfter: u.sampleOptics(bProbes) };
    } finally {
      u.S.tools.cameraSample = priorSample; u.set({ timing: false, shotPick: null }); u.refreshProjection({});
    }
  })()`);
  for (const [i, s] of result.before.entries())
    for (const [j, v] of s.entries()) {
      expect(result.after[i][j]).toBeCloseTo(v, 6);
      expect(result.merged[i][j]).toBeCloseTo(v, 6);
    }
  expect(Object.keys(result.track)).toEqual(["wide", "long"]);
  expect(result.track.long.value).toBe(50);
  expect(result.last).toBeCloseTo(50, 3);
  expect(result.afterDelete).toEqual(["wide"]);
  expect([result.frShots, result.frOut]).toEqual([
    [0, 2],
    [0, 2],
  ]);
  for (const [i, s] of result.frBefore.entries())
    for (const [j, v] of s.entries()) expect(result.frAfter[i][j]).toBeCloseTo(v, 6);
});

test("Split and Merge block multi-span Freeze ranges and mixed-clock output optics without mutating state", async () => {
  const result = await page.evaluate(`(async () => {
    const u = window.__UX_TEST__;
    const lens = { a: { t: 0, value: 24 }, b: { t: 4, value: 80, ease: "linear" } };
    const rLens = { c: { t: 4, value: 50 }, d: { t: 10, value: 90, ease: "linear" } };
    const snap = () => JSON.stringify([u.shotsData(), u.sourceCamKeys()]);
    try {
      u.set({ timing: true });
      await u.loadShots([{ id: "one", t: 0, cameraClock: "output", optics: { focalLength: { a: { t: 0, value: 24 }, b: { t: 10, value: 80, ease: "linear" } } } }]);
      await u.setCamData([{ t: 0, p: [0, 2, 6], l: [0, 1, 0] }, { t: 10, p: [10, 2, 6], l: [0, 1, 0], motion: "linear" }], 0);
      u.refreshProjection({ freezes: [{ at: 7, frame: 1, duration: 3 }] });
      u.seekExact(4);
      const bSplit = snap();
      u.splitShot();
      const splitBlock = { same: bSplit === snap(), status: u.get().status };

      const blocks = [];
      for (const [shots, freeze] of [
        [[{ id: "a", t: 0, cameraClock: "output", optics: { focalLength: lens } }, { id: "b", t: 4 }], { at: 2, duration: 3 }],
        [[{ id: "a", t: 0 }, { id: "b", t: 4, cameraClock: "output", optics: { focalLength: rLens } }], { at: 6, duration: 3 }],
        [[{ id: "a", t: 0, cameraClock: "output", optics: { focalLength: lens } }, { id: "b", t: 4, cameraClock: "output", optics: { focalLength: rLens } }], { at: 7, frame: 1, duration: 3 }],
      ]) {
        await u.loadShots(shots);
        await u.setCamData([{ id: "k0", t: 0, p: [0, 2, 6], l: [0, 1, 0] }, { id: "k1", t: 4, cut: true, p: [4, 2, 6], l: [0, 1, 0] }], 1);
        u.refreshProjection({ freezes: [freeze] });
        u.set({ status: "" });
        const b = snap();
        u.removeKey(u.camKeys().findIndex((k, i) => i > 0 && k.cut));
        blocks.push({ same: b === snap(), status: u.get().status });
      }
      return { splitBlock, blocks };
    } finally {
      u.set({ timing: false, shotPick: null }); u.refreshProjection({});
    }
  })()`);
  expect(result.splitBlock.same).toBe(true);
  expect(result.splitBlock.status).toContain("separate playback ranges");
  for (const item of result.blocks) {
    expect(item.same).toBe(true);
    expect(item.status).toContain("different clocks or playback ranges");
  }
});

test("rolling an output-clock cut remaps shot optics under Freeze and Speed and blocks multi-span splits", async () => {
  const result = await page.evaluate(`(async () => {
    const u = window.__UX_TEST__;
    try {
      await u.loadShots([
        { id: "a", t: 0, cameraClock: "output", optics: { focalLength: { w: { t: 0, value: 24 }, l: { t: 4, value: 80, ease: "linear" } }, focus: { f0: { t: 0, value: 2 }, f1: { t: 4, value: 10, ease: "linear" } } } },
        { id: "b", t: 4, cameraClock: "output", optics: { focalLength: { m: { t: 4, value: 50 }, t: { t: 10, value: 100, ease: "linear" } }, focus: { g0: { t: 4, value: 3 }, g1: { t: 10, value: 9, ease: "linear" } } } },
      ]);
      await u.setCamData([{ id: "k0", t: 0, p: [0, 2, 6], l: [0, 1, 0] }, { id: "k1", t: 4, cut: true, p: [4, 2, 6], l: [0, 1, 0] }, { id: "k2", t: 10, p: [10, 2, 6], l: [0, 1, 0] }], 1);
      u.set({ timing: true });
      u.refreshProjection({ freezes: [{ at: 2, duration: 3 }], speeds: [{ from: 4, to: 10, rate: 2 }] });
      const left = [1, 3.5, 6], right = [8.5, 9.5];
      const beforeLeft = u.sampleOptics(left), beforeRight = u.sampleOptics(right);
      const beforeJson = JSON.stringify([u.shotsData(), u.sourceCamKeys()]);

      const cutAt = () => u.camKeys().findIndex((k, i) => i > 0 && k.cut);
      u.rollCut(cutAt(), 8);
      const forwardShots = u.shotsData().map((r) => r.t), afterForwardLeft = u.sampleOptics(left), afterForwardRight = u.sampleOptics(right);
      u.undo();
      const undoneMatches = beforeJson === JSON.stringify([u.shotsData(), u.sourceCamKeys()]);

      const beforeHalf = u.sampleOptics([0.5])[0];
      u.rollCut(cutAt(), 1);
      const backwardShots = u.shotsData().map((r) => r.t), afterHalf = u.sampleOptics([0.5])[0], afterBackRight = u.sampleOptics(right);

      await u.loadShots([{ id: "a", t: 0, cameraClock: "output", optics: { focalLength: { w: { t: 0, value: 35 } } } }, { id: "b", t: 3, cameraClock: "output", optics: { focalLength: { t: { t: 3, value: 50 } } } }]);
      await u.setCamData([{ id: "k0", t: 0, p: [0, 2, 6], l: [0, 1, 0] }, { id: "k1", t: 3, cut: true, p: [3, 2, 6], l: [0, 1, 0] }, { id: "k2", t: 10, p: [10, 2, 6], l: [0, 1, 0] }], 1);
      u.refreshProjection({ freezes: [{ at: 7, frame: 3.5, duration: 2 }] });
      u.set({ status: "" });
      const beforeBlocked = JSON.stringify([u.shotsData(), u.sourceCamKeys()]);
      u.rollCut(cutAt(), 4);
      return { forwardShots, backwardShots, beforeLeft, beforeRight, afterForwardLeft, afterForwardRight, undoneMatches, beforeHalf, afterHalf, afterBackRight, blocked: { same: beforeBlocked === JSON.stringify([u.shotsData(), u.sourceCamKeys()]), status: u.get().status } };
    } finally {
      u.set({ timing: false, shotPick: null }); u.refreshProjection({});
    }
  })()`);
  expect(result.forwardShots).toEqual([0, 6]);
  expect(result.backwardShots).toEqual([0, 1]);
  for (const [i, p] of result.beforeLeft.entries()) {
    expect(result.afterForwardLeft[i][0]).toBeCloseTo(p[0], 6);
    expect(result.afterForwardLeft[i][1]).toBeCloseTo(p[1], 6);
  }
  for (const [i, p] of result.beforeRight.entries()) {
    expect(result.afterForwardRight[i][0]).toBeCloseTo(p[0], 6);
    expect(result.afterForwardRight[i][1]).toBeCloseTo(p[1], 6);
    expect(result.afterBackRight[i][0]).toBeCloseTo(p[0], 6);
    expect(result.afterBackRight[i][1]).toBeCloseTo(p[1], 6);
  }
  expect(result.afterHalf[0]).toBeCloseTo(result.beforeHalf[0], 6);
  expect(result.afterHalf[1]).toBeCloseTo(result.beforeHalf[1], 6);
  expect([result.undoneMatches, result.blocked.same]).toEqual([true, true]);
  expect(result.blocked.status).toContain("separate playback ranges");
});

test("applying a pin/aim targets anchored ID-less cut key and respects Dolly Zoom, muted keys, gaps, and aim/roll rigs", async () => {
  await page.evaluate(`(async () => {
    const u = window.__UX_TEST__;
    window.__savedAnchorMove = u.S.tools.moveCameraAnchor;
    u.S.tools.moveCameraAnchor = (anchor, point) => ({ ...anchor, offset: point });
    await u.loadShots([{ t: 0, name: "Intro" }, { t: 3, name: "Cut" }]);
    await u.setCamData([{ t: 0, p: [0, 2, 6], l: [0, 1, 0], fov: 40 }, { t: 3, p: [1, 2, 6], l: [0, 1, 0], fov: 30 }, { t: 3, cut: true, p: { target: "HeroCube", offset: [0, 1, 6] }, l: [0, 1, 0], fov: 50 }], 2);
    u.seekExact(3);
  })()`);
  try {
    expect(await page.evaluate("window.__UX_TEST__.opticsOfKey(2).fov")).toBe(50);
    await page.evaluate(
      `window.__UX_TEST__.applyPinnedFraming({ p: [5, 3, 7], l: [1, 1, 0], fov: 42 })`,
    );
    await waitUntil("window.__UX_TEST__.sourceCamKeys()[2]?.p?.offset?.[0] === 5");
    const afterPin = await page.evaluate(
      `(() => ({ keys: window.__UX_TEST__.sourceCamKeys(), selected: window.__UX_TEST__.get().camKey, fov: window.__UX_TEST__.opticsOfKey(2).fov }))()`,
    );
    expect(afterPin.keys[1]).toEqual({ t: 3, p: [1, 2, 6], l: [0, 1, 0], fov: 30 });
    expect(afterPin.keys[2]).toMatchObject({
      t: 3,
      cut: true,
      p: { target: "HeroCube", offset: [5, 3, 7] },
      l: [1, 1, 0],
      fov: 42,
    });
    expect([afterPin.selected, afterPin.fov]).toEqual([2, 42]);

    await page.evaluate(
      `(() => { const u = window.__UX_TEST__; u.startCameraPick(2, "l"); u.applyCameraPick(u.get().cameraPick, { what: "HeroCube", world: [2, 2, 2] }); })()`,
    );
    await waitUntil("window.__UX_TEST__.sourceCamKeys()[2]?.l?.[0] === 2");
    const afterAim = await page.evaluate("window.__UX_TEST__.sourceCamKeys()");
    expect([afterAim[1].l, afterAim[2].l]).toEqual([
      [0, 1, 0],
      [2, 2, 2],
    ]);
  } finally {
    await page.evaluate(
      `(() => { const u = window.__UX_TEST__; if (window.__savedAnchorMove) u.S.tools.moveCameraAnchor = window.__savedAnchorMove; else delete u.S.tools.moveCameraAnchor; delete window.__savedAnchorMove; u.set({ cameraPick: null }); })()`,
    );
  }

  const guards = await page.evaluate(`(async () => {
    const u = window.__UX_TEST__, tools = u.S.tools, prevRig = tools.cameraRig, pin = { p: [3, 2, 6], l: [1, 1, 0], fov: 42, roll: 0.4 };
    try {
      await u.loadShots([{ t: 0, name: "Intro" }]);
      await u.setCamData([{ t: 0, p: [0, 2, 8], l: [0, 1, 0], fov: 40 }, { t: 2, p: [0, 2, 6], l: [0, 1, 0], muted: true }, { t: 4, p: [0, 2, 3], l: [0, 1, 0], dollyZoomScale: 2 }]);
      const before = JSON.stringify(u.sourceCamKeys());
      const statuses = [0, 1, 2, 4].map((t) => { u.seekExact(t); u.applyPinnedFraming(pin); return u.get().status; });
      u.set({ timing: true, camKey: null }); u.refreshProjection({ gaps: [{ from: 6, to: 7 }] }); u.seekExact(6.5); u.applyPinnedFraming(pin);
      const gap = u.get().status, dzSame = before === JSON.stringify(u.sourceCamKeys());

      tools.cameraRig = true;
      await u.setCamData([{ t: 0, p: [0, 2, 8], l: [0, 1, 0] }, { t: 3, p: [4, 2, 6], l: [4, 1, 0] }]);
      const bRig = JSON.stringify(u.sourceCamKeys()), rigNotices = [];
      for (const camera of [{ look: "tangent" }, { lead: 0.5 }, { bank: 1 }]) {
        await u.loadShots([{ t: 0, name: "Intro", camera }]); u.seekExact(1); u.applyPinnedFraming(pin); rigNotices.push(u.get().status);
      }
      return { dzSame, statuses, gap, rigSame: bRig === JSON.stringify(u.sourceCamKeys()), rigNotices };
    } finally {
      tools.cameraRig = prevRig; u.set({ timing: false }); u.refreshProjection({}); await u.loadShots();
    }
  })()`);
  expect([guards.dzSame, guards.rigSame]).toEqual([true, true]);
  expect(guards.statuses[0]).toContain("Dolly Zoom");
  expect(guards.statuses[1]).toContain("Dolly Zoom");
  expect(guards.statuses[2]).toContain("Unmute");
  expect(guards.statuses[3]).toContain("Dolly Zoom");
  expect(guards.gap).toContain("playing frame");
  expect(guards.rigNotices).toEqual([
    expect.stringContaining("Along path"),
    expect.stringContaining("Lookahead"),
    expect.stringContaining("Auto-banking"),
  ]);
});

test("camera Add, Split/Merge/retime, and keyframe selection handle freeze, cuts, Speed+voiceWarp, and picture cuts", async () => {
  const res = await page.evaluate(`(async () => {
    const u = window.__UX_TEST__, prior = u.S.tools.cameraSample;
    try {
      await u.loadShots();
      await u.setCamData([{ t: 0, p: [0, 2, 6], l: [0, 1, 0], fstop: 2, roll: 0.1 }, { t: 2, p: [10, 2, 6], l: [0, 1, 0], fstop: 8, roll: 0.5, motion: "linear", ease: "smooth" }], 0);
      u.S.tools.cameraSample = () => ({ p: [5, 2, 6], l: [0, 1, 0], fov: 50 });
      u.seekExact(1); await u.addKeyHere();
      const addWarn = { keys: u.camKeys().map((k) => k.t), ease: u.camKeys().at(-1).ease, advised: u.get().status.includes("Check the camera motion") };
      u.undo();

      await u.setCamData([{ t: 0, p: [0, 2, 6], l: [0, 1, 0] }, { t: 4, p: [4, 2, 6], l: [0, 1, 0], motion: "linear", ease: "linear" }], 0);
      u.refreshProjection({ freezes: [{ at: 2, frame: 0.5, duration: 2 }] }); u.seekExact(2.5);
      u.S.tools.cameraSample = () => u.cameraAt(u.cameraTimesAt(u.S.t).camera, u.sourceCamKeys()).sample;
      u.addKeyHere();
      const freezeAdd = { source: u.sourceCamKeys().map((k) => k.t), advised: u.get().status.includes("Move the playhead to a playing frame") };
      u.refreshProjection({});

      await u.setCamData([{ t: 0, p: [0, 2, 6], l: [0, 1, 0] }, { t: 2.999, p: [2, 2, 6], l: [0, 1, 0] }, { t: 3, p: [10, 2, 6], l: [4, 1, 0], cut: true }, { t: 6, p: [15, 2, 6], l: [7, 1, 0] }], 2);
      const frames = () => JSON.stringify(u.camKeys().map(({ t, p, l }) => [t, p, l]));
      const beforeSplit = frames();
      u.splitShot();
      const shots = u.shotTimes(), sel = u.get().camKey, pickedCut = u.camKeys()[sel]?.cut ?? false, unchanged = beforeSplit === frames();
      if (shots.length === 2 && pickedCut) u.removeKey(sel);
      const afterMerge = u.camKeys().map((k) => k.t);
      if (shots.length === 2 && pickedCut) { u.undo(); u.undo(); }

      await u.setCamData([{ t: 0, p: [0, 2, 6], l: [0, 1, 0] }, { t: 3.167, p: [10, 2, 6], l: [4, 1, 0], cut: true }], 1);
      const retimedT = u.retime(1, 100); u.seekExact(retimedT); const seekT = u.S.t;

      await u.setCamData([0, 2, 6, 8].map((t) => ({ t, p: [t, 2, 6], l: [0, 1, 0] })), 2);
      u.refreshProjection({ cuts: [{ from: 2, to: 6 }] });
      const cutEdgeDuring = u.camKeys()[u.get().camKey]?.p[0] ?? null;
      u.setKey(u.camKeys().findIndex((k) => k.p[0] === 6));
      u.refreshProjection({});
      const cutEdgeAfter = u.camKeys()[u.get().camKey]?.p[0] ?? null;

      await u.setCamData([0, 1, 1, 3].map((t, i) => ({ t, p: [i * 3, 2, 6], l: [0, 1, 0] })), 2);
      u.refreshProjection({ speeds: [{ from: 4, to: 10, rate: 2 }] });
      const sharedSecond = u.camKeys()[u.get().camKey]?.p[0] ?? null;
      u.refreshProjection({});

      await u.loadShots();
      await u.setCamData([{ t: 0, p: [0, 2, 6], l: [0, 1, 0] }, { t: 3.167, p: [10, 2, 6], l: [4, 1, 0], cut: true }], 1);
      u.setVoiceWarp([[0, 0], [4, 8]]); u.refreshProjection({ speeds: [{ from: 0, to: 10, rate: 2 }] });
      const warpAt = u.camKeys().find((k) => k.cut).t; u.S.t = warpAt; u.splitShot();
      const projShots = u.shotsData().map((s) => s.t), shotEdge = u.shotTimes()[1];
      if (projShots.length === 2) u.undo();
      u.setVoiceWarp([]); u.refreshProjection({});

      await u.loadShots();
      await u.setCamData([{ t: 0, p: [0, 2, 6], l: [0, 1, 0] }, { t: 0.4, p: [10, 2, 6], l: [4, 1, 0], cut: true }], 1);
      u.setVoiceWarp([[0, 0], [3, 4]]); u.splitShot();
      const vwEdge = u.shotTimes()[1] ?? null;
      if (vwEdge !== null) u.undo();
      u.setVoiceWarp([]);

      await u.loadStudioKeys();
      const objects = u.keyFiles()[0].doc, savedObj = objects.sourceSnapshot(), path = ["HeroCube", "keys"];
      await u.setCamData([0, 3, 6, 8].map((t) => ({ t, p: [t, 2, 6], l: [0, 1, 0] })), 1);
      objects.editSource((d) => { d.HeroCube.keys = [0, 3, 6, 8].map((t) => ({ t, at: [t, 1, 0] })); });
      u.set({ camKey: null, camPicks: [1, 3], keyPicks: [1, 3].map((i) => ({ f: 0, path, i })) });
      u.refreshProjection({ cuts: [{ from: 0, to: 4 }] });
      const st = u.get();
      const picCutRetain = { focused: u.camKeys()[st.camKey]?.p[0] ?? null, camera: st.camPicks.map((i) => u.camKeys()[i].p[0]), objects: st.keyPicks.map(({ i }) => u.keysOf(0, path)[i].at[0]) };
      objects.restoreSource(savedObj); objects.editSource((d) => { d.HeroCube.keys = [{ t: 0, at: [0, 1, 0] }]; }); u.refreshProjection({});

      return { addWarn, freezeAdd, splitMerge: { shots, pickedCut, unchanged, afterMerge, undone: u.shotTimes() }, retimed: [retimedT, seekT], cutEdge: [cutEdgeDuring, cutEdgeAfter], sharedSecond, speedWarp: [warpAt, projShots, shotEdge], vwEdge, picCutRetain };
    } finally { u.S.tools.cameraSample = prior; }
  })()`);
  expect(res.addWarn).toEqual({ keys: [0, 1, 2], ease: "smooth", advised: true });
  expect(res.freezeAdd).toEqual({ source: [0, 4], advised: true });
  expect(res.splitMerge).toEqual({
    shots: [0, 3],
    pickedCut: true,
    unchanged: true,
    afterMerge: [0, 2.999, 6],
    undone: [0],
  });
  expect(res.retimed).toEqual([9.966, 9.966]);
  expect([res.cutEdge, res.sharedSecond]).toEqual([[6, 6], 6]);
  expect(res.speedWarp).toEqual([1.5835, [0, 1.5835], 1.5835]);
  expect(res.vwEdge).toBeCloseTo(12 / 30, 7);
  expect(res.vwEdge).toBeLessThanOrEqual(12 / 30);
  expect(res.picCutRetain).toEqual({ focused: 8, camera: [], objects: [8] });
});

test("clipboard cut/copy/paste preserves optional prop track, placed base keyframe, fractional Speed/ID keys, and excluded hard cuts", async () => {
  const res = await page.evaluate(`(async () => {
    const u = window.__UX_TEST__;
    await u.loadStudioKeys();
    u.pickKeys([{ f: 1, path: ["Lantern"], i: 0 }]); u.cut();
    const afterCut = u.keysOf(1, ["Lantern"]).map((k) => k.t);
    u.S.t = 2; u.paste();
    const afterPaste = u.keysOf(1, ["Lantern"]).map((k) => k.t);
    u.undo(); u.undo();
    const restoredProp = u.keysOf(1, ["Lantern"]).map((k) => k.t);

    u.pickKeys([{ f: 0, path: ["HeroCube", "keys"], i: 0 }]); u.cut();
    const baseTimes = u.keysOf(0, ["HeroCube", "keys"]).map((k) => k.t);

    await u.loadShots();
    await u.setCamData([{ t: 0, p: [0, 2, 6], l: [0, 1, 0] }, { t: 1, p: [1, 2, 6], l: [0, 1, 0] }, { t: 1.01, p: [2, 2, 6], l: [0, 1, 0] }, { id: "destination", t: 5.01, p: [9, 2, 6], l: [0, 1, 0] }], 1);
    u.set({ camKey: null, camPicks: [1, 2] }); u.copy(); u.S.t = 5; u.paste();
    const rows = u.camKeys(), dest = rows.find((k) => k.id === "destination");
    const camPaste = { placed: rows.filter((k) => k.t >= 5).map((k) => [k.t, k.p[0]]), selected: u.get().camPicks.map((i) => rows[i].t), existing: dest && [dest.t, dest.p[0]] };

    const propDoc = u.keyFiles()[1].doc, savedProp = propDoc.sourceSnapshot();
    let propPaste;
    try {
      propDoc.editSource((d) => { d.Lantern = [{ t: 0, gain: 1 }, { t: 0.017, gain: 2 }]; });
      u.refreshProjection({ speeds: [{ from: 0, to: 10, rate: 1.7 }] });
      u.pickKeys([0, 1].map((i) => ({ f: 1, path: ["Lantern"], i }))); u.copy(); u.S.t = 1.181; u.paste();
      propPaste = { values: u.keysOf(1, ["Lantern"]).map((k) => [Number(k.t.toFixed(3)), k.gain]), selected: u.get().keyPicks.map(({ i }) => i) };
    } finally { u.refreshProjection({}); propDoc.restoreSource(savedProp); }

    await u.setCamData([{ t: 0, p: [0, 2, 6], l: [0, 1, 0] }, { t: 3, p: [2, 2, 6], l: [0, 1, 0], cut: true }, { t: 6, p: [4, 2, 6], l: [0, 1, 0] }]);
    u.set({ camKey: null, camPicks: [1, 2] }); u.cut(); u.S.t = 7; u.paste();
    const mixedCut = u.camKeys().map(({ t, cut }) => [t, !!cut]);
    return { propRound: { afterCut, afterPaste, restored: restoredProp }, baseTimes, camPaste, propPaste, mixedCut };
  })()`);
  expect(res.propRound).toEqual({ afterCut: [], afterPaste: [2], restored: [0] });
  expect(res.baseTimes).toEqual([0]);
  expect(res.camPaste).toEqual({
    placed: [
      [5, 1],
      [5.01, 2],
    ],
    selected: [5, 5.01],
    existing: [5.01, 2],
  });
  expect(res.propPaste).toEqual({
    values: [
      [0, 1],
      [0.01, 2],
      [1.181, 1],
      [1.191, 2],
    ],
    selected: [2, 3],
  });
  expect(res.mixedCut).toEqual([
    [0, false],
    [3, true],
    [7, false],
  ]);
});

test("Jumping to a note preview restores saved Free camera view or exits Free camera cleanly", async () => {
  const r = await page.evaluate(`(() => {
    const u = window.__UX_TEST__;
    u.set({ noteReturn: null, free: false }); u.S.t = 5; u.S.tools.free.on = false;
    const freeNote = { id: "free-note-0", at: "2026-11-18T17:00:00Z", t: 0, time: "00:00.000", frame: 0, shot: 0, text: "canteen overlap", done: false, freeCam: true, cam: { shot: 0, line: "p: [12.5, 4.2, 18.7], l: [14.0, 1.5, 11.2], fov: 44, roll: 0.2, wave: 0.75", world: { p: [12.5, 4.2, 18.7], l: [14.0, 1.5, 11.2] } } };
    const normalNote = { id: "normal-note-4", at: "2026-11-18T17:01:00Z", t: 4, time: "00:04.000", frame: 120, shot: 0, text: "check normal shot", done: false };
    u.goToNote(freeNote);
    const f = u.S.tools.free, afterFree = { t: u.S.t, free: u.get().free, toolFree: f.on, p: f.p.toArray(), l: f.l.toArray(), fov: f.fov, roll: f.roll, wave: f.wave };
    f.p.set(99, 99, 99); f.l.set(50, 50, 50); u.goToNote(freeNote);
    const afterSameT = { p: f.p.toArray(), l: f.l.toArray(), hasReturn: Boolean(u.get().noteReturn) };
    u.goToNote(normalNote);
    const afterNormal = { t: u.S.t, free: u.get().free, toolFree: f.on };
    u.returnFromNote();
    return { afterFree, afterSameT, afterNormal, afterReturn: { t: u.S.t, free: u.get().free, p: f.p.toArray() } };
  })()`);
  expect([r.afterFree.t, r.afterFree.free, r.afterFree.toolFree, r.afterFree.fov]).toEqual([
    0,
    true,
    true,
    44,
  ]);
  expect([r.afterFree.p, r.afterFree.l]).toEqual([
    [12.5, 4.2, 18.7],
    [14, 1.5, 11.2],
  ]);
  expect(r.afterFree.roll).toBeCloseTo(0.2, 4);
  expect(r.afterFree.wave).toBeCloseTo(0.75, 2);
  expect(r.afterSameT).toEqual({ p: [12.5, 4.2, 18.7], l: [14, 1.5, 11.2], hasReturn: true });
  expect(r.afterNormal).toEqual({ t: 4, free: false, toolFree: false });
  expect(r.afterReturn).toEqual({ t: 0, free: true, p: [12.5, 4.2, 18.7] });
});

test("nowPicture renders distinct snapshots per note camera view, isolates optics, and restores live FreeCam state", async () => {
  const res = await page.evaluate(`(async () => {
    const u = window.__UX_TEST__, origRender = u.S.render, canvas = u.S.el.canvas, f = u.S.tools.free;
    canvas.width = 160; canvas.height = 90; u.S.t = 1; f.on = true; f.p.set(77, 3, 9); f.l.set(77, 1, 0); f.fov = 55; u.set({ free: true });
    u.S.render = Object.assign(async () => {
      const g = canvas.getContext("2d");
      const r = f.on ? Math.min(255, Math.max(0, Math.round(f.p.x * 10))) : 25;
      g.fillStyle = "rgb(" + r + "," + (f.on ? 180 : 220) + ",90)"; g.fillRect(0, 0, 160, 90);
    }, { eases: origRender.eases });
    u.invalidatePictures();
    const mkN = (id, x, fc = true) => ({ id, at: "2026-11-18T10:00:00Z", t: 1, frame: 30, shot: 0, text: id, done: false, freeCam: fc, ...(fc ? { cam: { world: { p: [x, 2, 6], l: [x, 1, 0], fov: 50 } } } : {}), fixes: [{ what: "Fix", at: "2026-11-18T10:05:00Z" }] });
    const [imgA, imgB, imgFilm] = await Promise.all([u.nowPicture(mkN("nowA", 5)), u.nowPicture(mkN("nowB", 20)), u.nowPicture(mkN("nowC", 0, false))]);
    const restored = { on: f.on, px: f.p.x, fov: f.fov };

    f.p.set(5, 2, 6); f.l.set(5, 1, 0); f.fov = 50; f.roll = 0; f.wave = 0; f.fstop = 1.4; f.focus = 4.5; f.bob = 0.6; f.handheld = "HANDYCAM_RUN";
    u.set({ free: true, freeFstop: 1.4, freeFocus: 4.5, freeBob: 0.6, freeHandheld: "HANDYCAM_RUN" });
    u.S.render = Object.assign(async () => {
      const g = canvas.getContext("2d");
      g.fillStyle = "rgb(" + (f.on ? Math.min(255, Math.round((f.fstop ?? 0) * 80)) : 0) + "," + (f.on ? Math.min(255, Math.round((f.bob ?? 0) * 200)) : 200) + "," + (f.on && f.handheld ? 220 : 20) + ")";
      g.fillRect(0, 0, 160, 90);
    }, { eases: origRender.eases });
    const samePose = mkN("opticsIso", 5);
    u.invalidatePictures(); const imgNoOptics = await u.nowPicture(samePose);
    const liveAfterNowPic = { fstop: f.fstop, focus: f.focus, bob: f.bob, handheld: f.handheld };
    f.fstop = 0; f.bob = 0; f.focus = undefined; f.handheld = false;
    u.invalidatePictures(); const imgClean = await u.nowPicture(samePose);
    f.fstop = 1.4; f.focus = 4.5; f.bob = 0.6; f.handheld = "HANDYCAM_RUN";
    u.goToNote({ id: "normal-opt", at: "2026-11-18T10:01:00Z", t: 4, frame: 120, shot: 0, text: "norm", done: false });
    u.returnFromNote();
    const afterReturn = { toolFstop: f.fstop, toolFocus: f.focus, toolBob: f.bob, toolHandheld: f.handheld, storeFstop: u.get().freeFstop, storeFocus: u.get().freeFocus, storeBob: u.get().freeBob, storeHandheld: u.get().freeHandheld };
    u.S.render = origRender; u.freecam.resetFreeLensAll(); u.freecam.setFree(false);
    return { imgA, imgB, imgFilm, restored, sameImg: imgNoOptics === imgClean, liveAfterNowPic, afterReturn };
  })()`);
  expect(res.imgA.startsWith("data:image/jpeg")).toBe(true);
  expect(res.imgB).not.toBe(res.imgA);
  expect(res.imgFilm).not.toBe(res.imgA);
  expect(res.imgFilm).not.toBe(res.imgB);
  expect(res.restored).toEqual({ on: true, px: 77, fov: 55 });
  expect(res.sameImg).toBe(true);
  expect(res.liveAfterNowPic).toEqual({
    fstop: 1.4,
    focus: 4.5,
    bob: 0.6,
    handheld: "HANDYCAM_RUN",
  });
  expect(res.afterReturn).toEqual({
    toolFstop: 1.4,
    toolFocus: 4.5,
    toolBob: 0.6,
    toolHandheld: "HANDYCAM_RUN",
    storeFstop: 1.4,
    storeFocus: 4.5,
    storeBob: 0.6,
    storeHandheld: "HANDYCAM_RUN",
  });
});

test("Free cam defaultFreeFov ignores mutated camera.fov, isCustomFreeFov/resetFreeFov toggle accurately, and every freecam mutator resets S.finalAt", async () => {
  const { fovState, mutatorResults } = await page.evaluate(`(() => {
    const u = window.__UX_TEST__, fc = u.freecam;
    u.S.tools.home = undefined; u.S.tools.camera.fov = 50; fc.setFree(false); u.S.tools.camera.fov = 50; fc.setFree(true); fc.setFreeFov(72); u.S.tools.camera.fov = 92;
    const defWhileMutated = fc.defaultFreeFov(), customBeforeReset = fc.isCustomFreeFov();
    fc.resetFreeFov();
    const fovState = { defWhileMutated, customBeforeReset, fovAfterReset: u.get().freeFov, customAfterReset: fc.isCustomFreeFov() };

    const out = [], f = u.S.tools.free;
    f.previewEffects = false; f.p.set(0, 2, 6); f.l.set(0, 1, 0);
    const check = (name, fn) => { u.S.finalAt = 4.2; fn(); out.push([name, u.S.finalAt]); };
    for (const [name, fn] of [
      ["setFreeFov", () => fc.setFreeFov(64)], ["resetFreeFov", () => fc.resetFreeFov()], ["setFreeMm", () => fc.setFreeMm(35)],
      ["setFreeRoll", () => fc.setFreeRoll(0.25)], ["setFreeWave", () => fc.setFreeWave(1.1)], ["setFreeBob", () => fc.setFreeBob(0.45)],
      ["setFreeFstop", () => fc.setFreeFstop(2.8)], ["setFreeFocus", () => fc.setFreeFocus(4.5)], ["setFreeHandheld", () => fc.setFreeHandheld("HANDYCAM_RUN")],
      ["setFreePoseCoordinate", () => fc.setFreePoseCoordinate("p", 0, 1.5)], ["moveCam", () => fc.moveCam(0.2, 0.1, 0)],
    ]) check(name, fn);
    fc.rememberFreeView();
    for (const [name, fn] of [
      ["flyCam", () => fc.flyCam(0.2, 0, 0)], ["orbitFree", () => fc.orbitFree(0.1, 0)], ["axisView", () => fc.axisView("front")],
      ["restoreFreeView", () => fc.restoreFreeView(-1)], ["setFreeLook", () => fc.setFreeLook(false)],
      ["setFreeLock", () => { fc.setFreeLock(true); fc.setFreeLock(false); }], ["resetFreeLensAll", () => fc.resetFreeLensAll()],
      ["flyFree", () => fc.flyFree({ p: [1, 2, 3], l: [0, 1, 0], fov: 45 })], ["setFree(false)", () => fc.setFree(false)], ["setFree(true)", () => fc.setFree(true)],
    ]) check(name, fn);
    fc.setFree(false);
    return { fovState, mutatorResults: out };
  })()`);
  expect(fovState).toEqual({
    defWhileMutated: 50,
    customBeforeReset: true,
    fovAfterReset: 50,
    customAfterReset: false,
  });
  for (const [name, finalAt] of mutatorResults)
    expect({ name, finalAt }).toEqual({ name, finalAt: -1 });
});

test("camLine serializes Free Cam optics into note.cam.world and round-trips through saveNote/noteFreeView/nowPicture/goToNote, and saveNote records staleBuild", async () => {
  const res = await page.evaluate(`(async () => {
    const u = window.__UX_TEST__, origRender = u.S.render, canvas = u.S.el.canvas, f = u.S.tools.free;
    u.resetNotes(); canvas.width = 160; canvas.height = 90; u.S.t = 1;
    u.freecam.setFree(true); f.p.set(3, 2.5, 7); f.l.set(0, 1, 0);
    u.freecam.setFreeFov(42); u.freecam.setFreeRoll(0.15); u.freecam.setFreeWave(0.5); u.freecam.setFreeBob(0.75); u.freecam.setFreeFstop(2.825); u.freecam.setFreeFocus(4.5); u.freecam.setFreeHandheld("HANDYCAM_RUN");
    const lineResult = u.camLine();
    u.S.render = Object.assign(async () => {
      const g = canvas.getContext("2d"), fn = typeof f.focus === "number" ? f.focus : 0;
      g.fillStyle = "rgb(" + (f.on ? Math.min(255, Math.round((f.fstop ?? 0) * 30)) : 0) + "," + (f.on ? Math.min(255, Math.round((f.bob ?? 0) * 200)) : 200) + "," + (f.on ? Math.min(255, Math.round(fn * 20 + (f.handheld ? 80 : 0))) : 20) + ")";
      g.fillRect(0, 0, 160, 90);
    }, { eases: origRender.eases });
    await u.openNote(null, false); u.setDraft("Check free cam optics note"); await u.saveNote();
    const saved = u.savedNotes().at(-1), extracted = u.noteFreeView(saved);
    u.invalidatePictures(); const imgMatch = await u.nowPicture(saved);
    u.freecam.setFreeFstop(8); u.freecam.setFreeFocus(12); u.freecam.setFreeBob(0.1); u.freecam.setFreeHandheld(false);
    u.invalidatePictures(); const imgChanged = await u.nowPicture(saved);
    u.goToNote(saved); const jumped = { fstop: f.fstop, focus: f.focus, bob: f.bob, handheld: f.handheld };
    u.returnFromNote(); const returned = { fstop: f.fstop, focus: f.focus, bob: f.bob, handheld: f.handheld };
    u.S.render = origRender; u.freecam.resetFreeLensAll(); u.freecam.setFree(false);

    const prevNewBuild = u.get().newBuild;
    u.set({ newBuild: true }); await u.openNote(null, false); u.setDraft("older"); await u.saveNote(); const staleFlag = u.savedNotes().at(-1)?.staleBuild;
    u.set({ newBuild: false }); await u.openNote(null, false); u.setDraft("clean"); await u.saveNote(); const cleanNote = u.savedNotes().at(-1);
    u.set({ newBuild: prevNewBuild });
    return { line: lineResult.line, world: lineResult.world, savedWorld: saved?.cam?.world, extracted, imgPrefix: imgMatch?.slice(0, 11), sameNow: imgMatch === imgChanged, jumped, returned, staleFlag, cleanHasStale: cleanNote ? "staleBuild" in cleanNote : null };
  })()`);
  expect(res.line).toContain('handheld: "HANDYCAM_RUN"');
  expect(res.world).toMatchObject({
    fstop: 2.825,
    bob: 0.75,
    focus: 4.5,
    handheld: "HANDYCAM_RUN",
  });
  expect([res.savedWorld, res.extracted]).toEqual([res.world, res.world]);
  expect([res.imgPrefix, res.sameNow]).toEqual(["data:image/", true]);
  expect(res.jumped).toEqual({ fstop: 2.825, focus: 4.5, bob: 0.75, handheld: "HANDYCAM_RUN" });
  expect(res.returned).toEqual({ fstop: 8, focus: 12, bob: 0.1, handheld: false });
  expect([res.staleFlag, res.cleanHasStale]).toEqual([true, false]);
});

test("Final quality failure/cancel, replacement mix abort, export camera hold, loadSound fetch races, nowPicture close guard, and speed+split camera preservation work", async () => {
  const fin = await page.evaluate(`(async () => {
    const { get, finalCanvas, setFinal, S } = window.__UX_TEST__;
    S.finalBuild = async () => { throw new Error("Fixture renderer unavailable"); };
    const origBuild = window.finalBuild;
    window.finalBuild = async () => { throw new Error("Fixture renderer unavailable"); };
    try {
      await setFinal(true);
      const failure = { selected: get().final, message: get().status, canvas: !!finalCanvas() };
      const retry = Promise.withResolvers();
      window.finalBuild = () => retry.promise;
      const second = setFinal(true);
      await setFinal(false);
      delete window.finalBuild;
      retry.resolve();
      await second;
      return { failure, offSelected: get().final };
    } finally {
      if (origBuild) window.finalBuild = origBuild;
      else delete window.finalBuild;
      S.finalRenderer = { kind: "idle" };
    }
  })()`);
  expect([fin.failure.selected, fin.failure.canvas, fin.offSelected]).toEqual([
    false,
    false,
    false,
  ]);

  const mixAbort = await page.evaluate(`(async () => {
    const { get, loadWholeMix, MIX_URL } = window.__UX_TEST__, orig = window.fetch;
    let sig, ctrl, reqs = 0;
    window.fetch = async (i, init) => {
      if (i !== MIX_URL) return orig(i, init);
      if (++reqs === 1) {
        sig = init?.signal;
        return new Response(new ReadableStream({ start(c) { ctrl = c; } }), { headers: { "content-length": "2" } });
      }
      return new Response(null, { status: 404 });
    };
    try {
      const a = loadWholeMix(), b = loadWholeMix();
      await Promise.resolve();
      ctrl.enqueue(Uint8Array.of(0));
      ctrl.close();
      await a;
      await b;
      return { aborted: sig?.aborted, reqs, status: get().status };
    } finally {
      window.fetch = orig;
    }
  })()`);
  expect(mixAbort.aborted && mixAbort.reqs === 2 && mixAbort.status.includes("No sound mix")).toBe(
    true,
  );

  const hold = await page.evaluate(`(async () => {
    const u = window.__UX_TEST__, { S, get, set, readSceneFrame, holdFilmCamera, freecam } = u, rend = S.render;
    const ent = Promise.withResolvers(), fin = Promise.withResolvers();
    let sampled;
    S.tools.free.on = false; set({ free: false });
    S.render = { async renderFrame() { ent.resolve(); await fin.promise; sampled = S.tools.free.on; } };
    const endHold = holdFilmCamera(S.tools.free);
    try {
      const p = readSceneFrame(S.t, () => {});
      await ent.promise;
      freecam.setFree(true);
      fin.resolve();
      await p;
      const during = S.tools.free.on;
      endHold();
      return { sampled, during, engine: S.tools.free.on, selected: get().free };
    } finally {
      S.render = rend; S.tools.free.on = false; set({ free: false });
    }
  })()`);
  expect(hold).toEqual({ sampled: false, during: false, engine: true, selected: true });

  const soundRaces = await page.evaluate(`(async () => {
    const u = window.__UX_TEST__, orig = window.fetch, { loadSound, setSoundFixture, itemOf, get } = u;
    await setSoundFixture([]);
    const p1 = Promise.withResolvers(), p2 = Promise.withResolvers();
    const d1 = { beds: [], sfx: [{ name: "unknown-sound", at: 1, length: 1, gain: 0, track: "t1" }], tracks: [{ id: "t1", name: "SFX" }] };
    const d = { beds: [], sfx: [], tracks: [] };
    const pay = (n) => Response.json({ version: n, data: d, live: true, library: [{ name: n, seconds: 3 }] });
    window.fetch = async (url, init) => {
      if (url === "/api/sound") return new Response(null, { status: 404 });
      if (url === "/api/sound?lanes=1") return Response.json({ version: "l3", data: d1, live: true });
      if (url === "/api/sound?used=1") { p1.resolve(); await p2.promise; return Response.json({ version: "u3", data: d1, library: [], live: true }); }
      return orig(url, init);
    };
    try {
      const l1 = loadSound({ lanesOnly: true });
      await p1.promise;
      await loadSound();
      const s404 = get().sound;
      p2.resolve();
      await l1;
      const afterFb = get().sound;

      window.fetch = orig;
      await setSoundFixture([]);
      const pA = Promise.withResolvers(), pB = Promise.withResolvers();
      window.fetch = async (url, init) => {
        if (url === "/api/sound") { pA.resolve(); return pB.promise; }
        if (url === "/api/sound?lanes=1") return Response.json({ version: "l4", data: d, live: false });
        return orig(url, init);
      };
      const rLib = loadSound();
      await pA.promise;
      await loadSound({ lanesOnly: true });
      pB.resolve(pay("new-sound"));
      await rLib;
      return { s404, afterFb, newSec: itemOf("new-sound")?.seconds, live: get().liveLanes };
    } finally {
      window.fetch = orig;
    }
  })()`);
  expect(soundRaces).toEqual({ s404: false, afterFb: false, newSec: 3, live: false });

  const picGuard = await page.evaluate(`(async () => {
    const u = window.__UX_TEST__, { S, nowPicture, setReview, invalidatePictures, registerEngine, baseEngineRender } = u;
    const started = Promise.withResolvers(), finish = Promise.withResolvers();
    let cap = 0, fail = false, hold = false;
    const note = { id: "rev-fail", at: "2026-11-12T10:00:00Z", t: 1, shot: 0, text: "x", fixes: [{ what: "F", at: "2026-11-12T11:00:00Z" }] };
    registerEngine({
      render: async (_t, read) => {
        if (!read) return;
        cap++;
        if (fail) throw new Error("cap fail");
        if (hold) { started.resolve(); await finish.promise; }
        const g = S.el.canvas.getContext("2d"); g.fillStyle = "#347a78"; g.fillRect(0, 0, 160, 90);
        read();
      },
    });
    try {
      invalidatePictures();
      setReview(true, null, undefined, false);
      const first = await nowPicture(note);
      fail = true;
      const fb = await nowPicture({ ...note, pin: { x: 0.5, y: 0.5 } });
      fail = false; hold = true;
      const inflight = nowPicture({ ...note, pin: { x: 0.7, y: 0.5 } });
      await started.promise;
      setReview(false);
      finish.resolve();
      return { okFirst: Boolean(first), sameFb: fb === first, closed: await inflight, cap };
    } finally {
      finish.resolve(); setReview(false); registerEngine({ render: baseEngineRender });
    }
  })()`);
  expect(picGuard).toEqual({ okFirst: true, sameFb: true, closed: null, cap: 3 });

  const splitSpeed = await page.evaluate(`(async () => {
    const u = window.__UX_TEST__, prior = u.S.tools.cameraSample, wasT = u.get().timing;
    await u.timingDoc.load();
    u.set({ timing: true });
    await u.loadShots([{ id: "smile", t: 0, name: "He smiled" }, { id: "next", t: 6 }]);
    await u.setCamData([
      { t: 0, p: [0, 2, 6], l: [0, 1, 0] },
      { t: 4, p: [3, 2, 2], l: [1, 2, 0], ease: "inout" },
      { t: 6, p: [8, 2, 6], l: [4, 1, 0], cut: true },
    ], 1);
    const sample = (t) => {
      const { world, camera } = u.cameraTimesAt(t), b = u.cameraAt(camera, u.sourceCamKeys()).base;
      return { world, p: b.p.toArray(), l: b.l.toArray(), fov: b.fov };
    };
    u.S.tools.cameraSample = () => u.cameraAt(u.cameraTimesAt(u.S.t).camera, u.sourceCamKeys()).sample;
    try {
      u.setShotSpeed(0, { rate: 1.1 });
      const before = [3, 4.5 / 1.1, 6 / 1.1 + 0.1].map(sample);
      const origKeys = JSON.stringify(u.sourceCamKeys());
      u.seekExact(3);
      await u.splitShot();
      u.setShotSpeed(0, { rate: 2 });
      const shots = u.shotsData();
      const out = {
        stage: shots[1]?.stageId ?? shots[1]?.id,
        diff: shots[0]?.id !== shots[1]?.id,
        cut: u.shotTimes()[1],
        before,
        after: [1.65, 1.65 + 1.2 / 1.1, 1.65 + 2.7 / 1.1 + 0.1].map(sample),
      };
      u.mergeShotBefore(1, -1);
      return { ...out, merged: u.shotsData().map((s) => s.id), sameKeys: JSON.stringify(u.sourceCamKeys()) === origKeys };
    } finally {
      u.S.tools.cameraSample = prior; u.timingDoc.edit((d) => { d.speeds = []; });
      await u.loadShots(); u.set({ timing: wasT });
    }
  })()`);
  expect([splitSpeed.stage, splitSpeed.diff, splitSpeed.merged, splitSpeed.sameKeys]).toEqual([
    "smile",
    true,
    ["smile", "next"],
    true,
  ]);
  expect(splitSpeed.cut).toBeCloseTo(1.65, 8);
  for (const [i, exp] of splitSpeed.before.entries()) {
    expect(splitSpeed.after[i].world).toBeCloseTo(exp.world, 8);
    expect(splitSpeed.after[i].p[0]).toBeCloseTo(exp.p[0], 8);
  }
});
