import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createAuditionController } from "../app/sound/audition-controller.ts";
import { createSoundKitController } from "../app/sound/sound-kit-controller.ts";
import { openSoundKit } from "../src/sound-kit.mjs";

const tick = async () => {
  await Promise.resolve();
  await Promise.resolve();
};
const makeBuffer = (samples, duration = 1) => ({
  duration,
  numberOfChannels: 1,
  getChannelData: () => Float32Array.from(samples),
});

const makeHarness = (overrides = {}) => {
  const bed = { name: "bgm-orig", from: 0, to: 15, gain: -20, duck: 12, start: 83.8 };
  Object.assign(bed, { track: "bgm-1", beats: [1, 2], bpm: 120, try: ["alt-1"] });
  const sf0 = { at: 2, name: "sfx-orig", gain: 0, start: 0.2, length: 0.16, dialogue: "hello" };
  Object.assign(sf0, { beats: [0.5], try: ["alt-2"] });
  let lanes = {
    narration: "narr-voice",
    beds: [bed],
    sfx: [sf0],
    tracks: [{ id: "bgm-muted", mute: true }, { id: "bgm-1" }, { id: "sfx-1" }],
  };
  let selectedClip = null,
    playhead = 4,
    playing = false,
    listeningId = null,
    ensureLibraryCalls = 0;
  const says = [],
    adds = [],
    restores = [],
    createdNodes = [];
  const libMap = new Map(
    "bgm-orig:30,bgm-a:25,bgm-b:20,sfx-orig:1,sfx-a:0.5,sfx-b:0.6"
      .split(",")
      .map((s) => s.split(":"))
      .map(([n, s]) => [n, { name: n, kind: n[0] === "b" ? "bgm" : "sfx", seconds: Number(s) }]),
  );
  const buffers = new Map([
    ["bgm-a", makeBuffer([0.1, -0.1, 0.1, -0.1], 25)],
    ["bgm-b", makeBuffer([0.1, -0.1, 0.1, -0.1], 20)],
    ["sfx-a", makeBuffer([0.05, 1, 0, 0, 0, 0, 0, 0, 0, 0], 0.5)],
    ["sfx-b", makeBuffer([0.1, -0.1], 0.6)],
  ]);
  const jsonResp = (data, status = 200) => new Response(JSON.stringify(data), { status }),
    emptyState = { version: 1, items: {}, abSlots: [], decisions: [] },
    defFetch = async () => jsonResp({ state: emptyState }),
    defPost = async (_u, b) => jsonResp({ ...emptyState, abSlots: b?.slots ?? [] }),
    noop = () => {};
  const getAudio = () => ({
    ctx: {
      currentTime: overrides.getCurrentTime ? overrides.getCurrentTime() : 0,
      createBufferSource: () => {
        const rec = {
          gain: 1,
          stopped: false,
          disconnected: false,
          startOffset: 0,
          triggerEnded: noop,
        };
        createdNodes.push(rec);
        const node = {
          buffer: null,
          onended: null,
          connect: (d) => ((rec.gain = d.gain.value), d),
          disconnect: () => (rec.disconnected = true),
          start: (_w = 0, o = 0) => (rec.startOffset = o),
          stop: () => (rec.stopped = true),
        };
        rec.triggerEnded = () => node.onended?.();
        return node;
      },
      createGain: () => ({ gain: { value: 1 }, connect: (d) => d, disconnect: noop }),
    },
    master: {},
  });

  const controller = createSoundKitController({
    fetch: overrides.fetch ?? defFetch,
    postJson: overrides.postJson ?? defPost,
    say: (msg) => says.push(msg),
    getLanes: () => lanes,
    getSelectedClip: () => selectedClip,
    getPlayhead: () => playhead,
    getPlaying: () => playing,
    getDuration: () => 20,
    stamp: (s) => `${s.toFixed(1)}s`,
    r3: (n) => Math.round(n * 1000) / 1000,
    isEditableSoundClip: (c) => Boolean(c),
    span: (c) => (c.list === "beds" ? [0, 15] : [2, 3]),
    itemOf: (name) => libMap.get(name),
    ensureLibrary:
      overrides.ensureLibrary ??
      (async () => {
        ensureLibraryCalls += 1;
        for (const it of overrides.lazyItems ?? []) libMap.set(it.name, it);
      }),
    kindOf: (it) => it.kind ?? "sfx",
    seconds: (name) => libMap.get(name)?.seconds ?? 1,
    snapshot: () => JSON.stringify(lanes),
    preview: (fn) => fn(lanes),
    restore: (snap) => {
      restores.push(snap);
      lanes = JSON.parse(snap);
    },
    edit: (fn) => fn(lanes),
    addClip: (name, at) => adds.push({ name, at }),
    decoded: overrides.decoded ?? (async (name) => buffers.get(name) ?? null),
    listen: overrides.listen ?? ((name) => (listeningId = listeningId === name ? null : name)),
    listening: overrides.listening ?? (() => listeningId),
    stopAudition: overrides.stopAudition ?? (() => (listeningId = null)),
    attachExternalAudition: overrides.attachExternalAudition,
    releaseExternalAudition: overrides.releaseExternalAudition,
    resumeAudio: noop,
    getAudio,
    seek: noop,
    setPlaying: (p) => (playing = p),
  });

  return {
    controller,
    getLanes: () => lanes,
    setSelectedClip: (c) => (selectedClip = c),
    setPlayhead: (t) => (playhead = t),
    getPlaying: () => playing,
    getListening: () => listeningId,
    getEnsureLibraryCalls: () => ensureLibraryCalls,
    says,
    adds,
    restores,
    createdNodes,
  };
};

describe("createSoundKitController live video preview and restore safety", () => {
  test("clip preview clears target.try/start, handles doc mutations without double-restore, and isolates failed decodes", async () => {
    const h = makeHarness(),
      c = h.controller,
      vp = () => c.getSnapshot().videoPreview,
      b0 = () => h.getLanes().beds[0],
      pv = (id, t) => c.previewSoundInVideo(id, t);
    expect(await pv("bgm-a", { list: "beds", i: 0 })).toBe(true);
    expect(b0().name === "bgm-a" && b0().try === undefined && h.getPlaying()).toBe(true);
    expect(vp()).toMatchObject({
      active: true,
      originalClipName: "bgm-orig",
      originalClipTry: ["alt-1"],
    });

    c.handleDocMutated("notes");
    expect(h.restores.length).toBe(0);
    c.stopVideoPreview(true);
    expect(h.restores.length === 1 && b0().name === "bgm-orig" && !h.getPlaying()).toBe(true);
    expect(b0().try).toEqual(["alt-1"]);

    await pv("bgm-a", { list: "beds", i: 0 });
    c.handleDocMutated("sound");
    expect(!vp().active && h.restores.length === 1).toBe(true);

    const h2 = makeHarness(),
      p2 = (id, t) => h2.controller.previewSoundInVideo(id, t);
    expect(await p2("missing-audio", { list: "beds", i: 0 })).toBe(false);
    expect(await p2("sfx-a", { list: "sfx", i: 0 })).toBe(true);
    expect(h2.getLanes().beds[0].name === "bgm-orig" && !h2.getLanes().sfx[0].start).toBe(true);
  });

  test("retargeting restores cleanly and acquireWorkbenchMount preserves preview across Dock/Expand", async () => {
    const h = makeHarness(),
      c = h.controller,
      vp = () => c.getSnapshot().videoPreview,
      ln = () => h.getLanes(),
      pv = (id, t) => c.previewSoundInVideo(id, t);
    await pv("bgm-a", { list: "beds", i: 0 });
    await pv("sfx-a", { list: "sfx", i: 0 });
    expect(ln().beds[0].name === "bgm-orig" && ln().sfx[0].name === "sfx-a").toBe(true);

    c.stopVideoPreviewIfTarget({ list: "beds", i: 0 });
    expect(vp().active).toBe(true);
    c.stopVideoPreviewIfTarget({ list: "sfx", i: 0 });
    expect(ln().sfx[0].name).toBe("sfx-orig");

    await pv("bgm-a", { list: "beds", i: 0 });
    expect(await pv("missing-audio", { list: "sfx", i: 0 })).toBe(false);
    expect(ln().beds[0].name).toBe("bgm-orig");
    expect(!vp().active && vp().originalClipName === null).toBe(true);

    const r1 = c.acquireWorkbenchMount();
    await pv("bgm-a", { list: "beds", i: 0 });
    r1();
    const r2 = c.acquireWorkbenchMount();
    await Promise.resolve();
    expect(vp().active).toBe(true);
    r2();
    await Promise.resolve();
    expect(!vp().active && ln().beds[0].name === "bgm-orig").toBe(true);
  });

  test("playhead preview suppresses overlapping beds, clamps end spans, skips muted tracks, and routes canonical semantic roles", async () => {
    const h = makeHarness(),
      c = h.controller,
      stop = () => c.stopVideoPreview(true);
    h.setPlayhead(4);
    await c.previewSoundInVideo("bgm-a");
    const b0 = h.getLanes().beds[0];
    expect([b0.name, b0.gain, b0.duck, b0.track]).toEqual(["bgm-a", -20, 12, "bgm-1"]);
    stop();
    expect(h.getLanes().beds[0].name).toBe("bgm-orig");

    h.setPlayhead(20);
    await c.previewSoundInVideo("bgm-a");
    const bAt20 = h.getLanes().beds.find((b) => b.name === "bgm-a");
    expect([bAt20?.track, bAt20?.gain]).toEqual(["bgm-1", -12]);
    stop();

    h.setPlayhead(19.98);
    await c.previewSoundInVideo("sfx-a");
    expect(h.getLanes().sfx.find((s) => s.name === "sfx-a")?.at).toBeLessThan(19.8);
    stop();

    h.getLanes().beds[0].track = "bgm-muted";
    h.setPlayhead(4);
    await c.previewSoundInVideo("bgm-a");
    expect(h.getLanes().beds[0].track).toBe("bgm-1");
    stop();

    const hRoles = makeHarness({
      lazyItems: [
        { name: "boom-hit", title: "Impact", category: "impacts", kind: "sfx", seconds: 0.8 },
        { name: "pop-blip", title: "Pop", category: "clicks", kind: "sfx", seconds: 0.3 },
      ],
      decoded: async (n) => makeBuffer([0.1, -0.1], n === "boom-hit" ? 0.8 : 0.3),
    });
    const rl = () => hRoles.getLanes(),
      rc = hRoles.controller;
    rl().tracks = "Voice:voice,BGM:bgm,Whoosh:whoosh,Pop & UI:pop-ui,Impact:impact"
      .split(",")
      .map((s, i) => ({ id: `t${i + 1}`, name: s.split(":")[0], role: s.split(":")[1] }));
    rl().beds = [];
    hRoles.setPlayhead(10);
    await rc.applyKitSoundToFilm("nonexistent-just-load-lazy");
    for (const [clip, want] of [
      ["bgm-a", "t2"],
      ["boom-hit", "t5"],
      ["pop-blip", "t4"],
    ]) {
      await rc.previewSoundInVideo(clip);
      const list = clip === "bgm-a" ? rl().beds : rl().sfx;
      expect(list.find((x) => x.name === clip)?.track).toBe(want);
      rc.stopVideoPreview(true);
    }
  });

  test("applyKitSoundToFilm and saveAbSlotsAsClipTry lazy-load library and clear stale metadata", async () => {
    const h = makeHarness({ lazyItems: [{ name: "bgm-lazy", kind: "bgm", seconds: 40 }] }),
      c = h.controller,
      apply = (...a) => c.applyKitSoundToFilm(...a),
      trySave = (...a) => c.saveAbSlotsAsClipTry(...a),
      no = (o, ks) => ks.every((k) => o[k] === undefined);
    expect((await apply("not-in-library")) === null && h.getEnsureLibraryCalls() === 1).toBe(true);
    expect(await apply("bgm-lazy", "bgm", [], { list: "beds", i: 0 })).toBe("swapped");
    const bed0 = h.getLanes().beds[0];
    expect(bed0.name === "bgm-lazy" && no(bed0, ["start", "try", "beats", "bpm"])).toBe(true);

    await c.previewSoundInVideo("bgm-a", { list: "beds", i: 0 });
    h.setSelectedClip({ list: "sfx", i: 0 });
    expect(await apply("sfx-a", "whoosh")).toBe("swapped");
    expect(h.getLanes().beds[0].name).toBe("bgm-lazy");
    const sfx0 = h.getLanes().sfx[0];
    expect(sfx0.name === "sfx-a" && no(sfx0, ["start", "length", "try", "dialogue", "beats"])).toBe(
      true,
    );

    sfx0.length = 0.25;
    sfx0.start = 0.1;
    expect(await trySave(["sfx-a", "sfx-b", "missing-id"], { list: "sfx", i: 0 })).toBe(true);
    expect(sfx0.try).toEqual(["sfx-b"]);
    expect(sfx0.length === undefined && sfx0.start === undefined).toBe(true);

    h.setSelectedClip(null);
    h.setPlayhead(6.5);
    expect(await apply("sfx-a", "whoosh")).toBe("added");
    expect(h.adds).toEqual([{ name: "sfx-a", at: 6.5 }]);
    expect(await trySave(["sfx-a", "sfx-b"])).toBe(false);
    expect(await trySave(["sfx-a"], { list: "sfx", i: 0 })).toBe(false);

    await c.previewSoundInVideo("bgm-a", { list: "beds", i: 0 });
    expect(await apply("bgm-b", "bgm")).toBe("swapped");
    expect(h.getLanes().beds[0].name).toBe("bgm-b");
  });

  test("server error responses surface error message and return null without corrupting state", async () => {
    const errRes = (error, status) => new Response(JSON.stringify({ error }), { status }),
      h = makeHarness({
        fetch: async () => errRes("kit offline", 503),
        postJson: async () => errRes("write denied", 500),
      }),
      c = h.controller;
    await c.reloadSoundKit();
    expect(c.getSnapshot()).toMatchObject({ error: "kit offline", loading: false, loaded: false });
    expect(
      await c.resolveKitAb({ winner: "bgm-a", rejected: ["bgm-b"], category: "bgm" }),
    ).toBeNull();
    expect(h.says.some((m) => m.includes("write denied"))).toBe(true);
    expect(await c.removeKitItem("bgm-a")).toBeNull();
  });
});

describe("createSoundKitController store sync, serialization, and playback", () => {
  test("in-flight reloadSoundKit never overwrites a newer saveKitItem response, and rapid toggleKitAbSlot calls serialize", async () => {
    let resolveReload;
    const reloadPromise = new Promise((res) => (resolveReload = res)),
      postedSlots = [],
      okJson = (obj) => new Response(JSON.stringify(obj), { status: 200 }),
      empty = { version: 1, items: {}, abSlots: [], decisions: [] };
    const h = makeHarness({
      fetch: async () => reloadPromise,
      postJson: async (url, body) => {
        if (url === "/api/sound-kit/item") {
          return okJson({
            ...empty,
            items: { "sfx-a": { id: "sfx-a", category: "whoosh", status: "core" } },
          });
        }
        postedSlots.push([...body.slots]);
        return okJson({ ...empty, abSlots: body.slots });
      },
    });
    const c = h.controller,
      snap = () => c.getSnapshot(),
      save = () => c.saveKitItem({ id: "sfx-a", category: "whoosh", status: "core" });

    const pendingReload = c.reloadSoundKit();
    expect(snap().loading).toBe(true);
    await save();
    expect(snap().loading).toBe(false);
    resolveReload(okJson({ state: empty }));
    await pendingReload;
    expect(Object.keys(snap().state.items)).toEqual(["sfx-a"]);
    expect(snap().loading).toBe(false);

    const revBeforeEcho = snap().stateRev;
    await save();
    expect(snap().stateRev).toBe(revBeforeEcho);

    await Promise.all([c.toggleKitAbSlot("sfx-a"), c.toggleKitAbSlot("sfx-b")]);
    expect(postedSlots).toEqual([["sfx-a"], ["sfx-a", "sfx-b"]]);
    expect(snap().state.abSlots).toEqual(["sfx-a", "sfx-b"]);
  });

  test("playKitSound pauses cleanly across listen() to decodedCache and caps RMS gain; clearAudioCache drops stale decodes", async () => {
    const h = makeHarness(),
      c = h.controller,
      play = (id, forcePlay, h0 = h) =>
        h0.controller.playKitSound(id, { forcePlay, loudnessMatch: true });
    play("sfx-a", false);
    expect(h.getListening()).toBe("sfx-a");
    await tick();

    play("sfx-a", false);
    const quiet = !h.getListening() && !c.getSnapshot().loudnessPlayingId;
    expect(quiet && h.createdNodes.length === 0).toBe(true);

    play("sfx-a", true);
    expect(c.getSnapshot().loudnessPlayingId === "sfx-a" && h.createdNodes.length === 1).toBe(true);
    expect(h.createdNodes[0].gain).toBeLessThanOrEqual(0.9501);
    c.stopMiniStudioBuffer();
    expect(h.createdNodes[0].stopped && h.createdNodes[0].disconnected).toBe(true);

    let resolveDecode;
    const h2 = makeHarness({ decoded: () => new Promise((res) => (resolveDecode = res)) });
    h2.controller.warmAbAudio(["sfx-a"]);
    h2.controller.clearAudioCache();
    resolveDecode(makeBuffer([0.1, -0.1], 0.5));
    await tick();
    play("sfx-a", true, h2);
    expect(h2.createdNodes.length === 0 && h2.getListening() === "sfx-a").toBe(true);
  });

  test("undoKit/redoKit atomically preserve Elo, stats, abSlots, and decisions", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sound-kit-undo-")),
      kit = openSoundKit(join(dir, "core.json")),
      jsonRes = (data) => new Response(JSON.stringify(data), { status: 200 }),
      pre = "/api/sound-kit/item/",
      routes = { item: kit.setItem, ab: kit.updateAb, restore: kit.restoreSnapshot };
    try {
      const h = makeHarness({
        fetch: async (u, init) =>
          init?.method === "DELETE" && u.startsWith(pre)
            ? jsonRes(kit.removeItem(decodeURIComponent(u.slice(pre.length))))
            : jsonRes({ state: kit.read() }),
        postJson: async (u, body) => jsonRes((routes[u.split("/").pop()] ?? kit.read)(body)),
      });
      const c = h.controller,
        st = () => c.getSnapshot().state,
        itA = () => st().items["sfx-a"],
        save = (id, status) => c.saveKitItem({ id, category: "whoosh", status });
      expect(c.getSnapshot().canUndo || c.getSnapshot().canRedo).toBe(false);
      await save("sfx-a", "pass");
      await save("sfx-b", "inbox");
      await c.saveKitAb(["sfx-a", "sfx-b"]);
      const res = await c.resolveKitAb({
        winner: "sfx-a",
        rejected: ["sfx-b"],
        category: "whoosh",
      });
      const winElo = res.items["sfx-a"].elo;
      expect(winElo > 1500 && res.items["sfx-a"].wins === 1).toBe(true);
      expect(res.items["sfx-b"].losses === 1 && res.decisions.length === 1).toBe(true);

      await c.removeKitItem("sfx-a");
      expect(itA()).toBeUndefined();
      await c.undoKit();
      expect(itA()?.elo === winElo && itA()?.wins === 1).toBe(true);

      await c.undoKit();
      expect(itA()?.elo === 1500 && itA()?.wins === 0 && itA()?.status === "pass").toBe(true);
      expect(st().items["sfx-b"]?.losses === 0 && st().decisions.length === 0).toBe(true);

      await c.redoKit();
      expect(itA()?.elo === winElo && itA()?.wins === 1 && st().decisions.length === 1).toBe(true);

      await save("sfx-c", "ban");
      expect(c.getSnapshot().canRedo).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("Match dB external AuditionDock handles A->B->A, cache-clear replay, mid-play seek, and pause", async () => {
    const ls = new Map(),
      emit = (type) => (ls.get(type) ?? []).forEach((fn) => fn()),
      audio = {
        src: "",
        paused: true,
        duration: 2,
        currentTime: 0,
        addEventListener: (t, fn) => ls.set(t, [...(ls.get(t) ?? []), fn]),
        play: () => ((audio.paused = false), emit("play"), Promise.resolve()),
        pause: () => !audio.paused && ((audio.paused = true), emit("pause")),
      },
      noop = () => {},
      opts = { setInterval: () => 1, clearInterval: noop, onSoundBump: noop, onPlayError: noop },
      aud = createAuditionController({ audio, ...opts });
    let clock = 10;
    const audFns = "listen,listening,stopAudition,attachExternalAudition,releaseExternalAudition"
        .split(",")
        .map((k) => [k, (...a) => aud[k](...a)]),
      h = makeHarness({ ...Object.fromEntries(audFns), getCurrentTime: () => clock }),
      c = h.controller,
      nodes = h.createdNodes,
      d = (l, t, x) => {
        expect(c.getSnapshot().loudnessPlayingId).toBe(l);
        expect(`${aud.auditionTarget()}|${aud.listening()}`).toBe(`${t}|${x}`);
      },
      play = (id, forcePlay = true) => c.playKitSound(id, { forcePlay, loudnessMatch: true }),
      live = (i) => !nodes[i].stopped && !nodes[i].disconnected;

    c.warmAbAudio(["sfx-a", "sfx-b"]);
    await tick();
    for (const [idx, n] of ["sfx-a", "sfx-b", "sfx-a"].entries()) {
      play(n);
      expect(nodes.length).toBe(idx + 1);
      if (idx > 0) expect(nodes[idx - 1].stopped && live(idx)).toBe(true);
      d(n, n, n);
    }

    clock = 10.25;
    play("sfx-a", false);
    d(null, "sfx-a", "");
    c.clearAudioCache();
    aud.listen("sfx-a");
    d(null, "sfx-a", "sfx-a");
    c.playKitSound("sfx-a", { forcePlay: false, loudnessMatch: false });
    d(null, "sfx-a", "");

    c.warmAbAudio(["sfx-b"]);
    await tick();
    play("sfx-b");
    const liveIdx = nodes.length - 1;
    c.clearAudioCache();
    aud.seekAudition("sfx-b", 0.4, 1);
    expect(nodes.length === liveIdx + 2 && aud.listening() === "sfx-b").toBe(true);
    expect(nodes[liveIdx + 1].startOffset).toBeCloseTo(0.4, 2);
    nodes[liveIdx + 1].triggerEnded();
    d(null, "sfx-b", "");
    aud.listen("sfx-b");
    expect(aud.listening()).toBe("sfx-b");
  });
});
