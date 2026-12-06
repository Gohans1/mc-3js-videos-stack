import { afterAll, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { colorGrade } from "film-stage/grade-color";
import { readLUT } from "film-stage/lut";
import { Color } from "three";

import {
  exportGradeToCube,
  linearRgbToOklab,
  oklabSkinWeight,
  oklabTonalWeights,
  registerR2ColorLutCommands,
  solveColorMatchFromRgba,
} from "../src/film-engine/r2-color-luts.mjs";
import { CommandRegistry, createEngineContext } from "../src/film-engine/registry.mjs";
import { openGrades } from "../src/grades.mjs";

const tmpRoot = mkdtempSync(join(tmpdir(), "r2-color-luts-"));
afterAll(() => rmSync(tmpRoot, { recursive: true, force: true }));

const makeTempFilm = () => {
  const dir = mkdtempSync(join(tmpRoot, "film-"));
  mkdirSync(join(dir, "src/timeline"), { recursive: true });
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({
      name: "r2-color-test-film",
      "live-studio": {
        shotsTimeline: "src/timeline/shots.json",
        adjustmentTimeline: "src/timeline/adjust.json",
        timingTimeline: "src/timeline/timing.json",
      },
    }),
  );
  writeFileSync(join(dir, "src/scene.ts"), "export const DURATION = 10;\n");
  writeFileSync(
    join(dir, "src/edit.json"),
    JSON.stringify({ end: 10, voice: { edits: {}, warp: [] }, beats: {} }),
  );
  writeFileSync(
    join(dir, "src/timeline/shots.json"),
    JSON.stringify([
      {
        id: "shot-0",
        t: 0,
        name: "Opening",
        stageId: "stage-a",
        customShotField: "keep-me",
        adjust: { basic: { exposure: 15, vignette: 20, sharpen: 30, halation: 10 } },
        camera: { look: "target", lead: 0.4 },
        shutter: { angle: 180 },
      },
      {
        id: "shot-1",
        t: 5,
        name: "Second",
        stageId: "stage-b",
        transition: { fx: "crossfade", len: 0.4 },
      },
    ]),
  );
  writeFileSync(
    join(dir, "src/timeline/adjust.json"),
    JSON.stringify({
      items: [
        {
          id: "adj-0",
          name: "Main Grade",
          from: 0,
          to: 10,
          track: 0,
          customAdjProp: "preserve-this",
          grade: {
            look: "warm-film",
            basic: { exposure: 10, contrast: 12, vignette: 25, sharpen: 15, halation: 20 },
            wheels: { mode: "log", shadows: { rgb: [-0.1, 0, 0.15] } },
          },
        },
      ],
    }),
  );
  writeFileSync(
    join(dir, "src/timeline/timing.json"),
    JSON.stringify({ speeds: [], freezes: [], velocity: [] }),
  );
  return dir;
};

const makeSyntheticFrame = (w, h, withSkin = false) => {
  const buf = new Uint8Array(w * h * 4);
  const toSrgbByte = (lin) => {
    const c = Math.max(0, Math.min(1, lin));
    const s = c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055;
    return Math.round(Math.max(0, Math.min(1, s)) * 255);
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const t = x / Math.max(1, w - 1);
      let r = t * t;
      let g = t * t * 0.9 + 0.02;
      let b = t * t * 0.8 + 0.03;
      if (y < h / 3) {
        r *= 0.65;
        g *= 1.1;
        b *= 0.7;
      } else if (y > (2 * h) / 3) {
        r *= 0.8;
        g *= 0.85;
        b *= 1.18;
      }
      if (withSkin && x >= w * 0.3 && x < w * 0.65 && y >= h * 0.35 && y < h * 0.65) {
        r = 0.55;
        g = 0.32;
        b = 0.22;
      }
      const o = (y * w + x) * 4;
      buf[o] = toSrgbByte(r);
      buf[o + 1] = toSrgbByte(g);
      buf[o + 2] = toSrgbByte(b);
      buf[o + 3] = 255;
    }
  }
  return buf;
};

const applyGradeToRgba = (rgba, w, h, grade) => {
  const out = new Uint8Array(rgba.length);
  const fn = colorGrade(grade.basic ?? {}, { wheels: grade.wheels });
  const c = new Color();
  for (let i = 0; i < w * h * 4; i += 4) {
    c.setRGB(rgba[i] / 255, rgba[i + 1] / 255, rgba[i + 2] / 255);
    fn(c);
    out[i] = Math.round(Math.max(0, Math.min(1, c.r)) * 255);
    out[i + 1] = Math.round(Math.max(0, Math.min(1, c.g)) * 255);
    out[i + 2] = Math.round(Math.max(0, Math.min(1, c.b)) * 255);
    out[i + 3] = rgba[i + 3];
  }
  return out;
};

test("Oklab math matches published reference values and skin-tone detector", () => {
  const white = linearRgbToOklab(1, 1, 1);
  expect(Math.abs(white[0] - 1)).toBeLessThan(1e-3);
  expect(Math.abs(white[1])).toBeLessThan(1e-3);
  expect(Math.abs(white[2])).toBeLessThan(1e-3);

  const red = linearRgbToOklab(1, 0, 0);
  expect(Math.abs(red[0] - 0.6279)).toBeLessThan(2e-3);
  expect(Math.abs(red[1] - 0.2249)).toBeLessThan(2e-3);
  expect(Math.abs(red[2] - 0.1258)).toBeLessThan(2e-3);

  const wDark = oklabTonalWeights(0.1);
  expect(wDark[0]).toBeGreaterThan(0.99);
  expect(wDark[2]).toBe(0);

  expect(oklabSkinWeight(linearRgbToOklab(0.55, 0.32, 0.22))).toBeGreaterThan(0.9);
  expect(oklabSkinWeight(linearRgbToOklab(0.2, 0.3, 0.8))).toBe(0);
});

test("solveColorMatchFromRgba reduces Oklab Delta-E and skinProtect caps skin hue shift <= 8 deg", () => {
  const src = makeSyntheticFrame(64, 36, false);
  const selfMatch = solveColorMatchFromRgba(src, 64, 36, src, 64, 36, { skinProtect: false });
  expect(selfMatch.beforeDeltaE).toBeLessThan(1e-3);
  expect(selfMatch.afterDeltaE).toBeLessThan(1e-3);

  const ref = applyGradeToRgba(src, 64, 36, {
    basic: { exposure: 8, contrast: 14, saturation: 20, temp: 18 },
    wheels: {
      mode: "log",
      shadows: { rgb: [-0.18, -0.04, 0.22] },
      highlights: { rgb: [0.2, 0.06, -0.14] },
    },
  });
  const matched = solveColorMatchFromRgba(src, 64, 36, ref, 64, 36, {
    skinProtect: false,
    maxIter: 16,
  });
  expect(matched.beforeDeltaE).toBeGreaterThan(0.03);
  expect(matched.afterDeltaE).toBeLessThan(matched.beforeDeltaE * 0.25);

  const skinSrc = makeSyntheticFrame(64, 36, true);
  const harshTealRef = applyGradeToRgba(skinSrc, 64, 36, {
    basic: { temp: -55, tint: -40, saturation: 25 },
    wheels: {
      mode: "log",
      shadows: { rgb: [-0.45, 0.35, 0.4] },
      midtones: { rgb: [-0.45, 0.35, 0.35] },
      highlights: { rgb: [-0.35, 0.25, 0.3] },
    },
  });
  const free = solveColorMatchFromRgba(skinSrc, 64, 36, harshTealRef, 64, 36, {
    skinProtect: false,
    maxIter: 14,
  });
  const guarded = solveColorMatchFromRgba(skinSrc, 64, 36, harshTealRef, 64, 36, {
    skinProtect: true,
    maxIter: 14,
  });
  expect(guarded.skinSharePct).toBeGreaterThan(5);
  expect(guarded.skinHueShiftDeg).toBeLessThanOrEqual(8.01);
  expect(free.skinHueShiftDeg).toBeGreaterThan(guarded.skinHueShiftDeg);
});

test("exportGradeToCube produces valid Adobe .cube round-tripping via readLUT and lists spatial leftOut", () => {
  const neutral = exportGradeToCube({}, { size: 5, title: "Neutral" });
  expect(neutral.entryCount).toBe(125);
  expect(neutral.leftOut).toEqual([]);
  const neutralTex = readLUT(neutral.cube, "cube");
  expect(neutralTex.name).toBe("Neutral");
  neutralTex.dispose();

  const graded = exportGradeToCube(
    {
      basic: { exposure: 12, contrast: 15, temp: 10, vignette: 25, sharpen: 30, halation: 18 },
      wheels: { mode: "log", shadows: { rgb: [-0.1, 0, 0.15] } },
    },
    { size: 9, title: "Warm Test" },
  );
  expect(graded.size).toBe(9);
  expect(graded.entryCount).toBe(729);
  expect(graded.leftOut).toEqual(["sharpen", "halation", "vignette"]);
  expect(graded.cube).toContain("LUT_3D_SIZE 9");
  expect(graded.cube).toContain('TITLE "Warm Test"');
  const tex = readLUT(graded.cube, "cube");
  expect(tex.image.width).toBe(9);
  tex.dispose();

  expect(() => exportGradeToCube({}, { size: 1 })).toThrow(/Invalid LUT size/);
  expect(() => exportGradeToCube({}, { size: 66 })).toThrow(/Invalid LUT size/);
});

test("grades.mjs removeLut and deletePreset work atomically and reject missing items", () => {
  const dir = mkdtempSync(join(tmpRoot, "grades-ops-"));
  const pub = join(dir, "public");
  const presetsFile = join(dir, "presets.json");
  const store = openGrades(pub, presetsFile);

  const sampleCube = exportGradeToCube({ basic: { temp: 15 } }, { size: 3, title: "Amber" }).cube;
  const lut = store.addLut({ name: "amber.cube", source: sampleCube });
  expect(store.list().luts.length).toBe(1);
  expect(existsSync(join(pub, lut.url))).toBe(true);

  const p = store.savePreset("Sunset", { basic: { temp: 20 }, lut: { ...lut, amount: 80 } });
  expect(store.list().presets.length).toBe(1);

  const delP = store.deletePreset(p.id);
  expect(delP.deleted).toBe(true);
  expect(store.list().presets.length).toBe(0);
  expect(() => store.deletePreset(p.id)).toThrow(/not found/);

  const delL = store.removeLut(lut.url);
  expect(delL.removed).toBe(true);
  expect(store.list().luts.length).toBe(0);
  expect(existsSync(join(pub, lut.url))).toBe(false);
  expect(() => store.removeLut(lut.url)).toThrow(/not found/);
});

test(
  "all 11 r2-color-luts CLI commands work end-to-end with strict dry-run safety",
  async () => {
    const dir = makeTempFilm();
    const presetsFile = join(dir, ".studio-test-presets.json");
    const reg = new CommandRegistry();
    registerR2ColorLutCommands(reg);

    const run = async (id, params, opts = {}) =>
      reg.execute(id, params, await createEngineContext({ projectDir: dir, offline: true, ...opts }));

    const srcPng = join(dir, "src.png");
    const refPng = join(dir, "ref.png");
    const mkImg = (out, color) => {
      const r = spawnSync(
        "ffmpeg",
        ["-v", "error", "-y", "-f", "lavfi", "-i", `color=c=${color}:s=48x48:d=1`, "-frames:v", "1", out],
        { encoding: "utf8", timeout: 15_000 },
      );
      expect(r.status).toBe(0);
    };
    mkImg(srcPng, "0x406080");
    mkImg(refPng, "0xa07850");

    const matchDry = await run(
      "adjust.match",
      { source: "src.png", ref: "ref.png", target: "shot", id: "shot-1", maxIter: 8 },
      { dryRun: true },
    );
    expect(matchDry.ok).toBe(true);
    expect(matchDry.result.afterDeltaE).toBeLessThan(matchDry.result.beforeDeltaE);
    const shotsAfterDry = JSON.parse(readFileSync(join(dir, "src/timeline/shots.json"), "utf8"));
    expect(shotsAfterDry[1].adjust).toBeUndefined();

    const matchApply = await run("adjust.match", {
      source: "src.png",
      ref: "ref.png",
      target: "shot",
      id: "shot-1",
      maxIter: 8,
    });
    expect(matchApply.ok).toBe(true);
    const shotsAfterMatch = JSON.parse(readFileSync(join(dir, "src/timeline/shots.json"), "utf8"));
    expect(shotsAfterMatch[1].adjust.basic).toBeDefined();
    expect(shotsAfterMatch[1].adjust.wheels).toBeDefined();

    const cubeDryOut = join(dir, "out-dry.cube");
    const expDry = await run(
      "adjust.exportCube",
      { id: "adj-0", size: 5, out: "out-dry.cube", title: "Dry Cube" },
      { dryRun: true },
    );
    expect(expDry.ok).toBe(true);
    expect(expDry.result.written).toBe(false);
    expect(expDry.result.leftOut).toContain("vignette");
    expect(existsSync(cubeDryOut)).toBe(false);

    const expReal = await run("adjust.exportCube", {
      id: "adj-0",
      size: 5,
      out: "exported.cube",
      title: "Real Cube",
    });
    expect(expReal.ok).toBe(true);
    expect(expReal.result.written).toBe(true);
    expect(existsSync(join(dir, "exported.cube"))).toBe(true);

    const lutImportDry = await run(
      "adjust.lut.import",
      { file: "exported.cube", name: "real.cube" },
      { dryRun: true },
    );
    expect(lutImportDry.ok).toBe(true);
    expect(lutImportDry.result.dryRun).toBe(true);
    expect(existsSync(join(dir, "public"))).toBe(false);

    const lutImport = await run("adjust.lut.import", { file: "exported.cube", name: "real.cube" });
    expect(lutImport.ok).toBe(true);
    const lutUrl = lutImport.result.lut.url;

    const lutList = await run("adjust.lut.list", {});
    expect(lutList.ok).toBe(true);
    expect(lutList.result.count).toBe(1);

    const lutRemDry = await run("adjust.lut.remove", { url: lutUrl }, { dryRun: true });
    expect(lutRemDry.ok).toBe(true);
    expect((await run("adjust.lut.list", {})).result.count).toBe(1);

    const lutRem = await run("adjust.lut.remove", { url: lutUrl });
    expect(lutRem.ok).toBe(true);
    expect((await run("adjust.lut.list", {})).result.count).toBe(0);

    const presetSaveDry = await run(
      "adjust.preset.save",
      { name: "DryPreset", id: "adj-0", presetsFile },
      { dryRun: true },
    );
    expect(presetSaveDry.ok).toBe(true);
    expect(existsSync(presetsFile)).toBe(false);

    const presetSave = await run("adjust.preset.save", { name: "HeroLook", id: "adj-0", presetsFile });
    expect(presetSave.ok).toBe(true);
    const presetList = await run("adjust.preset.list", { presetsFile });
    expect(presetList.ok).toBe(true);
    expect(presetList.result.builtinCount).toBeGreaterThanOrEqual(7);
    expect(presetList.result.savedCount).toBe(1);

    const presetDel = await run("adjust.preset.delete", { id: presetSave.result.id, presetsFile });
    expect(presetDel.ok).toBe(true);
    expect((await run("adjust.preset.list", { presetsFile })).result.savedCount).toBe(0);

    const adjPartial = await run("adjust.reset", { id: "adj-0", fields: ["wheels"] });
    expect(adjPartial.ok).toBe(true);
    expect(adjPartial.result.item.grade.wheels).toBeUndefined();
    expect(adjPartial.result.item.grade.basic.exposure).toBe(10);
    expect(adjPartial.result.item.customAdjProp).toBe("preserve-this");

    const adjFull = await run("adjust.reset", { id: "adj-0" });
    expect(adjFull.ok).toBe(true);
    expect(adjFull.result.item.grade).toEqual({});
    expect(adjFull.result.item.customAdjProp).toBe("preserve-this");

    const shotReset = await run("shots.reset", { id: "shot-0", fields: ["shutter", "adjust"] });
    expect(shotReset.ok).toBe(true);
    expect(shotReset.result.shot.shutter).toBeUndefined();
    expect(shotReset.result.shot.adjust).toBeUndefined();
    expect(shotReset.result.shot.camera.lead).toBe(0.4);
    expect(shotReset.result.shot.customShotField).toBe("keep-me");
    expect(shotReset.result.shot.stageId).toBe("stage-a");

    const freshDryDir = makeTempFilm();
    const defDry = await reg.execute(
      "shots.transition.defaults.set",
      { fx: "crossfade", len: 0.35, ease: "smooth", audioFadeIn: 0.1, audioFadeOut: 0.2 },
      await createEngineContext({ projectDir: freshDryDir, offline: true, dryRun: true }),
    );
    expect(defDry.ok).toBe(true);
    expect(defDry.result.written).toBe(false);
    expect(existsSync(join(freshDryDir, ".studio"))).toBe(false);
    expect(existsSync(join(dir, ".studio/defaults.json"))).toBe(false);

    const defReal = await run("shots.transition.defaults.set", {
      fx: "crossfade",
      len: 0.35,
      ease: "smooth",
      audioFadeIn: 0.1,
      audioFadeOut: 0.2,
      textIn: { fx: "fade", len: 0.2 },
      textOut: { fx: "fade", len: 0.15 },
    });
    expect(defReal.ok).toBe(true);
    expect(defReal.result.written).toBe(true);
    const savedDefaults = JSON.parse(readFileSync(join(dir, ".studio/defaults.json"), "utf8"));
    expect(savedDefaults.fx).toBe("crossfade");
    expect(savedDefaults.len).toBe(0.35);
    expect(savedDefaults.ease).toBe("smooth");
    expect(savedDefaults.audioFadeIn).toBe(0.1);
    expect(savedDefaults.audioFadeOut).toBe(0.2);
    expect(savedDefaults.textIn).toEqual({ fx: "fade", len: 0.2 });
    expect(savedDefaults.textOut).toEqual({ fx: "fade", len: 0.15 });

    const expectRejects = async (promise, match) => {
      let err = null;
      try {
        await promise;
      } catch (e) {
        err = e;
      }
      expect(err).toBeTruthy();
      expect(String(err?.message ?? "")).toMatch(match);
    };

    await expectRejects(
      run("adjust.exportCube", { id: "adj-0", size: 5, out: "../../pwned.cube" }),
      /escapes film directory/,
    );
    await expectRejects(
      run("adjust.lut.import", { file: "../../secret.cube" }),
      /escapes film directory/,
    );
    await expectRejects(
      run("adjust.lut.list", { publicDir: "../../outside" }),
      /escapes film directory/,
    );
    await expectRejects(
      run("adjust.preset.list", { presetsFile: "../../outside.json" }),
      /escapes film directory/,
    );
    await expectRejects(
      run("adjust.exportCube", {
        grade: { lut: { name: "evil", url: "/../../secret.cube", amount: 100 } },
        size: 3,
      }),
      /Invalid LUT url/,
    );
    await expectRejects(
      run("adjust.match", {
        source: "src.png",
        ref: "ref.png",
        from: 2,
      }),
      /requires "to"/,
    );
  },
  30_000,
);
