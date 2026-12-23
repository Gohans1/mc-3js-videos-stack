import assert from "node:assert/strict";
import { test } from "node:test";

import * as THREE from "three";

const checkFeet = async (scene, draw, cfg = null, objects = [], inPicture) => {
  const fetchBefore = globalThis.fetch;
  const windowBefore = globalThis.window;
  globalThis.window = {};
  globalThis.fetch = async () => new Response();
  try {
    const { popsCheck } = await import("../render/pops.ts");
    const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 100);
    camera.position.set(0, 1.5, 6);
    camera.lookAt(0, 0.5, 0);
    draw.tools = { scene, camera, objects };
    return (await popsCheck(draw, [], [], Infinity, cfg, inPicture)("", 0, 1)).join("\n");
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

const person = (name = "Waiter", armatureName = "Bip01") => {
  const root = new THREE.Group();
  root.name = name;
  const armature = new THREE.Group();
  armature.name = armatureName;
  const joint = (boneName, parent, x, y, z) => {
    const bone = new THREE.Bone();
    bone.name = `mixamorig${boneName}`;
    bone.position.set(x, y, z);
    parent.add(bone);
    return bone;
  };
  const hips = joint("Hips", armature, 0, 1, 0);
  const bones = [hips];
  const positions = [];
  const skinIndex = [];
  for (const [side, x] of [["Left", -0.1], ["Right", 0.1]]) {
    const upLeg = joint(`${side}UpLeg`, hips, x, -0.1, 0);
    const leg = joint(`${side}Leg`, upLeg, 0, -0.4, 0);
    const foot = joint(`${side}Foot`, leg, 0, -0.4, 0);
    const toe = joint(`${side}ToeBase`, foot, 0, -0.05, 0.12);
    bones.push(upLeg, leg, foot, toe);
    const shoe = new THREE.BoxGeometry(0.1, 0.06, 0.2).translate(x, 0.03, 0.12).toNonIndexed();
    const vertices = shoe.attributes.position;
    for (let i = 0; i < vertices.count; i++) {
      positions.push(vertices.getX(i), vertices.getY(i), vertices.getZ(i));
      skinIndex.push(bones.indexOf(toe), 0, 0, 0);
    }
  }
  for (const [side, x] of [["Left", -1], ["Right", 1]]) {
    const arm = joint(`${side}Arm`, hips, x * 0.2, 0.45, 0);
    const foreArm = joint(`${side}ForeArm`, arm, x * 0.28, 0, 0);
    const hand = joint(`${side}Hand`, foreArm, x * 0.27, 0, 0);
    bones.push(arm, foreArm, hand, joint(`${side}HandMiddle1`, hand, x * 0.08, 0, 0));
  }
  const chest = joint("Spine2", hips, 0, 0.45, 0);
  const head = joint("Head", chest, 0, 0.35, 0);
  for (const [bone, size, y] of [
    [chest, [0.3, 0.3, 0.2], 1.45],
    [head, [0.2, 0.22, 0.2], 1.8],
  ]) {
    bones.push(bone);
    const vertices = new THREE.BoxGeometry(...size, 4, 4, 4).translate(0, y, 0).toNonIndexed()
      .attributes.position;
    for (let i = 0; i < vertices.count; i++) {
      positions.push(vertices.getX(i), vertices.getY(i), vertices.getZ(i));
      skinIndex.push(bones.indexOf(bone), 0, 0, 0);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(skinIndex, 4));
  const weights = skinIndex.map((_, i) => (i % 4 ? 0 : 1));
  geometry.setAttribute("skinWeight", new THREE.Float32BufferAttribute(weights, 4));
  const mesh = new THREE.SkinnedMesh(geometry, new THREE.MeshBasicMaterial());
  armature.add(mesh);
  root.add(armature);
  root.updateMatrixWorld(true);
  mesh.bind(new THREE.Skeleton(bones));
  return { root, mesh, bones };
};

const deer = () => {
  const root = new THREE.Group();
  root.name = "Deer";
  const hips = new THREE.Bone();
  hips.name = "RigPelvis_02";
  hips.position.y = 0.5;
  const bones = [hips];
  const positions = [];
  const skinIndex = [];
  for (const [leg, x, z] of [["LF", -0.15, 0.3], ["RF", 0.15, 0.3], ["LB", -0.15, -0.3], ["RB", 0.15, -0.3]]) {
    const ankle = new THREE.Bone();
    ankle.name = `Rig${leg}LegAnkle_06`;
    ankle.position.set(x, -0.45, z);
    hips.add(ankle);
    bones.push(ankle);
    const hoof = new THREE.BoxGeometry(0.1, 0.06, 0.1).translate(x, 0.03, z).toNonIndexed()
      .attributes.position;
    for (let i = 0; i < hoof.count; i++) {
      positions.push(hoof.getX(i), hoof.getY(i), hoof.getZ(i));
      skinIndex.push(bones.length - 1, 0, 0, 0);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(skinIndex, 4));
  const weights = skinIndex.map((_, i) => (i % 4 ? 0 : 1));
  geometry.setAttribute("skinWeight", new THREE.Float32BufferAttribute(weights, 4));
  const mesh = new THREE.SkinnedMesh(geometry, new THREE.MeshBasicMaterial());
  root.add(hips, mesh);
  root.updateMatrixWorld(true);
  mesh.bind(new THREE.Skeleton(bones));
  return root;
};

const crowdWalker = (name = "Crowd walker 1") => {
  const master = person("master");
  const copies = new THREE.Group();
  copies.visible = false;
  copies.add(master.root);
  const walker = new THREE.Group();
  walker.name = name;
  const mesh = new THREE.SkinnedMesh(master.mesh.geometry, master.mesh.material);
  mesh.bind(master.mesh.skeleton, master.mesh.bindMatrix);
  mesh.bindMode = THREE.DetachedBindMode;
  walker.add(mesh);
  return { copies, walker };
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
  assert.match(standing, /NOT WATCHED feet, no foot bones it knows: dog:/);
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

test("popsCheck judges the real sole of a shoe, not the toe joint above it, and names the person", async () => {
  const scene = floorScene();
  const { root } = person();
  scene.add(root);

  const gliding = await checkFeet(scene, (t) => (root.position.x = t - 0.5));
  assert.match(gliding, /SLIDE .* Waiter: L\/R sole slides while planted/);

  root.position.set(0, 0.04, 0);
  const hovering = await checkFeet(scene, (t) => (root.position.x = t - 0.5));
  assert.match(hovering, /NOT JUDGED .*: Waiter$/m);
  assert.doesNotMatch(hovering, /SLIDE|no planted sole sliding$/m);
});

test("popsCheck does not count a foot as judged after a single grounded frame", async () => {
  const scene = floorScene();
  const { root } = person();
  scene.add(root);

  const lines = await checkFeet(scene, (t) => root.position.set(t - 0.5, t === 0 ? 0 : 0.2, 0));
  assert.match(lines, /NOT JUDGED .*: Waiter$/m);
  assert.doesNotMatch(lines, /no planted sole sliding$/m);
});

test("popsCheck tracks a detached crowd walker's place and soles and says its joints are unchecked", async () => {
  const scene = floorScene();
  const { copies, walker } = crowdWalker();
  scene.add(copies, walker);

  const jumped = await checkFeet(scene, (t) => (walker.position.x = t < 0.5 ? -1.5 : 1.5));
  assert.match(jumped, /POP 0\.50 Crowd walker 1: position 3\.00 m/);
  assert.match(jumped, /NOT CHECKED joints, crowd walkers .*: Crowd walker 1$/m);

  walker.position.x = 0;
  const gliding = await checkFeet(scene, (t) => (walker.position.x = t - 0.5));
  assert.match(gliding, /SLIDE .* Crowd walker 1: L\/R sole slides while planted/);
});

test("popsCheck finds slides on a floor made of instanced tiles", async () => {
  const scene = new THREE.Scene();
  const tiles = new THREE.InstancedMesh(
    new THREE.BoxGeometry(2, 0.2, 2),
    new THREE.MeshBasicMaterial(),
    25,
  );
  const place = new THREE.Matrix4();
  for (let i = 0; i < 25; i++)
    tiles.setMatrixAt(i, place.makeTranslation((i % 5) * 2 - 4, -0.1, Math.floor(i / 5) * 2 - 4));
  const { root } = person();
  scene.add(tiles, root);

  root.position.x = 0.4;
  assert.match(await checkFeet(scene, () => {}), /no pops, no planted sole sliding$/);
  const gliding = await checkFeet(scene, (t) => (root.position.x = t * 0.8 + 0.1));
  assert.match(gliding, /SLIDE .* Waiter: /);
});

test("popsCheck reports one character's close jumps as one event and lets through only the findings approved", async () => {
  const scene = floorScene();
  const waiter = person();
  const cook = person("Cook");
  cook.root.position.x = 1;
  scene.add(waiter.root, cook.root);
  const leg = (who) => who.bones[2];
  const draw = (t) => {
    leg(waiter).rotation.x = t < 0.3 ? 0 : t < 0.5 ? 1.6 : 0;
    leg(cook).rotation.x = t < 0.8 ? 0 : 1.6;
  };

  const found = await checkFeet(scene, draw);
  assert.match(found, /POP 0\.30-0\.50 Waiter: 2 jumps, worst mixamorigLeftLeg 92°/);
  assert.match(found, /ERROR pops: 2 pops, 0 slides/);

  const [waiterName, cookName] = found.match(/\d+\.\d\d:[0-9a-f]{6}/g);
  const one = await checkFeet(scene, draw, { acceptPops: [waiterName] });
  assert.match(one, /ACCEPTED POP 0\.30-0\.50 Waiter/);
  assert.match(one, /ERROR pops: 1 pop, 0 slides/);

  const bare = await checkFeet(scene, draw, { acceptPops: [] });
  assert.ok(bare.includes(`--accept-pops ${waiterName},${cookName}\n`), bare);
  assert.match(bare, /ERROR pops: 2 pops/);

  const both = await checkFeet(scene, draw, {
    acceptPops: [waiterName, cookName, "12.00:000000"],
  });
  assert.match(both, /--accept-pops 12\.00:000000 matches no finding/);
  assert.match(both, /ACCEPTED pops \(--accept-pops\)/);
  assert.doesNotMatch(both, /ERROR/);
});

test("popsCheck reports a snap a viewer can see and not one too small to see or of a thing with nothing to draw", async () => {
  const scene = floorScene();
  const near = person();
  const far = person("Extra");
  far.root.position.z = -60;
  const strands = new THREE.InstancedBufferGeometry();
  strands.setAttribute("position", new THREE.Float32BufferAttribute([0, 10, 0, 1, 10, 0, 0, 11, 0], 3));
  strands.setAttribute("skinIndex", new THREE.InstancedBufferAttribute(new Uint16Array([2, 0, 0, 0]), 4));
  strands.setAttribute("skinWeight", new THREE.InstancedBufferAttribute(new Float32Array([1, 0, 0, 0]), 4));
  const fur = new THREE.SkinnedMesh(strands, far.mesh.material);
  fur.bind(far.mesh.skeleton, far.mesh.bindMatrix);
  far.mesh.parent.add(fur);
  const marker = new THREE.Object3D();
  marker.name = "Waiter's pupil";
  const hat = new THREE.Group();
  hat.name = "hat";
  hat.add(new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.1, 0.3), new THREE.MeshBasicMaterial()));
  hat.position.set(-1, 1, 0);
  scene.add(near.root, far.root, marker, hat);

  const lines = await checkFeet(
    scene,
    (t) => {
      for (const who of [near, far]) who.bones[2].rotation.x = t < 0.5 ? 0 : 1.6;
      marker.position.x = t < 0.5 ? 0 : 1;
      hat.position.x = t < 0.5 ? -1 : -0.5;
    },
    null,
    [marker, hat],
  );
  assert.match(lines, /POP 0\.50 Waiter: mixamorigLeftLeg 92°/);
  assert.match(lines, /POP 0\.50 hat: position 0\.50 m/);
  assert.match(lines, /ERROR pops: 2 pops, 0 slides/);
});

test("popsCheck notes a limb jump of a rig that is not a person without stopping, and still stops its teleport", async () => {
  const scene = floorScene();
  const deer = skinned("Deer", ["leg_front", "leg_back"]);
  deer.position.y = 0.5;
  const hips = deer.children[0];
  const kick = (t) => (hips.children[0].rotation.x = t < 0.5 ? 0 : 1.6);
  scene.add(deer);

  const noted = await checkFeet(scene, kick);
  assert.match(noted, /LOOK 0\.50 Deer: leg_front 92°, judge by eye/);
  assert.doesNotMatch(noted, /ERROR|POP|no planted sole sliding$/m);

  const teleported = await checkFeet(scene, (t) => {
    kick(t);
    hips.position.x = t < 0.5 ? 0 : 1;
  });
  assert.match(teleported, /POP 0\.50 Deer: root position 1\.00 m/);
  assert.match(teleported, /LOOK 0\.50 Deer: leg_front 92°/);
  assert.match(teleported, /ERROR pops: 1 pop, 0 slides/);
});

test("popsCheck does not fail on a jump or slide that no frame shows, and counts it once a frame does", async () => {
  const scene = floorScene();
  const waiter = person();
  const cook = person("Cook");
  cook.root.position.x = 1;
  scene.add(waiter.root, cook.root);
  const draw = (t) => {
    for (const who of [waiter, cook]) who.bones[2].rotation.x = t < 0.5 ? 0 : 1.6;
    cook.root.position.z = t * 0.5;
  };
  const isCooks = (object) => Boolean(cook.root.getObjectById(object.id));
  const behindWall = (objects) => !objects.every(isCooks);

  const lines = await checkFeet(scene, draw, null, [], behindWall);
  assert.match(lines, /POP 0\.50 Waiter: /);
  assert.match(lines, /not in the picture, not counted: Cook /);
  assert.doesNotMatch(lines, /(POP|SLIDE) [\d.-]+ Cook/);
  assert.match(lines, /ERROR pops: 1 pop, 0 slides/);

  const shownBefore = () => cook.bones[2].rotation.x === 0;
  assert.match(await checkFeet(scene, draw, null, [], shownBefore), /POP 0\.50 Cook: /);
});

test("popsCheck notes an arm that stays broken and large enough to see, never a normal or brief one", async () => {
  const scene = floorScene();
  const waiter = person();
  scene.add(waiter.root);
  const [foreArm, hand] = ["ForeArm", "Hand"].map((name) => waiter.root.getObjectByName(`mixamorigRight${name}`));
  const broken = (twist, wrist) => () => {
    foreArm.rotation.x = twist;
    hand.rotation.z = wrist;
  };

  const found = await checkFeet(scene, broken(3, 2.1));
  assert.match(
    found,
    /LOOK 0\.00-0\.97 Waiter: right forearm twisted 172°, right wrist folded 120°, judge by eye/,
  );
  assert.doesNotMatch(found, /ERROR|no planted sole sliding$/m);

  assert.doesNotMatch(await checkFeet(scene, broken(1.4, 0.9)), /forearm|wrist/);
  const brief = await checkFeet(scene, (t) => broken(t > 0.5 && t < 0.57 ? 3 : 0, 0)());
  assert.doesNotMatch(brief, /forearm|wrist/);

  waiter.root.position.z = -40;
  assert.doesNotMatch(await checkFeet(scene, broken(3, 2.1)), /forearm|wrist/);
});

test("supportSampler stands a sole on a morphed ground where the morph puts it", async () => {
  const { supportSampler } = await import("../render/pops-support.ts");
  const ground = new THREE.PlaneGeometry(2, 2, 16, 16).rotateX(-Math.PI / 2);
  const movedBy = (dx, dy) => {
    const moved = ground.attributes.position.clone();
    for (let i = 0; i < moved.count; i++) moved.setXYZ(i, dx, dy, 0);
    return moved;
  };
  ground.morphAttributes.position = [movedBy(0, 0.5), movedBy(3, 0)];
  ground.morphTargetsRelative = true;
  const half = ground.index.count / 2;
  ground.addGroup(0, half, 0);
  ground.addGroup(half, half, 1);
  const hidden = new THREE.MeshBasicMaterial({ visible: false });
  const mesh = new THREE.Mesh(ground, [new THREE.MeshBasicMaterial(), hidden]);
  const scene = new THREE.Scene();
  scene.add(mesh);
  scene.updateMatrixWorld(true);
  const sampler = supportSampler(scene);
  const stands = (x, y, raised, shifted, z = -0.5) => {
    mesh.morphTargetInfluences[0] = raised;
    mesh.morphTargetInfluences[1] = shifted;
    sampler.nextFrame();
    return sampler.at(new THREE.Vector3(x, y, z), new THREE.Group()) !== null;
  };

  assert.equal(stands(-0.5, 0, 0, 0), true);
  assert.equal(stands(-0.5, 0.5, 0, 0), false);
  assert.equal(stands(-0.5, 0.5, 1, 0), true);
  assert.equal(stands(-0.5, 0, 1, 0), false);
  assert.equal(stands(2.5, 0, 0, 1), true);
  assert.equal(stands(-0.5, 0, 0, 1), false);
  assert.equal(stands(-0.5, 0, 0, 0, 0.5), false);
});

test("popsCheck reports a teleport once, not again as a slide, also out of or into the frame", async () => {
  const scene = floorScene();
  const { root } = person();
  scene.add(root);
  const teleport = (a, b) => (t) => (root.position.x = t < 0.5 ? a : b);

  const within = await checkFeet(scene, teleport(-0.5, 0.5));
  assert.match(within, /POP 0\.50 Waiter: /);
  assert.match(within, /ERROR pops: 1 pop, 0 slides/);
  assert.match(await checkFeet(scene, teleport(0, 20)), /ERROR pops: 1 pop, 0 slides/);
  assert.match(await checkFeet(scene, teleport(20, 0)), /ERROR pops: 1 pop, 0 slides/);
  assert.doesNotMatch(await checkFeet(scene, teleport(20, 40)), /POP /);
});

test("popsCheck counts a jump of which a close shot shows only a part", async () => {
  const scene = floorScene();
  const { root, bones } = person();
  scene.add(root);
  const closeOn = (x, y, z, move) => {
    const draw = (t) => {
      draw.tools.camera.position.set(x, y, z);
      draw.tools.camera.lookAt(x, y, 0);
      move(t < 0.5 ? 0 : 1);
    };
    return checkFeet(scene, draw);
  };
  assert.match(await closeOn(0, 1.75, 0.9, (after) => (root.position.x = 0.25 * after)), /POP 0\.50 Waiter: /);
  root.position.x = 0;
  const chest = bones.find(({ name }) => name === "mixamorigSpine2");
  const headOnly = await closeOn(0, 1.85, 0.4, (after) => (chest.rotation.y = 0.35 * after));
  assert.match(headOnly, /POP 0\.50 Waiter: mixamorigSpine2 20°/);
});

test("popsCheck notes a wrist or elbow held inside a head or chest, and an arm raised beside a large neck", async () => {
  const scene = floorScene();
  const waiter = person();
  scene.add(waiter.root);
  const arm = waiter.root.getObjectByName("mixamorigRightArm");
  const across = () => (arm.rotation.y = Math.PI);

  const buried = await checkFeet(scene, across);
  assert.match(buried, /LOOK 0\.00-0\.97 Waiter: .*right elbow inside their own chest.*, judge by eye/);
  assert.doesNotMatch(buried, /ERROR/);

  const cook = person("Cook");
  cook.root.position.x = -0.35;
  scene.add(cook.root);
  assert.match(await checkFeet(scene, across), /Waiter: .*right wrist inside Cook's chest/);
  scene.remove(cook.root);

  arm.rotation.y = 0;
  const raised = () => (arm.rotation.z = Math.PI / 2);
  assert.doesNotMatch(await checkFeet(scene, raised), /raised/);
  waiter.root.position.z = 3.5;
  assert.match(await checkFeet(scene, raised), /Waiter: right upper arm raised 1[78]\d°, judge by eye/);
});

test("popsCheck notes a planted paw that slides far enough to see, without failing on it", async () => {
  const scene = floorScene();
  const animal = deer();
  scene.add(animal);
  const walk = (t) => (animal.position.x = t - 0.5);

  const near = await checkFeet(scene, walk);
  assert.match(near, /LOOK 0\.00-0\.\d\d Deer: LF\/RF\/LB\/RB sole slides while planted .*, judge by eye/);
  assert.doesNotMatch(near, /ERROR|NOT WATCHED|SLIDE/);

  animal.position.z = -60;
  assert.doesNotMatch(await checkFeet(scene, walk), /sole slides/);
});
