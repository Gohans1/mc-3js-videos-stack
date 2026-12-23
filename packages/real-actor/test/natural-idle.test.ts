import { beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

import { perform } from "../src/perform";
import { motionRigOf, type MotionLibrary } from "../src/person";
import { loadCastFixture } from "./fortnite-dances/_harness";

const UAL = resolve(
  import.meta.dir,
  "../../../templates/real-film/assets/public/motion/ual1/AnimationLibrary_Godot_Standard.gltf",
);

const chunk = (type: number, bytes: Buffer, pad: number) => {
  const body = Buffer.concat([bytes, Buffer.alloc((4 - (bytes.length % 4)) % 4, pad)]);
  return Buffer.concat([Buffer.from(Uint32Array.of(body.length, type).buffer), body]);
};

let library: MotionLibrary;
beforeAll(async () => {
  const json = JSON.parse(readFileSync(UAL, "utf8"));
  delete json.images;
  delete json.textures;
  delete json.materials;
  for (const mesh of json.meshes)
    for (const primitive of mesh.primitives) delete primitive.material;
  const bin = readFileSync(resolve(UAL, "..", decodeURIComponent(json.buffers[0].uri)));
  delete json.buffers[0].uri;
  const body = Buffer.concat([
    chunk(0x4e4f534a, Buffer.from(JSON.stringify(json)), 32),
    chunk(0x004e4942, bin, 0),
  ]);
  const glb = Buffer.concat([
    Buffer.from(Uint32Array.of(0x46546c67, 2, 12 + body.length).buffer),
    body,
  ]);
  const bytes = glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.length) as ArrayBuffer;
  const gltf = await new GLTFLoader().parseAsync(bytes, "");
  library = { source: gltf.scene, clips: gltf.animations, rig: motionRigOf(gltf.scene) };
});

const idle = async (file: string) => {
  const person = await loadCastFixture(file);
  const show = perform(
    person,
    { a: { motion: library, clip: "Idle_Loop" } },
    [{ t: 0, at: [0, 0], act: "a", yaw: 0 }],
    { feet: "clip" },
  );
  const at = (name: string) =>
    person.getObjectByName(`mixamorig${name}`)!.getWorldPosition(new THREE.Vector3());
  return { show, at, duration: show.facts.a!.duration };
};

const degrees = (a: THREE.Vector3, b: THREE.Vector3) => THREE.MathUtils.radToDeg(a.angleTo(b));
const CAST = ["Male_Adult_08.glb", "Female_Adult_08.glb", "man_young.glb"];

describe("the UAL idle stands at ease, not ready to fight", () => {
  test("arms hang by the body and the head sits over the shoulders, still breathing", async () => {
    for (const file of CAST) {
      const { show, at, duration } = await idle(file);
      const arms: number[] = [];
      for (let t = 0; t < duration; t += duration / 12) {
        show.at(t);
        for (const side of ["Left", "Right"]) {
          const upper = at(`${side}ForeArm`).sub(at(`${side}Arm`));
          const fore = at(`${side}Hand`).sub(at(`${side}ForeArm`));
          expect(degrees(upper, new THREE.Vector3(0, -1, 0))).toBeLessThan(21);
          expect(degrees(upper, fore)).toBeLessThan(32);
          expect(degrees(fore, new THREE.Vector3(0, -1, 0))).toBeLessThan(21);
          expect(upper.z).toBeGreaterThan(0);
          if (side === "Left") arms.push(degrees(upper, new THREE.Vector3(0, -1, 0)));
        }
        const back = at("Neck").sub(at("Spine1"));
        expect(THREE.MathUtils.radToDeg(Math.atan2(back.z, back.y))).toBeLessThan(9);
        const neck = at("Head").sub(at("Neck"));
        expect(THREE.MathUtils.radToDeg(Math.atan2(neck.z, neck.y))).toBeLessThan(19);
      }
      expect(Math.max(...arms) - Math.min(...arms)).toBeGreaterThan(0.2);
    }
  });

  test("thumbs rest beside the index finger, not spread as in the bind pose", async () => {
    for (const file of CAST) {
      const { show, at } = await idle(file);
      show.at(1);
      for (const side of ["Left", "Right"]) {
        const hand = (part: string) => at(`${side}Hand${part}`);
        const thumb = hand("Thumb3").sub(hand("Thumb1"));
        expect(degrees(thumb, hand("Index2").sub(hand("Index1")))).toBeLessThan(19);
        const palm = hand("Middle1").distanceTo(hand(""));
        expect(hand("Thumb3").distanceTo(hand("Index1")) / palm).toBeLessThan(0.45);
      }
    }
  });
});
