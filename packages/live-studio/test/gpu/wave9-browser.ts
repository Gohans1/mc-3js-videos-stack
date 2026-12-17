import { EDIT } from "film/edit";
import type { Draw } from "film/scene";
import * as THREE from "three";

import {
  addKeyHere,
  applyPinnedFraming,
  keys as camKeys,
  loadCam,
  saveView,
  splitShot,
} from "../../app/camera/cam";
import { loadShots, shotsDoc } from "../../app/camera/shots";
import { flushDocs } from "../../app/core/doc";
import { setFilmSource } from "../../app/core/filmMeta";
import { S } from "../../app/core/state";
import { get, set } from "../../app/core/store";
import { render } from "../../app/picture/render";

const deferred = <T = void>() => {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

let camData: Record<string, unknown>[] = [];
let camVer = 1;
let shotsData: Record<string, unknown>[] = [];
let shotsVer = 1;

const origFetch = globalThis.fetch.bind(globalThis);
globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const raw =
    typeof input === "string"
      ? input
      : input instanceof URL
        ? input.pathname
        : input.url;
  const path = raw.replace(/^https?:\/\/[^/]+/, "").split("?")[0];
  const parseBody = () =>
    JSON.parse(typeof init?.body === "string" ? init.body : "{}") as Record<string, unknown>;
  if (path === "/api/together" && init?.method === "POST") {
    const body = parseBody() as {
      files: { name: string; data: Record<string, unknown>[] }[];
    };
    const versions: Record<string, string> = {};
    const files: Record<string, unknown> = {};
    for (const file of body.files) {
      if (file.name === "cam") {
        camData = file.data;
        versions.cam = "v" + ++camVer;
      } else if (file.name === "shots") {
        shotsData = file.data;
        versions.shots = "sv" + ++shotsVer;
      }
      files[file.name] = file.data;
    }
    return Response.json({ versions, files });
  }
  if (path === "/api/cam") {
    if (init?.method === "POST") {
      const b = parseBody() as { data?: Record<string, unknown>[] };
      if (Array.isArray(b.data)) camData = b.data;
      camVer++;
    }
    return Response.json({ version: "v" + camVer, data: camData });
  }
  if (path === "/api/shots") {
    if (init?.method === "POST") {
      const b = parseBody() as { data?: Record<string, unknown>[] };
      if (Array.isArray(b.data)) shotsData = b.data;
      shotsVer++;
    }
    return Response.json({ version: "sv" + shotsVer, data: shotsData });
  }
  return origFetch(input, init);
};

const setupScene = async () => {
  const host = document.createElement("div");
  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = 64;
  const finalCanvas = document.createElement("canvas");
  finalCanvas.width = 64;
  finalCanvas.height = 64;
  finalCanvas.hidden = true;
  const shutter = document.createElement("canvas");
  shutter.width = 64;
  shutter.height = 64;
  shutter.hidden = true;
  const audio = document.createElement("audio");
  host.append(canvas, finalCanvas, shutter, audio);
  document.body.appendChild(host);
  S.el = {
    ...S.el,
    stage: host,
    view: host,
    canvas,
    final: finalCanvas,
    shutter,
    audio,
    ink: document.createElement("canvas"),
    filmview: document.createElement("canvas"),
    minimap: document.createElement("canvas"),
    textsel: document.createElement("div"),
  } as typeof S.el;
  S.film = "wave9";
  S.t = 1.5;
  S.playing = false;
  S.scrubbing = false;
  S.dragging = null;
  S.clipExporting = false;
  S.dirty = false;
  S.finalAt = -1;

  const renderer = new THREE.WebGLRenderer({ canvas, preserveDrawingBuffer: true });
  renderer.setSize(64, 64, false);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 100);
  const look = new THREE.Vector3(0, 1, 0);
  camera.position.set(0, 2, 6);
  camera.lookAt(look);
  const free = {
    on: false,
    fov: 50,
    p: new THREE.Vector3(9, 4, 8),
    l: new THREE.Vector3(1, 2, 0),
  };

  let sceneShots = [{ id: "s0", t: 0, name: "Intro" }];
  setFilmSource({
    DURATION: 6,
    get SHOTS() {
      return sceneShots;
    },
    get SHOTS_OUT() {
      return sceneShots;
    },
    applyEdit() {
      const next = (EDIT as { shots?: typeof sceneShots }).shots;
      if (Array.isArray(next)) sceneShots = next;
    },
  });

  await flushDocs();
  shotsData = [{ id: "s0", t: 0, name: "Intro" }];
  camData = [
    { id: "k0", t: 0, p: [0, 2, 6], l: [0, 1, 0], fov: 50 },
    { id: "k1", t: 5, p: [5, 2, 6], l: [0, 1, 0], fov: 50 },
  ];
  await loadShots();
  await loadCam();
  set({
    final: false,
    filmView: "m",
    free: false,
    loading: "",
    ready: true,
    camKey: null,
    camPicks: [],
    cameraTrackLocked: false,
    timing: false,
    status: "",
    preview: {
      ...get().preview,
      motionBlur: false,
      clean: false,
      reduced: false,
    },
  });

  return { host, renderer, scene, camera, look, free };
};

Object.assign(window, {
  async testClipExportBlocksCameraSampling() {
    const { host, renderer, scene, camera, look, free } = await setupScene();
    let syncCalls = 0;
    let asyncCalls = 0;
    const renderFrame = async (t: number) => {
      asyncCalls++;
      camera.position.set(t * 2, 3, 7);
      look.set(t, 1, 0);
      camera.fov = 42;
      renderer.render(scene, camera);
    };
    const draw = Object.assign(
      (t: number) => {
        syncCalls++;
        camera.position.set(t * 2, 3, 7);
        look.set(t, 1, 0);
        camera.fov = 42;
        renderer.render(scene, camera);
      },
      {
        renderFrame,
        dispose: () => {},
        tools: { scene, camera, renderer, free, look },
      },
    ) as unknown as Draw;
    S.render = draw;
    S.tools = draw.tools;

    try {
      S.clipExporting = true;
      S.dirty = false;
      S.t = 1.5;
      const keysBefore = camKeys.length;
      const shotsBefore = (shotsDoc.data ?? []).length;

      set({ status: "" });
      await addKeyHere();
      const addKeyStatus = get().status;

      set({ status: "" });
      await applyPinnedFraming({ p: [7, 3, 5], l: [1, 1, 0], fov: 38 });
      const applyPinStatus = get().status;

      free.on = true;
      set({ free: true, status: "" });
      await saveView();
      const saveViewStatus = get().status;
      free.on = false;
      set({ free: false });

      set({ status: "" });
      await splitShot();
      const splitStatus = get().status;

      return {
        syncCalls,
        asyncCalls,
        dirtyAfter: S.dirty,
        keysUnchanged: camKeys.length === keysBefore,
        shotsUnchanged: (shotsDoc.data ?? []).length === shotsBefore,
        addKeyStatus,
        applyPinStatus,
        saveViewStatus,
        splitStatus,
      };
    } finally {
      S.clipExporting = false;
      S.render = null;
      S.tools = null;
      renderer.dispose();
      renderer.forceContextLoss();
      host.remove();
    }
  },

  async testDrawnViewSerializesBehindQueueFrameAndHandlesRaces() {
    const { host, renderer, scene, camera, look, free } = await setupScene();
    let activeRenders = 0;
    let maxConcurrent = 0;
    let syncCalls = 0;
    const renderLog: number[] = [];
    let activeGate: ReturnType<typeof deferred> | null = null;
    let activeEntered: ReturnType<typeof deferred> | null = null;

    const poseForTime = (t: number) => {
      camera.position.set(Number((10 + t * 2).toFixed(3)), 3.5, 8);
      look.set(Number(t.toFixed(3)), 1.25, -1);
      camera.fov = Number((35 + t * 4).toFixed(1));
    };

    const renderFrame = async (t: number) => {
      activeRenders++;
      if (activeRenders > maxConcurrent) maxConcurrent = activeRenders;
      renderLog.push(t);
      if (t === 0 && activeGate && activeEntered) {
        activeEntered.resolve();
        await activeGate.promise;
      }
      await Promise.resolve();
      poseForTime(t);
      renderer.render(scene, camera);
      activeRenders--;
    };
    const draw = Object.assign(
      (t: number) => {
        syncCalls++;
        activeRenders++;
        if (activeRenders > maxConcurrent) maxConcurrent = activeRenders;
        renderLog.push(t);
        poseForTime(t);
        renderer.render(scene, camera);
        activeRenders--;
      },
      {
        renderFrame,
        dispose: () => {},
        tools: { scene, camera, renderer, free, look },
      },
    ) as unknown as Draw;
    S.render = draw;
    S.tools = draw.tools;

    try {
      activeEntered = deferred();
      activeGate = deferred();
      const inFlight = render(0);
      await activeEntered.promise;

      S.t = 1.5;
      const rendersBeforeAdd = renderLog.length;
      const add1 = addKeyHere();
      const add2 = addKeyHere();
      const rendersWhileAddBlocked = renderLog.length - rendersBeforeAdd;

      activeGate.resolve();
      await inFlight;
      await Promise.all([add1, add2]);

      const addedMatches = camKeys.filter((k) => Math.abs(k.t - 1.5) < 1e-6);
      const addedKey = addedMatches[0];

      activeEntered = deferred();
      activeGate = deferred();
      const inFlightPin = render(0);
      await activeEntered.promise;

      S.t = 2.5;
      const rendersBeforePin = renderLog.length;
      const pinPromise = applyPinnedFraming({ p: [1, 2, 3], l: [0, 1, 0], fov: 44 });
      const rendersWhilePinBlocked = renderLog.length - rendersBeforePin;

      activeGate.resolve();
      await inFlightPin;
      await pinPromise;
      const pinnedKey = camKeys.find((k) => Math.abs(k.t - 2.5) < 1e-6);

      activeEntered = deferred();
      activeGate = deferred();
      const inFlightSplit = render(0);
      await activeEntered.promise;

      S.t = 3.5;
      const rendersBeforeSplit = renderLog.length;
      const split1 = splitShot();
      const split2 = splitShot();
      const rendersWhileSplitBlocked = renderLog.length - rendersBeforeSplit;

      activeGate.resolve();
      await inFlightSplit;
      await Promise.all([split1, split2]);
      const splitShots = (shotsDoc.data ?? []).map((s) => s.t);
      const cutKey = camKeys.find((k) => k.cut && Math.abs(k.t - 3.5) < 1e-6);

      activeEntered = deferred();
      activeGate = deferred();
      const inFlightMoved = render(0);
      await activeEntered.promise;

      S.t = 4.2;
      const staleAdd = addKeyHere();
      S.t = 4.6;
      activeGate.resolve();
      await inFlightMoved;
      await staleAdd;
      const staleInserted = camKeys.some((k) => Math.abs(k.t - 4.2) < 1e-6);

      activeEntered = deferred();
      activeGate = deferred();
      const inFlightCancel = render(0);
      await activeEntered.promise;

      S.t = 4.6;
      set({ status: "" });
      const queuedAdd = addKeyHere();
      S.clipExporting = true;
      activeGate.resolve();
      await inFlightCancel;
      await queuedAdd;
      const cancelStatus = get().status;
      const cancelledInserted = camKeys.some((k) => Math.abs(k.t - 4.6) < 1e-6);
      S.clipExporting = false;

      return {
        syncCalls,
        maxConcurrent,
        rendersWhileAddBlocked,
        rendersWhilePinBlocked,
        rendersWhileSplitBlocked,
        addedCountAt15: addedMatches.length,
        addedKey: addedKey
          ? { t: addedKey.t, p: addedKey.p, l: addedKey.l, fov: addedKey.fov }
          : null,
        pinnedKey: pinnedKey
          ? { t: pinnedKey.t, p: pinnedKey.p, l: pinnedKey.l, fov: pinnedKey.fov }
          : null,
        splitShots,
        cutKey: cutKey ? { t: cutKey.t, p: cutKey.p, l: cutKey.l, fov: cutKey.fov } : null,
        staleInserted,
        cancelStatus,
        cancelledInserted,
      };
    } finally {
      S.clipExporting = false;
      S.render = null;
      S.tools = null;
      renderer.dispose();
      renderer.forceContextLoss();
      host.remove();
    }
  },
});
