import { expect, test } from "bun:test";

import {
  transitionAt,
  transitionLength,
  transitionProgress,
  TRANSITIONS,
  viewTime,
} from "../src/transitions";

const shots = [{ t: 0 }, { t: 4, transition: { fx: "dissolve", len: 2 } }, { t: 10 }];

test("transitionAt straddles cuts, resolves conflicts, keeps viewTime inside shots, and rejects invalid entries", () => {
  expect(transitionAt(shots, 14, 2.9)).toBeNull();
  expect(transitionAt(shots, 14, 3)).toMatchObject({ shot: 1, progress: 0, fx: "dissolve" });
  expect(transitionAt(shots, 14, 4)).toMatchObject({ shot: 1, progress: 0.5 });
  expect(transitionAt(shots, 14, 5)).toBeNull();
  expect(shots[1].t).toBe(4);

  const short = [
    { t: 0 },
    { t: 4, transition: { fx: "wipe", len: 20 } },
    { t: 5, transition: { fx: "black", len: 20 } },
  ];
  expect(transitionLength(short, 10, 1)).toBe(1);
  expect(transitionAt(short, 10, 4.49)?.shot).toBe(1);
  expect(transitionAt(short, 10, 4.5)?.shot).toBe(2);

  expect(viewTime(shots, 14, 0, 4.5)).toBeCloseTo(4 - 1e-6, 8);
  expect(viewTime(shots, 14, 1, 3.5)).toBe(4);

  for (const tr of [
    { fx: "unknown", len: 1 },
    { fx: "black", len: -1 },
    { fx: "wipe", len: Infinity },
  ]) {
    expect(transitionAt([{ t: 0 }, { t: 4, transition: tr }], 8, 4)).toBeNull();
  }
  expect(transitionAt([{ t: 0, transition: { fx: "black", len: 1 } }], 8, 0)).toBeNull();
  expect(new Set(TRANSITIONS.map((t) => t.id)).size).toBe(TRANSITIONS.length);
});

test("transition curves, feather/flip clamping, and film-defined custom transitions work", () => {
  expect(transitionProgress(0.25, "snap")).toBeGreaterThan(0.5);
  expect(transitionProgress(0.25, [0, 0.9, 0.2, 1])).toBeGreaterThan(0.5);

  const styled = [
    { t: 0 },
    { t: 4, transition: { fx: "softWipe", len: 2, ease: "snap" as const, feather: 5, flip: true } },
    { t: 10 },
  ];
  expect(transitionAt(styled, 14, 3.5)).toMatchObject({ feather: 1, flip: true });

  const custom = [
    {
      id: "slamPortal",
      title: "Slam",
      tip: "Custom",
      category: "Custom",
      ease: "snapOut" as const,
      glsl: "vec4 transition(vec2 uv) { return mix(getFromColor(uv), getToColor(uv), progress); }",
    },
  ];
  expect(
    transitionAt(
      [{ t: 0 }, { t: 5, transition: { fx: "slamPortal", len: 2 } }, { t: 10 }],
      12,
      4.5,
      custom,
    )?.progress,
  ).toBeCloseTo(transitionProgress(0.25, "snapOut"), 6);
  expect(
    transitionAt(
      [
        { t: 0 },
        { t: 5, transition: { fx: "slamPortal", len: 2, ease: "linear" as const } },
        { t: 10 },
      ],
      12,
      4.5,
      custom,
    )?.progress,
  ).toBeCloseTo(0.25, 6);
  expect(transitionAt(shots, 14, 3.5, [{ ...custom[0], id: "dissolve" }])?.progress).toBeCloseTo(
    transitionProgress(0.25, "snapOut"),
    6,
  );
});

type GlVal = number | number[];
const vMap = (a: GlVal, b: GlVal, f: (x: number, y: number) => number): GlVal =>
  Array.isArray(a)
    ? a.map((x, i) => f(x, Array.isArray(b) ? b[i] : b))
    : Array.isArray(b)
      ? b.map((y) => f(a, y))
      : f(a, b);
const v1 = (a: GlVal, f: (x: number) => number): GlVal => (Array.isArray(a) ? a.map(f) : f(a));
const flat = (xs: GlVal[]) => xs.flatMap((x) => (Array.isArray(x) ? x : [x]));
const smooth1 = (e0: number, e1: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0 || 1e-9)));
  return t * t * (3 - 2 * t);
};

function evalGlslTransition(
  glsl: string,
  uv: [number, number],
  u: { progress: number; uFeather: number; uFlip: number; uRatio: number } & Record<string, GlVal>,
  fromFn: (p: [number, number]) => [number, number, number, number],
  toFn: (p: [number, number]) => [number, number, number, number],
): [number, number, number, number] {
  const toks =
    glsl.match(/\d+\.\d*|\.\d+|\d+|[A-Za-z_]\w*|<=|>=|==|!=|\+=|\+\+|[+\-*/<>?:(),;{}.=]/g) ?? [];
  let p = toks.indexOf("{") + 1;
  const builtins: Record<string, (...a: GlVal[]) => GlVal> = {
    float: (x) => Number(x),
    vec2: (...a) => {
      const f = flat(a);
      return f.length === 1 ? [f[0], f[0]] : [f[0], f[1]];
    },
    vec3: (...a) => {
      const f = flat(a);
      return f.length === 1 ? [f[0], f[0], f[0]] : [f[0], f[1], f[2]];
    },
    vec4: (...a) => {
      const f = flat(a);
      return f.length === 1 ? [f[0], f[0], f[0], f[0]] : [f[0], f[1], f[2], f[3]];
    },
    mix: (a, b, t) => vMap(a, b, (x, y) => x + (y - x) * (Array.isArray(t) ? t[0] : t)),
    smoothstep: (e0, e1, x) =>
      Array.isArray(x)
        ? x.map((xi, i) =>
            smooth1(Array.isArray(e0) ? e0[i] : e0, Array.isArray(e1) ? e1[i] : e1, xi),
          )
        : smooth1(e0 as number, e1 as number, x),
    step: (edge, x) => vMap(edge, x, (e, v) => (v < e ? 0 : 1)),
    clamp: (x, lo, hi) =>
      Array.isArray(x)
        ? x.map((xi, i) =>
            Math.max(Array.isArray(lo) ? lo[i] : lo, Math.min(Array.isArray(hi) ? hi[i] : hi, xi)),
          )
        : Math.max(lo as number, Math.min(hi as number, x)),
    pow: (a, b) => vMap(a, b, (x, y) => Math.pow(Math.max(0, x), y)),
    exp: (a) => v1(a, Math.exp),
    exp2: (a) => v1(a, (x) => 2 ** x),
    sin: (a) => v1(a, Math.sin),
    cos: (a) => v1(a, Math.cos),
    atan: (y, x) => Math.atan2(y as number, x as number),
    abs: (a) => v1(a, Math.abs),
    floor: (a) => v1(a, Math.floor),
    fract: (a) => v1(a, (x) => x - Math.floor(x)),
    min: (a, b) => vMap(a, b, Math.min),
    max: (a, b) => vMap(a, b, Math.max),
    sign: (a) => v1(a, (x) => (x > 0 ? 1 : x < 0 ? -1 : 0)),
    length: (a) => Math.hypot(...(Array.isArray(a) ? a : [a])),
    dot: (a, b) => (a as number[]).reduce((s, x, i) => s + x * (b as number[])[i], 0),
    getFromColor: (q) => {
      const c = q as number[];
      return fromFn([
        Math.max(0.0005, Math.min(0.9995, c[0])),
        Math.max(0.0005, Math.min(0.9995, c[1])),
      ]);
    },
    getToColor: (q) => {
      const c = q as number[];
      return toFn([
        Math.max(0.0005, Math.min(0.9995, c[0])),
        Math.max(0.0005, Math.min(0.9995, c[1])),
      ]);
    },
  };
  const env: Record<string, GlVal> = { uv: [...uv], ...u };
  const swiz: Record<string, number[]> = { x: [0], y: [1], r: [0], g: [1], b: [2], rgb: [0, 1, 2] };
  const expr = (): GlVal => {
    const c = cmp();
    if (toks[p] === "?") {
      p++;
      const t = expr();
      p++;
      const f = expr();
      return c ? t : f;
    }
    return c;
  };
  const cmpOps: Record<string, (a: number, b: number) => number> = {
    "<": (a, b) => +(a < b),
    ">": (a, b) => +(a > b),
    "<=": (a, b) => +(a <= b),
    ">=": (a, b) => +(a >= b),
    "==": (a, b) => +(a === b),
  };
  const cmp = (): GlVal => {
    let l = add();
    while (toks[p] in cmpOps) l = cmpOps[toks[p++]](l as number, add() as number);
    return l;
  };
  const add = (): GlVal => {
    let l = mul();
    while (toks[p] === "+" || toks[p] === "-") {
      const op = toks[p++];
      const r = mul();
      l = vMap(l, r, (a, b) => (op === "+" ? a + b : a - b));
    }
    return l;
  };
  const mul = (): GlVal => {
    let l = unary();
    while (toks[p] === "*" || toks[p] === "/") {
      const op = toks[p++];
      const r = unary();
      l = vMap(l, r, (a, b) => (op === "*" ? a * b : a / b));
    }
    return l;
  };
  const unary = (): GlVal => (toks[p] === "-" ? (p++, v1(unary(), (x) => -x)) : post());
  const post = (): GlVal => {
    let v = prim();
    while (toks[p] === ".") {
      p++;
      const idx = swiz[toks[p++]];
      const arr = v as number[];
      v = idx.length === 1 ? arr[idx[0]] : idx.map((i) => arr[i]);
    }
    return v;
  };
  const prim = (): GlVal => {
    const t = toks[p++];
    if (t === "(") {
      const v = expr();
      p++;
      return v;
    }
    if (/^[\d.]/.test(t)) return Number(t);
    if (toks[p] === "(") {
      p++;
      const args: GlVal[] = [];
      if (toks[p] !== ")") {
        args.push(expr());
        while (toks[p] === ",") {
          p++;
          args.push(expr());
        }
      }
      p++;
      return builtins[t](...args);
    }
    return env[t];
  };
  const block = (): GlVal | undefined => {
    while (p < toks.length && toks[p] !== "}") {
      if (toks[p] === "{") {
        p++;
        const r = block();
        p++;
        if (r !== undefined) return r;
        continue;
      }
      if (toks[p] === "return") {
        p++;
        const v = expr();
        p++;
        return v;
      }
      if (toks[p] === "if") {
        p += 2;
        const c = expr();
        p++;
        if (c) {
          p++;
          const r = block();
          p++;
          if (r !== undefined) return r;
        } else {
          let d = 0;
          do {
            if (toks[p] === "{") d++;
            if (toks[p] === "}") d--;
            p++;
          } while (d > 0);
        }
        continue;
      }
      if (toks[p] === "for") {
        p += 3;
        const vName = toks[p++];
        p++;
        env[vName] = expr();
        p++;
        const condPos = p;
        while (toks[p] !== ";") p++;
        p++;
        const stepVar = toks[p++];
        p += 2;
        const bodyPos = p;
        while (true) {
          p = condPos;
          const ok = expr();
          if (!ok) break;
          p = bodyPos + 1;
          const r = block();
          if (r !== undefined) return r;
          env[stepVar] = (env[stepVar] as number) + 1;
        }
        p = bodyPos;
        let d = 0;
        do {
          if (toks[p] === "{") d++;
          if (toks[p] === "}") d--;
          p++;
        } while (d > 0);
        continue;
      }
      if (["float", "int", "vec2", "vec3", "vec4"].includes(toks[p])) p++;
      while (true) {
        const id = toks[p++];
        const op = toks[p++];
        const val = expr();
        env[id] = op === "+=" ? vMap(env[id], val, (a, b) => a + b) : val;
        if (toks[p] === ",") {
          p++;
          continue;
        }
        p++;
        break;
      }
    }
    return undefined;
  };
  return block() as [number, number, number, number];
}

test("every transition shader starts cleanly on From at progress=0, lands cleanly on To at progress=1, and reverses spatially when uFlip=1", () => {
  const fromPat = ([x, y]: [number, number]): [number, number, number, number] => [
    0.15 + 0.5 * x,
    0.2 + 0.4 * y,
    0.75 - 0.3 * x,
    1,
  ];
  const toPat = ([x, y]: [number, number]): [number, number, number, number] => [
    0.85 - 0.4 * y,
    0.1 + 0.6 * x,
    0.25 + 0.5 * y,
    1,
  ];
  const uvs: [number, number][] = [
    [0.5, 0.5],
    [0.001, 0.001],
    [0.999, 0.999],
    [0.23, 0.67],
  ];
  for (const tr of TRANSITIONS) {
    const extraUniforms: Record<string, GlVal> = {};
    if (tr.uniforms) {
      for (const [k, v] of Object.entries(tr.uniforms)) {
        extraUniforms[k] = Array.isArray(v) ? [...v] : v;
      }
    }
    for (const uFlip of [0, 1]) {
      for (const uFeather of [0, 1]) {
        for (const uv of uvs) {
          const at0 = evalGlslTransition(
            tr.glsl,
            uv,
            { ...extraUniforms, progress: 0, uFeather, uFlip, uRatio: 16 / 9 },
            fromPat,
            toPat,
          );
          const want0 = fromPat(uv);
          for (let c = 0; c < 3; c++) {
            expect(
              Math.abs(at0[c] - want0[c]),
              `${tr.id} p=0 flip=${uFlip} feather=${uFeather} uv=${uv} ch=${c}`,
            ).toBeLessThan(2e-3);
          }
          const at1 = evalGlslTransition(
            tr.glsl,
            uv,
            { ...extraUniforms, progress: 1, uFeather, uFlip, uRatio: 16 / 9 },
            fromPat,
            toPat,
          );
          const want1 = toPat(uv);
          for (let c = 0; c < 3; c++) {
            expect(
              Math.abs(at1[c] - want1[c]),
              `${tr.id} p=1 flip=${uFlip} feather=${uFeather} uv=${uv} ch=${c}`,
            ).toBeLessThan(2e-3);
          }
        }
      }
    }
    if (tr.glsl.includes("uFlip")) {
      const diffMid = uvs.some((uv) => {
        const a = evalGlslTransition(
          tr.glsl,
          uv,
          { progress: 0.35, uFeather: 0.5, uFlip: 0, uRatio: 16 / 9 },
          fromPat,
          toPat,
        );
        const b = evalGlslTransition(
          tr.glsl,
          uv,
          { progress: 0.35, uFeather: 0.5, uFlip: 1, uRatio: 16 / 9 },
          fromPat,
          toPat,
        );
        return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) > 1e-3;
      });
      expect(diffMid, `${tr.id} uFlip spatial reversal`).toBe(true);
    }
  }
});

test("cardFlip projects a perspective card over black and swaps From to To un-mirrored across the 90-degree edge", () => {
  const tr = TRANSITIONS.find((x) => x.id === "cardFlip");
  expect(tr).toBeDefined();
  const fromGrad = ([x, y]: [number, number]): [number, number, number, number] => [x, y, 0, 1];
  const toGrad = ([x]: [number, number]): [number, number, number, number] => [x, 0, 1, 1];
  const sample = (uv: [number, number], progress: number) =>
    evalGlslTransition(
      tr!.glsl,
      uv,
      { progress, uFeather: 0.5, uFlip: 0, uRatio: 9 / 16 },
      fromGrad,
      toGrad,
    );
  expect(sample([0.02, 0.02], 0.45)).toEqual([0, 0, 0, 1]);
  expect(sample([0.5, 0.5], 0.5)).toEqual([0, 0, 0, 1]);
  const frontRight = sample([0.7, 0.5], 0.25);
  expect(frontRight[0]).toBeGreaterThan(0.5);
  expect(frontRight[2]).toBe(0);
  const backLeft = sample([0.3, 0.5], 0.75);
  const backRight = sample([0.7, 0.5], 0.75);
  expect(backLeft[2]).toBeGreaterThan(0.5);
  expect(backRight[2]).toBeGreaterThan(0.5);
  expect(backRight[0]).toBeGreaterThan(backLeft[0]);
});

test("pushUp slides incoming and outgoing UVs vertically, flips direction with uFlip, and smears the seam with uFeather", () => {
  const tr = TRANSITIONS.find((x) => x.id === "pushUp");
  expect(tr).toBeDefined();
  const fromGrad = ([, y]: [number, number]): [number, number, number, number] => [1, y, 0, 1];
  const toGrad = ([, y]: [number, number]): [number, number, number, number] => [0, y, 1, 1];
  const sample = (uv: [number, number], uFeather: number, uFlip: number) =>
    evalGlslTransition(
      tr!.glsl,
      uv,
      { progress: 0.5, uFeather, uFlip, uRatio: 9 / 16 },
      fromGrad,
      toGrad,
    );
  const bottomUp = sample([0.5, 0.1], 0, 0);
  const topUp = sample([0.5, 0.9], 0, 0);
  expect(bottomUp[2]).toBe(1);
  expect(bottomUp[1]).toBeCloseTo(0.6, 5);
  expect(topUp[0]).toBe(1);
  expect(topUp[1]).toBeCloseTo(0.4, 5);
  const topDown = sample([0.5, 0.9], 0, 1);
  expect(topDown[2]).toBe(1);
  expect(topDown[1]).toBeCloseTo(0.4, 5);
  const smearedSeam = sample([0.5, 0.5], 1, 0);
  expect(smearedSeam[0]).toBeGreaterThan(0.2);
  expect(smearedSeam[2]).toBeGreaterThan(0.2);
});
