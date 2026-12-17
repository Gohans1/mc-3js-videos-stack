import { expect, test } from "bun:test";
import * as THREE from "three";

import { MOODS, mouthAt } from "../src/player";
import {
  blendFace,
  cuteFace,
  drawToonFace,
  drawToonMarks,
  EXPRESSION_GROUPS,
  EXPRESSIONS,
  feel,
  FEELINGS,
  fromGame,
  mix,
  resolveFace,
  talk,
  TOON,
  toonLandmarks,
  wearToonFace,
  withBlink,
} from "../src/toon-face";

const anyCanvas = () =>
  new Proxy({} as Record<string | symbol, unknown>, {
    get: (t, k) => (k in t ? t[k] : () => ({ addColorStop() {} })),
  }) as unknown as CanvasRenderingContext2D;

test("resolveFace handles side overrides, preset inheritance, and refuses unknown fields or prototype keys", () => {
  const side = resolveFace({ eye: { open: 0.5 }, L: { eye: { open: 0 } } });
  expect(side.eyes.L.open).toBe(0);
  expect(side.eyes.R.open).toBe(0.5);

  const fromLaugh = resolveFace({ from: "laugh", mouth: { tongue: 0 } });
  expect(fromLaugh.mouth.tongue).toBe(0);
  expect(fromLaugh.mouth.open).toBe(resolveFace("laugh").mouth.open);

  expect(() => resolveFace({ eye: { opne: 1 } } as never)).toThrow("eye.opne");
  expect(() => resolveFace("laugh-hard")).toThrow("laugh");
  for (const name of ["constructor", "__proto__"]) {
    expect(() => resolveFace(name)).toThrow(`no expression "${name}"`);
    expect(() => feel(name, 1)).toThrow(`no feeling or expression "${name}"`);
  }
});

test("blendFace and mix interpolate numbers, extras, layered deltas, and switch enum shapes at midpoint", () => {
  const a = resolveFace({ eye: { shape: "eye" }, mouth: { open: 0 } });
  const b = resolveFace({ eye: { shape: "heart" }, mouth: { open: 1 }, extras: { vein: 1 } });
  expect(blendFace(a, b, 0.49).eyes.L.shape).toBe("eye");
  const half = blendFace(a, b, 0.5);
  expect(half.mouth.open).toBeCloseTo(0.5);
  expect(half.eyes.L.shape).toBe("heart");
  expect(half.extras.vein).toBeCloseTo(0.5);

  const layered = mix([{ mouth: { open: 0.5 } }, 0.5], [{ brow: { y: 0.3 } }, 1]);
  expect(layered.mouth.open).toBeCloseTo(0.25);
  expect(layered.brows.L.y).toBeCloseTo(0.3);
});

test("fromGame and talk map blinks, mood curves, visemes, P/B/M closures, and rest frames", () => {
  expect(fromGame(MOODS.neutral, mouthAt([], 0), 1, [0, 0]).eyes.L.open).toBe(0);
  expect(fromGame(MOODS.happy, mouthAt([], 0), 0, [0, 0]).mouth.curve).toBeGreaterThan(0);
  expect(fromGame(MOODS.sad, mouthAt([], 0), 0, [0, 0]).mouth.curve).toBeLessThan(0);

  const face = resolveFace("happy-talk");
  const cues = [
    [0, "D"],
    [1, "A"],
    [1.07, "D"],
    [2, "X"],
  ];
  expect(talk(face, mouthAt(cues, 1)).mouth.open).toBe(0);
  expect(talk(face, mouthAt(cues, 1.07)).mouth.open).toBeGreaterThan(0);
  expect(talk(face, mouthAt(cues, 2)).mouth).toEqual(face.mouth);
  expect(talk(resolveFace({ mouth: { shape: "pout" } }), mouthAt([[0, "D"]], 1)).mouth.shape).toBe(
    "mouth",
  );
});

test("cuteFace clamps aggressive presets while preserving mild ones", () => {
  const menacing = resolveFace({
    brow: { tilt: -70, curve: 0 },
    eye: { pupil: 0.3, tilt: -25 },
    mouth: { skew: 1, width: 1.6 },
  });
  const soft = cuteFace(menacing, TOON.cute!);
  expect(TOON.brow.tilt + soft.brows.L.tilt).toBe(TOON.cute!.browTilt[0]);
  expect(soft.brows.R.curve).toBe(TOON.cute!.browCurve);
  expect(soft.eyes.L.pupil).toBe(TOON.cute!.pupil);
  expect(soft.eyes.R.tilt).toBe(-TOON.cute!.eyeTilt);
  expect(soft.mouth.skew).toBe(TOON.cute!.skew);
  expect(soft.mouth.width).toBe(TOON.cute!.mouthWidth);
  expect(cuteFace(resolveFace("laugh"), TOON.cute!)).toEqual(resolveFace("laugh"));
});

test("withBlink closes open and symbolic eyes to resting lid line without disturbing squeezed eyes", () => {
  const blinking = withBlink(resolveFace("neutral"), 1);
  expect(blinking.eyes.L.open).toBe(0);
  expect(blinking.eyes.L.closed).toBeCloseTo(resolveFace("content").eyes.L.closed);
  for (const name of ["excited", "love", "dizzy"]) {
    const closed = withBlink(resolveFace(name), 1);
    expect(closed.eyes.L.shape).toBe("eye");
    expect(closed.eyes.L.open).toBe(0);
  }
  for (const name of ["laugh", "wince", "knocked-out"]) {
    expect(withBlink(resolveFace(name), 1)).toEqual(resolveFace(name));
  }
});

test("feel walks and blends feeling ladders, clamps intensity, keeps eyes shut, and rejects invalid inputs", () => {
  const [mild, base, intense] = FEELINGS.anger!;
  expect(feel("anger", 0)).toEqual(resolveFace("neutral"));
  expect(feel("anger", 1 / 3)).toEqual(resolveFace(mild!));
  expect(feel("anger", "medium")).toEqual(resolveFace(base!));
  expect(feel("anger", "strong")).toEqual(resolveFace(intense!));
  const half = (resolveFace(mild!).mouth.open + resolveFace(base!).mouth.open) / 2;
  expect(feel("anger", 0.5).mouth.open).toBeCloseTo(half);
  expect(feel("joy", 7)).toEqual(feel("joy", 1));
  expect(feel("joy", -1)).toEqual(feel("joy", 0));
  expect(feel("confusion", "strong").extras.question).toBeGreaterThan(0);
  expect(feel("confusion", "strong").extras.stars).toBeUndefined();
  expect(() => feel("angst", 1)).toThrow("anger");
  expect(() => feel("joy", Number.NaN)).toThrow("intensity");

  for (const name of Object.keys(FEELINGS)) {
    const closedAt: Record<string, number> = {};
    for (let i = 0; i <= 100; i++) {
      const face = feel(name, i / 100);
      for (const side of ["L", "R"] as const) {
        const eye = face.eyes[side];
        if (eye.shape !== "eye") continue;
        if (eye.open < 0.05) closedAt[side] ??= i / 100;
        else if (closedAt[side] !== undefined)
          expect([name, side, i / 100, "reopens"]).toEqual([
            name,
            side,
            closedAt[side],
            "stays shut",
          ]);
      }
    }
  }
});

test("shipped catalog invariants: finite numbers, unique groups, valid feelings, cute-safe, and drawable", () => {
  const grouped = Object.values(EXPRESSION_GROUPS).flat();
  expect(new Set(grouped).size).toBe(grouped.length);
  expect([...grouped].sort()).toEqual(Object.keys(EXPRESSIONS).sort());
  for (const [name, ladder] of Object.entries(FEELINGS)) {
    expect(ladder).toHaveLength(3);
    for (const rung of ladder) expect(EXPRESSIONS).toHaveProperty([rung]);
    expect(EXPRESSIONS).not.toHaveProperty([name]);
  }
  for (const name of Object.keys(EXPRESSIONS)) {
    const face = resolveFace(name);
    const bad = JSON.stringify(face).match(/\b(null|NaN|Infinity)\b/g);
    expect(bad).toBeNull();
    expect(cuteFace(face, TOON.cute!)).toEqual(face);
    drawToonFace(anyCanvas(), face, TOON);
    drawToonMarks(anyCanvas(), face, TOON);
  }
});

test("drawToonFace refuses unknown marks or mouth shapes; toonLandmarks ignores blink/talk/look", () => {
  expect(() => drawToonFace(anyCanvas(), resolveFace({ extras: { sparkels: 1 } }), TOON)).toThrow(
    "sparkles",
  );
  expect(() => drawToonFace(anyCanvas(), resolveFace({ mouth: { shape: "puot" } }), TOON)).toThrow(
    "pout",
  );

  const face = resolveFace("smile");
  const darted = resolveFace({ from: "smile", eye: { look: [0.8, -0.6] } });
  expect(toonLandmarks(withBlink(talk(darted, [2, 1, 0.4, 0.2]), 1))).toEqual(toonLandmarks(face));
  const calm = toonLandmarks(resolveFace("neutral")),
    angry = toonLandmarks(resolveFace("angry"));
  expect(angry["brow R inner"]![1] - calm["brow R inner"]![1]).toBeGreaterThan(0.35);
});

test("wearToonFace lazily allocates halo canvas/texture/sprite and gates clearRect + needsUpdate on around-head marks", () => {
  const created: { width: number; height: number; clearCalls: number }[] = [];
  const prevDoc = globalThis.document;
  const fakeDoc = {
    createElement(tag: string) {
      if (tag !== "canvas") throw new Error(`unexpected tag ${tag}`);
      const rec = { width: 0, height: 0, clearCalls: 0 };
      created.push(rec);
      const ctx = new Proxy(
        {
          clearRect() {
            rec.clearCalls++;
          },
          createLinearGradient: () => ({ addColorStop() {} }),
          createRadialGradient: () => ({ addColorStop() {} }),
        } as Record<string | symbol, unknown>,
        {
          get: (t, k) => (k in t ? t[k] : () => {}),
        },
      );
      return {
        get width() {
          return rec.width;
        },
        set width(v: number) {
          rec.width = v;
        },
        get height() {
          return rec.height;
        },
        set height(v: number) {
          rec.height = v;
        },
        getContext: () => ctx,
      };
    },
  };
  Object.defineProperty(globalThis, "document", {
    value: fakeDoc,
    configurable: true,
    writable: true,
  });

  try {
    const mount = new THREE.Group();
    const fakePlayer = {
      skin: null as unknown as CanvasRenderingContext2D,
      setFace() {},
      paintSkinOverlay() {},
      faceFrame: {
        px: 0.0625,
        add(obj: THREE.Object3D) {
          mount.add(obj);
        },
        isVisible: () => true,
        onVisible: () => () => {},
      },
    };

    const noMarks = wearToonFace(fakePlayer, { derive: false, skin: false, face: "neutral", marks: false });
    expect(created.length).toBe(1);
    expect(noMarks.marks).toBeNull();
    noMarks.set({ extras: { exclaim: 1 } });
    expect(created.length).toBe(1);
    expect(noMarks.marks).toBeNull();
    noMarks.dispose();

    created.length = 0;
    const wear = wearToonFace(fakePlayer, { derive: false, skin: false, face: "neutral" });
    expect(created.length).toBe(1);
    expect(wear.marks).toBeNull();

    wear.set("smile");
    wear.set(withBlink(wear.face, 1));
    wear.set(talk(wear.face, [1.6, 0.8, 0.3, 0.1]));
    expect(created.length).toBe(1);
    expect(wear.marks).toBeNull();

    wear.set({ extras: { exclaim: 1 } });
    expect(created.length).toBe(2);
    expect(wear.marks).toBeInstanceOf(THREE.Sprite);
    expect(wear.marks!.visible).toBe(true);
    const haloRec = created[1]!;
    const haloTex = (wear.marks!.material as THREE.SpriteMaterial).map!;
    expect(haloRec.clearCalls).toBe(1);
    const verAfterMark = haloTex.version;

    wear.set("neutral");
    expect(wear.marks!.visible).toBe(false);
    expect(haloRec.clearCalls).toBe(2);
    expect(haloTex.version).toBe(verAfterMark + 1);
    const verAfterClear = haloTex.version;

    wear.set("smile");
    wear.set(withBlink(wear.face, 0.5));
    expect(haloRec.clearCalls).toBe(2);
    expect(haloTex.version).toBe(verAfterClear);

    let haloDisposed = false;
    haloTex.addEventListener("dispose", () => {
      haloDisposed = true;
    });
    wear.dispose();
    expect(haloDisposed).toBe(true);
  } finally {
    Object.defineProperty(globalThis, "document", {
      value: prevDoc,
      configurable: true,
      writable: true,
    });
  }
});
