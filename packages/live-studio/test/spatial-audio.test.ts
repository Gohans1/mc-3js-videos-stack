import { describe, expect, test } from "bun:test";
import { createReadStream, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import * as THREE from "three";

import { generateImpulseResponse, resolveClipReverb, REVERB_SPACES } from "../app/sound/ir.ts";
import { computeJCutStart, computeLCutEnd, shotCutOverlaps } from "../app/sound/jlcut.ts";
import { computeSpatialParams, isSpatialActive, offsetPosition } from "../app/sound/spatial.ts";
import { createApi } from "../src/api.mjs";
import { SOUND_KEYS } from "../src/contract-keys.ts";
import { ReverbSpec, ShotSpace, SoundTimeline, SpatialSpec } from "../src/contract.ts";
import { mapTimeline } from "../src/timing-data.mjs";
import { compileTiming, frameAt } from "../src/timing.mjs";

describe("IR synthesizer (ir.ts)", () => {
  test("produces deterministic finite 48kHz stereo buffers and scales decay across presets", () => {
    for (const space of REVERB_SPACES) {
      const a = generateImpulseResponse(space, 48000);
      const b = generateImpulseResponse(space, 48000);
      expect(a.left).toEqual(b.left);
      expect(a.right).toEqual(b.right);
      expect(a.left.every(Number.isFinite)).toBe(true);
    }
    const small = generateImpulseResponse("small-room", 48000);
    const hall = generateImpulseResponse("hall", 48000);
    const cave = generateImpulseResponse("cave", 48000);
    expect(hall.left.length).toBeGreaterThan(small.left.length);
    expect(cave.left.length).toBeGreaterThan(hall.left.length);
  });

  test("resolveClipReverb applies precedence: clip > matching shot space > film default", () => {
    const spaces = [
      { from: 0, to: 5, space: "outdoor", wet: 0.2 },
      { from: 5, to: 10, space: "cave", wet: 0.45 },
    ];
    expect(resolveClipReverb(undefined, 12, spaces, { space: "hall", wet: 0.3 })?.space).toBe(
      "hall",
    );
    expect(resolveClipReverb(undefined, 6.5, spaces, { space: "hall", wet: 0.3 })?.space).toBe(
      "cave",
    );
    expect(
      resolveClipReverb({ space: "dry" }, 6.5, spaces, { space: "hall", wet: 0.3 }),
    ).toBeNull();
  });
});

describe("3D spatial audio math (spatial.ts)", () => {
  const cam = {
    p: [0, 1.6, 5] as [number, number, number],
    l: [0, 1.6, 0] as [number, number, number],
  };

  test("computes stereo pan, inverse-clamped attenuation, behind-head shadow, occlusion LPF, and camera roll", () => {
    expect(computeSpatialParams(cam, [0, 1.6, 0], { at: [0, 1.6, 0] }).pan).toBeCloseTo(0, 6);
    expect(computeSpatialParams(cam, [4, 1.6, 5], { at: [4, 1.6, 5] }).pan).toBeCloseTo(1, 6);
    expect(computeSpatialParams(cam, [-4, 1.6, 5], { at: [-4, 1.6, 5] }).pan).toBeCloseTo(-1, 6);

    const far = computeSpatialParams(cam, [0, 1.6, -50], {
      at: [0, 1.6, -50],
      refDistance: 2,
      maxDistance: 20,
      rolloff: 1,
    });
    expect(far.gain).toBeCloseTo(2 / 20, 6);
    const behind = computeSpatialParams(cam, [0, 1.6, 7], { at: [0, 1.6, 7], refDistance: 2 });
    expect(behind.cutoffHz).toBeCloseTo(5500, 1);
    const occluded = computeSpatialParams(cam, [0, 1.6, 3], {
      at: [0, 1.6, 3],
      refDistance: 2,
      occlusion: 1,
    });
    expect(occluded.cutoffHz).toBeCloseTo(380, 1);
    expect(occluded.gain).toBeCloseTo(0.45, 6);

    const threeCam = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 100);
    threeCam.position.set(2, 3, 6);
    threeCam.lookAt(-1, 1.5, 0);
    threeCam.rotateZ(-0.75);
    threeCam.updateMatrixWorld();
    const m = threeCam.matrixWorld.elements;
    const rightPos: [number, number, number] = [2 + m[0] * 4, 3 + m[1] * 4, 6 + m[2] * 4];
    expect(
      computeSpatialParams({ p: [2, 3, 6], l: [-1, 1.5, 0], roll: -0.75 }, rightPos, {
        at: rightPos,
      }).pan,
    ).toBeCloseTo(1, 5);
    expect(offsetPosition([1, 2, 3], [0.5, -1, 2])).toEqual([1.5, 1, 5]);
    expect(isSpatialActive({ target: "steve" })).toBe(true);
    expect(isSpatialActive({ refDistance: 2 })).toBe(false);
  });

  test("acoustic spaces stay in source coordinates across reordered picture sections", () => {
    const clock = compileTiming(
      {
        main: [
          { id: "b", kind: "clip", sourceFrom: 4, sourceTo: 8 },
          { id: "g", kind: "gap", duration: 2 },
          { id: "a", kind: "clip", sourceFrom: 0, sourceTo: 4 },
        ],
      },
      8,
    );
    const sourceAudio = {
      tracks: [],
      beds: [],
      sfx: [],
      spaces: [{ from: 2, to: 6, space: "hall", wet: 0.3 }],
    };
    const output = mapTimeline("sound", sourceAudio, clock);
    expect(resolveClipReverb(undefined, frameAt(clock, 1), output.spaces, undefined)?.space).toBe(
      "hall",
    );
    expect(resolveClipReverb(undefined, frameAt(clock, 9), output.spaces, undefined)?.space).toBe(
      "hall",
    );
    expect(mapTimeline("sound", output, clock, true, sourceAudio).spaces).toEqual(
      sourceAudio.spaces,
    );
  });
});

describe("J-Cut / L-Cut helpers (jlcut.ts)", () => {
  test("detects shot overlaps, picks closest reachable cut, and clamps against neighbours and source room", () => {
    expect(shotCutOverlaps(3.25, 7.0, [0, 4, 9]).jLead).toEqual({ cut: 4, amount: 0.75 });
    const lCut = shotCutOverlaps(6.0, 9.8, [0, 4, 9]);
    expect(lCut.lTrail?.cut).toBe(9);
    expect(lCut.lTrail?.amount).toBeCloseTo(0.8, 6);

    const blocked = computeJCutStart({
      from: 4,
      to: 7,
      prevEnd: 1,
      nextStart: 12,
      minFrom: 4,
      maxTo: 8.5,
      minLength: 1 / 30,
      cutTimes: [4],
    });
    expect(blocked.changed).toBe(false);
    expect(blocked.blockedBy).toBe("source");

    expect(
      computeJCutStart({
        from: 5,
        to: 6,
        prevEnd: 0,
        nextStart: 10,
        minFrom: 4.95,
        maxTo: 6.05,
        minLength: 1 / 30,
        cutTimes: [4.9, 5, 5.9, 6, 6.1],
      }),
    ).toEqual({ target: 4.95, changed: true });
    expect(
      computeLCutEnd({
        from: 5,
        to: 6,
        prevEnd: 0,
        nextStart: 10,
        minFrom: 4.95,
        maxTo: 6.05,
        minLength: 1 / 30,
        cutTimes: [4.9, 5, 5.9, 6, 6.1],
      }),
    ).toEqual({ target: 6.05, changed: true });
  });
});

describe("Contract schema & /api/sound/ir security", () => {
  test("SOUND_KEYS matches contract schemas and blocks unsafe IR paths", () => {
    expect([...SOUND_KEYS.audio].sort()).toEqual(Object.keys(SoundTimeline.shape).sort());
    expect([...SOUND_KEYS.beds].sort()).toEqual(
      Object.keys(SoundTimeline.shape.beds.element.shape).sort(),
    );
    expect([...SOUND_KEYS.sfx].sort()).toEqual(
      Object.keys(SoundTimeline.shape.sfx.element.shape).sort(),
    );
    expect(ReverbSpec.safeParse({ space: "assets/ir/vault_room.wav", wet: 0.25 }).success).toBe(
      true,
    );
    expect(ReverbSpec.safeParse({ space: "../secret.wav" }).success).toBe(false);
    expect(ReverbSpec.safeParse({ space: "C:\\Windows\\ir.wav" }).success).toBe(false);
    expect(ShotSpace.safeParse({ from: 2, to: 1, space: "cave" }).success).toBe(false);
    expect(
      SpatialSpec.safeParse({
        target: "steve",
        offset: [0, 1.6, 0],
        refDistance: 5,
        maxDistance: 2,
      }).success,
    ).toBe(false);
  });

  test("GET /api/sound/ir serves project WAV and blocks traversal and non-audio files", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "studio-ir-route-"));
    try {
      mkdirSync(join(tmp, "assets", "ir"), { recursive: true });
      writeFileSync(join(tmp, "assets", "ir", "room.wav"), Buffer.from("RIFF\x24\0\0\0WAVEfmt "));
      writeFileSync(join(tmp, "package.json"), "{}");
      const app = createApi(
        {
          PROJECT: tmp,
          PUBLIC: tmp,
          openRead: (file: string, range?: { start?: number; end?: number }) =>
            createReadStream(file, range),
          sound: { fileOf: () => null },
        },
        { page: { dir: tmp }, events: new Set() },
      );
      expect((await app.request("/api/sound/ir?path=assets/ir/room.wav")).status).toBe(200);
      expect([400, 403]).toContain((await app.request("/api/sound/ir?path=../secret.wav")).status);
      expect((await app.request("/api/sound/ir?path=assets%2F..%2Fsecret.wav")).status).toBe(400);
      expect((await app.request("/api/sound/ir?path=/etc/passwd")).status).toBe(400);
      expect((await app.request("/api/sound/ir?path=package.json")).status).toBe(404);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
