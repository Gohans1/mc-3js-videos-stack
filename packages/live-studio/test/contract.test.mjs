import assert from "node:assert/strict";
import { test } from "node:test";

import { ADJUSTMENTS } from "film-stage/grade-color";

import * as C from "../src/contract.ts";

const {
  CamTimeline,
  checkFiles,
  checkFilm,
  Edit,
  Grade,
  KeyFile,
  ShotsTimeline,
  SoundProcess,
  SoundTimeline,
  StudioConfig,
  TextTimeline,
  TimingTimeline,
  Trials,
} = C;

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

test("shot adjustments, curves, HSL, wheels, and transitions validate bounds", () => {
  const parseAdj = (adjust) => ShotsTimeline.safeParse([{ t: 0, adjust }]).success;
  assert.equal(
    parseAdj({ enabled: true, basic: { exposure: 25, vignette: -100, sharpen: 100 } }),
    true,
  );
  assert.equal(parseAdj({ enabled: true, basic: { temp: Infinity } }), false);
  assert.equal(parseAdj({ enabled: true, basic: { exposure: "20" } }), false);
  assert.equal(
    parseAdj({
      curves: {
        luma: [
          [0, 0],
          [0.5, 0.8],
          [1, 1],
        ],
      },
      hsl: { green: { saturation: -100 } },
    }),
    true,
  );
  for (const pts of [
    [[0, 0]],
    [
      [1, 1],
      [0, 0],
    ],
    [
      [0, -1],
      [1, 1],
    ],
  ])
    assert.equal(parseAdj({ curves: { red: pts } }), false);
  assert.equal(parseAdj({ hsl: { blue: { hue: 101 } } }), false);
  assert.equal(
    parseAdj({ wheels: { mode: "log", offset: { rgb: [0.1, -0.1, 0], saturation: 50 } } }),
    true,
  );
  for (const w of [
    { amount: 101 },
    { mode: "invalid" },
    { shadows: { rgb: [0, 0, 2] } },
    { offset: { saturation: -1 } },
  ])
    assert.equal(parseAdj({ wheels: w }), false);

  const parseTr = (transition) => ShotsTimeline.safeParse([{ t: 0 }, { t: 4, transition }]).success;
  for (const ok of [
    { fx: "dissolve", len: 1 },
    { fx: "lumaMelt", len: 0.65, ease: "glide", feather: 0.35, flip: true, customUniform: 2 },
    { fx: "customPortal", len: 0.8, ease: [0.2, 0, 0, 1] },
  ]) {
    assert.equal(parseTr(ok), true);
  }
  for (const bad of [
    { fx: "", len: 1 },
    { fx: "black", len: 0 },
    { fx: "wipe", len: Infinity },
    { fx: "lumaMelt", len: 0.5, feather: 1.5 },
  ])
    assert.equal(parseTr(bad), false);
});

test("checkFiles validates missing beat times, duplicate option ids, and reserved 'off' id", () => {
  const [beatErr] = checkFiles({
    "src/edit.json": [
      Edit,
      JSON.stringify({
        voice: { edits: {}, warp: [] },
        beats: { spin: { title: "spin", dur: 1, kind: "motion", sounds: [] } },
      }),
    ],
  });
  assert.match(beatErr, /^src\/edit\.json.*beats\.spin\.at/s);
  const mkTrial = (idA) =>
    JSON.stringify({
      hum: {
        title: "hum",
        kind: "stem",
        from: 0,
        to: 5,
        options: [
          { id: idA, title: "A", files: ["/a.webm"] },
          { id: "a", title: "B", files: ["/b.webm"] },
        ],
      },
    });
  assert.match(checkFiles({ trials: [Trials, mkTrial("a")] })[0], /option ids must differ/);
  assert.match(checkFiles({ trials: [Trials, mkTrial("off")] })[0], /studio's Off chip/);
  assert.deepEqual(checkFiles({ trials: [Trials, undefined] }), []);
});

test("checkFilm validates draw tools, shot order, checks, keyEases, targets, and home", () => {
  assert.deepEqual(checkFilm(film(), draw()), []);
  assert.match(checkFilm(film(), draw({ camera: undefined })).join(), /tools\.camera/);
  assert.match(
    checkFilm({ ...film(), SHOTS_OUT: [{ t: 4 }, { t: 0 }] }, draw()).join(),
    /in order of time/,
  );
  assert.deepEqual(checkFilm(film(), Object.assign(draw(), { checks: { slide: () => [] } })), []);
  assert.match(
    checkFilm(film(), Object.assign(draw(), { checks: { slide: "0,108" } })).join(),
    /checks\.slide/,
  );

  const withEase = (names) =>
    Object.assign(draw(), {
      eases: { linear: (t) => t },
      keyEases: [{ edit: "steve", path: ["moves"], names }],
    });
  assert.deepEqual(checkFilm(film(), withEase(["linear"])), []);
  assert.match(checkFilm(film(), withEase(["missing"])).join(), /keyEases/);

  const target = {
    id: "steve",
    title: "Steve",
    objects: [{ isObject3D: true }],
    rows: [{ edit: "steve", path: [] }],
  };
  const transform = {
    row: target.rows[0],
    axes: { translate: [true, false, false] },
    read() {},
    write() {},
  };
  assert.deepEqual(checkFilm(film(), draw({ targets: [{ ...target, transform }] })), []);
  assert.match(
    checkFilm(film(), draw({ targets: [target, target] })).join(),
    /target ids must differ/,
  );
  assert.match(
    checkFilm(film(), draw({ targets: [{ ...target, objects: ["steve"] }] })).join(),
    /targets.*objects/,
  );
  assert.match(
    checkFilm(
      film(),
      draw({ targets: [{ ...target, transform: { ...transform, write: "missing" } }] }),
    ).join(),
    /transform.*write/,
  );
  assert.deepEqual(
    checkFilm(film(), draw({ home: { p: [2.5, 1.6, 3], l: [2.5, 1.4, 0], fov: 60 } })),
    [],
  );
  assert.match(checkFilm(film(), draw({ home: { p: [2.5, 1.6, 3] } })).join(), /tools\.home\.l/);
});

test("shot animations validate Cinetic curves, Bezier tuples, seam toggle, and bounds", () => {
  const chkShots = (anim) =>
    checkFiles({
      "src/timeline/shots.json": [ShotsTimeline, JSON.stringify([{ t: 0 }, { t: 4, anim }])],
    });
  assert.deepEqual(
    chkShots({
      in: { fx: "rush", len: 1, curve: "whip", flip: true, optics: 0.5, seam: false },
      out: { fx: "carryLaunch", len: 0.45, curve: [0.2, 0, 0, 1], k: 0 },
      combo: { fx: "push", k: -1, delay: 0.45 },
    }),
    [],
  );
  assert.match(chkShots({ out: { fx: "fade", len: -1 } })[0], /anim/);
  assert.match(chkShots({ in: { len: 1 } })[0], /fx/);
  for (const bad of [
    { fx: "push", curve: "" },
    { fx: "push", curve: [2, 0, 0, 1] },
    { fx: "push", flip: "yes" },
    { fx: "rush", seam: "no" },
    { fx: "rush", optics: 1.5 },
    { fx: "push", k: "strong" },
  ]) {
    assert.equal(ShotsTimeline.safeParse([{ t: 0 }, { t: 4, anim: { in: bad } }]).success, false);
  }
});

test("velocity and text timelines validate accents, annotation shapes, presets, and custom AI kinds", () => {
  const vel0 = {
    from: 0,
    to: 4,
    music: "beat",
    beats: [0.5, 1.5],
    effect: "hitPunch",
    frequency: 1,
    speed: "fast",
    intensity: 80,
  };
  assert.equal(TimingTimeline.safeParse({ velocity: [vel0] }).success, true);
  assert.equal(
    TimingTimeline.safeParse({
      velocity: [{ ...vel0, effect: "customStrobe", customGain: 1.2 }],
    }).success,
    true,
  );
  const timingWithCustom = {
    note: "film timing",
    main: [{ id: "m1", kind: "clip", sourceFrom: 0, sourceTo: 4, tag: "a" }],
    speeds: [{ from: 0, to: 4, rate: 1, tag: "s" }],
    freezes: [{ at: 2, duration: 1, tag: "f" }],
    cuts: [{ from: 1, to: 1.5, tag: "c" }],
    gaps: [{ from: 3, to: 3.5, tag: "g" }],
    layers: { base: { custom: true }, changes: [{ before: { custom: 1 }, after: { custom: 2 } }] },
  };
  assert.deepEqual(TimingTimeline.parse(timingWithCustom), timingWithCustom);
  assert.equal(TimingTimeline.safeParse({ velocity: [{ ...vel0, effect: "" }] }).success, false);

  assert.equal(
    TextTimeline.safeParse({
      items: [
        {
          kind: "text",
          preset: null,
          from: 0,
          to: 3,
          text: "ACT I",
          in: { fx: "inkIn", len: 0.6, ease: "glide", stagger: 0.5, tint: "#38BDF8" },
          out: { fx: "wordDropOut", len: 0.4, stagger: 0.35 },
        },
        { kind: "box", from: 0.5, to: 2.5, w: 320, h: 180, in: { fx: "spinDraw", len: 0.5 } },
        { kind: "bracket", from: 0.5, to: 2.5, w: 280, h: 160 },
        { kind: "underline", from: 1, to: 3, size: 240 },
        { kind: "customCallout", from: 1, to: 2.5, badge: "AI" },
      ],
    }).success,
    true,
  );
  assert.equal(
    TextTimeline.safeParse({
      items: [{ kind: "text", preset: null, from: 0, to: 2, in: { fx: "inkIn", stagger: 1.4 } }],
    }).success,
    false,
  );
  for (const bad of [
    { items: [{ kind: "", from: 0, to: 2 }] },
    { items: [{ from: 0, to: 1, text: "missing kind" }] },
    { items: [{ kind: "text", from: 0, to: 2, in: { fx: "inkIn", stagger: 1.4 } }] },
    { preset: "zack-d-films", items: [{ from: 0, to: 1, text: "bad", stroke: { join: "sharp" } }] },
  ])
    assert.equal(TextTimeline.safeParse(bad).success, false);
  const held = (hold) =>
    TextTimeline.safeParse({
      items: [{ kind: "text", preset: null, from: 0, to: 2, in: { fx: "counter", len: 1, hold } }],
    }).success;
  assert.deepEqual([held(2), held(0), held(2.5)], [true, false, false]);
});

test("a time written as text, as 0:50, is answered with the seconds it should be", () => {
  const [text] = checkFiles({
    "src/timeline/audio.json": [
      SoundTimeline,
      JSON.stringify({
        beds: [],
        sfx: [
          { at: 1, name: "door", gain: 0 },
          { at: "0:50", name: "slam", gain: 0 },
        ],
      }),
    ],
  });
  assert.match(
    text,
    /seconds as a number, like 50 for 0:50; got the text "0:50"\n\s+→ at sfx\[1\]\.at/,
  );
});

test("SoundTimeline & audioFilter allowlist safe filters, pan/try/bounds and reject injection/file-I/O", () => {
  const bed = {
    name: "room_hum",
    from: 0,
    to: 12,
    gain: -6,
    fadeIn: 0.2,
    fadeOut: 1,
    pan: -0.5,
    filters: ["lowpass=f=1800:poles=2"],
    try: ["hum_lowfreq"],
  };
  const sfx = {
    at: 1.5,
    name: "cabinet_rustle",
    gain: -2.2,
    pan: 0.4,
    filters: ["highpass=f=120"],
    try: ["cabinet_rustle_crumple"],
  };
  const validAudio = {
    narration: "narration",
    voice: false,
    lufs: -14.3,
    drive: 9,
    beds: [bed],
    sfx: [sfx],
  };
  assert.equal(SoundTimeline.safeParse(validAudio).success, true);
  assert.equal(
    StudioConfig.safeParse({ soundSources: { narration: "assets/public/agent/full_voice.wav" } })
      .success,
    true,
  );
  assert.equal(StudioConfig.safeParse({ soundSources: { "..": "../secret.wav" } }).success, false);
  for (const bad of [
    { ...validAudio, beds: [{ ...bed, name: ".." }] },
    { ...validAudio, beds: [{ ...bed, try: ["../escape"] }] },
    { ...validAudio, beds: [{ ...bed, filters: ["volume=1;amovie=/etc/passwd"] }] },
    { ...validAudio, sfx: [{ ...sfx, filters: ["amovie=foo.wav"] }] },
    { ...validAudio, sfx: [{ ...sfx, pan: 2 }] },
    { ...validAudio, drive: "9;amovie=x" },
    { beds: [{ ...bed, to: 100000 }], sfx: [] },
  ])
    assert.equal(SoundTimeline.safeParse(bad).success, false);
  const withFilter = (f) =>
    SoundTimeline.safeParse({ beds: [], sfx: [{ at: 0, name: "tap", gain: 0, filters: [f] }] })
      .success;
  for (const ok of ["lowpass=f=2500:poles=2", "acompressor=threshold=-18dB:ratio=3"])
    assert.equal(withFilter(ok), true);
  for (const unsafe of [
    "firequalizer=dumpfile=x.txt",
    "whisper=model=g.bin:destination=o.txt",
    "arnndn=m=m.rnnn",
    "sofalizer=sofa=h.sofa",
    "aloop=loop=-1:size=2000000000",
  ])
    assert.equal(withFilter(unsafe), false);
  assert.equal(
    SoundProcess.safeParse({ name: "tap", start: 0, duration: 120, loop: false }).success,
    true,
  );
  assert.equal(
    SoundProcess.safeParse({ name: "tap", start: 0, duration: 10000, loop: true }).success,
    false,
  );
});

test("ADJUSTMENTS, Edit.end, and KeyFile timestamp validation", () => {
  const basic = Grade.shape.basic.unwrap().shape;
  assert.deepEqual(Object.keys(basic).sort(), ADJUSTMENTS.map((a) => a.id).sort());
  for (const a of ADJUSTMENTS) {
    assert.equal(basic[a.id].safeParse(a.min).success, true, a.id);
    assert.equal(basic[a.id].safeParse(a.min - 1).success, false, a.id);
  }
  assert.equal(
    Edit.safeParse({ voice: { edits: {}, warp: [] }, beats: {}, end: 12.5 }).success,
    true,
  );
  for (const bad of ["10", 0, -1])
    assert.equal(
      Edit.safeParse({ voice: { edits: {}, warp: [] }, beats: {}, end: bad }).success,
      false,
    );
  const paths = (v) => {
    const r = KeyFile.safeParse(v);
    return r.success ? [] : r.error.issues.map((i) => i.path.join("."));
  };
  assert.deepEqual(paths({ moves: [{ t: "0", x: 0 }, { x: 1 }] }), ["moves.0.t", "moves.1.t"]);
  assert.deepEqual(paths({ title: { t: "intro" }, list: ["a", "b"], props: [{ id: "cup" }] }), []);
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

test("TextTimeline strictly enforces built-in zack-d-films preset for subtitles while allowing layout tweaks and preset: null non-subtitle graphics", () => {
  assert.equal(
    TextTimeline.safeParse({
      preset: "zack-d-films",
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
  for (const bad of ["clean-caption", "doc-lower-third", "my-custom-sub"]) {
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
      preset: "zack-d-films",
      defaults: { color: "#FFEEAA" },
      items: [{ from: 0, to: 1, text: "hi" }],
    }).success,
    false,
  );
  assert.equal(
    TextTimeline.safeParse({
      preset: "zack-d-films",
      items: [{ from: 0, to: 1, text: "hi", font: "manrope" }],
    }).success,
    false,
  );
  assert.equal(
    TextTimeline.safeParse({
      preset: "zack-d-films",
      items: [{ from: 0, to: 1, text: "hi", stroke: { color: "#111", width: 9 } }],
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

test("TextTimeline validates word highlight cues and allows highlightColor on zack-d-films", () => {
  assert.equal(
    TextTimeline.safeParse({
      preset: "zack-d-films",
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
        preset: "zack-d-films",
        items: [{ from: 0, to: 1, text: "Why you", ...bad }],
      }).success,
      false,
    );
  }
});
