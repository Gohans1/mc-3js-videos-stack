import assert from "node:assert/strict";
import { test } from "node:test";

import * as THREE from "three";

import { findPops, findSlides, report } from "../checks/pops.mjs";

const FPS = 30;
const times = (from, to) => {
  const out = [];
  for (let i = 0; from + i / FPS <= to + 1e-9; i++) out.push(from + i / FPS);
  return out;
};
const D = Math.PI / 180;
const quatX = (deg) => [Math.sin((deg * D) / 2), 0, 0, Math.cos((deg * D) / 2)];
const turnTrack = (owner, part, t, deg, seen) => ({
  owner,
  part,
  kind: "turn",
  t,
  v: t.map((s) => quatX(deg(s))),
  seen: seen ? t.map(seen) : t.map(() => true),
});
const moveTrack = (owner, part, t, pos, kind = "move") => ({
  owner,
  part,
  kind,
  t,
  v: t.map(pos),
  seen: t.map(() => true),
});
const smooth = (u) => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u));
const fromSteps = (steps) => {
  const angles = steps.reduce((acc, s) => [...acc, acc.at(-1) + s], [0]);
  return (s) => {
    const k = Math.round((s - 1) * FPS);
    return k < 0 ? 0 : (angles[k] ?? angles.at(-1));
  };
};
const soleTrack = (owner, part, t, pos) => ({
  owner,
  part,
  kind: "sole",
  t,
  v: t.map(pos),
  seen: t.map(() => true),
  support: t.map((s) => {
    const position = pos(s);
    return position[1] <= 0.03
      ? { id: "floor", position, scale: [1, 1, 1], height: position[1] }
      : null;
  }),
});

test("rotation pops distinguish smooth/whip moves, cuts, hidden joints, transitions, and multi-frame snaps", () => {
  const t = times(0, 2);
  assert.deepEqual(
    findPops([turnTrack("w", "laR", t, (s) => 90 * smooth((s - 0.5) / 0.5))], []),
    [],
  );
  const flick = [0, 17.3, 49.6, 73.5, 77.5];
  assert.deepEqual(
    findPops(
      [
        turnTrack("d", "laL", t, (s) => {
          const k = Math.round((s - 1) * FPS);
          return k < 0 ? 0 : (flick[k] ?? 77.5);
        }),
      ],
      [],
    ),
    [],
  );

  const pops = findPops([turnTrack("w", "laR", t, (s) => (s < 1 ? 0 : 60))], []);
  assert.equal(pops.length, 1);
  assert.equal(pops[0].near.length, 7);
  assert.ok(Math.abs(pops[0].step - 60) < 0.5);

  const flip = findPops([turnTrack("d", "uaR", t, fromSteps([34, 28, 124, 48, 14]))], []);
  assert.equal(flip.length, 1);
  assert.ok(Math.abs(flip[0].step - 124) < 0.5);

  assert.deepEqual(findPops([turnTrack("d", "uaR", t, fromSteps([3, 2, 3, 7, 11, 1, 1]))], []), []);
  assert.deepEqual(findPops([turnTrack("w", "laR", t, (s) => (s < 1 ? 0 : 60))], [1]), []);
  assert.deepEqual(
    findPops([turnTrack("w", "laR", t, (s) => (s < 1 ? 0 : 60))], [], [[0.9, 1.2]]),
    [],
  );
  assert.deepEqual(
    findPops(
      [
        turnTrack(
          "w",
          "laR",
          t,
          (s) => (s < 1 ? 0 : 60),
          (s) => s < 0.9 || s > 1.2,
        ),
      ],
      [],
    ),
    [],
  );

  assert.equal(
    findPops([turnTrack("d", "head", t, fromSteps([0, 0, 60, -60, 0, 0]))], []).length,
    1,
  );
  assert.equal(
    findPops([turnTrack("d", "uaR", t, fromSteps([0, 0, 100, 100, 100, 0, 0]))], [])[0].frames,
    3,
  );
  assert.deepEqual(findPops([turnTrack("d", "laL", times(1, 2), fromSteps([40, 5, 2]))], []), []);
  assert.equal(
    findPops([turnTrack("d", "laL", times(1, 2), fromSteps([120, 5, 2]))], []).length,
    1,
  );
});

test("root movement, face/brow landmarks, and report ERROR formatting", () => {
  const t = times(0, 2);
  assert.deepEqual(findPops([moveTrack("girl", "root", t, (s) => [6 * s, 0, 0])], []), []);
  assert.equal(
    findPops([moveTrack("girl", "root", t, (s) => [s < 1 ? 0 : 2, 0, 0])], []).length,
    1,
  );
  assert.deepEqual(
    findPops([moveTrack("d", "browL", t, (s) => [0, s >= 1 && s < 1.1 ? -0.3 : 0, 0], "face")], []),
    [],
  );

  const snapFace = {
    owner: "d",
    part: "face",
    kind: "landmarks",
    t,
    v: t.map((s) =>
      [
        [2, s < 1 ? 1.8 : 2.6],
        [4, 6.7],
      ].flat(),
    ),
    seen: t.map(() => true),
  };
  assert.ok(Math.abs(findPops([snapFace], [])[0].step - 0.8) < 1e-9);

  const pops = findPops([turnTrack("waiter", "laR", t, (s) => (s < 1 ? 0 : 60))], []);
  const errLines = report({ from: 0, to: 2, fps: FPS, tracks: 1, owners: 1, pops, slides: [] });
  assert.match(errLines.at(-1), /^ERROR pops: 1 pop/);
  assert.ok(
    report({ from: 0, to: 2, fps: FPS, tracks: 3, owners: 1, pops: [], slides: [] }).every(
      (l) => !l.startsWith("ERROR"),
    ),
  );
});

test("sole slide detection handles planted, air, moving cart, rotated floor, cuts, hidden soles, and 2-frame grazes", () => {
  const t = times(0, 3);
  const stepping = (side) => (s) => {
    const phase = (s * 2 + (side === "L" ? 0 : 0.5)) % 1;
    const stepStart = Math.floor(s * 2 + (side === "L" ? 0 : 0.5)) / 2;
    return [stepStart, phase < 0.5 ? 0 : 0.08 * Math.sin((phase - 0.5) * 2 * Math.PI), 0];
  };
  assert.deepEqual(
    findSlides(
      [soleTrack("steve", "L", t, stepping("L")), soleTrack("steve", "R", t, stepping("R"))],
      [],
    ),
    [],
  );
  assert.equal(findSlides([soleTrack("steve", "L", t, (s) => [1.2 * s, 0, 0])], []).length, 1);
  assert.deepEqual(
    findSlides(
      [{ ...soleTrack("steve", "L", t, (s) => [2 * s, 0.6, 0]), support: t.map(() => null) }],
      [],
    ),
    [],
  );
  assert.deepEqual(
    findSlides(
      [
        {
          ...soleTrack("steve", "L", t, (s) => [2 * s, 0.6, 0]),
          support: t.map(() => ({ id: "cart", position: [0, 0, 0], scale: [1, 1, 1], height: 0 })),
        },
      ],
      [],
    ),
    [],
  );
  assert.equal(
    findSlides(
      [
        {
          ...soleTrack("steve", "L", t, () => [0, 0.6, 0]),
          support: t.map((s) => ({
            id: "cart",
            position: [-s / 2, 0, 0],
            scale: [2, 1, 1],
            height: 0,
          })),
        },
      ],
      [],
    )[0]?.worst,
    3,
  );
  assert.equal(
    findSlides(
      [
        {
          ...soleTrack("steve", "L", times(0, 1), (s) => [0, 0, -s]),
          support: times(0, 1).map((s) => ({
            id: "plane",
            position: [0, s, 0],
            scale: [1, 1, 1],
            height: 0,
          })),
        },
      ],
      [],
    )[0]?.worst,
    1,
  );
  assert.deepEqual(
    findSlides([soleTrack("steve", "L", t, (s) => [s < 1.5 ? 0 : 1, 0, 0])], [1.5]),
    [],
  );
  assert.deepEqual(
    findSlides(
      [{ ...soleTrack("steve", "L", t, (s) => [1.2 * s, 0, 0]), seen: t.map(() => false) }],
      [],
    ),
    [],
  );

  const graze = {
    owner: "man",
    part: "L",
    kind: "sole",
    t: times(0, 2),
    v: times(0, 2).map((s) => [0, s < 1 ? 0.5 : 0.5 - (s - 1), 0]),
    seen: times(0, 2).map(() => true),
    support: times(0, 2).map((_, i) =>
      i === 30 || i === 31
        ? { id: "door", position: [0, 0, (i - 30) * 0.13], scale: [1, 1, 1], height: 0.01 }
        : null,
    ),
  };
  assert.deepEqual(findSlides([graze], []), []);
});

test("popsCheck detects root turns and floor slides in pose-only mode while skipping hidden subtrees", async () => {
  const fetchBefore = globalThis.fetch;
  const windowBefore = globalThis.window;
  globalThis.window = {};
  globalThis.fetch = async () => new Response();
  try {
    const { popsCheck } = await import("../render/pops.ts");
    const scene = new THREE.Scene();
    const floor = new THREE.Mesh(new THREE.BoxGeometry(10, 0.2, 10), new THREE.MeshBasicMaterial());
    floor.position.set(0, -0.1, 0);
    scene.add(floor);
    const actor = new THREE.Group();
    actor.name = "walker";
    actor.soleNow = (_side, out) => out.set(actor.position.x, 0, 0);
    scene.add(actor);
    const hiddenSet = new THREE.Group();
    hiddenSet.visible = false;
    const dormant = new THREE.Group();
    dormant.name = "dormant";
    dormant.add(new THREE.Bone());
    hiddenSet.add(dormant);
    scene.add(hiddenSet);

    const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 100);
    camera.position.set(0, 1.5, 6);
    camera.lookAt(0, 0.5, 0);
    const seenOptions = [];
    const draw = (t, options) => {
      seenOptions.push(options);
      actor.position.x = t;
      actor.rotation.y = t < 0.5 ? 0 : Math.PI;
    };
    draw.tools = { scene, camera, objects: [actor] };

    const lines = await popsCheck(draw)("", 0, 1);
    assert.equal(seenOptions[0]?.pictureVisible, false);
    assert.equal(seenOptions[0]?.layersVisible, false);
    assert.match(lines[0], /on 1 owner\b/);
    assert.match(lines.join("\n"), /POP 0\.50 walker: root rotation 180°/);
    assert.match(lines.join("\n"), /SLIDE .* walker: .* sole slides while planted/);
  } finally {
    globalThis.fetch = fetchBefore;
    if (windowBefore === undefined) delete globalThis.window;
    else globalThis.window = windowBefore;
  }
});

const checkFeet = async (scene, draw) => {
  const fetchBefore = globalThis.fetch;
  const windowBefore = globalThis.window;
  globalThis.window = {};
  globalThis.fetch = async () => new Response();
  try {
    const { popsCheck } = await import("../render/pops.ts");
    const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 100);
    camera.position.set(0, 1.5, 6);
    camera.lookAt(0, 0.5, 0);
    draw.tools = { scene, camera };
    return (await popsCheck(draw)("", 0, 1)).join("\n");
  } finally {
    globalThis.fetch = fetchBefore;
    if (windowBefore === undefined) delete globalThis.window;
    else globalThis.window = windowBefore;
  }
};

const floorScene = () => {
  const scene = new THREE.Scene();
  const floor = new THREE.Mesh(new THREE.BoxGeometry(10, 0.2, 10), new THREE.MeshBasicMaterial());
  floor.position.y = -0.1;
  scene.add(floor);
  return scene;
};

const skinned = (name, boneNames) => {
  const root = new THREE.Group();
  root.name = name;
  const hips = new THREE.Bone();
  const bones = boneNames.map((boneName, i) => {
    const bone = new THREE.Bone();
    bone.name = boneName;
    bone.position.x = i % 2 ? 0.1 : -0.1;
    hips.add(bone);
    return bone;
  });
  const mesh = new THREE.SkinnedMesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
  root.add(hips, mesh);
  mesh.bind(new THREE.Skeleton([hips, ...bones]));
  return root;
};

test("popsCheck watches the soles of a Mixamo rig without soleNow and never passes unwatched feet as clean", async () => {
  const scene = floorScene();
  const man = skinned("man", ["mixamorigLeftToeBase", "mixamorigRightToeBase"]);
  const dog = skinned("dog", ["paw_l", "paw_r"]);
  const crowd = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial(), 1);
  crowd.name = "crowd";
  crowd.geometry.setAttribute("aPose", new THREE.InstancedBufferAttribute(new Float32Array(1), 1));
  crowd.position.y = 1;
  scene.add(man, dog, crowd);

  const sliding = await checkFeet(scene, (t) => (man.position.x = t));
  assert.match(sliding, /SLIDE .* man: L\/R sole slides while planted/);

  man.position.x = 0;
  const standing = await checkFeet(scene, () => {});
  assert.match(standing, /NOT WATCHED feet, no Mixamo-named foot bones: dog:/);
  assert.match(standing, /NOT WATCHED feet, instanced crowd with no skeleton: crowd:/);
  assert.doesNotMatch(standing, /no planted sole sliding$|ERROR/m);
});

test("popsCheck does not read a wheel turning through the floor under a still foot as a slide", async () => {
  const scene = floorScene();
  const wheel = new THREE.Mesh(
    new THREE.CylinderGeometry(0.5, 0.5, 0.4, 32).rotateZ(Math.PI / 2),
    new THREE.MeshBasicMaterial(),
  );
  wheel.position.y = -0.49;
  const rider = new THREE.Group();
  rider.name = "rider";
  rider.soleNow = (_side, out) => out.set(rider.position.x, 0, 0);
  scene.add(wheel, rider);
  const spin = (t) => (wheel.rotation.x = t * 2);

  assert.doesNotMatch(await checkFeet(scene, spin), /SLIDE/);
  const dragged = await checkFeet(scene, (t) => {
    spin(t);
    rider.position.x = t * 0.15;
  });
  assert.match(dragged, /SLIDE .* rider: L\/R sole slides while planted .*worst 1[0-5] cm/);
});
