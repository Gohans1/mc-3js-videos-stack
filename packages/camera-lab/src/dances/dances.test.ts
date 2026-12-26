import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import * as THREE from "three";

import dancesManifest from "../../public/dances.json";
import { ACTIVE_DOMAINS, DOMAINS, DOMAIN_BY_ID, isActiveDomainId } from "../domains/registry";
import { DanceMannequin } from "./DanceMannequin";
import { DancesStageController } from "./DancesStageController";
import { DANCE_BY_ID, DANCE_CATALOG, DEFAULT_DANCE_ID } from "./catalog.generated";
import { ClipLruCache, decodeDnc1Clip, decodeDnc1Header } from "./clipLoader";
import { DANCE_BONE_NAMES, createDanceSkeleton } from "./skeletonSpec";

const PUBLIC_DANCES_DIR = resolve(import.meta.dir, "../../public/dances");

describe("Camera Lab Domain Registry", () => {
  test("exposes active camera, dances, assets and worlds domains plus planned lighting and characters", () => {
    expect(ACTIVE_DOMAINS.map((d) => d.id)).toEqual(["camera", "dances", "assets", "worlds"]);
    expect(DOMAINS.map((d) => d.id)).toEqual([
      "camera",
      "dances",
      "assets",
      "worlds",
      "lighting",
      "characters",
    ]);
    expect(DOMAIN_BY_ID.lighting.status).toBe("planned");
    expect(DOMAIN_BY_ID.characters.status).toBe("planned");
    expect(isActiveDomainId("camera")).toBe(true);
    expect(isActiveDomainId("dances")).toBe(true);
    expect(isActiveDomainId("assets")).toBe(true);
    expect(isActiveDomainId("worlds")).toBe(true);
    expect(isActiveDomainId("lighting")).toBe(false);
  });
});

describe("Dances Catalog & Binary DNC1 Pipeline", () => {
  test("matches public/dances.json 1:1 with all 17 dances and valid metadata", () => {
    expect(dancesManifest.version).toBe(1);
    expect(dancesManifest.count).toBe(17);
    expect(dancesManifest.boneCount).toBe(52);
    expect(DANCE_CATALOG.length).toBe(17);
    expect(DANCE_BY_ID[DEFAULT_DANCE_ID]?.id).toBe("default");
    expect(dancesManifest.dances).toEqual(DANCE_CATALOG);

    const seenIds = new Set<string>();
    for (const meta of DANCE_CATALOG) {
      expect(seenIds.has(meta.id)).toBe(false);
      seenIds.add(meta.id);
      expect(["S", "A", "B"]).toContain(meta.tier);
      expect(meta.frames).toBeGreaterThan(10);
      expect(meta.fps).toBe(30);
      expect(meta.durationSec).toBeGreaterThan(0.5);
      expect(meta.signatureMoves.length).toBeGreaterThan(10);
      expect(meta.credit.license.length).toBeGreaterThan(2);
      expect(meta.hash.length).toBe(10);
    }
    expect(DANCE_CATALOG.filter((d) => d.kind === "fortnite").length).toBe(16);
    expect(DANCE_BY_ID["dance-outro"]?.kind).toBe("dance-outro");
  });

  test("decodes all 17 pre-baked .bin files into valid 52-bone AnimationClips", () => {
    for (const meta of DANCE_CATALOG) {
      const binPath = resolve(PUBLIC_DANCES_DIR, `${meta.id}.bin`);
      expect(existsSync(binPath)).toBe(true);

      const buf = readFileSync(binPath);
      expect(buf.byteLength).toBe(meta.binBytes);
      const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);

      const header = decodeDnc1Header(ab);
      expect(header.boneCount).toBe(52);
      expect(header.frames).toBe(meta.frames);
      expect(header.fps).toBe(meta.fps);
      expect(header.durationSec).toBeCloseTo(meta.durationSec, 4);

      const clip = decodeDnc1Clip(ab, meta.id);
      expect(clip.tracks.length).toBe(53);
      expect(clip.duration).toBeCloseTo(meta.durationSec, 4);

      const hipsTrack = clip.tracks.find((t) => t.name === "mixamorigHips.position");
      expect(hipsTrack).toBeDefined();
      expect(hipsTrack!.values.length).toBe(meta.frames * 3);
      for (let i = 0; i < hipsTrack!.values.length; i++) {
        expect(Number.isFinite(hipsTrack!.values[i])).toBe(true);
      }

      const rootBoneTrack = clip.tracks.find((t) => t.name === "mixamorigHips.quaternion");
      expect(rootBoneTrack).toBeDefined();
      expect(rootBoneTrack!.values.length).toBe(meta.frames * 4);
      const q0 = new THREE.Quaternion().fromArray(rootBoneTrack!.values, 0);
      expect(q0.length()).toBeCloseTo(1, 3);
    }
  });

  test("rejects corrupted DNC1 headers cleanly", () => {
    const tiny = new ArrayBuffer(8);
    expect(() => decodeDnc1Header(tiny)).toThrow();

    const badMagic = new ArrayBuffer(24);
    new DataView(badMagic).setUint32(0, 0xdeadbeef, true);
    expect(() => decodeDnc1Header(badMagic)).toThrow();
  });
});

describe("ClipLruCache & DanceMannequin", () => {
  test("evicts least recently used clip when exceeding capacity and refreshes on get()", () => {
    const cache = new ClipLruCache(3);
    const c1 = new THREE.AnimationClip("a", 1, []);
    const c2 = new THREE.AnimationClip("b", 1, []);
    const c3 = new THREE.AnimationClip("c", 1, []);
    const c4 = new THREE.AnimationClip("d", 1, []);

    cache.set("a", c1);
    cache.set("b", c2);
    cache.set("c", c3);
    expect(cache.get("a")).toBe(c1);

    cache.set("d", c4);
    expect(cache.size).toBe(3);
    expect(cache.has("b")).toBe(false);
    expect(cache.keys()).toEqual(["c", "a", "d"]);

    cache.clear();
    expect(cache.size).toBe(0);
  });

  test("builds 52-bone Mixamo skeleton and DanceMannequin driven by AnimationMixer", () => {
    const rig = createDanceSkeleton();
    expect(rig.bones.size).toBe(DANCE_BONE_NAMES.length);
    for (const name of DANCE_BONE_NAMES) {
      expect(rig.bones.get(name)).toBeDefined();
    }

    const mannequin = new DanceMannequin();
    expect(mannequin.boneCount).toBe(52);
    let meshCount = 0;
    let skinnedCount = 0;
    mannequin.root.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) meshCount += 1;
      if ((obj as THREE.SkinnedMesh).isSkinnedMesh) skinnedCount += 1;
    });
    expect(meshCount).toBe(2);
    expect(skinnedCount).toBe(2);

    const buf = readFileSync(resolve(PUBLIC_DANCES_DIR, "take-the-l.bin"));
    const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    const clip = decodeDnc1Clip(ab, "take-the-l");

    const mixer = new THREE.AnimationMixer(mannequin.root);
    const action = mixer.clipAction(clip);
    action.play();
    mixer.setTime(clip.duration * 0.5);
    mannequin.root.updateMatrixWorld(true);

    const headWorld = new THREE.Vector3();
    mannequin.rig.bones.get("mixamorigHead")!.getWorldPosition(headWorld);
    expect(Number.isFinite(headWorld.y)).toBe(true);
    expect(headWorld.y).toBeGreaterThan(1.0);

    mannequin.resetToBindPose();
    expect(mannequin.rig.hips.position.y).toBeCloseTo(0.8952, 4);

    mixer.stopAllAction();
    mixer.uncacheRoot(mannequin.root);
    mannequin.dispose();
  });

  test("DancesStageController unmounts and disposes cleanly before mount without OrbitControls error", () => {
    const controller = new DancesStageController();
    controller.setAngle("front");
    controller.resetView();
    controller.unmount();
    controller.dispose();
    expect(controller.getDanceId()).toBe(DEFAULT_DANCE_ID);
  });
});
