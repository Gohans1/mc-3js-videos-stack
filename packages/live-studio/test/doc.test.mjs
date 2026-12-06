import assert from "node:assert/strict";
import { test } from "node:test";

if (typeof Bun !== "undefined") {
  const { mock } = await import("bun:test");
  const stub = () => ({
    getFile: (u) => globalThis.fake.get(u),
    postJson: (u, b) => globalThis.fake.post(u, b),
    say: () => {},
    showError: () => {},
  });
  mock.module("../app/core/net.ts", stub);
  mock.module("../app/core/store.ts", stub);
} else {
  const { registerHooks } = await import("node:module");
  registerHooks({
    resolve(spec, ctx, next) {
      if (ctx.parentURL?.endsWith("/app/core/timed-doc.ts") && spec === "./doc")
        return next("./doc.ts", ctx);
      if (ctx.parentURL?.endsWith("/app/core/doc.ts") && (spec === "./net" || spec === "./store")) {
        const stub =
          "export const getFile = (u) => globalThis.fake.get(u), postJson = (u, b) => globalThis.fake.post(u, b), say = () => {}, showError = () => {};";
        return { url: `data:text/javascript,${encodeURIComponent(stub)}`, shortCircuit: true };
      }
      return next(spec, ctx);
    },
  });
}
globalThis.window = globalThis;
const {
  confirmDocs,
  createDoc,
  createDraftCopy,
  flushDocs,
  getPendingSnapshot,
  hasUnpersistedDocs,
  onDocMutated,
  redo,
  restoreDraftCopy,
  revertDocs,
  setAutoSave,
  together,
  undo,
} = await import("../app/core/doc.ts");
const { createTimedDoc } = await import("../app/core/timed-doc.ts");
const { setTiming } = await import("../src/timing-state.mjs");
const { TextTimeline } = await import("../src/contract.ts");

const files = new Map(),
  posts = [],
  tries = new Map(),
  refused = new Set();
let n = 0;
globalThis.fake = {
  get: async (url) => Response.json(files.get(url.replace("/api/", "").split("?")[0])),
  post: async (url, body) => {
    const name = url.replace("/api/", ""),
      f = files.get(name);
    tries.set(name, (tries.get(name) ?? 0) + 1);
    if (refused.has(name))
      return Response.json({ problems: ["not a file this film can use"] }, { status: 400 });
    if (body.base !== f.version) return new Response("{}", { status: 409 });
    posts.push({ name, data: body.data });
    files.set(name, { version: `v${++n}`, data: body.data });
    return Response.json({ version: files.get(name).version });
  },
};
const agentWrites = (name, data) => files.set(name, { version: `v${++n}`, data });
const settle = () => new Promise((done) => setImmediate(done));
const open = async (t, name, data) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  files.set(name, { version: `v${++n}`, data });
  const doc = createDoc(name, { label: name, changed: () => {} });
  await doc.load();
  return doc;
};
const saveNow = async (t) => {
  t.mock.timers.tick(300);
  for (let i = 0; i < 5; i++) await settle();
};

test("overlapping reads keep the most recently requested document in all completion orders", async () => {
  const original = globalThis.fake.get;
  try {
    for (const order of [
      [0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0],
    ]) {
      const replies = [Promise.withResolvers(), Promise.withResolvers(), Promise.withResolvers()];
      const name = `read-order-${order.join("")}`;
      let issued = 0;
      globalThis.fake.get = (url) => url === `/api/${name}`
        ? replies[issued++].promise
        : original(url);
      const doc = createDoc(name, { label: name, changed: () => {} });
      const observed = [];
      const reads = replies.map(() => doc.load("", () => ({ data }, freshness) => {
        if (freshness === "current") observed.push(data.camera);
      }));
      for (const i of order) {
        replies[i].resolve(Response.json({ version: `v${i}`, data: { camera: i } }));
        await reads[i];
      }
      assert.equal(doc.data.camera, 2, `completion order ${order}`);
      assert.deepEqual(observed, order.filter((i, index) => i > Math.max(...order.slice(0, index))));
    }
  } finally {
    globalThis.fake.get = original;
  }
});

test("a read begun before a successful save cannot replace the saved document", async (t) => {
  const name = "read-crosses-save";
  const doc = await open(t, name, { camera: 1 });
  const original = globalThis.fake.get;
  const reply = Promise.withResolvers();
  const oldDocument = structuredClone(files.get(name));
  let firstRead = true;
  globalThis.fake.get = (url) => {
    if (url !== `/api/${name}` || !firstRead) return original(url);
    firstRead = false;
    return reply.promise;
  };
  try {
    const read = doc.load();
    doc.edit((data) => { data.camera = 2; });
    await flushDocs([name]);
    reply.resolve(Response.json(oldDocument));
    await read;
    assert.equal(doc.data.camera, 2);
  } finally {
    globalThis.fake.get = original;
  }
});

test("an earlier read that retries after a save still observes newer disk data", async (t) => {
  const name = "retry-crosses-save";
  const doc = await open(t, name, { camera: 1 });
  const original = globalThis.fake.get;
  const retry = Promise.withResolvers();
  globalThis.fake.get = async (url) => {
    if (url === `/api/${name}`) await retry.promise;
    return original(url);
  };
  try {
    const read = doc.load();
    doc.edit((data) => { data.camera = 2; });
    await flushDocs([name]);
    agentWrites(name, { camera: 3 });
    retry.resolve();
    await read;
    assert.equal(doc.data.camera, 3);
  } finally {
    retry.resolve();
    globalThis.fake.get = original;
  }
});

test("a read ignored during a local edit cannot block reconciliation after the edit is saved", async (t) => {
  const name = "earlier-read-new-write";
  const doc = await open(t, name, { camera: 1 });
  const original = globalThis.fake.get;
  const first = Promise.withResolvers();
  let waiting = true;
  globalThis.fake.get = async (url) => {
    if (url === `/api/${name}` && waiting) {
      waiting = false;
      await first.promise;
    }
    return original(url);
  };
  try {
    const refreshing = doc.load();
    doc.edit((data) => { data.camera = 2; });
    await doc.load();
    await flushDocs([name]);
    agentWrites(name, { camera: 3 });
    first.resolve();
    await refreshing;
    assert.equal(doc.data.camera, 3);
  } finally {
    first.resolve();
    globalThis.fake.get = original;
  }
});

test("an external revert clears a more recent version held by a preview", async (t) => {
  const name = "preview-disk-reverted";
  const doc = await open(t, name, { camera: 1 });
  const original = files.get(name);
  const base = doc.snapshot();
  doc.preview((data) => { data.camera = 10; });
  agentWrites(name, { camera: 2 });
  await doc.load();
  files.set(name, original);
  await doc.load();
  doc.restore(base);
  await settle();
  assert.equal(doc.data.camera, 1);
});

test("a reload requested while a save is awaiting acknowledgment still sees the newer disk version", async (t) => {
  const name = "read-after-write";
  const doc = await open(t, name, { camera: 1 });
  const original = globalThis.fake.post;
  const committed = Promise.withResolvers();
  const respond = Promise.withResolvers();
  globalThis.fake.post = async (url, body) => {
    const response = await original(url, body);
    committed.resolve();
    await respond.promise;
    return response;
  };
  try {
    doc.edit((data) => { data.camera = 2; });
    const saving = flushDocs([name]);
    await committed.promise;
    agentWrites(name, { camera: 3 });
    const refresh = doc.load();
    respond.resolve();
    await Promise.all([saving, refresh]);
    assert.equal(doc.data.camera, 3);
  } finally {
    respond.resolve();
    globalThis.fake.post = original;
  }
});

test("flushing before a revision saves the committed document without waiting for its timer", async (t) => {
  const doc = await open(t, "flush", { camera: 50 });
  doc.edit((d) => {
    d.camera = 60;
  });
  await flushDocs();
  assert.equal(files.get("flush").data.camera, 60);
});

test("audio-only autosave keeps camera drafts private and leaves independent picture writes intact", async (t) => {
  const { setAudioAutoSave } = await import("../app/core/doc.ts");
  const audio = await open(t, "sound", { beds: [], sfx: [{ id: "take", at: 1 }], tracks: [] });
  files.set("picture-only", { version: `v${++n}`, data: { angle: 1 } });
  const picture = createDoc("picture-only", { label: "picture", changed: () => {} });
  await picture.load();
  t.after(async () => {
    await revertDocs();
    setAudioAutoSave?.(false);
    setAutoSave(true);
  });
  setAutoSave(false);
  setAudioAutoSave(true);
  together(() => {
    picture.edit((d) => { d.angle = 1.5; });
    audio.edit((d) => { d.sfx[0].at = 2; });
  });
  await saveNow(t);
  assert.equal(files.get("sound").data.sfx[0].at, 1);
  picture.edit((d) => { d.angle = 1; });
  await saveNow(t);
  assert.equal(files.get("sound").data.sfx[0].at, 2);
  together(() => {
    picture.edit((d) => { d.angle = 1.5; });
    audio.edit((d) => { d.sfx[0].at = 2.5; });
  });
  await revertDocs();
  picture.edit((d) => { d.angle = 2; });
  audio.edit((d) => { d.sfx[0].at = 3.3122; });
  agentWrites("picture-only", { angle: 1, lighting: "AI" });
  assert.equal(picture.data.angle, 2);
  const copy = JSON.parse(createDraftCopy("fixture", ["picture-only"]));
  assert.deepEqual(copy.files.map(({ key }) => key), ["picture-only"]);
  await revertDocs(["picture-only"]);
  assert.equal(audio.data.sfx[0].at, 3.3122);
  await saveNow(t);
  assert.equal(files.get("sound").data.sfx[0].at, 3.3122);
  assert.deepEqual(files.get("picture-only").data, { angle: 1, lighting: "AI" });
  assert.deepEqual(picture.data, { angle: 1, lighting: "AI" });
});

test("a committed audio draft recovers on reload and merges new independent clips", async (t) => {
  const previous = globalThis.sessionStorage;
  const storage = new Map();
  globalThis.sessionStorage = {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: (key) => storage.delete(key),
  };
  const options = { label: "audio", changed: () => {}, recoveryKey: "test:audio-draft" };
  const newPage = () => createDoc("recover-audio", options);
  t.after(async () => {
    await revertDocs();
    globalThis.sessionStorage = previous;
    setAutoSave(true);
  });
  setAutoSave(false);
  agentWrites("recover-audio", { start: 0, label: "Voice" });
  const before = newPage();
  await before.load();
  before.edit((d) => { d.start = 3.3122; });
  before.preview((d) => { d.start = 5; });
  agentWrites("recover-audio", { start: 0, label: "Voice", otherClip: "AI" });
  const after = newPage();
  await after.load();
  assert.deepEqual(after.data, { start: 3.3122, label: "Voice", otherClip: "AI" });
  assert.deepEqual(files.get("recover-audio").data, { start: 0, label: "Voice", otherClip: "AI" });
});

test("audio recovery preserves Undo when the earlier save reached disk before reload", async (t) => {
  const previousStorage = globalThis.sessionStorage;
  const previousPost = globalThis.fake.post;
  const storage = new Map();
  globalThis.sessionStorage = {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: (key) => storage.delete(key),
  };
  const reply = Promise.withResolvers();
  globalThis.fake.post = async (url, body) => {
    const response = await previousPost(url, body);
    await reply.promise;
    return response;
  };
  t.after(async () => {
    reply.resolve();
    await settle();
    globalThis.fake.post = previousPost;
    await revertDocs();
    globalThis.sessionStorage = previousStorage;
  });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const options = { label: "audio", changed: () => {}, recoveryKey: "test:in-flight-draft" };
  const openAudio = () => createDoc("in-flight-audio", options);
  agentWrites("in-flight-audio", { at: 1 });
  const before = openAudio();
  await before.load();
  before.edit((d) => { d.at = 2; });
  await saveNow(t);
  agentWrites("in-flight-audio", { at: 2, additionalClip: "AI" });
  assert.equal(hasUnpersistedDocs(), true, "an in-flight write still needs leave protection");
  assert.equal(undo(), true);
  const after = openAudio();
  await after.load();
  assert.deepEqual(after.data, { at: 1, additionalClip: "AI" });
  assert.deepEqual(files.get("in-flight-audio").data, { at: 2, additionalClip: "AI" });
});

test("after a lost autosave response a retry preserves the person's latest Undo", async (t) => {
  const previousPost = globalThis.fake.post;
  const previousStorage = globalThis.sessionStorage;
  const storage = new Map();
  globalThis.sessionStorage = {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: (key) => storage.delete(key),
  };
  let lost = false;
  const reply = Promise.withResolvers();
  globalThis.fake.post = async (url, body) => {
    const response = await previousPost(url, body);
    if (!lost) {
      lost = true;
      await reply.promise;
      throw new Error("connection dropped after commit");
    }
    return response;
  };
  t.after(async () => {
    reply.resolve();
    globalThis.fake.post = previousPost;
    await revertDocs();
    globalThis.sessionStorage = previousStorage;
  });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  agentWrites("lost-response-audio", { at: 1 });
  const audio = createDoc("lost-response-audio", { label: "audio", changed: () => {}, recoveryKey: "test:lost-response" });
  await audio.load();
  audio.edit((d) => { d.at = 2; });
  await saveNow(t);
  assert.equal(undo(), true);
  reply.resolve();
  await settle();
  t.mock.timers.tick(3000);
  for (let i = 0; i < 5; i++) await settle();
  assert.equal(audio.data.at, 1);
  assert.equal(files.get("lost-response-audio").data.at, 1);
  assert.equal(hasUnpersistedDocs(), false);
});

test("flushing an in-flight edit leaves no delayed save to conflict with a restored version", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  agentWrites("flush-pending", { camera: 50 });
  let state = null;
  const doc = createDoc("flush-pending", {
    label: "camera",
    changed: () => {},
    saved: (value) => {
      state = value;
    },
  });
  await doc.load();
  const post = globalThis.fake.post;
  let release;
  t.after(() => {
    globalThis.fake.post = post;
  });
  let first = true;
  globalThis.fake.post = async (url, body) => {
    if (first) {
      first = false;
      await new Promise((done) => {
        release = done;
      });
    }
    return post(url, body);
  };
  doc.edit((d) => {
    d.camera = 60;
  });
  t.mock.timers.tick(300);
  await settle();
  doc.edit((d) => {
    d.camera = 65;
  });
  const flushed = flushDocs();
  release();
  await flushed;
  agentWrites("flush-pending", { camera: 40 });
  await saveNow(t);
  assert.equal(state, null, "no stale timer reports a save failure after restoration");
  assert.equal(files.get("flush-pending").data.camera, 40);
});

test("a server merge updates the page without losing an edit made while saving", async (t) => {
  const doc = await open(t, "merge.json", { camera: 50, music: "old" });
  const original = globalThis.fake.post;
  t.after(() => {
    globalThis.fake.post = original;
  });
  let reply;
  globalThis.fake.post = () =>
    new Promise((done) => {
      reply = done;
    });
  doc.edit((d) => {
    d.camera = 60;
  });
  t.mock.timers.tick(300);
  await settle();
  doc.edit((d) => {
    d.camera = 65;
  });
  reply(Response.json({ version: "merged", data: { camera: 60, music: "new" }, retained: [] }));
  for (let i = 0; i < 5; i++) await settle();
  assert.deepEqual(doc.data, { camera: 65, music: "new" });
  undo();
  assert.deepEqual(doc.data, { camera: 60, music: "new" });
  undo();
  assert.deepEqual(doc.data, { camera: 50, music: "new" });
});

test("a merge preserves both halves of grouped undo", async (t) => {
  const a = await open(t, "group-a", { camera: 50, music: "old" });
  files.set("group-b", { version: "group-base", data: { cut: 5 } });
  const b = createDoc("group-b", { label: "cut", changed: () => {} });
  await b.load();
  const post = globalThis.fake.post;
  t.after(() => {
    globalThis.fake.post = post;
  });
  globalThis.fake.post = async () =>
    Response.json({
      versions: { "group-a": "a-new", "group-b": "b-new" },
      files: { "group-a": { camera: 60, music: "new" }, "group-b": { cut: 6 } },
    });
  together(() => {
    a.edit((d) => {
      d.camera = 60;
    });
    b.edit((d) => {
      d.cut = 6;
    });
  });
  await saveNow(t);
  undo();
  assert.deepEqual(a.data, { camera: 50, music: "new" });
  assert.deepEqual(b.data, { cut: 5 });
});

test("Undo after an AI reorder keeps the AI order and independent values", async (t) => {
  const doc = await open(t, "reorder", {
    items: [
      { id: "A", x: 0 },
      { id: "B", x: 0 },
    ],
    music: "old",
  });
  const post = globalThis.fake.post;
  t.after(() => {
    globalThis.fake.post = post;
  });
  globalThis.fake.post = async () =>
    Response.json({
      version: "reordered",
      data: {
        items: [
          { id: "B", x: 20 },
          { id: "A", x: 10 },
        ],
        music: "new",
      },
    });
  doc.edit((d) => {
    d.items[0].x = 10;
  });
  await saveNow(t);
  undo();
  assert.deepEqual(doc.data, {
    items: [
      { id: "B", x: 20 },
      { id: "A", x: 0 },
    ],
    music: "new",
  });
});

test("a canonical reply during a timed drag cannot turn stale preview fields into new edits", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  setTiming({}, 10);
  const base = {
    items: [
      { id: "A", name: "Original", from: 0, to: 2, track: 0, grade: { basic: { exposure: 0 } } },
    ],
  };
  agentWrites("adjustment", base);
  const doc = createTimedDoc("adjustment", { label: "grade", changed: () => {} });
  await doc.load();
  const post = globalThis.fake.post;
  t.after(() => {
    globalThis.fake.post = post;
  });
  let reply;
  globalThis.fake.post = () =>
    new Promise((done) => {
      reply = done;
    });
  doc.edit((d) => {
    d.items[0].grade.basic.exposure = 1;
  });
  t.mock.timers.tick(300);
  await settle();
  const before = doc.snapshot();
  doc.preview((d) => {
    d.items[0].to = 3;
  });
  const canonical = structuredClone(base);
  canonical.items[0].name = "Agent renamed";
  canonical.items[0].grade.basic.exposure = 1;
  reply(Response.json({ version: "merged-drag", data: canonical }));
  for (let i = 0; i < 5; i++) await settle();
  const next = JSON.parse(doc.snapshot());
  doc.restore(before);
  doc.edit((d) => {
    d.items = next.items;
  });
  assert.equal(doc.data.items[0].name, "Agent renamed");
  assert.equal(doc.data.items[0].to, 3);
  undo();
  assert.equal(doc.data.items[0].name, "Agent renamed");
  assert.equal(doc.data.items[0].to, 2);
});

for (const laterEdit of [false, true]) {
  test(`canceling a preview shows a merged save and preserves later edit state (${laterEdit})`, async (t) => {
    const name = `cancel-preview-save-${laterEdit}`;
    const doc = await open(t, name, { camera: 1, music: "old" });
    const original = globalThis.fake.post;
    const reply = Promise.withResolvers();
    globalThis.fake.post = (url, body) => url === `/api/${name}` ? reply.promise : original(url, body);
    try {
      doc.edit((data) => { data.camera = 2; });
      t.mock.timers.tick(350);
      await settle();
      if (laterEdit) doc.edit((data) => { data.camera = 3; });
      const before = doc.snapshot();
      doc.preview((data) => { data.camera = 5; });

      const saved = { version: "merged", data: { camera: 2, music: "new" } };
      files.set(name, saved);
      reply.resolve(Response.json(saved));
      await settle();
      if (!laterEdit) {
        agentWrites(name, { camera: 2, music: "temporary" });
        await doc.load();
        files.set(name, saved);
      }
      await doc.load();
      doc.restore(before);
      await settle();

      assert.deepEqual(doc.data, { camera: laterEdit ? 3 : 2, music: "new" });
      assert.equal(getPendingSnapshot().some((file) => file.name === name), laterEdit);
    } finally {
      globalThis.fake.post = original;
      await revertDocs([name]);
    }
  });
}

test("a text drag commits its displayed snapshot once, then undo restores the original source interval", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  setTiming({ freezes: [{ at: 0, duration: 6 }], speeds: [{ from: 0, to: 4, rate: 4 }] }, 10);
  const original = { preset: "zack-d-films", items: [{ kind: "text", from: 0, to: 2, text: "Before" }] };
  agentWrites("text", original);
  const doc = createTimedDoc("text", { label: "text", changed: () => {} });
  await doc.load();
  const before = doc.snapshot();
  doc.preview((d) => {
    d.items[0].to = 6.2;
  });
  const after = doc.snapshot();
  doc.restore(before);
  doc.edit((d) => {
    d.items = JSON.parse(after).items;
  });
  await saveNow(t);
  TextTimeline.parse(files.get("text").data);
  assert.ok(Math.abs(doc.data.items[0].to - 6.2) < 1e-9);
  assert.ok(Math.abs(files.get("text").data.items[0].to - 0.8) < 1e-9);
  undo();
  await saveNow(t);
  assert.deepEqual(files.get("text").data, original);
  setTiming({}, 0);
});

test("each snapshot-based drag preview publishes once and holds incoming changes until cancel", async () => {
  const name = "atomic-drag-preview";
  agentWrites(name, { value: 1 });
  const updates = [];
  const doc = createTimedDoc(name, { label: name, changed: () => updates.push(doc.data) });
  await doc.load();
  const snap = doc.snapshot();
  doc.previewFrom(snap, (data) => { data.value += 2; });
  agentWrites(name, { value: 1, remote: true });
  await doc.load();
  doc.previewFrom(snap, (data) => { data.value += 3; });
  await settle();
  assert.deepEqual(updates, [{ value: 1 }, { value: 3 }, { value: 4 }]);
  doc.restore(snap);
  await settle();
  assert.deepEqual(doc.data, { value: 1, remote: true });
});

test("sound drag previewFrom without narration still unprojects warped sfx and bed clips to source time", async () => {
  setTiming(
    {
      speeds: [{ from: 0, to: 10, rate: 2 }],
      layerKinds: {
        voice: { base: { speeds: [], freezes: [], cuts: [], gaps: [] }, changes: [] },
        sfx: {
          base: { speeds: [{ from: 0, to: 10, rate: 2 }], freezes: [], cuts: [], gaps: [] },
          changes: [],
        },
        audio: {
          base: { speeds: [{ from: 0, to: 10, rate: 2 }], freezes: [], cuts: [], gaps: [] },
          changes: [],
        },
      },
    },
    10,
  );
  try {
    agentWrites("sound", {
      beds: [{ id: "b1", name: "music", from: 2, to: 6 }],
      sfx: [{ id: "s1", name: "hit", at: 4, length: 2 }],
      tracks: [],
    });
    const doc = createTimedDoc("sound", { label: "sound", changed: () => {} });
    await doc.load();
    assert.equal(doc.data.beds[0].from, 1);
    assert.equal(doc.data.sfx[0].at, 2);
    const snap = doc.snapshot();
    doc.previewFrom(snap, (data) => {
      data.beds[0].from = 2;
      data.beds[0].to = 4;
      data.sfx[0].at = 3;
    });
    assert.equal(doc.source.beds[0].from, 4);
    assert.equal(doc.source.beds[0].to, 8);
    assert.equal(doc.source.sfx[0].at, 6);
    assert.equal(doc.source.beds[0].__timing, undefined);
    assert.equal(doc.source.sfx[0].__timing, undefined);
    doc.restore(snap);
  } finally {
    setTiming({}, 0);
  }
});

test("a save sends what was kept, not the preview on screen when it fires", async (t) => {
  const doc = await open(t, "a.json", { fx: "none" });
  doc.edit((d) => {
    d.fx = "A";
  });
  doc.preview((d) => {
    d.fx = "B";
  });
  assert.equal(doc.data.fx, "B");
  await saveNow(t);
  assert.deepEqual(posts.at(-1), { name: "a.json", data: { fx: "A" } });
});

test("resetting an unchanged value neither consumes Undo nor discards Redo or sends a save", async (t) => {
  const doc = await open(t, "unchanged.json", { rate: 1 });
  doc.edit((d) => {
    d.rate = 2;
  });
  await saveNow(t);
  const before = posts.length;
  doc.edit((d) => {
    d.rate = 2;
  });
  await saveNow(t);
  assert.equal(posts.length, before);
  undo();
  assert.equal(doc.data.rate, 1);
  doc.edit((d) => {
    d.rate = 1;
  });
  redo();
  assert.equal(doc.data.rate, 2);
});

test("an unknown base refuses the save without discarding the person's unsaved drag", async (t) => {
  const doc = await open(t, "b.json", { t: 1 });
  const snap = doc.snapshot();
  doc.preview((d) => {
    d.t = 2;
  });
  agentWrites("b.json", { t: 1, note: "agent" });
  await doc.load();
  assert.equal(doc.data.t, 2, "the drag keeps drawing");
  doc.restore(snap);
  doc.preview((d) => {
    d.t = 3;
  });
  await settle();
  assert.equal(doc.data.t, 3, "still the drag: the agent's version waits");
  doc.restore(snap);
  doc.edit((d) => {
    d.t = 3;
  });
  await saveNow(t);
  assert.deepEqual(
    files.get("b.json").data,
    { t: 1, note: "agent" },
    "the save was refused, the agent's file stands",
  );
  assert.deepEqual(doc.data, { t: 3 }, "the person's edit stays available for recovery");
});

test("a drag back where it started still holds the agent's version off, and its drop still gives way", async (t) => {
  const doc = await open(t, "g.json", { t: 1 });
  const snap = doc.snapshot();
  doc.preview((d) => {
    d.t = 2;
  });
  agentWrites("g.json", { t: 1, note: "agent" });
  await doc.load();
  doc.restore(snap);
  doc.preview((d) => {
    d.t = 1;
  });
  await settle();
  assert.equal(doc.data.note, undefined, "not loaded under the pointer mid-drag");
  doc.restore(snap);
  doc.edit((d) => {
    d.t = 1;
  });
  await saveNow(t);
  assert.deepEqual(files.get("g.json").data, { t: 1, note: "agent" });
  assert.deepEqual(doc.data, { t: 1, note: "agent" });
});

test("a hovered effect that ends shows the agent's version that came meanwhile", async (t) => {
  const doc = await open(t, "c.json", { fx: "none" });
  const snap = doc.snapshot(),
    before = posts.length;
  doc.preview((d) => {
    d.fx = "B";
  });
  agentWrites("c.json", { fx: "agent" });
  await doc.load();
  doc.restore(snap);
  await settle();
  assert.equal(doc.data.fx, "agent");
  assert.equal(posts.length, before, "nothing saved");
});

test("a snapshot older than a version the agent loaded since never brings the old file back", async (t) => {
  const doc = await open(t, "d.json", { t: 1 });
  const snap = doc.snapshot();
  agentWrites("d.json", { t: 7 });
  await doc.load();
  doc.restore(snap);
  assert.equal(doc.data.t, 7);
});

test("a slider previewed then kept undoes to where it started, not to its last preview", async (t) => {
  const doc = await open(t, "e.json", { k: 0 });
  doc.preview((d) => {
    d.k = 0.4;
  });
  doc.preview((d) => {
    d.k = 0.6;
  });
  doc.edit((d) => {
    d.k = 0.6;
  });
  assert.equal(doc.data.k, 0.6);
  undo();
  assert.equal(doc.data.k, 0);
});

test("a save the server refuses as invalid waits for the next change instead of trying again every few seconds", async (t) => {
  const doc = await open(t, "f.json", { v: 1 });
  refused.add("f.json");
  doc.edit((d) => {
    d.v = -1;
  });
  await saveNow(t);
  const sent = tries.get("f.json");
  t.mock.timers.tick(10000);
  for (let i = 0; i < 5; i++) await settle();
  assert.equal(tries.get("f.json"), sent, "not sent again by itself");
  refused.delete("f.json");
  doc.edit((d) => {
    d.v = 2;
  });
  await saveNow(t);
  assert.deepEqual(files.get("f.json").data, { v: 2 });
});

test("onDocMutated ignores preview, restore, no-op edit, and unchanged external load", async (t) => {
  const doc = await open(t, "g.json", { count: 1 });
  let hits = 0;
  const off = onDocMutated(() => {
    hits += 1;
  });
  const snap = doc.snapshot();
  doc.preview((d) => {
    d.count = 2;
  });
  doc.restore(snap);
  doc.edit((d) => {
    d.count = 1;
  });
  await doc.load();
  assert.equal(hits, 0);
  off();
});

test("onDocMutated fires on edit, undo, redo, and changed external load until unsubscribed", async (t) => {
  const doc = await open(t, "g2.json", { count: 1 });
  const names = [];
  const off = onDocMutated((name) => {
    names.push(name);
  });

  doc.edit((d) => {
    d.count = 3;
  });
  assert.deepEqual(names, ["g2.json"]);

  undo();
  assert.deepEqual(names, ["g2.json", "g2.json"]);

  redo();
  assert.deepEqual(names, ["g2.json", "g2.json", "g2.json"]);

  await saveNow(t);
  agentWrites("g2.json", { count: 9 });
  await doc.load();
  assert.deepEqual(names, ["g2.json", "g2.json", "g2.json", "g2.json"]);

  off();
  doc.edit((d) => {
    d.count = 10;
  });
  assert.deepEqual(names, ["g2.json", "g2.json", "g2.json", "g2.json"]);
});

test("manual confirm holds edits in preview until confirmDocs or discards them completely via revertDocs", async (t) => {
  await revertDocs();
  setAutoSave(false);
  t.after(async () => {
    await revertDocs();
    setAutoSave(true);
  });
  let savedState = null;
  t.mock.timers.enable({ apis: ["setTimeout"] });
  agentWrites("confirm-gate", { camera: 50, roll: 0 });
  const doc = createDoc("confirm-gate", {
    label: "Camera",
    changed: () => {},
    saved: (s) => {
      savedState = s;
    },
  });
  await doc.load();

  doc.edit((d) => {
    d.camera = 68;
  });
  assert.equal(doc.data.camera, 68);
  assert.equal(savedState, "pending");
  assert.deepEqual(getPendingSnapshot(), [{ name: "confirm-gate", label: "Camera" }]);
  await saveNow(t);
  assert.equal(files.get("confirm-gate").data.camera, 50, "server file untouched before Confirm");

  agentWrites("confirm-gate", { camera: 52, roll: 0.1 });
  const reverted = [];
  const offRevert = onDocMutated((name) => {
    reverted.push(name);
  });
  await revertDocs();
  offRevert();
  assert.ok(reverted.length >= 1 && reverted.every((name) => name === "confirm-gate"));
  assert.equal(doc.data.camera, 52);
  assert.equal(doc.data.roll, 0.1);
  assert.equal(savedState, null);
  assert.deepEqual(getPendingSnapshot(), []);

  doc.edit((d) => {
    d.camera = 75;
  });
  assert.equal(getPendingSnapshot().length, 1);
  doc.edit((d) => {
    d.camera = 52;
  });
  assert.equal(getPendingSnapshot().length, 0);
  assert.equal(savedState, null);

  doc.edit((d) => {
    d.camera = 84;
  });
  const ok = await confirmDocs();
  assert.equal(ok, true);
  assert.equal(files.get("confirm-gate").data.camera, 84);
  assert.equal(savedState, null);
  assert.deepEqual(getPendingSnapshot(), []);
});

test("manual confirm accepts canonical field order and keeps the next edit pending", async (t) => {
  await revertDocs();
  setAutoSave(false);
  const post = globalThis.fake.post;
  t.after(async () => {
    globalThis.fake.post = post;
    await revertDocs();
    setAutoSave(true);
  });
  const name = "canonical-order";
  const doc = await open(t, name, { id: "layer" });
  let acknowledgement;
  globalThis.fake.post = async (url, body) => {
    const data = { opacity: body.data.opacity, id: body.data.id };
    const response = await post(url, { ...body, data });
    await acknowledgement;
    return Response.json({ ...(await response.json()), data }, { status: response.status });
  };

  doc.edit((d) => {
    d.opacity = 0;
  });
  assert.equal(await confirmDocs(), true);
  assert.deepEqual(getPendingSnapshot(), []);

  doc.edit((d) => {
    d.opacity = 1;
  });
  const deferred = Promise.withResolvers();
  acknowledgement = deferred.promise;
  const confirming = confirmDocs();
  await settle();
  doc.edit((d) => {
    d.opacity = 0.5;
  });
  deferred.resolve();
  assert.equal(await confirming, false);
  assert.deepEqual(getPendingSnapshot(), [{ name, label: name }]);
  assert.equal(doc.data.opacity, 0.5);
  assert.equal(files.get(name).data.opacity, 1);
  undo();
  assert.deepEqual(getPendingSnapshot(), []);
  redo();
  assert.equal(await confirmDocs(), true);
  assert.equal(files.get(name).data.opacity, 0.5);
});

test("copy and restore keep audio in preview while independent AI camera and audio changes survive", async (t) => {
  await revertDocs();
  setAutoSave(false);
  t.after(async () => {
    await revertDocs();
    setAutoSave(true);
  });
  const audio = await open(t, "draft-audio", { voiceGain: 0, musicGain: -12, room: "small" });
  agentWrites("draft-camera", { fov: 30 });
  const camera = createDoc("draft-camera", { label: "Camera", changed: () => {} });
  await camera.load();
  audio.edit((d) => {
    d.voiceGain = 3;
  });
  audio.preview((d) => {
    d.voiceGain = 8;
  });
  const postCount = posts.length;
  const copied = createDraftCopy("test-film");
  assert.equal(posts.length, postCount, "Copy does not publish the draft");
  assert.equal(audio.data.voiceGain, 8, "Copy leaves the current gesture alone");

  agentWrites("draft-camera", { fov: 45 });
  agentWrites("draft-audio", { voiceGain: 0, musicGain: -10, room: "small" });
  await camera.load();
  assert.equal(camera.data.fov, 45, "an audio draft does not block camera updates");
  await revertDocs();
  setAutoSave(true);
  await assert.rejects(restoreDraftCopy(copied, "different-film"), /different film/);
  assert.equal(audio.data.voiceGain, 0);
  await restoreDraftCopy(copied, "test-film");
  assert.deepEqual(audio.data, { voiceGain: 3, musicGain: -10, room: "small" });
  assert.equal(camera.data.fov, 45);
  await saveNow(t);
  assert.equal(posts.length, postCount, "restored copies wait for Confirm even in auto-save mode");

  audio.edit((d) => {
    d.room = "large";
    d.voiceGain = 5;
  });
  agentWrites("draft-audio", { voiceGain: 0, musicGain: -9, room: "small" });
  await restoreDraftCopy(copied, "test-film");
  assert.deepEqual(audio.data, { voiceGain: 3, musicGain: -9, room: "large" });
  undo();
  assert.deepEqual(audio.data, { voiceGain: 5, musicGain: -9, room: "large" });
  redo();
  assert.equal(await confirmDocs(), true);
  assert.deepEqual(files.get("draft-audio").data, audio.data);
  assert.deepEqual(posts.slice(postCount).map(({ name }) => name), ["draft-audio"]);
});

test("restored copies keep linked files atomic and independent files separate", async (t) => {
  await revertDocs();
  setAutoSave(false);
  const post = globalThis.fake.post;
  t.after(async () => {
    globalThis.fake.post = post;
    await revertDocs();
    setAutoSave(true);
  });
  const a = await open(t, "copy-linked-a", { value: 0 });
  agentWrites("copy-linked-b", { value: 0 });
  agentWrites("copy-independent", { value: 0 });
  const b = createDoc("copy-linked-b", { label: "B", changed: () => {} });
  const independent = createDoc("copy-independent", { label: "Independent", changed: () => {} });
  await Promise.all([b.load(), independent.load()]);

  const requests = [];
  let conflict = false;
  globalThis.fake.post = async (url, body) => {
    requests.push(url);
    if (url !== "/api/together") return post(url, body);
    assert.deepEqual(body.files.map(({ name }) => name).sort(), ["copy-linked-a", "copy-linked-b"]);
    if (conflict) return new Response(null, { status: 409 });
    for (const { name, data } of body.files) agentWrites(name, data);
    return Response.json({
      versions: Object.fromEntries(body.files.map(({ name }) => [name, files.get(name).version])),
    });
  };
  const edit = (d) => {
    d.value = 1;
  };
  together(() => {
    a.edit(edit);
    b.edit(edit);
  });
  independent.edit(edit);
  const copied = createDraftCopy("test-film");
  assert.equal(await confirmDocs(), true);
  for (const name of ["copy-linked-a", "copy-linked-b", "copy-independent"])
    agentWrites(name, { value: 0 });

  await restoreDraftCopy(copied, "test-film");
  undo();
  assert.deepEqual([a.data.value, b.data.value, independent.data.value], [1, 1, 0]);
  redo();
  conflict = true;
  requests.length = 0;
  assert.equal(await confirmDocs(), false);
  assert.deepEqual(new Set(requests), new Set(["/api/together", "/api/copy-independent"]));
  assert.equal(files.get("copy-linked-a").data.value, 0);
  assert.equal(files.get("copy-linked-b").data.value, 0);
  assert.equal(files.get("copy-independent").data.value, 1);
});

test("editing during an in-flight save and disabling autoSave never auto-saves via a leaked timer", async (t) => {
  const post = globalThis.fake.post;
  t.after(async () => {
    globalThis.fake.post = post;
    await revertDocs();
    setAutoSave(true);
  });
  const doc = await open(t, "no-leak.json", { v: 1 });
  const deferred = Promise.withResolvers();
  let postCount = 0;
  globalThis.fake.post = async (url, body) => {
    postCount += 1;
    if (postCount === 1) await deferred.promise;
    return post(url, body);
  };

  doc.edit((d) => {
    d.v = 2;
  });
  t.mock.timers.tick(350);
  await settle();
  assert.equal(postCount, 1);

  doc.edit((d) => {
    d.v = 3;
  });
  setAutoSave(false);
  deferred.resolve();
  await settle();
  t.mock.timers.tick(5000);
  await settle();

  assert.equal(postCount, 1, "leaked timer must not fire after autoSave is disabled");
  assert.equal(files.get("no-leak.json").data.v, 2);
  assert.equal(doc.data.v, 3);
  assert.deepEqual(getPendingSnapshot(), [{ name: "no-leak.json", label: "no-leak.json" }]);
});

test("revertDocs during an in-flight save preserves saving lock so load does not race the POST", async (t) => {
  const post = globalThis.fake.post;
  t.after(async () => {
    globalThis.fake.post = post;
    await revertDocs();
    setAutoSave(true);
  });
  const doc = await open(t, "revert-in-flight.json", { v: 1 });
  const deferred = Promise.withResolvers();
  globalThis.fake.post = async (url, body) => {
    await deferred.promise;
    return post(url, body);
  };

  doc.edit((d) => {
    d.v = 2;
  });
  t.mock.timers.tick(350);
  await settle();

  doc.edit((d) => {
    d.v = 3;
  });
  agentWrites("revert-in-flight.json", { v: 99 });
  const reverting = revertDocs();
  await settle();
  assert.equal(doc.data.v, 1, "load() must not overwrite data while POST is still in flight");

  deferred.resolve();
  await reverting;
  await settle();
  assert.equal(files.get("revert-in-flight.json").data.v, 99);
  assert.equal(doc.data.v, 1);
});
