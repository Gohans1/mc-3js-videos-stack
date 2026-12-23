import { expect, test } from "bun:test";
import * as THREE from "three";

import { Follower } from "../src/follower";
import type { Stage } from "../src/stage";

test("a body that runs away stays framed", () => {
  const body = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
  const camera = new THREE.Vector3();
  const stage = { follow: (offset: THREE.Vector3) => void camera.add(offset) } as unknown as Stage;
  const follower = new Follower(stage, body, (out) => void out.setFromMatrixPosition(body.matrixWorld));
  const runTo = (x: number) => void body.position.set(x, 0, 0);

  follower.measure([0, 10, 20], runTo);
  expect(follower.box.getSize(new THREE.Vector3()).x).toBeCloseTo(1);

  runTo(0);
  follower.framedAtStart();
  runTo(15);
  follower.update();
  expect(camera.x).toBeCloseTo(15);

  camera.set(0, 0, 0);
  follower.framedAtStart();
  expect(camera.x).toBeCloseTo(15);
});
