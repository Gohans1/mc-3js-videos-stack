import assert from "node:assert/strict";
import { test } from "node:test";

import { createForest } from "film-stage/grass";
import { addMaterialHook } from "film-stage/material-hooks";
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

import { createVatCrowd } from "../../real-actor/src/crowd";
import { type LensOptions, lensFaults } from "../checks/lens";

const solid = () => new THREE.MeshStandardMaterial();
const wall = (z: number, material: THREE.Material = solid(), name = "wall") => {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 0.02), material);
  mesh.position.z = z;
  mesh.name = name;
  return mesh;
};
const faults = (objects: THREE.Object3D[], from?: THREE.Vector3, options?: LensOptions) => {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, 9 / 16, 0.1, 100);
  scene.add(camera, ...objects);
  scene.updateMatrixWorld(true);
  camera.updateMatrixWorld(true);
  return lensFaults(scene, camera, from, options).map((f) => `${f.kind} ${f.name}`);
};

test("a surface inside the near plane is named, one well ahead of it is not", () => {
  assert.deepEqual(faults([wall(-0.08)]), ["near wall"]);
  assert.deepEqual(faults([wall(-1)]), []);
});

test("glass, fog, screen overlays and hidden parts are not walls", () => {
  const hidden = wall(-0.08);
  hidden.visible = false;
  assert.deepEqual(
    faults([
      wall(-0.08, new THREE.MeshPhysicalMaterial({ transmission: 1 })),
      wall(-0.08, new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false })),
      wall(-0.08, new THREE.MeshBasicMaterial({ depthTest: false })),
      hidden,
    ]),
    [],
  );
});

const block = (width: number, height: number, depth: number, material: THREE.Material = solid()) => {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), material);
  mesh.name = "block";
  return mesh;
};

const person = (geometry: THREE.BufferGeometry, ...bones: THREE.Bone[]) => {
  const count = geometry.attributes.position!.count;
  geometry.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(new Uint16Array(count * 4), 4));
  const weights = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) weights[i * 4] = 1;
  geometry.setAttribute("skinWeight", new THREE.Float32BufferAttribute(weights, 4));
  const mesh = new THREE.SkinnedMesh(geometry, solid());
  mesh.name = "guard";
  mesh.add(bones[0]!);
  mesh.updateMatrixWorld(true);
  mesh.bind(new THREE.Skeleton(bones));
  return mesh;
};
const eyesOn = (head: THREE.Bone, y: number, z: number) =>
  (["Left", "Right"] as const).map((side) => {
    const eye = new THREE.Bone();
    eye.name = `mixamorig${side}Eye`;
    eye.position.set(side === "Left" ? 0.03 : -0.03, y, z);
    head.add(eye);
    return eye;
  });

test("a still lens inside a one-sided closed solid is named, however far its faces are", () => {
  assert.deepEqual(faults([block(3, 3, 0.5)]), ["inside block"]);
  const mirrored = block(3, 3, 0.5);
  mirrored.scale.x = -1;
  assert.deepEqual(faults([mirrored]), ["inside block"]);
});

test("a room drawn from inside and a shell with a side missing are not solids", () => {
  const room = (side: THREE.Side) => block(3, 3, 3, new THREE.MeshStandardMaterial({ side }));
  assert.deepEqual(faults([room(THREE.BackSide)]), []);
  assert.deepEqual(faults([room(THREE.DoubleSide)]), []);
  const open = block(3, 3, 0.5);
  const index = [...open.geometry.index!.array];
  open.geometry.setIndex([...index.slice(0, 12), ...index.slice(18)]);
  assert.deepEqual(faults([open]), []);
});

test("a lens in a person's body is named, one at the eyes of its own head is not", () => {
  const body = () => {
    const hips = new THREE.Bone();
    const head = new THREE.Bone();
    head.name = "Bip01_Head";
    head.position.y = 0.75;
    hips.add(head);
    const eyes = eyesOn(head, 0, 0);
    const upper = person(new THREE.BoxGeometry(0.4, 1.8, 0.4), hips, head, ...eyes);
    upper.material = new THREE.MeshStandardMaterial({ side: THREE.DoubleSide });
    const lower = new THREE.SkinnedMesh(upper.geometry.clone(), upper.material);
    lower.bind(new THREE.Skeleton([hips, head, ...eyes]), upper.bindMatrix);
    const index = [...upper.geometry.index!.array];
    upper.geometry.setIndex(index.slice(0, 18));
    lower.geometry.setIndex(index.slice(18));
    lower.name = "guard";
    upper.add(lower);
    return upper;
  };
  assert.deepEqual(faults([body()]), ["inside guard"]);
  const field = new THREE.Group();
  const steward = Object.assign(new THREE.Group(), { name: "Steward", soleNow: () => 0 });
  field.add(steward.add(body()));
  assert.deepEqual(faults([field], undefined, { labels: new Map([[field, "Field"]]) }), ["inside Steward"]);
  const own = body();
  own.position.y = -0.75;
  assert.deepEqual(faults([own]), []);
  const passed = body();
  passed.position.z = 0.5;
  assert.deepEqual(faults([passed], new THREE.Vector3(0, 0, 1)), ["crossed guard"]);
});

test("a mirrored surface is still seen from its drawn side", () => {
  const pane = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), solid());
  pane.name = "pane";
  pane.position.z = -0.08;
  pane.scale.x = -1;
  assert.deepEqual(faults([pane]), ["near pane"]);
});

test("meshes marked skipClearance or on a layer the camera does not draw are left out", () => {
  const skipped = wall(-0.08);
  skipped.userData.skipClearance = true;
  const unseen = wall(-0.08);
  unseen.layers.set(1);
  assert.deepEqual(faults([skipped, unseen]), []);
});

test("a turned instance reaches where it is drawn, and a moved one is followed", () => {
  const beams = new THREE.InstancedMesh(new THREE.BoxGeometry(2, 0.02, 0.02), solid(), 1);
  beams.name = "beams";
  const rows = new WeakMap();
  const place = (matrix: THREE.Matrix4) => {
    beams.setMatrixAt(0, matrix);
    beams.instanceMatrix.needsUpdate = true;
    return faults([beams], undefined, { rows });
  };
  const endOn = new THREE.Matrix4().makeRotationY(Math.PI / 2).setPosition(0, 0, -1.1);
  assert.deepEqual(place(endOn), ["near beams"]);
  assert.deepEqual(place(new THREE.Matrix4().makeTranslation(5, 0, -1)), []);
  assert.deepEqual(place(endOn), ["near beams"]);
});

test("a lens that passed through a thin wall since the frame before has crossed it", () => {
  assert.deepEqual(faults([wall(0.5)], new THREE.Vector3(0, 0, 1)), ["crossed wall"]);
  assert.deepEqual(faults([wall(0.5)], new THREE.Vector3(0, 0, 0.2)), []);
});

test("where clipping planes cut a hole in a wall there is nothing to hit", () => {
  const cut = () => new THREE.MeshStandardMaterial({ clippingPlanes: [new THREE.Plane(new THREE.Vector3(1, 0, 0), -0.5)] });
  assert.deepEqual(faults([wall(-0.08, cut())]), []);
  assert.deepEqual(faults([wall(0.5, cut())], new THREE.Vector3(0, 0, 1)), []);
  const corner = new THREE.MeshStandardMaterial({
    clipIntersection: true,
    clippingPlanes: [new THREE.Plane(new THREE.Vector3(1, 0, 0), -0.5), new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.5)],
  });
  assert.deepEqual(faults([wall(-0.08, corner)]), []);
  const kept = new THREE.MeshStandardMaterial({ clippingPlanes: [new THREE.Plane(new THREE.Vector3(1, 0, 0), 0.01)] });
  assert.deepEqual(faults([wall(-0.08, kept)]), ["near wall"]);
});

test("one seat of an instanced row and a posed person are seen where they are drawn", () => {
  const seats = new THREE.InstancedMesh(new THREE.BoxGeometry(0.3, 0.3, 0.02), solid(), 2);
  seats.name = "seats";
  seats.setMatrixAt(0, new THREE.Matrix4().makeTranslation(5, 0, -1));
  seats.setMatrixAt(1, new THREE.Matrix4().makeTranslation(0, 0, -0.08));
  assert.deepEqual(faults([seats]), ["near seats"]);

  const bone = new THREE.Bone();
  const guard = person(new THREE.BoxGeometry(0.3, 0.3, 0.02), bone);
  bone.position.set(0, 0, -0.08);
  assert.deepEqual(faults([guard]), ["near guard"]);
  bone.position.set(0, 0, -2);
  assert.deepEqual(faults([guard]), []);
});

const rig = (...objects: THREE.Object3D[]) => {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, 9 / 16, 0.1, 100);
  scene.add(camera, ...objects);
  const options: LensOptions = { worlds: new Map() };
  let before: THREE.Vector3 | undefined;
  const frame = () => {
    scene.updateMatrixWorld(true);
    camera.updateMatrixWorld(true);
    const found = lensFaults(scene, camera, before, options);
    before = camera.getWorldPosition(new THREE.Vector3());
    return found.map((f) => `${f.kind} ${f.name}`);
  };
  return { camera, frame };
};

test("what rides along with the lens is not passed through", () => {
  const door = wall(0.6, solid(), "car door");
  const car = new THREE.Group().add(door);
  const { camera, frame } = rig(car);
  frame();
  car.position.z = -1;
  camera.position.z = -1;
  assert.deepEqual(frame(), []);
});

test("an object that sweeps through a still lens has crossed it", () => {
  const bar = wall(-0.5, solid(), "boom");
  const { frame } = rig(bar);
  assert.deepEqual(frame(), []);
  bar.position.z = 0.5;
  assert.deepEqual(frame(), ["crossed boom"]);
});

const guard = () => {
  const head = new THREE.Bone();
  head.name = "Bip01_Head";
  head.position.y = 0.7;
  const eyes = eyesOn(head, 0.05, 0.08);
  const skull = new THREE.SphereGeometry(0.11, 24, 16).translate(0, 0.7, 0);
  const nose = new THREE.BoxGeometry(0.02, 0.02, 0.02).translate(0, 0.73, 0.12);
  return { head, mesh: person(mergeGeometries([skull, nose]), head, ...eyes) };
};

test("a lens in the head of somebody it is not the eyes of is named, parked there or passing", () => {
  const { head, mesh } = guard();
  const { camera, frame } = rig(mesh);
  camera.position.set(0, 0.7, 0);
  assert.ok(frame().includes("inside guard"));
  head.position.x = 0.002;
  assert.ok(frame().includes("inside guard"));

  const passing = rig(guard().mesh);
  const seen = Array.from({ length: 13 }, (_, i) => {
    passing.camera.position.set(0, 0.7, 0.6 - i * 0.1);
    return passing.frame();
  }).flat();
  assert.ok(seen.includes("inside guard") && seen.includes("crossed guard"));
});

test("a camera that rides a head, at its eyes or off them, is not reported by that head", () => {
  const outOfTheFace = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
  for (const offset of [new THREE.Vector3(0, 0.05, 0.08), new THREE.Vector3(0, 0, 0)]) {
    const { head, mesh } = guard();
    const { camera, frame } = rig(mesh);
    const ride = () => {
      head.updateMatrixWorld(true);
      camera.position.copy(head.localToWorld(offset.clone()));
      camera.quaternion.copy(head.quaternion).multiply(outOfTheFace);
      return frame();
    };
    ride();
    for (let i = 1; i <= 3; i++) {
      head.position.set(0.05 * i, 0.7, -0.08 * i);
      head.rotation.y = 0.3 * i;
      assert.deepEqual(ride(), []);
    }
  }
  const still = rig(guard().mesh);
  still.camera.position.set(0, 0.75, 0.08);
  still.camera.rotation.y = Math.PI;
  assert.deepEqual(still.frame(), []);
});

const vat = (body: THREE.BufferGeometry, ...agents: { x: number; z: number; yaw: number }[]) => {
  const at = body.attributes.position!;
  const data = new Float32Array(at.count * 4 * 4);
  for (let row = 0; row < 2; row++)
    for (let i = 0; i < at.count; i++) data.set([at.getX(i), at.getY(i), at.getZ(i), 1], (row * at.count + i) * 4);
  const geometry = body.clone();
  (geometry.attributes.position!.array as Float32Array).fill(0);
  const poses = new THREE.DataTexture(data, at.count, 4, THREE.RGBAFormat, THREE.FloatType);
  const baked = { geometry, poses, actNames: ["stand"], framesPerAct: 2, lasts: { stand: 1 }, vertexCount: at.count };
  return createVatCrowd(baked, agents, { name: "Fans" }).mesh;
};

test("people of a baked crowd, whose pose lives in a texture, are seen", () => {
  const body = () => new THREE.BoxGeometry(0.4, 1.8, 0.4);
  const away = { x: 5, z: -1, yaw: 0 };
  assert.deepEqual(faults([vat(body(), away, { x: 0, z: 0, yaw: 0 })]), ["inside Fans"]);
  assert.deepEqual(faults([vat(body(), away, { x: 0, z: -0.28, yaw: 0 })]), ["near Fans"]);
  assert.deepEqual(faults([vat(body(), away, { x: 0, z: 0.5, yaw: 0 })], new THREE.Vector3(0, 0, 1)), ["crossed Fans"]);
  assert.deepEqual(faults([vat(body(), away)]), []);
});

test("every tree of a forest is looked at, not only those its last cull kept", () => {
  const part = (name: string, width: number, y: number) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, 1, width).translate(0, y, 0), solid());
    mesh.name = name;
    return mesh;
  };
  const tree = new THREE.Group().add(part("branches", 0.6, 0.5), part("leaves", 0.6, 4));
  const forest = createForest({ tree, count: 3, radius: 20, impostorAtlasSize: 128, impostorGridSize: 4 });
  assert.equal(forest.branches.count, 0);
  const matrix = forest.branches.getMatrixAt(2, new THREE.Matrix4());
  const trunk = new THREE.Vector3(0, 0.5, 0).applyMatrix4(matrix);
  forest.group.position.copy(trunk).negate();
  assert.deepEqual(faults([forest.group]), ["inside forest-branches"]);
});

const unseen = (...objects: THREE.Object3D[]) => {
  const unjudged: NonNullable<LensOptions["unjudged"]> = new Map();
  faults(objects, undefined, { unjudged });
  return Object.fromEntries([...unjudged].map(([why, meshes]) => [why, [...meshes.values()].sort()]));
};

const patched = (name: string, patch: THREE.Material["onBeforeCompile"]) => {
  const material = solid();
  material.onBeforeCompile = patch;
  return wall(-1, material, name);
};

test("what the check cannot judge is named", () => {
  const batched = new THREE.BatchedMesh(1, 24, 36, solid());
  batched.name = "crates";
  batched.addInstance(batched.addGeometry(new THREE.BoxGeometry()));
  const placed = vat(new THREE.BoxGeometry(), { x: 0, z: -3, yaw: 0 }).clone();
  placed.name = "swarm";
  const hall = block(3, 3, 3, new THREE.MeshStandardMaterial({ side: THREE.DoubleSide }));
  hall.name = "hall";
  const tent = block(1, 1, 1, new THREE.MeshStandardMaterial({ side: THREE.DoubleSide }));
  tent.position.z = -5;
  assert.deepEqual(
    unseen(
      patched("flag", (shader) => {
        shader.vertexShader = shader.vertexShader.replace("#include <begin_vertex>", "#include <begin_vertex>\ntransformed.x += 0.1;");
      }),
      patched("painted", (shader) => {
        shader.vertexShader = shader.vertexShader.replace("#include <begin_vertex>", "#include <begin_vertex>\nvRest = position;");
      }),
      patched("tinted", (shader) => {
        shader.fragmentShader = shader.fragmentShader.replace("#include <color_fragment>", "diffuseColor.r = 1.0;");
      }),
      batched,
      placed,
      hall,
      tent,
      wall(-1),
    ),
    { BatchedMesh: ["crates"], "moved in a shader": ["flag", "swarm"], "inside two-sided": ["hall"] },
  );
});

const hooked = (name: string, line: string) => {
  const material = solid();
  addMaterialHook(material, {
    key: name,
    onBeforeCompile: (shader) => {
      shader.vertexShader = shader.vertexShader.replace("#include <begin_vertex>", `#include <begin_vertex>\n${line}`);
    },
  });
  return wall(-1, material, name);
};
const compile = (mesh: THREE.Mesh) => {
  const shader = { vertexShader: "#include <begin_vertex>\n#include <project_vertex>", fragmentShader: "", uniforms: {} };
  (mesh.material as THREE.Material).onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, null!);
  return mesh;
};

test("a hooked material is judged by what its compile handed over, and is unknown until then", () => {
  assert.deepEqual(
    unseen(
      compile(hooked("reed", "transformed.x += 0.1;")),
      compile(hooked("stone", "vRest = position;")),
      hooked("waiting", "transformed.x += 0.1;"),
    ),
    { "moved in a shader": ["reed"], "shader never compiled": ["waiting"] },
  );
});

test("asking whether a shader moves vertices leaves the film's material as it was", () => {
  let held: unknown;
  const flag = patched("flag", (shader) => {
    held = flag.material.userData.shader = shader;
  });
  faults([flag]);
  assert.equal(held, undefined);
  assert.deepEqual(flag.material.userData, {});
});

test("only what the draw range draws is judged, as the range grows", () => {
  const far = new THREE.PlaneGeometry(1, 1).translate(0, 0, -5);
  const close = new THREE.PlaneGeometry(1, 1).translate(0, 0, -0.08);
  const built = new THREE.Mesh(mergeGeometries([far, close])!, solid());
  built.name = "built";
  const options: LensOptions = { bvhs: new WeakMap(), versions: new WeakMap() };
  built.geometry.setDrawRange(0, 6);
  assert.deepEqual(faults([built], undefined, options), []);
  built.geometry.setDrawRange(0, 12);
  assert.deepEqual(faults([built], undefined, options), ["near built"]);
  built.geometry.setDrawRange(0, 6);
  assert.deepEqual(faults([built], undefined, options), []);
});

test("vertices moved on the CPU since the last frame are judged where they are now", () => {
  const sheet = wall(-1, solid(), "sheet");
  const options: LensOptions = { bvhs: new WeakMap(), versions: new WeakMap() };
  assert.deepEqual(faults([sheet], undefined, options), []);
  const at = sheet.geometry.attributes.position!;
  for (let i = 0; i < at.count; i++) at.setZ(i, at.getZ(i) + 0.92);
  at.needsUpdate = true;
  assert.deepEqual(faults([sheet], undefined, options), ["near sheet"]);
});

test("an unnamed mesh keeps one name while it moves", () => {
  const stray = wall(-0.08, solid(), "");
  const labels = new Map<THREE.Object3D, string>();
  const first = faults([stray], undefined, { labels });
  stray.position.x = 0.3;
  assert.deepEqual(faults([stray], undefined, { labels }), first);
});

test("a cut-out surface is named as one, since it counts as solid", () => {
  const fence = wall(-0.08, new THREE.MeshStandardMaterial({ alphaTest: 0.5 }), "fence");
  assert.deepEqual(faults([fence]), ["near fence (cut-out, counted as solid)"]);
});
