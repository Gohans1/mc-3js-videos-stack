import { afterEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { defaultBlender } from "../real-cast.ts";
import { bakePhysicsConfig, trimSettledPoses } from "../tools/bake-physics.ts";
import { computeVoxelAo, groundRoots, simplifySoup, type TreeSoup } from "../tools/bake-trees.ts";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

function makeCylinderSoup(rings = 8, segs = 12): TreeSoup {
  const posList: number[] = [];
  const normList: number[] = [];
  const uvList: number[] = [];
  const colList: number[] = [];
  const idxList: number[] = [];
  for (let r = 0; r <= rings; r++) {
    const y = 0.5 + (r / rings) * 4.0;
    const rad = r === rings ? 0.8 : 0.35;
    for (let s = 0; s < segs; s++) {
      const a = (s / segs) * Math.PI * 2;
      const nx = Math.cos(a);
      const nz = Math.sin(a);
      posList.push(nx * rad, y, nz * rad);
      normList.push(nx, 0, nz);
      uvList.push(s / segs, r / rings);
      colList.push(1, 1, 1, 1);
    }
  }
  for (let r = 0; r < rings; r++) {
    for (let s = 0; s < segs; s++) {
      const sNext = (s + 1) % segs;
      const a = r * segs + s;
      const b = r * segs + sNext;
      const c = (r + 1) * segs + s;
      const d = (r + 1) * segs + sNext;
      idxList.push(a, c, b, b, c, d);
    }
  }
  return {
    pos: new Float32Array(posList),
    norm: new Float32Array(normList),
    uv: new Float32Array(uvList),
    col: new Float32Array(colList),
    index: new Uint32Array(idxList),
  };
}

describe("Stream 5A real-cast & 5B shared tools", () => {
  test("defaultBlender auto-discovers Blender >= 4.2 including 5.x and skips < 4.2", () => {
    const root = makeTempDir("s5-blender-");
    const bf = join(root, "Blender Foundation");
    for (const ver of ["Blender 3.6", "Blender 4.1", "Blender 4.2", "Blender 5", "Blender 5.2"]) {
      const dir = join(bf, ver);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "blender.exe"), "");
    }
    const best = defaultBlender({ env: {}, platform: "win32", which: () => null, programFiles: root });
    expect(best).toBe(join(bf, "Blender 5.2", "blender.exe"));

    const rootOnly5 = makeTempDir("s5-blender5-");
    const bf5 = join(rootOnly5, "Blender Foundation");
    mkdirSync(join(bf5, "Blender 5"), { recursive: true });
    writeFileSync(join(bf5, "Blender 5", "blender.exe"), "");
    mkdirSync(join(bf5, "Blender 4.1"), { recursive: true });
    writeFileSync(join(bf5, "Blender 4.1", "blender.exe"), "");
    const five = defaultBlender({ env: {}, platform: "win32", which: () => null, programFiles: rootOnly5 });
    expect(five).toBe(join(bf5, "Blender 5", "blender.exe"));
  });

  test("cast.json East Asian presets (bj_m1..bj_m9, bj_w1..bj_w5) are strictly CC0 with zero CC-BY garments", () => {
    const cast = JSON.parse(readFileSync("scripts/real-cast/cast.json", "utf8")) as Record<
      string,
      { who?: string; skin?: string; macro?: { race?: { asian?: number } }; assets?: Array<[string, string]> }
    >;
    const bannedGarments = new Set([
      "elvs_male_shirt_untucked_bd1",
      "elvs_male_trouser",
      "elvs_male_tankshirt1",
      "mindfront_male_trousers_2",
      "clothes/elvs_male_shirt_untucked_bd1",
      "clothes/elvs_male_trouser",
      "clothes/elvs_male_tankshirt1",
      "clothes/mindfront_male_trousers_2",
    ]);
    const cc0Clothes = new Set([
      "namuhekam_male_polo_shirt",
      "toigo_basic_tucked_t-shirt",
      "elvs_crude_t-shirt_male",
      "toigo_wool_pants",
      "cortu_cargo_pants",
      "male_worksuit01",
      "shoes02",
      "shoes05",
      "shoes06",
      "toigo_long_full_skirt",
      "toigo_flats",
      "janexx_old_female_sweater",
    ]);
    const expectedIds = [
      "bj_m1",
      "bj_m2",
      "bj_m3",
      "bj_m4",
      "bj_m5",
      "bj_m6",
      "bj_m7",
      "bj_m8",
      "bj_m9",
      "bj_w1",
      "bj_w2",
      "bj_w3",
      "bj_w4",
      "bj_w5",
    ];
    for (const id of expectedIds) {
      const preset = cast[id];
      expect(preset).toBeDefined();
      expect(preset!.skin).toContain("asian");
      expect(preset!.macro?.race?.asian).toBe(1);
      for (const [slot, assetId] of preset!.assets ?? []) {
        expect(bannedGarments.has(assetId)).toBe(false);
        if (slot === "clothes") {
          expect(cc0Clothes.has(assetId)).toBe(true);
        }
      }
    }
    const castText = readFileSync("scripts/real-cast/cast.json", "utf8");
    for (const banned of bannedGarments) {
      expect(castText).not.toContain(banned);
    }
  });

  test("timeline-kit.py computes camera framing and emits/checks valid timeline JSON", () => {
    const dir = makeTempDir("s5-tl-");
    const tlDir = join(dir, "timeline");
    const frameRun = spawnSync(
      "python",
      ["scripts/tools/timeline-kit.py", "frame", "--box", "-1,0,-1", "1,2,1", "--dir", "0,0.25,1"],
      { encoding: "utf8" },
    );
    expect(frameRun.status).toBe(0);
    const framed = JSON.parse(frameRun.stdout) as { p: number[]; l: number[]; fov: number; distance: number };
    expect(framed.l).toEqual([0, 1, 0]);
    expect(framed.distance).toBeGreaterThan(2);

    const emitRun = spawnSync(
      "python",
      ["scripts/tools/timeline-kit.py", "emit", "--out", tlDir, "--duration", "6", "--subject", "0,1,0"],
      { encoding: "utf8" },
    );
    expect(emitRun.status).toBe(0);
    expect(existsSync(join(tlDir, "cam.json"))).toBe(true);
    expect(existsSync(join(tlDir, "shots.json"))).toBe(true);
    expect(existsSync(join(tlDir, "text.json"))).toBe(true);

    const checkRun = spawnSync(
      "python",
      ["scripts/tools/timeline-kit.py", "check", join(tlDir, "cam.json"), "--subject", "0,1,0"],
      { encoding: "utf8" },
    );
    expect(checkRun.status).toBe(0);
    const checked = JSON.parse(checkRun.stdout) as {
      keys: number;
      subject: Array<{ in_frame: boolean }>;
    };
    expect(checked.keys).toBe(3);
    expect(checked.subject.every((s) => s.in_frame)).toBe(true);
  });

  test("bake-map.py bakes offline Terrarium PNG tile into GLB, heightmap PNG, and metadata", async () => {
    const dir = makeTempDir("s5-map-");
    const tileDir = join(dir, "tiles");
    const zoom = 12;
    const minLon = 0.01;
    const minLat = 0.01;
    const maxLon = 0.05;
    const maxLat = 0.05;
    const xTile = Math.floor(((minLon + 180) / 360) * 2 ** zoom);
    const yTile = Math.floor(
      ((1 - Math.log(Math.tan((minLat * Math.PI) / 180) + 1 / Math.cos((minLat * Math.PI) / 180)) / Math.PI) / 2) *
        2 ** zoom,
    );
    const tileFolder = join(tileDir, String(zoom), String(xTile));
    mkdirSync(tileFolder, { recursive: true });

    const rawTile = Buffer.alloc(256 * 256 * 3);
    for (let r = 0; r < 256; r++) {
      for (let c = 0; c < 256; c++) {
        const elevMeters = 1000 + Math.round((r / 255) * 1500);
        const enc = elevMeters + 32768;
        const R = Math.floor(enc / 256);
        const G = enc % 256;
        const off = (r * 256 + c) * 3;
        rawTile[off] = R;
        rawTile[off + 1] = G;
        rawTile[off + 2] = 0;
      }
    }
    const pngTile = await sharp(rawTile, { raw: { width: 256, height: 256, channels: 3 } }).png().toBuffer();
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const d = join(tileDir, String(zoom), String(xTile + dx));
        mkdirSync(d, { recursive: true });
        writeFileSync(join(d, `${yTile + dy}.png`), pngTile);
      }
    }

    const outGlb = join(dir, "terrain.glb");
    const outPng = join(dir, "height.png");
    const outMeta = join(dir, "meta.json");
    const run = spawnSync(
      "python",
      [
        "scripts/tools/bake-map.py",
        "--bbox",
        `${minLon},${minLat},${maxLon},${maxLat}`,
        "--zoom",
        String(zoom),
        "--cols",
        "8",
        "--rows",
        "8",
        "--tile-dir",
        tileDir,
        "--out-glb",
        outGlb,
        "--out-heightmap",
        outPng,
        "--out-meta",
        outMeta,
      ],
      { encoding: "utf8" },
    );
    expect(run.status).toBe(0);
    const glbBytes = readFileSync(outGlb);
    expect(glbBytes.subarray(0, 4).toString("ascii")).toBe("glTF");
    const hMeta = await sharp(outPng).metadata();
    expect(hMeta.width).toBe(8);
    expect(hMeta.height).toBe(8);
    const meta = JSON.parse(readFileSync(outMeta, "utf8")) as {
      minElevationM: number;
      maxElevationM: number;
    };
    expect(meta.minElevationM).toBeGreaterThanOrEqual(1000);
    expect(meta.maxElevationM).toBeLessThanOrEqual(2500);
  });

  test("bake-trees.ts grounds roots, computes voxel AO, simplifies geometry, and serves --help", async () => {
    const soup = makeCylinderSoup(10, 12);
    const grounded = groundRoots(soup);
    let minGroundedY = Infinity;
    for (let i = 0; i < grounded.pos.length; i += 3) {
      minGroundedY = Math.min(minGroundedY, grounded.pos[i + 1]!);
    }
    expect(minGroundedY).toBe(0);

    const ao = computeVoxelAo(grounded, 12);
    let minColor = 1;
    for (let i = 0; i < ao.col.length; i += 4) {
      minColor = Math.min(minColor, ao.col[i]!);
    }
    expect(minColor).toBeLessThan(1);

    const lod = await simplifySoup(ao, 0.35);
    expect(lod.index.length).toBeLessThan(ao.index.length);

    const helpRun = spawnSync("bun", ["run", "scripts/tools/bake-trees.ts", "--help"], { encoding: "utf8" });
    expect(helpRun.status).toBe(0);
    expect(helpRun.stdout).toContain("--ground-roots");
  });

  test("rig-canine.py and pose-hand.py work outside Blender for --help and JSON layout/presets", () => {
    const canineRun = spawnSync(
      "python",
      ["scripts/tools/rig-canine.py", "--out", "canine.glb", "--dump-layout", "--action", "trot"],
      { encoding: "utf8" },
    );
    expect(canineRun.status).toBe(0);
    const canine = JSON.parse(canineRun.stdout) as {
      action: string;
      joints: Record<string, [number[], number[]]>;
    };
    expect(canine.action).toBe("trot");
    expect(Object.keys(canine.joints)).toContain("front_thigh_L");

    const handRun = spawnSync(
      "python",
      ["scripts/tools/pose-hand.py", "--list-poses"],
      { encoding: "utf8" },
    );
    expect(handRun.status).toBe(0);
    const poses = JSON.parse(handRun.stdout) as Record<string, Record<string, number[]>>;
    expect(poses.grip?.index?.length).toBe(4);
    expect(poses.open?.thumb?.length).toBe(4);

    const matchScript = [
      "import importlib.util, json",
      "spec = importlib.util.spec_from_file_location('pose_hand', 'scripts/tools/pose-hand.py')",
      "mod = importlib.util.module_from_spec(spec)",
      "spec.loader.exec_module(mod)",
      "bones = [f'RightHand{f}{i}' for f in ('Thumb', 'Index', 'Middle', 'Ring', 'Pinky') for i in (1, 2, 3)]",
      "rigify = ['metacarpal_index_R', 'proximal_index_R', 'intermediate_index_R', 'distal_index_R']",
      "print(json.dumps({'mixamo': mod.match_finger_bones(bones, side='right'), 'rigify': mod.match_finger_bones(rigify, side='right')}))",
    ].join("; ");
    const matchRun = spawnSync("python", ["-c", matchScript], { encoding: "utf8" });
    expect(matchRun.status).toBe(0);
    const { mixamo, rigify } = JSON.parse(matchRun.stdout) as {
      mixamo: Record<string, Array<string | null>>;
      rigify: Record<string, Array<string | null>>;
    };
    expect(mixamo.thumb).toEqual(["RightHandThumb1", "RightHandThumb2", "RightHandThumb3"]);
    expect(mixamo.index).toEqual(["RightHandIndex1", "RightHandIndex2", "RightHandIndex3"]);
    expect(mixamo.middle).toEqual(["RightHandMiddle1", "RightHandMiddle2", "RightHandMiddle3"]);
    expect(mixamo.ring).toEqual(["RightHandRing1", "RightHandRing2", "RightHandRing3"]);
    expect(mixamo.pinky).toEqual(["RightHandPinky1", "RightHandPinky2", "RightHandPinky3"]);
    expect(rigify.index).toEqual(["proximal_index_R", "intermediate_index_R", "distal_index_R"]);
  });

  test("bake-physics.ts produces deterministic Rapier tracks and trims settled poses", async () => {
    const cfg = {
      duration: 0.4,
      hz: 30,
      seed: 42,
      floor: { y: 0, material: "concrete" as const },
      bodies: [
        {
          name: "box_a",
          shape: { kind: "box" as const, size: [0.2, 0.2, 0.2] as [number, number, number] },
          pos: [0, 1.0, 0] as [number, number, number],
        },
      ],
    };
    const track1 = await bakePhysicsConfig(cfg);
    const track2 = await bakePhysicsConfig(cfg);
    expect(track1.bodies.box_a!.poses).toEqual(track2.bodies.box_a!.poses);
    expect(track1.bodies.box_a!.poses[1]!).toBeGreaterThan(
      track1.bodies.box_a!.poses[track1.bodies.box_a!.poses.length - 6]!,
    );

    const fakeRest = {
      ...track1,
      bodies: {
        box_a: {
          ...track1.bodies.box_a!,
          poses: [0, 1, 0, 0, 0, 0, 1, 0, 0.1, 0, 0, 0, 0, 1, 0, 0.1, 0, 0, 0, 0, 1, 0, 0.1, 0, 0, 0, 0, 1],
        },
      },
    };
    const trimmed = trimSettledPoses(fakeRest);
    expect(trimmed.bodies.box_a!.poses.length).toBe(14);

    const helpRun = spawnSync("bun", ["run", "scripts/tools/bake-physics.ts", "--help"], { encoding: "utf8" });
    expect(helpRun.status).toBe(0);
    expect(helpRun.stdout).toContain("--trim-rest");
  });
});
