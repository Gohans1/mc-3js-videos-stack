import { Document, NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { describe, expect, test } from "bun:test";
import { MeshoptDecoder } from "meshoptimizer";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

import { verdict } from "../../.claude/hooks/cli-guard";
import { beats } from "../beats";
import { selectPython } from "../review/qc";

const SCRIPTS_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const REAL_ASSET = join(SCRIPTS_DIR, "real-asset.ts");
const LISTEN_PY = join(SCRIPTS_DIR, "sound/listen.py");
const SHEET_PY = join(SCRIPTS_DIR, "review/sheet.py");
const QC_TS = join(SCRIPTS_DIR, "review/qc.ts");
const CLEAN_RM = { recursive: true, force: true, maxRetries: 3 };

describe("t3 CLI upgrades", () => {
  test("cli-guard allows CRLF Python heredocs while blocking piped film commands", () => {
    const crlfPy = "python - <<'PY'\r\nbun run find door | head\r\nPY";
    expect(verdict(crlfPy)).toBeUndefined();

    const crlfDouble = 'python3 - <<"EOF"\r\nbun run render stills | tail\r\nEOF\r\n';
    expect(verdict(crlfDouble)).toBeUndefined();

    expect(verdict("bun run find door | head\r\n")).toStartWith("Nothing in this command ran");
    expect(
      verdict("python - <<'PY'\r\nprint(1)\r\nPY\r\nbun run render stills | tail"),
    ).toStartWith("Nothing in this command ran");
  });

  test("beats retime --from-dt preserves JSON dt when t differs from beat", () => {
    const film = mkdtempSync(join(tmpdir(), "beats-from-dt-"));
    try {
      mkdirSync(join(film, "src/timeline"), { recursive: true });
      writeFileSync(
        join(film, "src/beats.json"),
        JSON.stringify({
          source: "",
          pace: { lead: 0.1, word: 0.05, syllable: 0.15, comma: 0.1, dash: 0.15, stop: 0.3, tail: 0.5 },
          lines: [{ id: "run", text: "You run to the house.", cues: { house: "house" } }],
          words: [],
          times: {},
        }),
      );
      writeFileSync(join(film, "src/edit.json"), JSON.stringify({ end: 10 }));
      writeFileSync(
        join(film, "src/timeline/cam.json"),
        JSON.stringify([{ id: "cam1", cue: "run.house", dt: 0.2, p: [0, 1, 2], l: [0, 0, 0] }]),
      );

      beats(["estimate"], film);
      const houseTime = JSON.parse(readFileSync(join(film, "src/beats.json"), "utf8")).times["run.house"];
      const camRows = JSON.parse(readFileSync(join(film, "src/timeline/cam.json"), "utf8"));
      camRows[0].dt = 1.25;
      camRows[0].t = camRows[0].beat + 0.5;
      writeFileSync(join(film, "src/timeline/cam.json"), JSON.stringify(camRows));

      beats(["retime", "--from-dt"], film);
      const retimed = JSON.parse(readFileSync(join(film, "src/timeline/cam.json"), "utf8"))[0];
      expect(retimed.dt).toBe(1.25);
      expect(retimed.t).toBeCloseTo(houseTime + 1.25, 3);
      expect(retimed.beat).toBeCloseTo(retimed.t, 3);
    } finally {
      rmSync(film, CLEAN_RM);
    }
  });

  test("listen.py exposes DRIVE_MAX == 6, warns on drive > 6, accepts --allow-abrupt-end, and hints --final on video path", () => {
    const dir = mkdtempSync(join(tmpdir(), "listen-t3-"));
    try {
      const wav = join(dir, "mix.wav");
      const gen = spawnSync(
        "ffmpeg",
        ["-v", "error", "-y", "-f", "lavfi", "-i", "aevalsrc=0.1*sin(2*PI*440*t):s=48000:d=2", wav],
        { encoding: "utf8", timeout: 20_000 },
      );
      expect(gen.status).toBe(0);

      const pyCheck = spawnSync(
        "python",
        [
          "-c",
          `import sys, json; sys.path.insert(0, sys.argv[1]); import listen
print(json.dumps({"driveMax": listen.DRIVE_MAX, "rep": listen.loudness_report(sys.argv[2], -14, drive=7)}))`,
          join(SCRIPTS_DIR, "sound"),
          wav,
        ],
        { encoding: "utf8", timeout: 20_000 },
      );
      expect(pyCheck.status).toBe(0);
      const parsed = JSON.parse(pyCheck.stdout);
      expect(parsed.driveMax).toBe(6);
      expect(parsed.rep.join("\n")).toContain("keep drive <= 6 dB");

      const strayPath = spawnSync("python", [LISTEN_PY, "renders/final_video.mp4"], {
        cwd: dir,
        encoding: "utf8",
        timeout: 20_000,
      });
      expect(strayPath.status).toBe(2);
      expect(strayPath.stderr).toContain("did you mean --final");

      mkdirSync(join(dir, "src/timeline"), { recursive: true });
      mkdirSync(join(dir, "sound/sfx"), { recursive: true });
      writeFileSync(join(dir, "src/scene.ts"), "");
      writeFileSync(join(dir, "package.json"), "{}");
      writeFileSync(join(dir, "src/edit.json"), JSON.stringify({ end: 2, voice: { warp: [], lines: [] } }));
      const hitWav = join(dir, "sound/sfx/hit.wav");
      const mkHit = spawnSync(
        "ffmpeg",
        ["-v", "error", "-y", "-f", "lavfi", "-i", "aevalsrc=0.2*sin(2*PI*440*t):s=48000:c=stereo:d=2", "-c:a", "pcm_s16le", hitWav],
        { encoding: "utf8", timeout: 20_000 },
      );
      expect(mkHit.status).toBe(0);
      writeFileSync(
        join(dir, "src/timeline/audio.json"),
        JSON.stringify({ lufs: -14, drive: 0, voice: false, beds: [{ name: "hit", from: 0, to: 2, gain: 0, fadeIn: 0, fadeOut: 0 }], sfx: [] }),
      );

      const allowEnd = spawnSync("python", [LISTEN_PY, "--allow-abrupt-end"], {
        cwd: dir,
        encoding: "utf8",
        timeout: 30_000,
      });
      expect(allowEnd.status).toBe(0);
      expect(allowEnd.stdout).not.toContain("abrupt end:");
      const listenJson = JSON.parse(readFileSync(join(dir, "renders/listen.json"), "utf8"));
      expect(listenJson.abrupt_end).toBe(false);
    } finally {
      rmSync(dir, CLEAN_RM);
    }
  }, 60_000);

  test("real-asset pack-surface normalizes ambientCG maps into _diff/_nor_gl/_arm and surface.json", async () => {
    const dir = mkdtempSync(join(tmpdir(), "pack-surface-"));
    try {
      const solidPng = async (name: string, r: number, g: number, b: number) => {
        await sharp(Buffer.from([r, g, b, r, g, b, r, g, b, r, g, b]), {
          raw: { width: 2, height: 2, channels: 3 },
        })
          .png()
          .toFile(join(dir, name));
      };
      await Promise.all([
        solidPng("Cobble001_Color.png", 180, 140, 110),
        solidPng("Cobble001_NormalGL.png", 128, 128, 255),
        solidPng("Cobble001_AmbientOcclusion.png", 200, 200, 200),
        solidPng("Cobble001_Roughness.png", 150, 150, 150),
        solidPng("Cobble001_Metalness.png", 10, 10, 10),
      ]);

      const run = spawnSync("bun", [REAL_ASSET, "pack-surface", dir, "--json"], {
        cwd: dir,
        encoding: "utf8",
        timeout: 30_000,
      });
      expect(run.status).toBe(0);
      const out = JSON.parse(run.stdout);
      expect(existsSync(join(dir, "Cobble001_diff.jpg"))).toBe(true);
      expect(existsSync(join(dir, "Cobble001_nor_gl.jpg"))).toBe(true);
      expect(existsSync(join(dir, "Cobble001_arm.jpg"))).toBe(true);
      expect(existsSync(join(dir, "surface.json"))).toBe(true);
      expect(out.surface).toEqual({
        map: "Cobble001_diff.jpg",
        normalMap: "Cobble001_nor_gl.jpg",
        aoMap: "Cobble001_arm.jpg",
        roughnessMap: "Cobble001_arm.jpg",
        metalnessMap: "Cobble001_arm.jpg",
      });
    } finally {
      rmSync(dir, CLEAN_RM);
    }
  }, 20_000);

  test("sheet.py documents and validates normalized --crop and --compare flags", async () => {
    const help = spawnSync("python", [SHEET_PY, "--help"], { encoding: "utf8", timeout: 15_000 });
    expect(help.status).toBe(0);
    expect(help.stdout).toContain("--compare");
    expect(help.stdout).toContain("--crop");

    const dir = mkdtempSync(join(tmpdir(), "sheet-t3-"));
    try {
      mkdirSync(join(dir, "renders"), { recursive: true });
      const imgPath = join(dir, "renders/still_1s.png");
      await sharp({
        create: { width: 40, height: 20, channels: 3, background: { r: 120, g: 180, b: 220 } },
      })
        .png()
        .toFile(imgPath);

      const normCrop = spawnSync(
        "python",
        [SHEET_PY, "renders/still_1s.png", "--crop", "0.25,0.25,0.5,0.5", "--out", "renders/cropped.jpg"],
        { cwd: dir, encoding: "utf8", timeout: 20_000 },
      );
      expect(normCrop.status).toBe(0);
      expect(existsSync(join(dir, "renders/cropped.jpg"))).toBe(true);

      const badCrop = spawnSync(
        "python",
        [SHEET_PY, "renders/still_1s.png", "--crop", "1.2,0,0.5,0.5"],
        { cwd: dir, encoding: "utf8", timeout: 15_000 },
      );
      expect(badCrop.status).toBe(2);
      expect(badCrop.stderr).toContain("normalized --crop");

      const compareOnImg = spawnSync(
        "python",
        [SHEET_PY, "renders/still_1s.png", "--compare", "references/ref.mp4"],
        { cwd: dir, encoding: "utf8", timeout: 15_000 },
      );
      expect(compareOnImg.status).toBe(2);
      expect(compareOnImg.stderr).toContain("--compare goes with a video");
    } finally {
      rmSync(dir, CLEAN_RM);
    }
  }, 20_000);

  test("real-asset compress writes parseable meshopt/webp .glb, rejects non-.glb output, and pack-surface rejects empty dirs", async () => {
    const dir = mkdtempSync(join(tmpdir(), "compress-pack-"));
    try {
      await MeshoptDecoder.ready;
      const io = new NodeIO()
        .registerExtensions(ALL_EXTENSIONS)
        .registerDependencies({ "meshopt.decoder": MeshoptDecoder });
      const doc = new Document();
      const buf = doc.createBuffer();
      const pos = doc
        .createAccessor()
        .setType("VEC3")
        .setArray(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]))
        .setBuffer(buf);
      const uv = doc
        .createAccessor()
        .setType("VEC2")
        .setArray(new Float32Array([0, 0, 1, 0, 0, 1]))
        .setBuffer(buf);
      const rawTex = Buffer.alloc(8 * 8 * 3);
      for (let i = 0; i < rawTex.length; i++) rawTex[i] = (i * 37) % 255;
      const pngBytes = await sharp(rawTex, { raw: { width: 8, height: 8, channels: 3 } })
        .png()
        .toBuffer();
      const tex = doc.createTexture("albedo").setImage(new Uint8Array(pngBytes)).setMimeType("image/png");
      const mat = doc.createMaterial("mat").setBaseColorTexture(tex);
      const prim = doc.createPrimitive().setAttribute("POSITION", pos).setAttribute("TEXCOORD_0", uv).setMaterial(mat);
      doc.createScene("scene").addChild(doc.createNode("node").setMesh(doc.createMesh("tri").addPrimitive(prim)));

      const inputGlb = join(dir, "in.glb");
      const outputGlb = join(dir, "out.glb");
      await io.write(inputGlb, doc);

      const ok = spawnSync("bun", [REAL_ASSET, "compress", inputGlb, outputGlb, "--json"], {
        cwd: dir,
        encoding: "utf8",
        timeout: 30_000,
      });
      expect(ok.status).toBe(0);
      expect(existsSync(outputGlb)).toBe(true);
      const report = JSON.parse(ok.stdout);
      expect(report.bytesAfter).toBeGreaterThan(0);
      const parsed = await io.read(outputGlb);
      expect(parsed.getRoot().listMeshes()).toHaveLength(1);
      expect(parsed.getRoot().listTextures()[0]?.getMimeType()).toBe("image/webp");

      const badExt = spawnSync("bun", [REAL_ASSET, "compress", inputGlb, join(dir, "out.gltf")], {
        cwd: dir,
        encoding: "utf8",
        timeout: 15_000,
      });
      expect(badExt.status).toBe(2);
      expect(badExt.stderr).toContain("writes binary .glb output");

      const emptyDir = join(dir, "empty-surface");
      mkdirSync(emptyDir);
      const emptyPack = spawnSync("bun", [REAL_ASSET, "pack-surface", emptyDir], {
        cwd: dir,
        encoding: "utf8",
        timeout: 15_000,
      });
      expect(emptyPack.status).toBe(2);
      expect(emptyPack.stderr).toContain("no surface texture maps found");
      expect(existsSync(join(emptyDir, "surface.json"))).toBe(false);
    } finally {
      rmSync(dir, CLEAN_RM);
    }
  }, 60_000);

  test("sheet.py --compare --crop builds a real side-by-side JPEG montage, and overview --compare writes --out", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sheet-compare-"));
    try {
      mkdirSync(join(dir, "renders"), { recursive: true });
      const vid = join(dir, "ours.mp4");
      const ref = join(dir, "ref.mp4");
      for (const [out, color] of [
        [vid, "red"],
        [ref, "blue"],
      ] as const) {
        const gen = spawnSync(
          "ffmpeg",
          ["-v", "error", "-y", "-f", "lavfi", "-i", `color=c=${color}:s=160x120:d=1:r=10`, "-c:v", "libx264", "-pix_fmt", "yuv420p", out],
          { encoding: "utf8", timeout: 20_000 },
        );
        expect(gen.status).toBe(0);
      }

      const cmpOut = join(dir, "renders/cmp.jpg");
      const ok = spawnSync(
        "python",
        [SHEET_PY, vid, "0.1,0.3", "--compare", ref, "--crop", "0.1,0.1,0.8,0.8", "--out", cmpOut],
        { cwd: dir, encoding: "utf8", timeout: 30_000 },
      );
      expect(ok.status).toBe(0);
      expect(existsSync(cmpOut)).toBe(true);
      const meta = await sharp(cmpOut).metadata();
      expect(meta.format).toBe("jpeg");
      expect(meta.width ?? 0).toBeGreaterThan(0);
      expect(meta.height ?? 0).toBeGreaterThan(0);

      const overviewOut = join(dir, "renders/overview.jpg");
      const overview = spawnSync(
        "python",
        [SHEET_PY, vid, "overview", "0-1/1", "--compare", ref, "--out", overviewOut],
        { cwd: dir, encoding: "utf8", timeout: 90_000 },
      );
      expect(overview.status, overview.stderr).toBe(0);
      expect(existsSync(overviewOut)).toBe(true);
    } finally {
      rmSync(dir, CLEAN_RM);
    }
  }, 150_000);

  test.skipIf(!selectPython(["cv2", "numpy"]))("qc.ts forwards renders/cuts.json frame indices to forensics.py --cuts", () => {
    const dir = mkdtempSync(join(tmpdir(), "qc-cuts-fwd-"));
    try {
      mkdirSync(join(dir, "src"), { recursive: true });
      mkdirSync(join(dir, "renders"), { recursive: true });
      writeFileSync(join(dir, "package.json"), JSON.stringify({ "live-studio": { renderFps: 30 } }));
      writeFileSync(join(dir, "src/scene.ts"), "export const DURATION = 2;\n");
      writeFileSync(join(dir, "renders/cuts.json"), JSON.stringify({ times: [0.5, 1.0] }));

      const vid = join(dir, "renders/draft_video.mp4");
      const gen = spawnSync(
        "ffmpeg",
        ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=160x120:rate=30:duration=2", "-c:v", "libx264", "-pix_fmt", "yuv420p", vid],
        { encoding: "utf8", timeout: 20_000 },
      );
      expect(gen.status).toBe(0);

      const res = spawnSync("bun", [QC_TS, "renders/draft_video.mp4", "--checks", "forensics", "--json"], {
        cwd: dir,
        encoding: "utf8",
        timeout: 60_000,
      });
      expect([0, 1]).toContain(res.status ?? -1);
      const report = JSON.parse(res.stdout);
      const forensics = report.checks.find((c: { id: string }) => c.id === "forensics");
      expect(forensics).toBeDefined();
      expect(forensics.status).not.toBe("skip");
      expect(forensics.metrics.declared.cuts).toEqual([
        [15, 15],
        [30, 30],
      ]);
    } finally {
      rmSync(dir, CLEAN_RM);
    }
  }, 60_000);
});
