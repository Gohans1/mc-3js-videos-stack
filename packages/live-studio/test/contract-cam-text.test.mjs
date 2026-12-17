import assert from "node:assert/strict";
import { test } from "node:test";

import * as C from "../src/contract.ts";

const { CamTimeline, checkFilm, LightsTimeline, PlacedTimeline, ShotsTimeline, TextTimeline } = C;

const v3 = () => ({ isVector3: true });
const film = () => ({
  buildScene() {},
  applyEdit() {},
  DURATION: 10,
  SHOTS: [{ t: 0 }, { t: 4 }],
  SHOTS_OUT: [{ t: 0 }, { t: 4 }],
});
const draw = (tools) =>
  Object.assign(() => {}, {
    tools: {
      scene: { isObject3D: true },
      camera: { isCamera: true },
      look: v3(),
      free: { on: false, p: v3(), l: v3(), fov: 40 },
      ...tools,
    },
  });

test("cam keys & shots accept optics/hits/look/focus targets and contract-keys matches schema fields", () => {
  const camOk = (extra) =>
    CamTimeline.safeParse([{ t: 0, p: [0, 1.5, 4], l: [0, 1, 0], ...extra }]).success;
  for (const ok of [
    { mm: 35, fstop: 2.0, focus: 3.2, handheld: "THE_CLOSEUP", matchSpeed: true },
    {
      mm: 85,
      fstop: 0,
      focus: "Steve.head",
      handheld: { preset: "THE_CLOSEUP", amount: 0.5, speed: 1.2 },
    },
    { focus: { target: "desk.drawer", offset: [0, 0.2, 0] }, handheld: false, matchSpeed: false },
  ])
    assert.equal(camOk(ok), true);
  for (const b of [
    { mm: 0 },
    { fstop: -1.4 },
    { focus: 0 },
    { focus: "" },
    { handheld: "" },
    { handheld: { preset: "THE_CLOSEUP", amount: -0.2 } },
    { matchSpeed: "yes" },
  ])
    assert.equal(camOk(b), false);
  assert.equal(
    ShotsTimeline.safeParse([
      {
        t: 0,
        adjust: { look: "teal-amber", basic: { contrast: 12 } },
        hits: [{ t: 1.2, amount: 0.7, max: [2, 2, 1.5] }],
      },
    ]).success,
    true,
  );
  for (const b of [
    [{ t: 0, adjust: { look: "" } }],
    [{ t: 0, hits: [{ t: -0.5, amount: 0.5 }] }],
    [{ t: 0, hits: [{ t: 0.5, amount: -0.1 }] }],
  ])
    assert.equal(ShotsTimeline.safeParse(b).success, false);

  const mkNode = (name, kids = []) => {
    const n = {
      isObject3D: true,
      name,
      children: kids,
      getObjectByName: (q) => kids.find((c) => c.name === q) ?? null,
    };
    for (const k of kids) k.parent = n;
    return n;
  };
  const head = mkNode("head");
  const steve = mkNode("Steve", [head]);
  const drew = draw({
    scene: mkNode("", [steve]),
    objects: [[steve, "Steve"]],
    bones: { head },
    optics: {
      shot: 0,
      shotName: "Intro",
      mm: 50,
      fov: 39.6,
      fstop: 2.0,
      focusM: 2.5,
      focusTarget: "Steve.head",
      handheld: "THE_CLOSEUP",
      look: "teal-amber",
    },
  });
  const camAt = (focus) => [{ t: 0, p: [0, 1, 3], l: [0, 1, 0], focus }];
  assert.deepEqual(checkFilm(film(), drew, camAt("Steve.head")), []);
  assert.match(
    checkFilm(film(), draw({ optics: { shot: 0, mm: 0, fov: 39.6 } })).join(),
    /tools\.optics\.mm/,
  );
  assert.match(
    checkFilm(film(), drew, camAt("Steve.hed"), "custom/cam.json").join(),
    /custom\/cam\.json \[0\]\.focus.*did you mean "Steve\.head"/s,
  );
});

test("handheld schema accepts preset or kind and requires at least one", () => {
  const key = (extra) => ({ t: 0, p: [0, 1.5, 4], l: [0, 1, 0], ...extra });
  assert.equal(
    CamTimeline.safeParse([key({ handheld: { kind: "THE_CLOSEUP", amount: 0.4 } })]).success,
    true,
  );
  assert.equal(CamTimeline.safeParse([key({ handheld: { amount: 0.4 } })]).success, false);
});

test("checkFilm resolves object-labeled focus targets via findTarget and reports custom camTimeline path", () => {
  const chest = {
    isObject3D: true,
    name: "ChestNode",
    children: [],
    getObjectByName: () => null,
  };
  const room = {
    isObject3D: true,
    children: [chest],
    getObjectByName: (n) => (n === "ChestNode" ? chest : null),
  };
  chest.parent = room;
  const sceneObj = { isObject3D: true, children: [room], getObjectByName: () => null };
  room.parent = sceneObj;
  const camKey = { t: 0, p: [0, 1.5, 4], l: [0, 1, 0], focus: "Chest" };
  assert.deepEqual(
    checkFilm(film(), draw({ scene: sceneObj, objects: [[chest, "Chest"]] }), [camKey]),
    [],
  );
  assert.deepEqual(
    checkFilm(film(), draw({ scene: sceneObj, objects: [chest] }), [
      { ...camKey, focus: "ChestNode" },
    ]),
    [],
  );
  assert.match(
    checkFilm(
      film(),
      draw({ scene: sceneObj, objects: [[chest, "Chest"]] }),
      [{ ...camKey, focus: "Cheest" }],
      "custom/cam.json",
    ).join(),
    /custom\/cam\.json \[0\]\.focus/,
  );
});

test("TextTimeline strictly enforces built-in default preset for subtitles while allowing layout tweaks and preset: null non-subtitle graphics", () => {
  assert.equal(
    TextTimeline.safeParse({
      preset: "default",
      defaults: { y: 0.762 },
      items: [
        { from: 0, to: 1.5, text: "it was strange", x: 0.48, size: 72, safeArea: { bottom: 0.18 } },
        { from: 1.5, to: 2.5, text: "edge", safeArea: false },
        {
          kind: "text",
          preset: null,
          from: 2.5,
          to: 4.0,
          text: "FLOAT ARM",
          at: [1, 2, 3],
          font: "mono",
          weight: 700,
          stroke: { color: "#000000", width: 4, join: "miter", miterLimit: 4 },
          shadow: { color: "rgba(0,0,0,1)", blur: 0.015, x: 0.034, y: 0.034 },
          background: { color: "#142939", opacity: 0.84 },
        },
        {
          kind: "text",
          preset: null,
          from: 4.0,
          to: 5.0,
          text: "MISSING",
          shadow: false,
          stroke: null,
        },
        { kind: "arrow", from: 4.0, to: 5.0, color: "#ffdc53" },
      ],
    }).success,
    true,
  );
  assert.equal(
    TextTimeline.safeParse({
      items: [{ from: 0, to: 1, text: "missing kind without preset or defaults" }],
    }).success,
    false,
  );
  assert.equal(
    TextTimeline.safeParse({
      items: [
        { kind: "text", from: 0, to: 1, text: "un-preset subtitle", font: "dm-sans", size: 78 },
      ],
    }).success,
    false,
  );
  for (const bad of ["zack-d-films", "clean-caption", "doc-lower-third", "my-custom-sub"]) {
    assert.equal(
      TextTimeline.safeParse({ preset: bad, items: [{ from: 0, to: 1, text: "hi" }] }).success,
      false,
    );
    assert.equal(
      TextTimeline.safeParse({
        items: [{ kind: "text", preset: bad, from: 0, to: 1, text: "hi" }],
      }).success,
      false,
    );
  }
  assert.equal(
    TextTimeline.safeParse({
      preset: "default",
      defaults: { color: "#FFEEAA" },
      items: [{ from: 0, to: 1, text: "hi" }],
    }).success,
    false,
  );
  assert.equal(
    TextTimeline.safeParse({
      preset: "default",
      items: [{ from: 0, to: 1, text: "hi", font: "manrope" }],
    }).success,
    false,
  );
  assert.equal(
    TextTimeline.safeParse({
      preset: "default",
      items: [{ from: 0, to: 1, text: "hi", stroke: { color: "#111", width: 9 } }],
    }).success,
    false,
  );
  assert.equal(
    TextTimeline.safeParse({
      preset: "default",
      items: [{ from: 0, to: 1, text: "hi", stripPunctuation: false }],
    }).success,
    false,
  );
  assert.equal(
    TextTimeline.safeParse({
      preset: "default",
      defaults: { stripPunctuation: false },
      items: [{ from: 0, to: 1, text: "hi" }],
    }).success,
    false,
  );
  assert.equal(
    TextTimeline.safeParse({
      items: [
        { kind: "text", preset: null, from: 0, to: 1, text: "bad join", stroke: { join: "sharp" } },
      ],
    }).success,
    false,
  );
  assert.equal(
    TextTimeline.safeParse({
      items: [
        { kind: "text", from: 0, to: 1, text: "3D label", at: [0, 1, 2], font: "mono" },
        { kind: "text", from: 0, to: 1, text: "decor", read: false, font: "mono" },
      ],
    }).success,
    true,
  );
});

test("TextTimeline validates word highlight cues and allows highlightColor on default", () => {
  assert.equal(
    TextTimeline.safeParse({
      preset: "default",
      defaults: { highlightColor: "#ff6b6b" },
      items: [
        {
          from: 0.1,
          to: 1.2,
          text: "Why you can't",
          highlight: [
            [0.1, 0],
            [0.4, 1],
            [0.4, 2],
          ],
          highlightColor: "#ffe475",
        },
      ],
    }).success,
    true,
  );
  for (const bad of [
    { highlight: [[-0.1, 0]] },
    { highlight: [[0.2, -1]] },
    { highlight: [[0.2, 1.5]] },
    {
      highlight: [
        [0.5, 0],
        [0.4, 1],
      ],
    },
    { highlight: [[0.2]] },
    { highlightColor: "" },
  ]) {
    assert.equal(
      TextTimeline.safeParse({
        preset: "default",
        items: [{ from: 0, to: 1, text: "Why you", ...bad }],
      }).success,
      false,
    );
  }
});

test("timeline ordering errors pinpoint the inverted index, row id, and timestamps for cam, lights, placed, and shots", () => {
  const camRes = CamTimeline.safeParse([
    { id: "k0", t: 0, p: [0, 1, 3], l: [0, 1, 0] },
    { id: "k1", t: 5.1, p: [0, 1, 3], l: [0, 1, 0] },
    { id: "k2", t: 4.2, p: [0, 1, 3], l: [0, 1, 0] },
  ]);
  assert.equal(camRes.success, false);
  assert.deepEqual(camRes.error.issues[0].path, [2, "t"]);
  assert.match(
    camRes.error.issues[0].message,
    /camera keys must be in order of time.*k2.*4\.2 comes after 5\.1/,
  );

  const lightRes = LightsTimeline.safeParse([{ t: 2 }, { t: 1.5 }]);
  assert.equal(lightRes.success, false);
  const lightErr = lightRes.error.issues[0];
  const lightFlat = JSON.stringify(lightErr);
  assert.match(lightFlat, /lighting keys must be in order of time.*1\.5 comes after 2/);
  assert.match(lightFlat, /"path":\[1,"t"\]/);

  const placedRes = PlacedTimeline.safeParse({
    crate: {
      what: "block:minecraft:oak_planks",
      keys: [
        { t: 1, at: [0, 0, 0] },
        { t: 0.5, at: [1, 0, 0] },
      ],
    },
  });
  assert.equal(placedRes.success, false);
  assert.deepEqual(placedRes.error.issues[0].path, ["crate", "keys", 1, "t"]);
  assert.match(
    placedRes.error.issues[0].message,
    /placed keys must be in order of time.*0\.5 comes after 1/,
  );

  const shotsRes = ShotsTimeline.safeParse([
    { id: "s0", t: 0 },
    { id: "s1", t: 3 },
    { id: "s2", t: 3 },
  ]);
  assert.equal(shotsRes.success, false);
  assert.deepEqual(shotsRes.error.issues[0].path, [2, "t"]);
  assert.match(
    shotsRes.error.issues[0].message,
    /shots must start in order of time, each after the one before.*s2.*3 comes after 3/,
  );
});
