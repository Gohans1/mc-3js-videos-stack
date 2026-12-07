import { expect, test } from "bun:test";

import {
  counted,
  lookOf,
  makeTitles,
  mixColor,
  phaseOf,
  scrambled,
  TEXT_IN,
  TEXT_OUT,
  typed,
} from "../src/titles";

function installCanvasDoc(opts?: {
  onFillText?: (ctx: Record<string, unknown>, s: string) => void;
  onStrokeText?: (ctx: Record<string, unknown>) => void;
  onStroke?: () => void;
  onClip?: () => void;
  onFontLoad?: (css: string) => void;
  charWidth?: number;
}) {
  const prevDoc = (globalThis as { document?: unknown }).document;
  let measureCalls = 0;
  let fontLoaded: (() => void) | null = null;
  let removedListener: unknown = null;
  let addedListener: unknown = null;
  const canvas = { width: 0, height: 0, getContext: () => ctx };
  const ctx = new Proxy(
    {
      fillStyle: "",
      shadowColor: "",
      shadowBlur: 0,
      shadowOffsetX: 0,
      shadowOffsetY: 0,
      lineWidth: 1,
      lineJoin: "",
      miterLimit: 10,
      font: "",
      measureText: (s: string) => {
        measureCalls++;
        return { width: s.length * (opts?.charWidth ?? 14) };
      },
    } as Record<string, unknown>,
    {
      get: (o, k) => {
        if (k in o) return o[k as string];
        if (k === "fillText") return (s: string) => opts?.onFillText?.(o, s);
        if (k === "strokeText") return () => opts?.onStrokeText?.(o);
        if (k === "stroke") return () => opts?.onStroke?.();
        if (k === "clip") return () => opts?.onClip?.();
        return () => {};
      },
      set: (o, k, v) => ((o[k as string] = v), true),
    },
  );
  (globalThis as { document?: unknown }).document = {
    createElement: () => canvas,
    fonts: {
      load: async (css: string) => {
        opts?.onFontLoad?.(css);
      },
      addEventListener: (ev: string, fn: () => void) => {
        if (ev === "loadingdone") {
          fontLoaded = fn;
          addedListener = fn;
        }
      },
      removeEventListener: (ev: string, fn: unknown) => {
        if (ev === "loadingdone") removedListener = fn;
      },
    },
  };
  return {
    canvas,
    getMeasureCalls: () => measureCalls,
    triggerFontLoad: () => fontLoaded?.(),
    getListeners: () => ({ added: addedListener, removed: removedListener }),
    restore: () => {
      (globalThis as { document?: unknown }).document = prevDoc;
    },
  };
}

test("phaseOf, typed, counted, scrambled, mixColor, and hold step semantics", () => {
  expect(phaseOf({ from: 2, to: 5 }, 1.99)).toBeNull();
  expect(phaseOf({ from: 2, to: 5 }, 2)).toEqual({ in: 1, out: 1 });
  expect(phaseOf({ from: 2, to: 5 }, 5)).toBeNull();
  expect(
    phaseOf({ from: 2, to: 5, in: { fx: "fade", len: 1 }, out: { fx: "fade", len: 0.5 } }, 4.75)!
      .out,
  ).toBeCloseTo(0.5, 9);
  expect(
    phaseOf({ from: 0, to: 1, in: { fx: "fade", len: 1.5 }, out: { fx: "fade", len: 0.5 } }, 0.875)!
      .out,
  ).toBeCloseTo(0.5, 9);

  expect(typed("Sealed room", 0)).toBe("");
  expect(typed("a😀b", 0.5)).toBe("a😀");
  expect(typed("ảb", 0.34)).toBe("ả");

  expect(counted("1,200 users and 40%", 0.5)).toBe("600 users and 20%");
  expect(counted("3.5x faster", 0)).toBe("0.0x faster");
  expect(counted("no digits here", 0.3)).toBe("no digits here");

  const sample = "SEALED 😀 42";
  expect(scrambled(sample, 1, 7)).toBe(sample);
  const mid = scrambled(sample, 0.35, 7);
  expect(mid).toBe(scrambled(sample, 0.35, 7));
  expect(mid.includes("\uD83D") && !mid.includes("😀")).toBe(false);
  expect(Array.from(mid)[6]).toBe(" ");

  expect(mixColor("#ff6b2c", "#ffffff", 0)).toBe("rgb(255, 107, 44)");
  expect(mixColor("RebeccaPurple", "white", 0)).toBe("rgb(102, 51, 153)");
  expect(mixColor("not-a-color", "#ffffff", Number.NaN)).toMatch(/^rgb\(\d+, \d+, \d+\)$/);

  const holdAt = (p: number, hold?: number) =>
    lookOf({ kind: "text", in: { fx: "fade", len: 0.5, hold } }, { in: p, out: 1 }).alpha;
  expect(holdAt(0.1, 2)).toBe(holdAt(0, 2));
  expect(holdAt(0.2, 2)).toBeCloseTo(holdAt(2 / 15), 6);
  expect(holdAt(0.2)).toBeGreaterThan(holdAt(0.2, 2));
});

test("lookOf voices settle at p=1, respect stagger flags, compose dual slots, and run custom voices", () => {
  for (const v of TEXT_IN) {
    const settled = lookOf({ kind: "text", in: { fx: v.id, len: v.len } }, { in: 1, out: 1 });
    expect(settled).toMatchObject({
      alpha: 1,
      dx: 0,
      dy: 0,
      rot: 0,
      scaleX: 1,
      scaleY: 1,
      blur: 0,
      show: 1,
      echo: 0,
    });
  }
  for (const [side, voices] of [
    ["in", TEXT_IN],
    ["out", TEXT_OUT],
  ] as const) {
    for (const v of voices) {
      const look = (stagger: number) =>
        lookOf({ kind: "text", [side]: { fx: v.id, len: 1, stagger } }, { in: 0.5, out: 0.5 });
      expect(Boolean(v.stagger), v.id).toBe(
        JSON.stringify(look(0.1)) !== JSON.stringify(look(0.9)),
      );
    }
  }
  const both = lookOf(
    {
      kind: "text",
      from: 0,
      to: 3,
      text: "A\nB",
      in: { fx: "wordRise", len: 0.6 },
      out: { fx: "clipDrop", len: 0.4 },
    },
    { in: 0.4, out: 0.4 },
  );
  expect(both.wordMode).toBe("wordRise");
  expect(both.clip).toEqual({ kind: "line" });
  expect(
    lookOf({ kind: "text", in: { fx: "hueSweepIn", len: 0.5 } }, { in: 1, out: 1 }).sweepAt,
  ).toBe(-1);

  const custom = lookOf(
    { kind: "text", in: { fx: "orbitTilt" } },
    { in: 0.5, out: 1 },
    {
      text: {
        in: [
          {
            id: "orbitTilt",
            title: "Orbit",
            len: 0.5,
            cat: "Clean",
            step: (st, p) => {
              st.rot += (1 - p) * 24;
            },
          },
        ],
      },
    },
  );
  expect(custom.rot).toBeCloseTo(12, 5);
});

test("makeTitles caches text measurement, invalidates on visual edits/fonts, loads film fonts, and cleans up on disposeTitles", async () => {
  const filled: string[] = [];
  const doc = installCanvasDoc({
    charWidth: 12,
    onFillText: (ctx, s) => filled.push(`${ctx.fillStyle}:${ctx.font}:${s}`),
  });
  try {
    const pixel = { id: "pixel", title: "Pixel", css: "'Pixel Film', monospace" };
    const draw = makeTitles({ autoClear: true, render() {} }, 1920, 1080, {
      fonts: [pixel],
      items: [
        {
          kind: "text",
          from: 0,
          to: 4,
          text: "Chapter 1\nSealed Room",
          size: 56,
          font: "pixel",
          color: "#fff",
          in: { fx: "type", len: 2 },
        },
      ],
    });
    await draw.ready;
    expect(draw.fonts.map((f: { id: string }) => f.id)).toContain("pixel");

    const it: Record<string, unknown> = {
      kind: "text",
      from: 0,
      to: 4,
      text: "Chapter 1\nSealed Room",
      size: 56,
      font: "pixel",
      color: "#fff",
      in: { fx: "type", len: 2 },
    };
    for (let f = 0; f < 20; f++) draw([it], f / 30);
    expect(doc.getMeasureCalls()).toBe(2);
    expect(filled.some((x) => x.includes("'Pixel Film'"))).toBe(true);

    it.color = "#ff5500";
    draw([it], 2.1);
    expect(doc.getMeasureCalls()).toBe(2);
    it.text = "Chapter 2";
    draw([it], 2.2);
    expect(doc.getMeasureCalls()).toBe(3);
    doc.triggerFontLoad();
    draw([it], 2.3);
    expect(doc.getMeasureCalls()).toBe(4);

    draw.disposeTitles();
    const { added, removed } = doc.getListeners();
    expect(added).not.toBeNull();
    expect(removed).toBe(added);
  } finally {
    doc.restore();
  }
});

test("makeTitles draws shadows, skips zero-width strokes, supersamples 720p, rejects custom presets, and supports custom shapes", () => {
  const events: {
    shadows: Array<Record<string, unknown>>;
    strokeCalls: number;
    customCalls: number;
  } = {
    shadows: [],
    strokeCalls: 0,
    customCalls: 0,
  };
  const doc = installCanvasDoc({
    onFillText: (ctx) =>
      events.shadows.push({
        color: ctx.shadowColor,
        blur: ctx.shadowBlur,
        x: ctx.shadowOffsetX,
        y: ctx.shadowOffsetY,
      }),
    onStrokeText: () => events.strokeCalls++,
  });
  try {
    const titlesDoc = {
      preset: "zack-d-films",
      items: [{ from: 0, to: 2, text: "it was strange" }],
    };
    const draw = makeTitles({ autoClear: true, render() {} }, 720, 1280, {
      doc: titlesDoc,
      shapes: { customCallout: { draw: () => events.customCalls++ } },
    });
    expect(doc.canvas.width).toBe(1080);
    expect(doc.canvas.height).toBe(1920);
    expect(draw.presets.map((p: { id: string }) => p.id)).toEqual(["zack-d-films"]);
    expect(() =>
      makeTitles({ autoClear: true, render() {} }, 720, 1280, {
        doc: titlesDoc,
        presets: [{ id: "custom-sub", title: "Custom", tip: "No", style: {} }],
      }),
    ).toThrow(/custom presets are not allowed/);

    const noStroke = {
      kind: "text",
      from: 0,
      to: 2,
      text: "hi",
      size: 100,
      stroke: { color: "#000", width: 0 },
      shadow: { color: "rgba(0,0,0,0.9)", blur: 0.05, x: 0.04, y: 0.05 },
    };
    draw([noStroke], 1);
    expect(events.strokeCalls).toBe(0);
    expect(events.shadows.at(-1)).toEqual({ color: "rgba(0,0,0,0.9)", blur: 5, x: 4, y: 5 });

    const custom = { kind: "customCallout", from: 0, to: 3, w: 384, h: 216 };
    draw([custom], 0.5);
    draw([custom], 0.5);
    expect(events.customCalls).toBe(1);
    (custom as Record<string, unknown>).badge = "UPDATED";
    draw([custom], 0.5);
    expect(events.customCalls).toBe(2);
    const boxes = draw.boxes([custom], 1);
    expect(boxes[0].box[2] - boxes[0].box[0]).toBeCloseTo(384 / 1080, 4);
    expect(boxes[0].box[3] - boxes[0].box[1]).toBeCloseTo(216 / 1920, 4);
  } finally {
    doc.restore();
  }
});

test("titles-catalog resolves zack-d-films only, preset:null opt-out, fontsFor, and bridgeSeamlessGaps", async () => {
  const { FONTS, fontsFor, resolveTextItem, resolveTextItems, TEXT_PRESET_IDS, textPresetOf } =
    await import("../src/titles-catalog");
  expect(TEXT_PRESET_IDS).toEqual(["zack-d-films"]);
  expect(textPresetOf("clean-caption")).toBeNull();
  expect(textPresetOf("doc-lower-third")).toBeNull();
  expect(fontsFor([{ font: "serif" }, { text: "a" }, { font: "serif" }]).map((f) => f.id)).toEqual([
    "sans",
    "serif",
  ]);
  expect(fontsFor([{ font: "serif", out: { fx: "fontCycle" } }])).toEqual(FONTS);
  expect(fontsFor({ preset: "zack-d-films", items: [{ text: "hello" }] }).map((f) => f.id)).toEqual(
    ["tahoma"],
  );

  const doc = {
    preset: "zack-d-films",
    defaults: { color: "#FFEEAA", stroke: { width: 6 } },
    items: [],
  };
  const merged = resolveTextItem(
    { from: 0, to: 1, text: "test", stroke: { color: "#111111" } },
    doc,
  );
  expect(merged).toMatchObject({ kind: "text", font: "tahoma", weight: 700, color: "#FFEEAA" });
  expect(merged.stroke).toEqual({ color: "#111111", width: 6, join: "miter", miterLimit: 4 });
  expect(
    resolveTextItem({ from: 0, to: 1, text: "clean", shadow: false, stroke: null }, doc).stroke,
  ).toBeUndefined();
  expect(resolveTextItem({ kind: "arrow", from: 0, to: 1 }, doc).color).toBeUndefined();
  expect(
    resolveTextItem(
      { from: 0, to: 1, text: "still", in: { fx: "none" } },
      { defaults: { kind: "text", in: { fx: "fade", len: 0.4 } }, items: [] },
    ).in,
  ).toBeUndefined();

  const detached = resolveTextItem(
    { preset: null, from: 0, to: 1, text: "Dr. Chen", font: "mono", align: "left" },
    { preset: "zack-d-films", defaults: { y: 0.76 }, items: [] },
  );
  expect(detached).toMatchObject({ kind: "text", font: "mono", align: "left" });
  expect([detached.y, detached.stroke, detached.bold, detached.safeArea]).toEqual([
    undefined,
    undefined,
    undefined,
    undefined,
  ]);

  const bridged = resolveTextItems({
    preset: "zack-d-films",
    items: [
      { from: 0, to: 0.534, text: "She jumped" },
      { from: 0.2, to: 2.0, y: 0.2, text: "30,000 FT" },
      { from: 0.567, to: 1.2, text: "from a plane" },
      { from: 1.233, to: 1.8, text: "wrong clock", timebase: "heard" },
      { from: 1.234, to: 2.0, text: "and survived" },
    ],
  });
  expect([bridged[0].to, bridged[1].to, bridged[2].to]).toEqual([0.567, 2.0, 1.234]);

  const drawn: string[] = [];
  const canvasDoc = installCanvasDoc({ onFillText: (_ctx, s) => drawn.push(s) });
  try {
    const draw = makeTitles({ autoClear: true, render() {} }, 1080, 1920);
    const gapDoc = {
      preset: "zack-d-films",
      items: [
        { from: 0.0, to: 0.534, text: "She jumped" },
        { from: 0.567, to: 1.2, text: "from a plane" },
        { from: 1.5, to: 2.0, text: "after pause", seamlessGap: 0 },
        { from: 2.033, to: 2.5, text: "after opt-out" },
      ],
    };
    draw(gapDoc, 17 / 30);
    expect(drawn).toEqual(["She jumped"]);
    drawn.length = 0;
    draw(gapDoc, 1.35);
    expect(drawn).toEqual([]);
  } finally {
    canvasDoc.restore();
  }
});

test("makeTitles highlights the active spoken word in #ffe475 across lines, redraws on word change, and respects overrides and existing runs", async () => {
  const { DEFAULT_HIGHLIGHT_COLOR, applyWordHighlight } = await import("../src/titles");
  expect(DEFAULT_HIGHLIGHT_COLOR).toBe("#ffe475");

  const prevDoc = (globalThis as { document?: unknown }).document;
  const painted: string[] = [];
  let clearCount = 0;
  const ctx = {
    font: "",
    letterSpacing: "",
    textBaseline: "",
    textAlign: "",
    fillStyle: "",
    strokeStyle: "",
    globalAlpha: 1,
    filter: "none",
    shadowColor: "",
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    lineWidth: 1,
    lineJoin: "",
    lineCap: "",
    miterLimit: 4,
    setTransform() {},
    clearRect() {
      clearCount++;
    },
    save() {},
    restore() {},
    translate() {},
    rotate() {},
    scale() {},
    beginPath() {},
    roundRect() {},
    fill() {},
    strokeText() {},
    moveTo() {},
    lineTo() {},
    stroke() {},
    ellipse() {},
    fillText(s: string) {
      painted.push(`${this.fillStyle}:${s}`);
    },
    measureText(s: string) {
      return { width: s.length * 12 };
    },
  };
  (globalThis as { document?: unknown }).document = {
    createElement: () => ({ width: 0, height: 0, getContext: () => ctx }),
    fonts: { load: async () => {}, addEventListener() {} },
  };
  try {
    const doc = {
      preset: "zack-d-films",
      items: [
        {
          from: 0,
          to: 2,
          text: "Why you\ncan't",
          highlight: [
            [0.5, 0],
            [1.0, 1],
            [1.5, 2],
          ],
        },
      ],
    };
    const draw = makeTitles({ autoClear: true, render() {} }, 1080, 1920, { doc });

    draw(doc, 0.2);
    expect(painted).toEqual(["#FFFFFF:Why you", "#FFFFFF:can't"]);

    painted.length = 0;
    draw(doc, 0.5);
    expect(painted).toEqual(["#ffe475:Why", "#FFFFFF: you", "#FFFFFF:can't"]);

    painted.length = 0;
    draw(doc, 1.0);
    expect(painted).toEqual(["#FFFFFF:Why ", "#ffe475:you", "#FFFFFF:can't"]);

    painted.length = 0;
    draw(doc, 1.5);
    expect(painted).toEqual(["#FFFFFF:Why you", "#ffe475:can't"]);

    const clearsBefore = clearCount;
    draw(doc, 1.6);
    expect(clearCount).toBe(clearsBefore);

    const custom = applyWordHighlight(
      {
        text: "Bold word",
        highlightColor: "#ff6b6b",
        runs: [{ start: 0, end: 4, bold: true }],
        highlight: [
          [0, 0],
          [0.5, 99],
        ],
      },
      0.1,
    );
    expect(custom.runs).toEqual([
      { start: 0, end: 4, bold: true },
      { start: 0, end: 4, color: "#ff6b6b" },
    ]);
    const outOfRange = applyWordHighlight(
      {
        text: "Bold word",
        highlightColor: "#ff6b6b",
        runs: [{ start: 0, end: 4, bold: true }],
        highlight: [
          [0, 0],
          [0.5, 99],
        ],
      },
      0.6,
    );
    expect(outOfRange.runs).toEqual([{ start: 0, end: 4, bold: true }]);
  } finally {
    (globalThis as { document?: unknown }).document = prevDoc;
  }
});
