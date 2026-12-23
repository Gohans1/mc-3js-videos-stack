import { afterEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { Document, NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { MeshoptDecoder, MeshoptSimplifier } from "meshoptimizer";
import sharp from "sharp";

import { auditSurfaceSkinWeights, inspectModel } from "../real-asset/check.ts";
import { computeRigSignature, simplifyWithAttributes, slimModel } from "../real-asset/glb.ts";

const REPO = resolve(import.meta.dir, "../..");
const pyPath = (rel) => join(REPO, rel);
const tempDirs = [];
const makeTemp = (prefix) => { const dir = mkdtempSync(join(tmpdir(), prefix)); tempDirs.push(dir); return dir; };
afterEach(() => { while (tempDirs.length) rmSync(tempDirs.pop(), { recursive: true, force: true, maxRetries: 4, retryDelay: 50 }); });

function runPy(args, cwd = REPO) {
  return spawnSync("python", ["-X", "utf8", ...args], {
    cwd,
    encoding: "utf8",
    windowsHide: true,
    timeout: 55_000,
  });
}

function writeStereoWav(filePath, sr, durSec, renderFn) {
  const n = Math.floor(sr * durSec), dataBytes = n * 4, buf = Buffer.alloc(44 + dataBytes);
  buf.write("RIFF", 0, "ascii"); buf.writeUInt32LE(36 + dataBytes, 4); buf.write("WAVEfmt ", 8, "ascii");
  buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(2, 22);
  buf.writeUInt32LE(sr, 24); buf.writeUInt32LE(sr * 4, 28); buf.writeUInt16LE(4, 32); buf.writeUInt16LE(16, 34);
  buf.write("data", 36, "ascii"); buf.writeUInt32LE(dataBytes, 40);
  for (let i = 0; i < n; i++) {
    const q = Math.round(Math.max(-1, Math.min(1, renderFn(i / sr))) * 32767);
    buf.writeInt16LE(q, 44 + i * 4); buf.writeInt16LE(q, 46 + i * 4);
  }
  writeFileSync(filePath, buf);
}

function buildGridDoc({ hairRoughness = 0.2, hairMetal = 0.4, zeroWeight = false, unnormalized = false, badJoint = false } = {}) {
  const doc = new Document();
  const buf = doc.createBuffer();
  const hips = doc.createNode("Hips");
  const spine = doc.createNode("Spine");
  const head = doc.createNode("Head");
  hips.addChild(spine);
  spine.addChild(head);
  const id = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const ibm = doc.createAccessor().setType("MAT4").setBuffer(buf).setArray(new Float32Array([...id, ...id, ...id]));
  const skin = doc.createSkin("Rig").addJoint(hips).addJoint(spine).addJoint(head).setSkeleton(hips).setInverseBindMatrices(ibm);

  const makeGridPrim = (cells, jointIdx, mat) => {
    const pos = [], norm = [], uv = [], joints = [], weights = [], idx = [];
    for (let z = 0; z <= cells; z++) {
      for (let x = 0; x <= cells; x++) {
        pos.push(x / cells, z / cells, 0);
        norm.push(0, 0, 1);
        uv.push(x / cells, z / cells);
        const vIdx = z * (cells + 1) + x;
        joints.push(badJoint && vIdx === 2 ? 99 : jointIdx, 0, 0, 0);
        if (zeroWeight && vIdx === 0) weights.push(0, 0, 0, 0);
        else if (unnormalized && vIdx === 1) weights.push(0.4, 0, 0, 0);
        else weights.push(1, 0, 0, 0);
      }
    }
    for (let z = 0; z < cells; z++) {
      for (let x = 0; x < cells; x++) {
        const a = z * (cells + 1) + x;
        idx.push(a, a + cells + 1, a + 1, a + 1, a + cells + 1, a + cells + 2);
      }
    }
    return doc
      .createPrimitive()
      .setAttribute("POSITION", doc.createAccessor().setType("VEC3").setBuffer(buf).setArray(new Float32Array(pos)))
      .setAttribute("NORMAL", doc.createAccessor().setType("VEC3").setBuffer(buf).setArray(new Float32Array(norm)))
      .setAttribute("TEXCOORD_0", doc.createAccessor().setType("VEC2").setBuffer(buf).setArray(new Float32Array(uv)))
      .setAttribute("JOINTS_0", doc.createAccessor().setType("VEC4").setBuffer(buf).setArray(new Uint16Array(joints)))
      .setAttribute("WEIGHTS_0", doc.createAccessor().setType("VEC4").setBuffer(buf).setArray(new Float32Array(weights)))
      .setIndices(doc.createAccessor().setType("SCALAR").setBuffer(buf).setArray(new Uint32Array(idx)))
      .setMaterial(mat);
  };

  const bodyMat = doc.createMaterial("BodyMat").setBaseColorFactor([0.6, 0.5, 0.4, 1]).setRoughnessFactor(0.7);
  const hairMat = doc.createMaterial("DarkHair").setBaseColorFactor([0.05, 0.04, 0.04, 1]).setMetallicFactor(hairMetal).setRoughnessFactor(hairRoughness);
  const bodyNode = doc.createNode("Body").setMesh(doc.createMesh("Torso").addPrimitive(makeGridPrim(6, 1, bodyMat))).setSkin(skin);
  const headNode = doc.createNode("HeadGeo").setMesh(doc.createMesh("Head").addPrimitive(makeGridPrim(6, 2, hairMat))).setSkin(skin);
  doc.createScene("Scene").addChild(hips).addChild(bodyNode).addChild(headNode);
  return { doc, hips, head, spine, hairMat };
}

function buildTestGlb({ jumpDeg = 15, jumpDeg2 = null, restShiftMm = 0, morphScale = 0.02, rotComp = 5122 } = {}) {
  const q0 = [0, 0, 0, 1];
  const quatY = (deg) => [0, Math.sin((deg * Math.PI) / 360), 0, Math.cos((deg * Math.PI) / 360)];
  const q1 = quatY(jumpDeg);
  const scale = rotComp === 5120 ? 127 : 32767;
  const QArr = rotComp === 5120 ? Int8Array : Int16Array;
  const q0Norm = QArr.from(q0.map((v) => Math.round(v * scale)));
  const q1Norm = QArr.from(q1.map((v) => Math.round(v * scale)));
  const cubicWeights = new Float32Array([0, 0, 0.1, 0.2, 0, 0, 0, 0, 0.5, 0.8, 0, 0]);
  const j2 = jumpDeg2 === null ? rEnterInit() : new Float32Array([...q0, ...quatY(jumpDeg2)]);
  function rEnterInit() { return new Float32Array([...q0, ...q1]); }

  const pos = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  const d0 = new Float32Array([0, 0, 0, morphScale, 0, 0, 0, 0, 0]);
  const d1 = new Float32Array([0, 0, 0, 0, 0.01, 0, 0, 0, 0]);
  const chunks = [
    pos, d0, d1, new Uint16Array([0, 1, 2]), new Float32Array([0, 0.5]),
    new QArr([...q0Norm, ...q1Norm]), new Float32Array([...q1, ...q0]),
    new Float32Array(6), new Float32Array([restShiftMm / 1000, 0, 0, restShiftMm / 1000, 0, 0]),
    j2, cubicWeights,
  ];
  let offset = 0;
  const views = [];
  const byteChunks = chunks.map((c) => {
    const raw = Buffer.from(c.buffer, c.byteOffset, c.byteLength);
    const pad = (4 - (raw.length % 4)) % 4;
    const padded = pad ? Buffer.concat([raw, Buffer.alloc(pad)]) : raw;
    views.push({ buffer: 0, byteOffset: offset, byteLength: raw.length });
    offset += padded.length;
    return padded;
  });
  const binBuf = Buffer.concat(byteChunks);
  const acc = (bv, c, count, type, extra = {}) => ({ bufferView: bv, componentType: c, count, type, ...extra });
  const gltf = {
    asset: { version: "2.0" },
    scene: 0,
    scenes: [{ nodes: [0, 1, 2] }],
    nodes: [{ name: "RootBone" }, { name: "ArmBone" }, { name: "Cloth", mesh: 0 }],
    meshes: [{ name: "ClothMesh", extras: { targetNames: ["Wind", "Twist"] }, primitives: [{ attributes: { POSITION: 0 }, indices: 3, targets: [{ POSITION: 1 }, { POSITION: 2 }] }] }],
    animations: [
      {
        name: "enter",
        samplers: [
          { input: 4, output: 5, interpolation: "LINEAR" },
          { input: 4, output: 7, interpolation: "LINEAR" },
          { input: 4, output: 9, interpolation: "LINEAR" },
          { input: 4, output: 10, interpolation: "CUBICSPLINE" },
        ],
        channels: [
          { sampler: 0, target: { node: 0, path: "rotation" } },
          { sampler: 1, target: { node: 0, path: "translation" } },
          ...(jumpDeg2 === null ? [] : [{ sampler: 2, target: { node: 1, path: "rotation" } }]),
          { sampler: 3, target: { node: 2, path: "weights" } },
        ],
      },
      {
        name: "hold",
        samplers: [{ input: 4, output: 6, interpolation: "LINEAR" }, { input: 4, output: 8, interpolation: "LINEAR" }],
        channels: [{ sampler: 0, target: { node: 0, path: "rotation" } }, { sampler: 1, target: { node: 0, path: "translation" } }],
      },
    ],
    accessors: [
      acc(0, 5126, 3, "VEC3", { min: [0, 0, 0], max: [1, 1, 0] }), acc(1, 5126, 3, "VEC3"), acc(2, 5126, 3, "VEC3"),
      acc(3, 5123, 3, "SCALAR"), acc(4, 5126, 2, "SCALAR", { min: [0], max: [0.5] }),
      acc(5, rotComp, 2, "VEC4", { normalized: true }), acc(6, 5126, 2, "VEC4"),
      acc(7, 5126, 2, "VEC3"), acc(8, 5126, 2, "VEC3"), acc(9, 5126, 2, "VEC4"), acc(10, 5126, 12, "SCALAR"),
    ],
    bufferViews: views,
    buffers: [{ byteLength: binBuf.length }],
  };
  const jsonRaw = Buffer.from(JSON.stringify(gltf), "utf8");
  const jsonBuf = jsonRaw.length % 4 ? Buffer.concat([jsonRaw, Buffer.alloc(4 - (jsonRaw.length % 4), 0x20)]) : jsonRaw;
  const hdr = Buffer.alloc(20), bHdr = Buffer.alloc(8);
  hdr.write("glTF", 0, "ascii"); hdr.writeUInt32LE(2, 4); hdr.writeUInt32LE(28 + jsonBuf.length + binBuf.length, 8);
  hdr.writeUInt32LE(jsonBuf.length, 12); hdr.writeUInt32LE(0x4e4f534a, 16);
  bHdr.writeUInt32LE(binBuf.length, 0); bHdr.writeUInt32LE(0x004e4942, 4);
  return Buffer.concat([hdr, jsonBuf, bHdr, binBuf]);
}

describe("MengTo scripts upgrades", () => {
  test("mix.py applies 4x oversampled 192kHz limiter and exposes trim_acoustic_onset", () => {
    const dir = makeTemp("mengto-mix-");
    mkdirSync(join(dir, "src/timeline"), { recursive: true });
    mkdirSync(join(dir, "sound/sfx"), { recursive: true });
    writeFileSync(join(dir, "package.json"), JSON.stringify({ "live-studio": { soundTimeline: "src/timeline/audio.json" } }));
    writeFileSync(join(dir, "src/edit.json"), JSON.stringify({ end: 1.0, voice: { lines: [], warp: [] } }));
    writeFileSync(
      join(dir, "src/timeline/audio.json"),
      JSON.stringify({ voice: false, drive: 6, lufs: -14, beds: [], sfx: [{ name: "hit", at: 0.1, gain: 6 }] }),
    );
    writeStereoWav(join(dir, "sound/sfx/hit.wav"), 48000, 0.3, (t) => 0.99 * Math.sin(2 * Math.PI * 12000 * t));

    const mixRun = runPy([pyPath("scripts/sound/mix.py")], dir);
    expect(mixRun.status, mixRun.stderr).toBe(0);
    expect(existsSync(join(dir, "sound/mix_raw.wav"))).toBe(true);

    const pyCode = `
import json, sys, wave
import numpy as np
sys.path.insert(0, sys.argv[1])
import mix, listen

_, _, mix_tp = listen.loudness("sound/mix_raw.wav")
with wave.open("sound/mix_raw.wav", "rb") as w:
    mix_sr = w.getframerate()
sr = 48000
buf = np.concatenate([np.full(4800, 0.01, dtype=np.float32), np.array([1.0, 0.5, 0.25], dtype=np.float32)])
trimmed, onset_s = mix.trim_acoustic_onset(buf, sr, ratio=0.08)
i16_trim, i16_on = mix.trim_acoustic_onset(np.array([0, 0, -32768, -16000], dtype=np.int16), sr, ratio=0.08)
print(json.dumps({
    "mixTp": mix_tp, "mixSr": mix_sr, "trimmedLen": int(len(trimmed)), "onsetSec": onset_s,
    "i16Ok": i16_trim.dtype == np.int16 and int(i16_trim[0]) == -32768 and round(i16_on * sr) == 2,
}))
`;
    const helperRun = runPy(["-c", pyCode, join(REPO, "scripts/sound")], dir);
    expect(helperRun.status, helperRun.stderr).toBe(0);
    const parsed = JSON.parse(helperRun.stdout);
    expect(parsed.mixSr).toBe(48000);
    expect(parsed.mixTp).toBeLessThanOrEqual(-6.5);
    expect(parsed.trimmedLen).toBe(3);
    expect(parsed.onsetSec).toBeCloseTo(0.1, 4);
    expect(parsed.i16Ok).toBe(true);
  }, 30_000);

  test("listen.py levels to the target under the true-peak ceiling", () => {
    const dir = makeTemp("mengto-listen-");
    const quietTone = join(dir, "quiet.wav");
    const leveledTone = join(dir, "leveled.wav");
    writeStereoWav(quietTone, 48000, 1.0, (t) => 0.05 * Math.sin(2 * Math.PI * 440 * t));

    const pyCode = `
import json, sys
sys.path.insert(0, sys.argv[1])
import listen

listen.level(sys.argv[2], sys.argv[3], -14.0)
integrated, _, tp = listen.loudness(sys.argv[3])

print(json.dumps({
    "integrated": integrated, "tp": tp,
}))
`;
    const res = runPy(["-c", pyCode, join(REPO, "scripts/sound"), quietTone, leveledTone]);
    expect(res.status, res.stderr).toBe(0);
    const out = JSON.parse(res.stdout);
    expect(out.integrated).toBeCloseTo(-14.0, 0);
    expect(out.tp).toBeLessThanOrEqual(-1.4);
    expect(runPy([pyPath("scripts/sound/listen.py"), "--help"]).status).toBe(0);
  }, 60_000);

  test("glb.ts computeRigSignature + simplifyWithAttributes fallback and check.ts auditSurfaceSkinWeights", async () => {
    const dir = makeTemp("mengto-glb-");
    const { doc, head } = buildGridDoc({ hairRoughness: 0.2, hairMetal: 0.4, zeroWeight: true, unnormalized: true });
    const sigBefore = computeRigSignature(doc);
    expect(sigBefore).toMatch(/^[0-9a-f]{64}$/);

    const simp = await simplifyWithAttributes(doc, { targetRatio: 0.5 });
    expect(simp.usedAttributeSimplifier).toBe(true);
    expect(simp.facesAfter).toBeLessThan(simp.facesBefore);
    expect(computeRigSignature(doc)).toBe(sigBefore);

    const audit = auditSurfaceSkinWeights(doc);
    expect(audit.unweightedVertices).toBeGreaterThanOrEqual(1);
    expect(audit.unnormalizedVertices).toBeGreaterThanOrEqual(1);
    expect(audit.warnings.map((w) => w.code)).toContain("dark-hair-sheen");
    expect(audit.warnings.map((w) => w.code)).toContain("skin-weights-zero");
    expect(audit.warnings.map((w) => w.code)).toContain("skin-weights-unnormalized");

    const glbPath = join(dir, "char.glb");
    await new NodeIO().write(glbPath, doc);
    const report = await inspectModel(glbPath);
    expect(report.warnings.map((w) => w.code)).toContain("dark-hair-sheen");

    const matteOrm = await sharp(Buffer.from([255, Math.round(0.85 * 255), 0]), { raw: { width: 1, height: 1, channels: 3 } }).png().toBuffer();
    const { doc: docOrm, hairMat } = buildGridDoc({ hairRoughness: 1, hairMetal: 1 });
    hairMat.setMetallicRoughnessTexture(docOrm.createTexture("orm").setMimeType("image/png").setImage(matteOrm));
    const ormGlb = join(dir, "char-orm.glb");
    await new NodeIO().write(ormGlb, docOrm);
    const ormRep = await inspectModel(ormGlb);
    expect(ormRep.warnings.map((w) => w.code)).not.toContain("dark-hair-sheen");

    const { doc: docBadJ } = buildGridDoc({ badJoint: true });
    const badJGlb = join(dir, "bad-joint.glb");
    await new NodeIO().write(badJGlb, docBadJ);
    const badJRep = await inspectModel(badJGlb);
    expect(badJRep.ok).toBe(false);
    expect(badJRep.next).toBe("fix or replace this asset before placing it in a scene");

    const { doc: docSlim } = buildGridDoc({ hairRoughness: 0.7, hairMetal: 0 });
    const slimGlb = join(dir, "slim.glb");
    await new NodeIO().write(slimGlb, docSlim);
    await slimModel(slimGlb, dir, { preserveRigDetail: true, targetRatio: 0.5 });
    await MeshoptDecoder.ready;
    const slimDoc = await new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ "meshopt.decoder": MeshoptDecoder }).read(slimGlb);
    const slimTris = (name) => slimDoc.getRoot().listMeshes().find((m) => m.getName() === name).listPrimitives()[0].getIndices().getCount() / 3;
    expect(slimTris("Head")).toBeGreaterThan(slimTris("Torso"));

    head.setName("Skull");
    expect(computeRigSignature(doc)).not.toBe(sigBefore);

    const { doc: docFallback } = buildGridDoc();
    const origSimplify = MeshoptSimplifier.simplifyWithAttributes;
    MeshoptSimplifier.simplifyWithAttributes = undefined;
    try {
      const fb = await simplifyWithAttributes(docFallback, { error: 0.01 });
      expect(fb.usedAttributeSimplifier).toBe(false);
    } finally {
      MeshoptSimplifier.simplifyWithAttributes = origSimplify;
    }
  });

  test("extract-ink-alpha.py produces un-premultiplied transparent ink PNG without white halos", async () => {
    const dir = makeTemp("mengto-ink-");
    const inPng = join(dir, "plate.png");
    const outPng = join(dir, "ink.png");

    const w = 64;
    const h = 64;
    const raw = Buffer.alloc(w * h * 3, 250);
    for (let y = 20; y < 44; y++) {
      for (let x = 20; x < 44; x++) {
        const idx = (y * w + x) * 3;
        const v = x === 20 || x === 43 ? 130 : 10;
        raw[idx] = v;
        raw[idx + 1] = v;
        raw[idx + 2] = v;
      }
    }
    await sharp(raw, { raw: { width: w, height: h, channels: 3 } }).png().toFile(inPng);

    expect(runPy([pyPath("scripts/tools/extract-ink-alpha.py"), "--help"]).status).toBe(0);
    const run = runPy([pyPath("scripts/tools/extract-ink-alpha.py"), inPng, outPng, "--top-color", "#ff0000", "--bottom-color", "#0000ff", "--pad", "4", "--json"]);
    expect(run.status, run.stderr).toBe(0);
    const meta = JSON.parse(run.stdout);
    expect(meta.mode).toBe("dark-on-light");
    expect(meta.width).toBe(32);
    expect(meta.height).toBe(32);

    const { data } = await sharp(outPng).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    expect(data[3]).toBe(0);
    expect(data[0]).toBeGreaterThan(200);
    const aaEdge = (16 * 32 + 4) * 4;
    expect(data[aaEdge + 3]).toBeGreaterThan(0);
    expect(data[aaEdge + 3]).toBeLessThan(255);
    expect(data[aaEdge + 1]).toBe(0);
    const center = (16 * 32 + 16) * 4;
    expect(data[center + 3]).toBe(255);
    expect(data[center]).toBeGreaterThan(80);
    expect(data[center + 1]).toBe(0);
  }, 30_000);

  test("blind-judge.py packs consistent per-judge X/Y bundles and tallies keep-lower scores", () => {
    const dir = makeTemp("mengto-judge-");
    const bDir = join(dir, "before");
    const aDir = join(dir, "after");
    const bundle = join(dir, "bundle");
    mkdirSync(bDir, { recursive: true });
    mkdirSync(aDir, { recursive: true });
    const bFile = join(bDir, "shot1.png"), aFile = join(aDir, "shot1.png");
    writeFileSync(bFile, "B1");
    writeFileSync(join(bDir, "shot2.png"), "B2");
    writeFileSync(aFile, "A1");
    writeFileSync(join(aDir, "shot2.png"), "A2");
    utimesSync(bFile, 1_500_000_000, 1_500_000_000);
    utimesSync(aFile, 1_600_000_000, 1_600_000_000);

    expect(runPy([pyPath("scripts/tools/blind-judge.py"), "--help"]).status).toBe(0);
    const packRun = runPy([pyPath("scripts/tools/blind-judge.py"), "pack", "--before", bDir, "--after", aDir, "--out", bundle, "--judges", "alice,bob", "--seed", "7", "--json"]);
    expect(packRun.status, packRun.stderr).toBe(0);
    const packInfo = JSON.parse(packRun.stdout);
    expect(packInfo.itemCount).toBe(2);
    expect(existsSync(packInfo.keyFile)).toBe(true);

    const key = JSON.parse(readFileSync(packInfo.keyFile, "utf8"));
    for (const j of ["alice", "bob"]) {
      const expectedPrefix = key.judges[j].X === "after" ? "A" : "B";
      const xOut = join(bundle, j, "shot1-X.png");
      expect(readFileSync(xOut, "utf8")).toBe(`${expectedPrefix}1`);
      expect(Math.abs(statSync(xOut).mtimeMs - 1_500_000_000_000)).toBeGreaterThan(1000);
      expect(readFileSync(join(bundle, j, "shot2-X.png"), "utf8")).toBe(`${expectedPrefix}2`);
    }

    const writeJudgeResult = (j, scoreBefore, scoreAfter) => {
      const xIsAfter = key.judges[j].X === "after";
      writeFileSync(
        join(bundle, `${j}-result.json`),
        JSON.stringify({ X: xIsAfter ? scoreAfter : scoreBefore, Y: xIsAfter ? scoreBefore : scoreAfter, better: xIsAfter ? "x" : "y" }),
      );
    };
    writeJudgeResult("alice", { lighting: [6, 7], face: 6 }, { lighting: [9, 8], face: 8 });
    writeJudgeResult("bob", { lighting: [7, 5], face: 7 }, { lighting: [8, 9], face: 7 });

    const tallyRun = runPy([pyPath("scripts/tools/blind-judge.py"), "tally", "--key", packInfo.keyFile, "--dir", bundle, "--json"]);
    expect(tallyRun.status, tallyRun.stderr).toBe(0);
    const tally = JSON.parse(tallyRun.stdout);
    expect(tally.lower.before.lighting).toEqual([6, 5]);
    expect(tally.lower.after.lighting).toEqual([8, 8]);
    expect(tally.lower.after.face).toBe(7);
    expect(tally.tally).toEqual({ wins: 3, ties: 0, losses: 0 });
    expect(tally.better).toEqual({ alice: "after", bob: "after" });
    expect(tally.pairDrift.max).toBe(2);
    const sfRun = runPy([pyPath("scripts/tools/blind-judge.py"), "pack", "--before", bFile, "--after", aFile, "--out", join(dir, "single"), "--json"]);
    expect(sfRun.status, sfRun.stderr).toBe(0);
    expect(existsSync(join(dir, "single/j1/item-X.png"))).toBe(true);
    for (const badJ of ["../evil", "C:evil"]) {
      expect(runPy([pyPath("scripts/tools/blind-judge.py"), "pack", "--before", bFile, "--after", aFile, "--out", join(dir, "bad"), "--judges", `${badJ},j2`]).status).toBe(1);
      const badKey = join(dir, `bad-${badJ.replace(/[^a-z]/gi, "")}.json`);
      writeFileSync(badKey, JSON.stringify({ judges: { [badJ]: { X: "before", Y: "after" }, j2: { X: "after", Y: "before" } } }));
      expect(runPy([pyPath("scripts/tools/blind-judge.py"), "tally", "--key", badKey, "--dir", bundle]).status).toBe(1);
    }
  }, 30_000);

  test("audit-glb-motion.py validates rest cuts, >90 deg quaternion jumps, and morph edge strain", () => {
    const dir = makeTemp("mengto-glb-audit-");
    const goodGlb = join(dir, "good.glb"), i8Glb = join(dir, "i8.glb"), badGlb = join(dir, "bad.glb");
    writeFileSync(goodGlb, buildTestGlb({ jumpDeg: 20, restShiftMm: 0.01, morphScale: 0.02 }));
    writeFileSync(i8Glb, buildTestGlb({ jumpDeg: 22.5, restShiftMm: 0.01, morphScale: 0.02, rotComp: 5120 }));
    writeFileSync(badGlb, buildTestGlb({ jumpDeg: 120, jumpDeg2: 110, restShiftMm: 5.0, morphScale: 1.5 }));

    expect(runPy([pyPath("scripts/tools/audit-glb-motion.py"), "--help"]).status).toBe(0);
    const i8Run = runPy([pyPath("scripts/tools/audit-glb-motion.py"), i8Glb, "--strict"]);
    expect(i8Run.status, i8Run.stdout + i8Run.stderr).toBe(0);
    expect(JSON.parse(i8Run.stdout).ok).toBe(true);
    const goodRun = runPy([pyPath("scripts/tools/audit-glb-motion.py"), goodGlb, "--rest-cut", "enter:hold", "--strict"]);
    expect(goodRun.status, goodRun.stdout + goodRun.stderr).toBe(0);
    const goodRep = JSON.parse(goodRun.stdout);
    expect(goodRep.ok).toBe(true);
    expect(goodRep.clips.enter.largestRotationStepDeg).toBeCloseTo(20, 1);
    expect(goodRep.over90DegSteps).toEqual([]);
    expect(goodRep.restCuts[0].ok).toBe(true);
    expect(goodRep.morphStrain[0].warn).toBe(false);

    const badRun = runPy([pyPath("scripts/tools/audit-glb-motion.py"), badGlb, "--rest-cut", "enter:hold", "--strict"]);
    expect(badRun.status).toBe(1);
    const badRep = JSON.parse(badRun.stdout);
    expect(badRep.ok).toBe(false);
    expect(badRep.over90DegSteps.length).toBe(3);
    expect(badRep.restCuts[0].ok).toBe(false);
    expect(badRep.restCuts[0].translationMm).toBeCloseTo(5.0, 2);
    expect(badRep.morphStrain[0].p99Strain).toBeGreaterThan(0.25);
    expect(badRep.morphStrain[0].warn).toBe(true);
  }, 30_000);
});
