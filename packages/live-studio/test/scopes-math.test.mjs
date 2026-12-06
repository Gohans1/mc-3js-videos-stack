import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import { CommandRegistry, createEngineContext } from "../src/film-engine/registry.mjs";
import { registerScopesCommands } from "../src/film-engine/scopes.mjs";
import { compareScopes, computeScopesFromRgba, SKIN_TONE_DEG } from "../src/scopes-math.ts";

const tmpDir = mkdtempSync(join(tmpdir(), "studio-scopes-"));
after(() => rmSync(tmpDir, { recursive: true, force: true }));

const makeSolidRgba = (w, h, r, g, b, a = 255) => {
  const buf = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const o = i * 4;
    buf[o] = r;
    buf[o + 1] = g;
    buf[o + 2] = b;
    buf[o + 3] = a;
  }
  return buf;
};

const makeBarsRgba = (w, h, stripes) => {
  const buf = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = Math.min(stripes.length - 1, Math.floor((x * stripes.length) / w));
      const [r, g, b] = stripes[idx];
      const o = (y * w + x) * 4;
      buf[o] = r;
      buf[o + 1] = g;
      buf[o + 2] = b;
      buf[o + 3] = 255;
    }
  }
  return buf;
};

const createTestRegistry = () => {
  const map = new Map();
  return {
    register(spec) {
      map.set(spec.id, spec);
    },
    get(id) {
      return map.get(id);
    },
  };
};

test("flat black, white, and mid-gray frames produce exact IRE, clipping, and zero chroma", () => {
  const black = computeScopesFromRgba(makeSolidRgba(16, 16, 0, 0, 0), 16, 16);
  assert.equal(black.channels.luma.mean, 0);
  assert.equal(black.clipping.blackPct, 100);
  assert.equal(black.clipping.whitePct, 0);
  assert.equal(black.histogram.luma.peakBin, 0);
  assert.equal(black.vectorscope.meanRadius, 0);

  const white = computeScopesFromRgba(makeSolidRgba(16, 16, 255, 255, 255), 16, 16);
  assert.equal(white.channels.luma.mean, 100);
  assert.equal(white.clipping.blackPct, 0);
  assert.equal(white.clipping.whitePct, 100);
  assert.equal(white.histogram.luma.peakBin, 255);

  const gray = computeScopesFromRgba(makeSolidRgba(16, 16, 128, 128, 128), 16, 16);
  assert.ok(Math.abs(gray.channels.luma.mean - 50.2) < 0.1);
  assert.equal(gray.vectorscope.cbMean, 0);
  assert.equal(gray.vectorscope.crMean, 0);
  assert.equal(gray.vectorscope.saturationStats.mean, 0);

  assert.throws(
    () => computeScopesFromRgba(makeSolidRgba(16, 16, 128, 128, 128), 16, 16, { cols: Number.NaN }),
    /Invalid cols/,
  );
  assert.throws(
    () => computeScopesFromRgba(makeSolidRgba(16, 16, 128, 128, 128), 16, 16, { cols: Infinity }),
    /Invalid cols/,
  );
});

test("Rec.709 RGB stripe parade columns and vectorscope peaks match exact channel geometry", () => {
  const rgba = makeBarsRgba(30, 10, [
    [255, 0, 0],
    [0, 255, 0],
    [0, 0, 255],
  ]);
  const s = computeScopesFromRgba(rgba, 30, 10, { cols: 3 });
  assert.equal(s.waveform.cols, 3);
  assert.equal(s.waveform.parade.r[0].mean, 100);
  assert.equal(s.waveform.parade.r[1].mean, 0);
  assert.equal(s.waveform.parade.g[1].mean, 100);
  assert.equal(s.waveform.parade.b[2].mean, 100);
  assert.ok(Math.abs(s.waveform.luma[0].mean - 21.26) < 0.5);
  assert.ok(Math.abs(s.waveform.luma[1].mean - 71.52) < 0.5);
  assert.ok(Math.abs(s.waveform.luma[2].mean - 7.22) < 0.5);
  assert.equal(s.vectorscope.peakClusters.length, 3);
  for (const c of s.vectorscope.peakClusters) {
    assert.ok(Math.abs(c.share - 1 / 3) < 0.02);
  }
});

test("skin-tone pixels register along the 123 deg I-line on the vectorscope", () => {
  const y = 160;
  const ang = (SKIN_TONE_DEG * Math.PI) / 180;
  const mag = 0.12;
  const cb = Math.cos(ang) * mag;
  const cr = Math.sin(ang) * mag;
  const r = Math.round(y + cr * 1.5748 * 255);
  const b = Math.round(y + cb * 1.8556 * 255);
  const g = Math.round((y - 0.2126 * r - 0.0722 * b) / 0.7152);
  const s = computeScopesFromRgba(makeSolidRgba(16, 16, r, g, b), 16, 16);
  assert.ok(Math.abs(s.vectorscope.meanAngleDeg - SKIN_TONE_DEG) < 2, `got ${s.vectorscope.meanAngleDeg}`);
  assert.equal(s.vectorscope.skinToneLinePct, 100);
});

test("compareScopes detects match vs luma, saturation, and clipping drift", () => {
  const ref = computeScopesFromRgba(makeSolidRgba(16, 16, 120, 100, 80), 16, 16);
  const same = compareScopes(ref, ref);
  assert.equal(same.verdict, "match");
  assert.equal(same.lumaDelta, 0);
  assert.equal(same.issues.length, 0);

  const bright = computeScopesFromRgba(makeSolidRgba(16, 16, 255, 255, 255), 16, 16);
  const cmp = compareScopes(bright, ref);
  assert.equal(cmp.verdict, "mismatch");
  assert.ok(cmp.lumaDelta > 50);
  assert.ok(cmp.saturationDelta < -10);
  assert.equal(cmp.clippingDelta.whitePct, 100);
  assert.ok(cmp.issues.length >= 2);
});

test("scopes.read decodes real PNG and MP4 video frames via ffmpeg with --at, --crop, and --compare", { timeout: 30000 }, async () => {
  const imgA = join(tmpDir, "a.png");
  const imgB = join(tmpDir, "b.png");
  const vid = join(tmpDir, "clip.mp4");

  const mkImg = (out, color) => {
    const r = spawnSync(
      "ffmpeg",
      ["-v", "error", "-y", "-f", "lavfi", "-i", `color=c=${color}:s=64x64:d=1`, "-frames:v", "1", out],
      { encoding: "utf8", timeout: 15000 },
    );
    assert.equal(r.status, 0, r.stderr);
  };
  mkImg(imgA, "0x4080c0");
  mkImg(imgB, "0xe0e0e0");

  const mkVid = spawnSync(
    "ffmpeg",
    ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=64x64:rate=10:duration=2", "-pix_fmt", "yuv420p", vid],
    { encoding: "utf8", timeout: 15000 },
  );
  assert.equal(mkVid.status, 0, mkVid.stderr);

  const reg = createTestRegistry();
  registerScopesCommands(reg);
  const cmd = reg.get("scopes.read");
  assert.ok(cmd);
  assert.equal(cmd.enabled({ projectDir: tmpDir }).ok, true);

  const resImg = await cmd.run(
    { path: "a.png", compare: "b.png", crop: "8,8,32,32", cols: 8 },
    { projectDir: tmpDir },
  );
  assert.equal(resImg.result.scopes.dimensions.width, 32);
  assert.equal(resImg.result.scopes.dimensions.height, 32);
  assert.equal(resImg.result.scopes.waveform.cols, 8);
  assert.equal(resImg.result.comparison.verdict, "mismatch");
  assert.ok(resImg.result.comparison.lumaDelta < -20);

  const resVid = await cmd.run({ path: vid, at: 0.5, cols: 4 }, { projectDir: tmpDir });
  assert.equal(resVid.result.at, 0.5);
  assert.equal(resVid.result.scopes.dimensions.width, 64);
  assert.equal(resVid.result.scopes.waveform.luma.length, 4);

  const realReg = new CommandRegistry();
  registerScopesCommands(realReg);
  const ctx = await createEngineContext({ projectDir: tmpDir, offline: true });
  const execRes = await realReg.execute(
    "scopes.read",
    { path: "a.png", compare: "b.png", crop: "0,0,32,32", cols: 8 },
    ctx,
  );
  assert.equal(execRes.ok, true);
  assert.equal(execRes.result.scopes.dimensions.width, 32);
  assert.equal(execRes.result.comparison.verdict, "mismatch");
});
