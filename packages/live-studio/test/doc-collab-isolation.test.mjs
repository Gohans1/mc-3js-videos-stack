import assert from "node:assert/strict";
import { mock, test } from "bun:test";

const memStorage = () => {
  const map = new Map();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    key: (i) => [...map.keys()][i] ?? null,
    removeItem: (k) => void map.delete(k),
    setItem: (k, v) => {
      map.set(k, String(v));
    },
  };
};

const sessionStore = memStorage();
const localStore = memStorage();
globalThis.sessionStorage = sessionStore;
globalThis.localStorage = localStore;
globalThis.window = globalThis;
globalThis.location ??= { hostname: "127.0.0.1", origin: "" };
globalThis.innerWidth ??= 1920;
globalThis.innerHeight ??= 1080;
globalThis.matchMedia ??= () => ({
  matches: false,
  media: "",
  onchange: null,
  addListener: () => {},
  removeListener: () => {},
  addEventListener: () => {},
  removeEventListener: () => {},
  dispatchEvent: () => false,
});
const eventSourceUrls = [];
globalThis.EventSource = class {
  static CLOSED = 2;
  readyState = 0;
  constructor(url) {
    eventSourceUrls.push(url);
  }
  addEventListener() {}
  removeEventListener() {}
  close() {}
};
globalThis.AudioWorkletNode ??= class {};
globalThis.Audio ??= class {
  currentTime = 0;
  paused = true;
  addEventListener() {}
  removeEventListener() {}
  pause() {}
  async play() {}
};

const eventListeners = new Map();
globalThis.addEventListener = (type, fn) => {
  const list = eventListeners.get(type) ?? [];
  list.push(fn);
  eventListeners.set(type, list);
};
globalThis.removeEventListener = (type, fn) => {
  const list = eventListeners.get(type);
  if (!list) return;
  const idx = list.indexOf(fn);
  if (idx >= 0) list.splice(idx, 1);
};
if (!globalThis.document) {
  globalThis.document = {
    hidden: false,
    addEventListener: () => {},
    removeEventListener: () => {},
    querySelector: () => null,
    createElement: () => ({
      style: {},
      setAttribute() {},
      addEventListener() {},
      removeEventListener() {},
      getContext: () => ({
        measureText: () => ({ width: 0 }),
        save() {},
        restore() {},
        scale() {},
        translate() {},
        rotate() {},
        beginPath() {},
        rect() {},
        isPointInPath: () => false,
        isPointInStroke: () => false,
      }),
    }),
  };
}
if (!globalThis.requestAnimationFrame) {
  globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(0), 0);
  globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
}

const files = new Map();
const fetchCalls = [];
const beaconCalls = [];
let versionSeq = 0;

globalThis.fake = {
  get: async (url) => {
    const name = url.replace("/api/", "").split("?")[0];
    const entry = files.get(name);
    if (!entry) return new Response(null, { status: 404 });
    return Response.json(entry);
  },
  post: async (url, body) => {
    const name = url.replace("/api/", "");
    if (name === "together") {
      const versions = {};
      const outFiles = {};
      for (const f of body.files) {
        const cur = files.get(f.name);
        if (!cur || cur.version !== f.base) return new Response("{}", { status: 409 });
        versions[f.name] = `v${++versionSeq}`;
        outFiles[f.name] = f.data;
        files.set(f.name, { version: versions[f.name], data: f.data });
      }
      return Response.json({ versions, files: outFiles, retained: [] });
    }
    const cur = files.get(name);
    if (!cur || body.base !== cur.version) return new Response("{}", { status: 409 });
    const nextVer = `v${++versionSeq}`;
    files.set(name, { version: nextVer, data: body.data });
    return Response.json({ version: nextVer, data: body.data });
  },
};

const getFileCalls = [];
const realNet = await import("../app/core/net.ts");
const netStub = {
  ...realNet,
  getFile: (u, retry) => {
    getFileCalls.push({ url: u, retry });
    return globalThis.fake.get(u, retry);
  },
  postJson: (u, b) => globalThis.fake.post(u, b),
  prefetchFile: () => {},
  clearPrefetch: () => {},
  wait: (ms) => new Promise((r) => setTimeout(r, ms)),
};
mock.module("../app/core/net.ts", () => netStub);
mock.module("../app/core/net", () => netStub);

const realStore = await import("../app/core/store.ts");
const storeStub = {
  ...realStore,
  say: () => {},
  showError: () => {},
  invalidatePictures: () => {},
};
mock.module("../app/core/store.ts", () => storeStub);
mock.module("../app/core/store", () => storeStub);

const editProxy = { voice: { warp: [] }, shots: [], cam: [], lights: {}, text: {}, adjustments: {} };
mock.module("film/edit", () => ({
  EDIT: editProxy,
  fromSource: (t) => t,
  toSource: (t) => t,
}));
mock.module("loudness-worklet/worklet?url", () => ({ default: "" }));
mock.module("../app/sound/brickwall.worklet.ts?worker&url", () => ({ default: "" }));

const sceneStub = {
  SHOTS: [{ t: 0 }, { t: 5 }],
  SHOTS_OUT: [{ t: 0 }, { t: 5 }],
  DURATION: 10,
  applyEdit: () => {},
  buildScene: async () => null,
};
mock.module("film/scene", () => sceneStub);

let refreshTimesImpl = () => {
  sceneStub.applyEdit();
};
const timelineStub = {
  refreshTimes: () => {
    refreshTimesImpl();
  },
  refreshVoiceTimes: () => {},
  scheduleTimelineDraw: () => {},
  marks: {},
};
mock.module("../app/timeline/timeline.ts", () => timelineStub);
mock.module("../app/timeline/timeline", () => timelineStub);

let seekCalls = [];
let setPlayingCalls = [];
const { S } = await import("../app/core/state.ts");
const transportStub = {
  MIX_URL: "/api/mix.wav",
  onSeek: () => () => {},
  resolvePlaybackStallClamp: () => ({}),
  seekLimit: () => 0,
  playbackEnd: () => 0,
  seek: (x) => {
    seekCalls.push(x);
    S.t = x;
  },
  seekExact: (x) => {
    seekCalls.push(x);
    S.t = x;
  },
  skipCompareVideo: () => {},
  stopAudioPreview: () => {},
  setPlaying: (p) => {
    setPlayingCalls.push(p);
    S.playing = p;
  },
  pauseForAudition: () => {},
  shuttleOn: () => {},
  reloadNow: () => {},
  togglePlay: () => {},
  stopPlayback: () => {},
  step: () => {},
  jumpShot: () => {},
  setRate: () => {},
  loadWholeMix: async () => {},
  loadMix: () => {},
  setVolume: () => {},
  toggleMute: () => {},
  restoreVolume: () => {},
  nudgeVolume: () => {},
  tick: () => {},
};
mock.module("../app/playback/transport.ts", () => transportStub);
mock.module("../app/playback/transport", () => transportStub);

const {
  confirmDocs,
  createDoc,
  exportPendingDrafts,
  getCollabClientId,
  getPendingSnapshot,
  keepMineDocs,
  redo,
  revertDocs,
  setAutoSave,
  setRecoveryScope,
  undo,
} = await import("../app/core/doc.ts");
const { createTimedDoc } = await import("../app/core/timed-doc.ts");
const { setFilmSource, applyEdit } = await import("../app/core/filmMeta.ts");
refreshTimesImpl = () => {
  applyEdit();
};
const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { TooltipProvider } = await import("../app/components/ui/tooltip.tsx");
const { PendingChangesBar } = await import("../app/shell/PendingChangesBar.tsx");

const { loadTiming, setShotSpeed } = await import("../app/timeline/timing.ts");
const { loadShots } = await import("../app/camera/shots.ts");
const { setTiming } = await import("../src/timing-state.mjs");

const agentWrite = (name, data) => {
  const version = `v${++versionSeq}`;
  files.set(name, { version, data: structuredClone(data) });
  return version;
};

const settle = () => new Promise((r) => setTimeout(r, 0));

test("cross-timeline isolation keeps human sound draft and human-only Ctrl+Z intact when AI edits cam/shots/text/lights/adjust/keys", async () => {
  await revertDocs();
  sessionStore.clear();
  setAutoSave(false);
  try {
    agentWrite("sound", { beds: [{ id: "b1", name: "bgm", from: 0, to: 5, gain: -12 }], sfx: [], tracks: [] });
    agentWrite("cam", [{ id: "c0", t: 0, p: [0, 1, 5], l: [0, 1, 0], fov: 50 }]);
    agentWrite("shots", [{ id: "s0", t: 0, name: "Wide" }]);
    agentWrite("text", { items: [{ from: 0, to: 2, text: "Hi" }] });
    agentWrite("lights", { keys: [{ id: "l0", t: 0 }] });
    agentWrite("adjustment", { items: [] });
    agentWrite("keys/0", { steve: { keys: [{ t: 0, pose: "idle" }] } });

    const sound = createTimedDoc("sound", { label: "audio", changed: () => {} });
    const cam = createTimedDoc("cam", { label: "camera", changed: () => {} });
    const shots = createDoc("shots", { label: "shots", changed: () => {} });
    const text = createTimedDoc("text", { label: "text", changed: () => {} });
    const lights = createTimedDoc("lights", { label: "lighting", changed: () => {} });
    const adj = createTimedDoc("adjustment", { label: "adjustment", changed: () => {} });
    const keys0 = createTimedDoc("keys/0", { label: "keys.json", changed: () => {} });

    await Promise.all([
      sound.load(),
      cam.load(),
      shots.load(),
      text.load(),
      lights.load(),
      adj.load(),
      keys0.load(),
    ]);

    sound.edit((d) => {
      d.beds[0].gain = -6;
    });
    sound.edit((d) => {
      d.beds[0].gain = -3;
    });

    agentWrite("cam", [
      { id: "c0", t: 0, p: [0, 1, 5], l: [0, 1, 0], fov: 50 },
      { id: "c1", t: 2, p: [1, 2, 4], l: [0, 1, 0], fov: 40 },
    ]);
    agentWrite("shots", [
      { id: "s0", t: 0, name: "Wide" },
      { id: "s1", t: 2, name: "Close" },
    ]);
    agentWrite("text", { items: [{ from: 0, to: 3, text: "AI Updated" }] });
    agentWrite("lights", { keys: [{ id: "l0", t: 0 }, { id: "l1", t: 2 }] });
    agentWrite("adjustment", { items: [{ id: "a1", name: "Warm", from: 0, to: 4, track: 0, grade: {} }] });
    agentWrite("keys/0", { steve: { keys: [{ t: 0, pose: "idle" }, { t: 1, pose: "wave" }] } });

    await Promise.all([
      cam.load(),
      shots.load(),
      text.load(),
      lights.load(),
      adj.load(),
      keys0.load(),
      sound.load(),
    ]);

    assert.equal(sound.data.beds[0].gain, -3);
    assert.equal(cam.data.length, 2);
    assert.equal(shots.data.length, 2);
    assert.equal(text.data.items[0].text, "AI Updated");
    assert.equal(lights.data.keys.length, 2);
    assert.equal(adj.data.items.length, 1);
    assert.equal(keys0.data.steve.keys.length, 2);

    assert.equal(undo(), true);
    assert.equal(sound.data.beds[0].gain, -6);
    assert.equal(undo(), true);
    assert.equal(sound.data.beds[0].gain, -12);
    assert.equal(undo(), false, "AI updates must never push onto human Ctrl+Z undo stack");
    assert.equal(redo(), true);
    assert.equal(sound.data.beds[0].gain, -6);
    assert.equal(redo(), true);
    assert.equal(sound.data.beds[0].gain, -3);
  } finally {
    await revertDocs();
    setAutoSave(true);
    sessionStore.clear();
  }
});

test("timing.ts never pauses playback or seeks playhead on external AI reload, only clamps if past new duration", async () => {
  await revertDocs();
  sessionStore.clear();
  let duration = 10;
  setFilmSource({
    get DURATION() {
      return duration;
    },
    SHOTS: [{ t: 0 }, { t: 5 }],
    SHOTS_OUT: [{ t: 0 }, { t: 5 }],
    applyEdit() {
      setTiming(files.get("timing")?.data ?? {}, duration);
    },
  });
  S.el = { canvas: {} };
  S.playing = true;
  S.t = 4.2;
  seekCalls = [];
  setPlayingCalls = [];

  agentWrite("timing", {});
  await loadTiming();
  assert.equal(S.playing, true, "initial timing load must not pause playback");
  assert.equal(seekCalls.length, 0, "initial timing load must not steal playhead");
  assert.equal(S.t, 4.2);

  agentWrite("timing", { speeds: [{ from: 0, to: 5, rate: 2 }] });
  await loadTiming();
  assert.equal(S.playing, true, "AI timing update must NOT pause playback");
  assert.equal(setPlayingCalls.length, 0);
  assert.equal(seekCalls.length, 0, "AI timing update must NOT call seek(remapOutputTime)");
  assert.equal(S.t, 4.2);

  duration = 3;
  agentWrite("timing", { speeds: [{ from: 0, to: 6, rate: 2 }] });
  await loadTiming();
  assert.equal(S.playing, true, "duration clamp must not pause playback");
  assert.ok(Math.abs(S.t - 2.99) < 1e-6, "S.t should clamp safely to new duration - 0.01");

  duration = 10;
  S.t = 6;
  seekCalls = [];
  setPlayingCalls = [];
  realStore.set({ cameraTrackLocked: false });
  setShotSpeed(0, { rate: 2 });
  assert.deepEqual(setPlayingCalls, [false], "user-initiated timing edit still pauses playback");
  assert.equal(seekCalls.length, 1, "user-initiated timing edit still remaps playhead");
  await revertDocs();
  S.el = null;
  S.playing = false;
  S.t = 0;
  sessionStore.clear();
});

test("shots.ts never hijacks human active side panel tab when AI updates shots.json", async () => {
  await revertDocs();
  sessionStore.clear();
  let shotsList = [{ id: "s0", t: 0, name: "Shot 0" }, { id: "s1", t: 4, name: "Shot 1" }];
  setFilmSource({
    DURATION: 10,
    get SHOTS() {
      return shotsList;
    },
    get SHOTS_OUT() {
      return shotsList;
    },
    applyEdit() {},
  });
  agentWrite("shots", shotsList);
  realStore.set({ side: "transition", shotPick: 1, shotPicks: [1] });
  await loadShots();
  assert.equal(realStore.get().side, "transition");

  shotsList = [
    { id: "s0", t: 0, name: "Shot 0" },
    { id: "s1", t: 4, name: "Shot 1" },
    { id: "s2", t: 7, name: "Shot 2" },
  ];
  agentWrite("shots", shotsList);
  await loadShots();
  assert.equal(realStore.get().side, "transition", "adding shot externally must preserve side tab");
  assert.equal(realStore.get().shotPick, 1);

  shotsList = [{ id: "s0", t: 0, name: "Shot 0" }];
  agentWrite("shots", shotsList);
  await loadShots();
  assert.equal(realStore.get().side, "transition", "removing shot externally must not steal side tab");
  assert.equal(realStore.get().shotPick, null, "out-of-range shotPick is still safely pruned");

  realStore.set({ side: "sound" });
  shotsList = [
    { id: "s0", t: 0, name: "Shot 0" },
    { id: "s1", t: 3, name: "Shot 1" },
  ];
  agentWrite("shots", shotsList);
  await loadShots();
  assert.equal(realStore.get().side, "sound");
});

test("sessionStorage crash recovery works across all timelines and cleans up on confirm or revert", async () => {
  await revertDocs();
  sessionStore.clear();
  setAutoSave(false);
  try {
    const timelineNames = [
      "cam",
      "shots",
      "adjustment",
      "lights",
      "text",
      "keys/0",
      "timing",
      "sound",
    ];
    const savedDrafts = new Map();
    for (const name of timelineNames) {
      agentWrite(name, { val: 1 });
      const d = createDoc(name, { label: name, changed: () => {} });
      await d.load();
      d.edit((obj) => {
        obj.val = 42;
      });
      const raw = sessionStore.getItem(`studio.draft:${name}`);
      assert.ok(raw, `expected sessionStorage draft for ${name}`);
      savedDrafts.set(`studio.draft:${name}`, raw);
    }

    await revertDocs();
    for (const [k, v] of savedDrafts) sessionStore.setItem(k, v);

    for (const name of timelineNames) {
      assert.equal(files.get(name).data.val, 1, `disk untouched for ${name} before confirm`);
      const reloaded = createDoc(name, { label: name, changed: () => {} });
      await reloaded.load();
      assert.equal(reloaded.data.val, 42, `restored draft for ${name} after reload`);
    }

    assert.equal(
      getPendingSnapshot().filter((p) => timelineNames.includes(p.name)).length,
      timelineNames.length,
    );

    const soundDraftRaw = sessionStore.getItem("studio.draft:sound");
    await revertDocs();
    sessionStore.setItem("studio.draft:sound", soundDraftRaw);

    const diskUpdatedVersion = agentWrite("sound", { val: 99 });
    const soundAfterAi = createDoc("sound", { label: "sound", changed: () => {} });
    await soundAfterAi.load();
    assert.equal(soundAfterAi.data.val, 42, "recovered draft wins over disk until resolved");
    const soundPending = getPendingSnapshot().find((p) => p.name === "sound");
    assert.equal(soundPending?.externalUpdate, true);
    assert.equal(soundPending?.externalVersion, diskUpdatedVersion);

    await revertDocs();
    for (const name of timelineNames) {
      assert.equal(
        sessionStore.getItem(`studio.draft:${name}`),
        null,
        `revertDocs cleared recovery for ${name}`,
      );
    }
    assert.equal(soundAfterAi.data.val, 99, "revertDocs reloads latest disk data");
  } finally {
    await revertDocs();
    setAutoSave(true);
    sessionStore.clear();
  }
});

test("same-timeline overlap sets externalUpdate, and 409 conflict supports Copy Draft, Take Disk, and Keep Mine", async () => {
  await revertDocs();
  sessionStore.clear();
  setAutoSave(false);
  try {
    agentWrite("overlap-sound", { gain: -10, pan: 0 });
    const externalSeen = [];
    const doc = createDoc("overlap-sound", {
      label: "audio",
      changed: () => {},
      onExternalUpdate: (got) => externalSeen.push(got.version),
    });
    await doc.load();

    doc.edit((d) => {
      d.gain = -4;
    });
    const aiVersion = agentWrite("overlap-sound", { gain: -10, pan: 0.25 });
    await doc.load();

    assert.equal(doc.data.gain, -4, "human draft must not be overwritten on overlap");
    assert.deepEqual(externalSeen, [aiVersion]);
    assert.deepEqual(getPendingSnapshot(), [
      { name: "overlap-sound", label: "audio", externalUpdate: true, externalVersion: aiVersion },
    ]);

    const ok = await confirmDocs();
    assert.equal(ok, false, "fake server returns 409 when base != latest version");
    assert.deepEqual(getPendingSnapshot(), [
      {
        name: "overlap-sound",
        label: "audio",
        externalUpdate: true,
        externalVersion: aiVersion,
        conflict: true,
      },
    ]);

    const copied = JSON.parse(exportPendingDrafts());
    assert.deepEqual(copied["overlap-sound"], { gain: -4, pan: 0 });

    const kept = await keepMineDocs();
    assert.equal(kept, true, "keepMineDocs should resolve 409 and write human draft");
    assert.deepEqual(files.get("overlap-sound").data, { gain: -4, pan: 0 });
    assert.deepEqual(getPendingSnapshot(), []);

    doc.edit((d) => {
      d.gain = -1;
    });
    agentWrite("overlap-sound", { gain: -15, pan: -0.5 });
    await confirmDocs();
    assert.equal(getPendingSnapshot()[0]?.conflict, true);
    await revertDocs();
    assert.deepEqual(doc.data, { gain: -15, pan: -0.5 });
    assert.deepEqual(getPendingSnapshot(), []);
  } finally {
    await revertDocs();
    setAutoSave(true);
    sessionStore.clear();
  }
});

test("active draft doc names broadcast to POST /api/collaboration/drafts and clear on pagehide/confirm", async () => {
  await revertDocs();
  sessionStore.clear();
  const prevLocation = globalThis.location;
  const prevFetch = globalThis.fetch;
  const prevNavigator = globalThis.navigator;
  globalThis.location = { origin: "http://127.0.0.1:4173" };
  fetchCalls.length = 0;
  beaconCalls.length = 0;
  globalThis.fetch = async (url, init) => {
    fetchCalls.push({ url, method: init?.method ?? "GET", body: init?.body });
    return new Response("{}", { status: 200 });
  };
  globalThis.navigator = {
    sendBeacon: (url, body) => {
      beaconCalls.push({ url, body });
      return true;
    },
  };
  setAutoSave(false);
  try {
    agentWrite("broadcast-cam", { fov: 50 });
    const doc = createDoc("broadcast-cam", { label: "camera", changed: () => {} });
    await doc.load();

    doc.edit((d) => {
      d.fov = 35;
    });
    await new Promise((r) => setTimeout(r, 120));

    const postCall = fetchCalls.find((c) => c.url === "/api/collaboration/drafts" && c.method === "POST");
    assert.ok(postCall, "expected POST /api/collaboration/drafts");
    const payload = JSON.parse(postCall.body);
    assert.ok(typeof payload.clientId === "string" && payload.clientId.length > 0);
    assert.deepEqual(payload.docs, ["broadcast-cam"]);

    for (const fn of eventListeners.get("pagehide") ?? []) fn({});
    await settle();
    assert.ok(beaconCalls.some((b) => b.url === "/api/collaboration/drafts"));
    assert.ok(
      fetchCalls.some(
        (c) => c.url.startsWith("/api/collaboration/drafts/") && c.method === "DELETE",
      ),
    );
  } finally {
    await revertDocs();
    setAutoSave(true);
    globalThis.location = prevLocation;
    globalThis.fetch = prevFetch;
    globalThis.navigator = prevNavigator;
    sessionStore.clear();
  }
});

test("PendingChangesBar renders externalUpdate badge and 409 conflict recovery actions", async () => {
  await revertDocs();
  sessionStore.clear();
  setAutoSave(false);
  try {
    agentWrite("bar-sound", { gain: -10 });
    const doc = createDoc("bar-sound", { label: "audio", changed: () => {} });
    await doc.load();
    doc.edit((d) => {
      d.gain = -4;
    });
    agentWrite("bar-sound", { gain: -12 });
    await doc.load();

    const overlapHtml = renderToStaticMarkup(
      createElement(TooltipProvider, null, createElement(PendingChangesBar)),
    );
    assert.ok(overlapHtml.includes("audio draft"));
    assert.ok(overlapHtml.includes("Updated on disk · merges on Confirm"));
    assert.ok(overlapHtml.includes("Revert"));
    assert.ok(overlapHtml.includes("Confirm"));

    await confirmDocs();
    const conflictHtml = renderToStaticMarkup(
      createElement(TooltipProvider, null, createElement(PendingChangesBar)),
    );
    assert.ok(conflictHtml.includes("Conflict on audio"));
    assert.ok(conflictHtml.includes("Copy Draft"));
    assert.ok(conflictHtml.includes("Take Disk"));
    assert.ok(conflictHtml.includes("Keep Mine"));
  } finally {
    await revertDocs();
    setAutoSave(true);
    sessionStore.clear();
  }
});

test("events.ts opens EventSource with the exact clientId broadcast to /api/collaboration/drafts", async () => {
  eventSourceUrls.length = 0;
  await import(`../app/core/events.ts?probe=${Date.now()}`);
  const clientId = getCollabClientId();
  assert.ok(clientId.length > 0);
  assert.ok(
    eventSourceUrls.some((u) => u === `/api/events?clientId=${encodeURIComponent(clientId)}`),
    `expected EventSource URL with clientId=${clientId}, got ${JSON.stringify(eventSourceUrls)}`,
  );
});

test("undoing or editing back to pre-AI value while externalUpdate=true reloads disk to AI version", async () => {
  await revertDocs();
  sessionStore.clear();
  setAutoSave(false);
  try {
    agentWrite("undo-reload-sound", { gain: -10, pan: 0 });
    const doc = createDoc("undo-reload-sound", { label: "audio", changed: () => {} });
    await doc.load();

    doc.edit((d) => {
      d.gain = -4;
    });
    const v2 = agentWrite("undo-reload-sound", { gain: -10, pan: 0.5 });
    await doc.load();
    assert.equal(getPendingSnapshot()[0]?.externalUpdate, true);
    assert.equal(getPendingSnapshot()[0]?.externalVersion, v2);

    assert.equal(undo(), true);
    await settle();
    assert.deepEqual(doc.data, { gain: -10, pan: 0.5 });
    assert.deepEqual(getPendingSnapshot(), []);

    doc.edit((d) => {
      d.gain = -2;
    });
    agentWrite("undo-reload-sound", { gain: -10, pan: -0.25 });
    await doc.load();
    assert.equal(getPendingSnapshot()[0]?.externalUpdate, true);

    doc.edit((d) => {
      d.gain = -10;
    });
    await settle();
    assert.deepEqual(doc.data, { gain: -10, pan: -0.25 });
    assert.deepEqual(getPendingSnapshot(), []);
  } finally {
    await revertDocs();
    setAutoSave(true);
    sessionStore.clear();
  }
});

test("keepMineDocs uses interactive retry mode and resolves false promptly on 500 or network failure", async () => {
  await revertDocs();
  sessionStore.clear();
  setAutoSave(false);
  const prevGet = globalThis.fake.get;
  try {
    agentWrite("keep-mine-outage", { gain: -10 });
    const doc = createDoc("keep-mine-outage", { label: "audio", changed: () => {} });
    await doc.load();
    doc.edit((d) => {
      d.gain = -3;
    });
    agentWrite("keep-mine-outage", { gain: -14 });
    await confirmDocs();
    assert.equal(getPendingSnapshot()[0]?.conflict, true);

    getFileCalls.length = 0;
    globalThis.fake.get = async () => new Response(null, { status: 500 });
    const res500 = await keepMineDocs();
    assert.equal(res500, false);
    assert.equal(getFileCalls.at(-1)?.retry, "interactive");
    assert.equal(getPendingSnapshot()[0]?.conflict, true);

    getFileCalls.length = 0;
    globalThis.fake.get = async () => {
      throw new Error("network down");
    };
    const resErr = await keepMineDocs();
    assert.equal(resErr, false);
    assert.equal(getFileCalls.at(-1)?.retry, "interactive");
    assert.equal(getPendingSnapshot()[0]?.conflict, true);
  } finally {
    globalThis.fake.get = prevGet;
    await revertDocs();
    setAutoSave(true);
    sessionStore.clear();
  }
});

test("200 merged Confirm clears externalUpdate badge and preserves both human and AI fields", async () => {
  await revertDocs();
  sessionStore.clear();
  setAutoSave(false);
  const prevPost = globalThis.fake.post;
  try {
    agentWrite("merged-confirm-sound", { gain: -10, pan: 0 });
    const doc = createDoc("merged-confirm-sound", { label: "audio", changed: () => {} });
    await doc.load();
    doc.edit((d) => {
      d.gain = -5;
    });
    const aiVer = agentWrite("merged-confirm-sound", { gain: -10, pan: 0.4 });
    await doc.load();
    assert.equal(getPendingSnapshot()[0]?.externalUpdate, true);
    assert.equal(getPendingSnapshot()[0]?.externalVersion, aiVer);

    globalThis.fake.post = async (_url, body) => {
      const merged = { gain: body.data.gain, pan: 0.4 };
      const ver = `v${++versionSeq}`;
      files.set("merged-confirm-sound", { version: ver, data: merged });
      return Response.json({ version: ver, data: merged, retained: [] });
    };

    const ok = await confirmDocs();
    assert.equal(ok, true);
    assert.deepEqual(doc.data, { gain: -5, pan: 0.4 });
    assert.deepEqual(files.get("merged-confirm-sound").data, { gain: -5, pan: 0.4 });
    assert.deepEqual(getPendingSnapshot(), []);
  } finally {
    globalThis.fake.post = prevPost;
    await revertDocs();
    setAutoSave(true);
    sessionStore.clear();
  }
});

test("sessionStorage recovery is scoped by project/film so Film A drafts never restore onto Film B", async () => {
  await revertDocs();
  sessionStore.clear();
  setAutoSave(false);
  try {
    setRecoveryScope("film-a");
    agentWrite("scoped-sound", { gain: -12 });
    const docA = createDoc("scoped-sound", { label: "audio", changed: () => {} });
    await docA.load();
    docA.edit((d) => {
      d.gain = -2;
    });
    const savedA = sessionStore.getItem("studio.draft:scoped-sound:film-a");
    assert.ok(savedA);

    await revertDocs();
    sessionStore.setItem("studio.draft:scoped-sound:film-a", savedA);

    setRecoveryScope("film-b");
    agentWrite("scoped-sound", { gain: -18 });
    const docB = createDoc("scoped-sound", { label: "audio", changed: () => {} });
    await docB.load();
    assert.equal(docB.data.gain, -18, "Film B must not restore Film A draft");
    assert.deepEqual(getPendingSnapshot(), []);

    setRecoveryScope("film-a");
    const docA2 = createDoc("scoped-sound", { label: "audio", changed: () => {} });
    await docA2.load();
    assert.equal(docA2.data.gain, -2, "Film A still recovers its own draft");
  } finally {
    setRecoveryScope("");
    await revertDocs();
    setAutoSave(true);
    sessionStore.clear();
  }
});
