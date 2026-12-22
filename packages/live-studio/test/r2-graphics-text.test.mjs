import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { makeTitles } from "film-stage/titles";

import { buildFilmRegistry } from "../film.mjs";
import { OpenFilmTimeline, TextTimeline } from "../src/contract.ts";
import { parseParams } from "../src/film-engine/args.mjs";
import { registerR2GraphicsTextCommands } from "../src/film-engine/r2-graphics-text.mjs";
import { createEngineContext } from "../src/film-engine/registry.mjs";

const makeTestRegistry = async () => {
  const registry = await buildFilmRegistry();
  registerR2GraphicsTextCommands(registry);
  return registry;
};

const makeTempFilm = (ratio = "9:16") => {
  const dir = mkdtempSync(join(tmpdir(), "film-r2-gfx-"));
  mkdirSync(join(dir, "src/timeline"), { recursive: true });
  mkdirSync(join(dir, "renders/live"), { recursive: true });
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({
      name: "tmp-r2-gfx",
      "live-studio": {
        ratio,
        camTimeline: "src/timeline/cam.json",
        shotsTimeline: "src/timeline/shots.json",
        timingTimeline: "src/timeline/timing.json",
        textTimeline: "src/timeline/text.json",
        lightsTimeline: "src/timeline/lights.json",
        adjustmentTimeline: "src/timeline/adjust.json",
        openfilmTimeline: "src/timeline/openfilm.json",
        soundTimeline: "src/timeline/audio.json",
        markersTimeline: "src/timeline/markers.json",
      },
    }),
  );
  writeFileSync(join(dir, "src/scene.ts"), "export const DURATION = 12;\n");
  writeFileSync(join(dir, "src/edit.json"), JSON.stringify({ end: 12, voice: { edits: {}, warp: [] }, beats: {} }));
  writeFileSync(join(dir, "src/timeline/cam.json"), JSON.stringify([{ id: "c0", t: 0, p: [0, 2, 5], l: [0, 1, 0], fov: 50 }]));
  writeFileSync(join(dir, "src/timeline/shots.json"), JSON.stringify([{ id: "s0", t: 0, name: "Shot 1" }]));
  writeFileSync(join(dir, "src/timeline/timing.json"), JSON.stringify({ speeds: [], freezes: [], velocity: [] }));
  writeFileSync(join(dir, "src/timeline/text.json"), JSON.stringify({ items: [] }));
  writeFileSync(join(dir, "src/timeline/lights.json"), JSON.stringify({ keys: [{ id: "lk0", t: 0, preset: "studio-three-point" }] }));
  writeFileSync(join(dir, "src/timeline/adjust.json"), JSON.stringify({ items: [] }));
  writeFileSync(join(dir, "src/timeline/openfilm.json"), JSON.stringify({ items: [] }));
  writeFileSync(join(dir, "src/timeline/audio.json"), JSON.stringify({ beds: [], sfx: [] }));
  writeFileSync(join(dir, "src/timeline/markers.json"), JSON.stringify({ items: [] }));
  return dir;
};

test("contract.ts accepts TextItem runs[] and OpenFilm looseObject fields backward-compatibly", () => {
  const txt = TextTimeline.parse({
    preset: "default",
    items: [
      {
        kind: "text",
        from: 0,
        to: 2,
        text: "Hello hero word",
        runs: [{ start: 6, end: 10, color: "#ffaa00", bold: true, size: 80 }],
        customTag: "keep-me",
      },
    ],
  });
  expect(txt.items[0].runs).toHaveLength(1);
  expect(
    TextTimeline.safeParse({
      items: [{ kind: "text", from: 0, to: 2, text: "Bad", runs: [{ start: 2, end: 1 }] }],
    }).success,
  ).toBe(false);

  const ofDoc = OpenFilmTimeline.parse({
    customDocField: 123,
    items: [
      {
        id: "of1",
        asset: "text/looks/title",
        from: 0,
        to: 3,
        enabled: false,
        responsiveTime: { intro: 0.4, outro: 0.5 },
        pin: { edge: "top-left", target: "frame", offset: [0.05, 0.05] },
        label: "hero-card",
        meta: { scene: "1A" },
        extraCustom: "preserved",
      },
    ],
  });
  expect(ofDoc.items[0].enabled).toBe(false);
  expect(ofDoc.customDocField).toBe(123);
});

test("titles.ts renders per-character runs[] style overrides without breaking plain rendering", () => {
  const prevDoc = globalThis.document;
  const draws = [];
  const ctx = new Proxy(
    {
      font: "",
      fillStyle: "",
      measureText: (s) => ({ width: s.length * 10 }),
    },
    {
      get: (o, k) =>
        k in o
          ? o[k]
          : k === "fillText"
            ? (s) => draws.push({ text: s, fillStyle: String(o.fillStyle), font: String(o.font) })
            : () => {},
      set: (o, k, v) => ((o[k] = v), true),
    },
  );
  globalThis.document = {
    createElement: () => ({ width: 0, height: 0, getContext: () => ctx }),
    fonts: { load: async () => {}, addEventListener() {} },
  };
  try {
    const draw = makeTitles({ autoClear: true, render() {} }, 1080, 1920);
    draw(
      [
        {
          kind: "text",
          from: 0,
          to: 3,
          text: "Hello world",
          size: 60,
          color: "#ffffff",
          runs: [{ start: 6, end: 11, color: "#ff3366", bold: true, italic: true, size: 78 }],
        },
      ],
      1.0,
    );
    expect(draws.some((d) => d.text === "Hello " && d.fillStyle === "#ffffff")).toBe(true);
    expect(
      draws.some(
        (d) =>
          d.text === "world" &&
          d.fillStyle === "#ff3366" &&
          d.font.includes("italic") &&
          d.font.includes("700"),
      ),
    ).toBe(true);
  } finally {
    globalThis.document = prevDoc;
  }
});

test("text.fromVoice supports maxCharsPerLine, speaker breaks, gapFrames, and speakerStyles", async () => {
  const dir = makeTempFilm();
  try {
    writeFileSync(
      join(dir, "renders/live/voice_map.json"),
      JSON.stringify({
        lines: [
          {
            s: 0.0,
            e: 2.5,
            words: [
              { w: "First", s: 0.0, e: 0.3, speaker: "alice" },
              { w: "speaker", s: 0.3, e: 0.6, speaker: "alice" },
              { w: "talks", s: 0.6, e: 0.9, speaker: "alice" },
              { w: "very", s: 0.9, e: 1.2, speaker: "alice" },
              { w: "clearly", s: 1.2, e: 1.6, speaker: "alice" },
              { w: "Second", s: 1.6, e: 2.0, speaker: "bob" },
              { w: "voice.", s: 2.0, e: 2.5, speaker: "bob" },
            ],
          },
        ],
      }),
    );

    const registry = await makeTestRegistry();
    const run = async (id, params) =>
      registry.execute(id, params, await createEngineContext({ projectDir: dir, offline: true }));

    const res = await run("text.fromVoice", {
      maxCharsPerLine: 14,
      gapFrames: 3,
      fps: 30,
      speakerStyles: {
        alice: { color: "#00ffcc" },
        bob: { color: "#ffcc00" },
      },
    });
    expect(res.ok).toBe(true);
    expect(res.result.items.length).toBeGreaterThanOrEqual(2);
    expect(res.result.items[0].speaker).toBe("alice");
    expect(res.result.items[0].color).toBe("#00ffcc");
    expect(res.result.items[0].text.split("\n").length).toBeLessThanOrEqual(2);
    const bobItem = res.result.items.find((it) => it.speaker === "bob");
    expect(bobItem).toBeDefined();
    expect(bobItem.color).toBe("#ffcc00");
    expect(res.result.items[1].from - res.result.items[0].to).toBeCloseTo(0.1, 4);
    for (const { from, to } of res.result.items) {
      expect([from, to]).toEqual([from, to].map((t) => Math.round(t * 1e6) / 1e6));
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("text.fromVoice captions what is heard: trimmed Phrase Bricks and cuts move the words", async () => {
  const dir = makeTempFilm();
  try {
    writeFileSync(
      join(dir, "renders/live/voice_map.json"),
      JSON.stringify({
        lines: [
          {
            s: 0.2,
            e: 2.6,
            words: [
              { w: "keep", s: 0.2, e: 0.6 },
              { w: "dropped", s: 1.2, e: 1.6 },
              { w: "after.", s: 2.2, e: 2.6 },
            ],
          },
        ],
      }),
    );
    writeFileSync(
      join(dir, "src/timeline/audio.json"),
      JSON.stringify({
        narration: "vo",
        beds: [],
        sfx: [
          { name: "vo", at: 0, length: 1, gain: 0 },
          { name: "vo", at: 1, start: 2, length: 1, gain: 0 },
        ],
      }),
    );
    writeFileSync(
      join(dir, "src/timeline/timing.json"),
      JSON.stringify({ layerKinds: { voice: { base: { speeds: [{ from: 0, to: 2, rate: 2 }] }, changes: [] } } }),
    );
    const registry = await makeTestRegistry();
    const res = await registry.execute(
      "text.fromVoice",
      { maxWords: 1 },
      await createEngineContext({ projectDir: dir, offline: true }),
    );
    expect(res.ok).toBe(true);
    expect(res.result.items.map((it) => [it.text, it.from])).toEqual([
      ["keep", 0.1],
      ["after", 0.6],
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("text.fromVoice reports EMPTY only when there is nothing to caption", async () => {
  const dir = makeTempFilm();
  try {
    const registry = await makeTestRegistry();
    const run = async () =>
      registry.execute("text.fromVoice", {}, await createEngineContext({ projectDir: dir, offline: true }));

    expect((await run()).code).toBe("EMPTY");
    writeFileSync(join(dir, "src/scene.ts"), "");
    writeFileSync(join(dir, "src/edit.json"), "{}");
    writeFileSync(
      join(dir, "renders/live/voice_map.json"),
      JSON.stringify({ lines: [{ words: [{ w: "hello", s: 0.2, e: 0.6 }] }] }),
    );
    const unbounded = await run();
    expect(unbounded.ok).toBe(false);
    expect(unbounded.error).toMatch(/edit\.json/);
    expect(unbounded.code).not.toBe("EMPTY");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("text.charStyle, text.preset.*, text.style.paste, text.trim, text.duplicate, text.align, text.audit, and text.upgradeToOverlay", async () => {
  const dir = makeTempFilm();
  try {
    const registry = await makeTestRegistry();
    const run = async (id, params, opts = {}) =>
      registry.execute(id, params, await createEngineContext({ projectDir: dir, offline: true, ...opts }));

    await run("text.add", {
      id: "t1",
      from: 0,
      to: 3,
      text: "Stay inside safe zone",
      size: 64,
      font: "sans",
      x: 0.5,
      y: 0.5,
      extra: { customMeta: "preserved" },
    });
    await run("text.add", {
      id: "t2",
      from: 3.5,
      to: 6,
      text: "Second caption",
      size: 64,
      font: "sans",
    });

    const cs1 = await run("text.charStyle", {
      id: "t1",
      match: "safe",
      color: "#ff0044",
      bold: true,
    });
    expect(cs1.ok).toBe(true);
    expect(cs1.result.runs).toHaveLength(1);
    expect(cs1.result.item.customMeta).toBe("preserved");

    const csClear = await run("text.charStyle", { id: "t1", start: 0, end: 21, clear: true });
    expect(csClear.ok).toBe(true);
    expect(csClear.result.runs).toHaveLength(0);

    await run("text.charStyle", { id: "t1", match: "inside", color: "#00ff88" });

    const drySave = await run("text.preset.save", { name: "hero-cap", id: "t1" }, { dryRun: true });
    expect(drySave.ok).toBe(true);
    expect(existsSync(join(dir, ".studio/text-presets.json"))).toBe(false);

    expect((await run("text.preset.save", { name: "hero-cap", id: "t1" })).ok).toBe(true);
    expect(existsSync(join(dir, ".studio/text-presets.json"))).toBe(true);
    expect((await run("text.preset.list", {})).result.custom).toHaveLength(1);
    expect((await run("text.preset.apply", { name: "hero-cap", id: "t2" })).ok).toBe(true);
    expect((await run("text.style.paste", { fromId: "t1", toIds: ["t2"], includeRuns: true })).ok).toBe(true);
    expect((await run("text.preset.delete", { name: "hero-cap" })).ok).toBe(true);

    const trimRes = await run("text.trim", { id: "t1", edge: "out", to: 4.5, clampToNeighbors: true });
    expect(trimRes.ok).toBe(true);
    expect(trimRes.result.clamped).toBe(true);
    expect(trimRes.result.to).toBe(3.5);

    const dupRes = await run("text.duplicate", { id: "t1", to: 7 });
    expect(dupRes.ok).toBe(true);
    expect(dupRes.result.id).not.toBe("t1");
    expect(dupRes.result.item.customMeta).toBe("preserved");
    expect(dupRes.result.item.runs).toHaveLength(1);

    expect((await run("text.align", { id: "t1", mode: "frame", h: "left", v: "top", margin: 0.08 })).ok).toBe(true);
    const listAfterAlign = await run("text.list", {});
    const t1After = listAfterAlign.result.items.find((x) => x.id === "t1");
    expect(t1After.x).toBe(0.08);
    expect(t1After.y).toBe(0.08);
    expect(t1After.align).toBe("left");

    await run("text.add", {
      id: "t-bad",
      from: 0.5,
      to: 1.0,
      text: "Line 1 very long text overflow here\nLine 2\nLine 3",
      size: 20,
      font: "missing-custom-font",
      x: 0.01,
      y: 0.99,
      safeArea: { left: 0.05, bottom: 0.1 },
    });
    const audit = await run("text.audit", { maxLines: 2, maxCharsPerLine: 20 });
    expect(audit.ok).toBe(true);
    expect(audit.result.ok).toBe(false);
    expect(audit.result.summary.overlapsCount).toBeGreaterThanOrEqual(1);
    expect(audit.result.summary.wrapOverflowCount).toBeGreaterThanOrEqual(1);
    expect(audit.result.summary.safeAreaCount).toBeGreaterThanOrEqual(1);
    expect(audit.result.fonts.missing).toContain("missing-custom-font");

    const upg = await run("text.upgradeToOverlay", {
      id: "t2",
      asset: "text/looks/title",
      hideSource: true,
    });
    expect(upg.ok).toBe(true);
    expect(upg.result.overlay.from).toBe(3.5);
    expect(upg.result.overlay.to).toBe(6);
    expect(upg.result.overlay.text[".t"]).toBe("Second caption");
    const t2Now = JSON.parse(readFileSync(join(dir, "src/timeline/text.json"), "utf8")).items.find(
      (x) => x.id === "t2",
    );
    expect(t2Now.hidden).toBe(true);

    await run("text.add", {
      id: "tSub",
      from: 6.5,
      to: 8,
      text: "Wait, really?!",
      preset: "default",
    });
    const upgSub = await run("text.upgradeToOverlay", {
      id: "tSub",
      asset: "text/looks/title",
      hideSource: false,
    });
    expect(upgSub.ok).toBe(true);
    expect(upgSub.result.overlay.text[".t"]).toBe("Wait really");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("openfilm.align, distribute, zOrder, responsiveTime, pin + security guards", async () => {
  const dir = makeTempFilm();
  try {
    const registry = await makeTestRegistry();
    const run = async (id, params, opts = {}) =>
      registry.execute(id, params, await createEngineContext({ projectDir: dir, offline: true, ...opts }));

    await run("openfilm.add", { id: "o1", asset: "overlays/a", from: 0, to: 5, x: 0.1, y: 0.2, track: 0 });
    await run("openfilm.add", { id: "o2", asset: "overlays/b", from: 0, to: 5, x: 0.4, y: 0.5, track: 0 });
    await run("openfilm.add", { id: "o3", asset: "overlays/c", from: 0, to: 5, x: 0.9, y: 0.8, track: 1 });

    expect((await run("openfilm.distribute", { ids: ["o1", "o2", "o3"], axis: "horizontal" })).ok).toBe(true);
    const itemsAfterDist = (await run("openfilm.list", {})).result.items;
    expect(itemsAfterDist.find((x) => x.id === "o2").x).toBe(0.5);

    expect((await run("openfilm.align", { ids: ["o1", "o2"], mode: "frame", h: "center", v: "bottom", margin: 0.1 })).ok).toBe(true);
    expect((await run("openfilm.zOrder", { id: "o1", action: "front" })).result.track).toBe(2);
    expect((await run("openfilm.zOrder", { id: "o1", action: "back" })).result.track).toBe(0);
    expect((await run("openfilm.zOrder", { id: "o1", action: "forward" })).result.track).toBe(1);
    expect((await run("openfilm.zOrder", { id: "o1", action: "backward" })).result.track).toBe(0);
    expect((await run("openfilm.zOrder", { id: "o1", action: "setTrack", track: 4 })).result.track).toBe(4);

    const rt = await run("openfilm.responsiveTime", { id: "o1", intro: 0.5, outro: 0.75 });
    expect(rt.ok).toBe(true);
    expect(rt.result.responsiveTime).toEqual({ intro: 0.5, outro: 0.75 });
    const badRt = await run("openfilm.responsiveTime", { id: "o1", intro: 4, outro: 4 });
    expect(badRt.ok).toBe(false);

    const pinRes = await run("openfilm.pin", {
      id: "o1",
      edge: "top-right",
      target: "frame",
      offset: [0.04, 0.06],
      applyPosition: true,
    });
    expect(pinRes.ok).toBe(true);
    expect(pinRes.result.item.x).toBe(0.96);
    expect(pinRes.result.item.y).toBe(0.06);

    expect(() => parseParams(['{"__proto__":{"polluted":true}}'])).toThrow();
    const trav = await run("text.preset.list", { dir: "../../outside" });
    expect(trav.ok).toBe(false);

    const expectRejects = async (promise) => {
      let err = null;
      try {
        await promise;
      } catch (e) {
        err = e;
      }
      expect(err).toBeTruthy();
    };

    for (const badName of ["constructor", "__proto__", "prototype", ".", ".."]) {
      await expectRejects(run("text.preset.save", { name: badName, style: { size: 40 } }));
      await expectRejects(run("text.preset.delete", { name: badName }));
    }
    expect((await run("text.preset.save", { name: "safe-one", style: { size: 42 } })).ok).toBe(true);
    expect((await run("text.preset.list", {})).result.custom.some((p) => p.name === "safe-one")).toBe(true);

    await run("text.add", { id: "t-key", from: 0, to: 1, text: "Safe" });
    for (const badKey of ["constructor", "__proto__", "prototype"]) {
      await expectRejects(
        run("text.upgradeToOverlay", { id: "t-key", asset: "text/looks/title", textKey: badKey }),
      );
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
