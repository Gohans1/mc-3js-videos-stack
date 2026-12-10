import { describe, expect, test } from "bun:test";

import * as THREE from "three";

import { poseFrames } from "../src/pose-strip";

const rig = () => {
  const root = new THREE.Group();
  let parent: THREE.Object3D = root;
  for (const [name, y] of [
    ["mixamorigHips", 100],
    ["mixamorigSpine", 20],
    ["mixamorigHead", 50],
  ] as const) {
    const b = new THREE.Bone();
    b.name = name;
    b.position.y = y;
    parent.add(b);
    parent = b;
  }
  return root;
};

const sitDown = new THREE.AnimationClip("mixamo.com", 3, [
  new THREE.VectorKeyframeTrack("mixamorigHips.position", [0, 3], [0, 100, 0, 0, 40, 0]),
]);

describe("poseFrames samples a clip at its start, thirds and end, ready to draw", () => {
  test("four frames at 0, 1, 2 and 3 s of a 3 s clip", () => {
    expect(poseFrames(rig(), sitDown).map((f) => f.t)).toEqual([0, 1, 2, 3]);
  });

  test("a body sitting down is drawn lower in each frame, on the same ground", () => {
    const hipsHeights = poseFrames(rig(), sitDown).map((f) => f.lines[0]!.points[0]![1]);
    expect(hipsHeights[0]).toBeCloseTo(1, 2);
    expect(hipsHeights[3]).toBeCloseTo(0.4, 2);
    expect(hipsHeights[1]! > hipsHeights[2]!).toBe(true);
  });
});
