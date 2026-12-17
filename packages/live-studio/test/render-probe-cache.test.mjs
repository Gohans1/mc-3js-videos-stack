import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";

const {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} = fs;
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import * as THREE from "three";

import {
  collectProbeTargets,
  measureProbeTarget,
  probeCheck,
  projectBoundsToScreen,
} from "../render/probe.ts";
import { findTarget } from "../render/target.ts";
import { acquireChromeProfile, inspectLock, isPidAlive } from "../src/chrome-profile.mjs";
import { STUDIO } from "../src/film.mjs";
import { setTiming } from "../src/timing-state.mjs";

const RENDER = fileURLToPath(new URL("../render.mjs", import.meta.url));
const FRAMECHECK = fileURLToPath(new URL("../framecheck.mjs", import.meta.url));

const copyDemo = (dir) => {
  cpSync(join(STUDIO, "demo/src"), join(dir, "src"), { recursive: true });
  mkdirSync(join(dir, "node_modules"));
  const linkType = process.platform === "win32" ? "junction" : "dir";
  symlinkSync(resolve(STUDIO, "../film-stage"), join(dir, "node_modules/film-stage"), linkType);
};

const findBrowser = () => {
  const vault = process.env.MC_VAULT_ROOT;
  const relShell = "tools/chrome-headless-shell/chrome-headless-shell.exe";
  return (
    [
      process.env.CHROME,
      vault && join(vault, relShell),
      resolve(STUDIO, "../../vault", relShell),
      String.raw`C:\Program Files\Google\Chrome\Application\chrome.exe`,
      String.raw`C:\Program Files (x86)\Google\Chrome\Application\chrome.exe`,
    ]
      .filter(Boolean)
      .find((p) => existsSync(p)) ?? null
  );
};

const cleanDir = (dir) => {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 15, retryDelay: 150 });
  } catch (error) {
    if (error?.code !== "EBUSY") throw error;
  }
};

const makeTempDir = (t, prefix) => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => cleanDir(dir));
  return dir;
};

const makePerspectiveCamera = () => {
  const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 100);
  camera.position.set(0, 1, 5);
  camera.lookAt(0, 1, 0);
  camera.updateMatrixWorld(true);
  camera.updateProjectionMatrix();
  return camera;
};

const mkProbeFilm = (t, prefix, end = 5, chrome = null) => {
  const dir = makeTempDir(t, prefix), sharedChromeCache = join(dir, ".shared-chrome-cache");
  copyDemo(dir);
  const edit = JSON.parse(readFileSync(join(dir, "src/edit.json"), "utf8"));
  writeFileSync(join(dir, "src/edit.json"), JSON.stringify({ ...edit, end }));
  const ls = chrome ? { chrome: relative(dir, chrome) } : {};
  writeFileSync(join(dir, "package.json"), JSON.stringify({ "live-studio": ls }));
  const run = (tool, args = [], flags = [], timeout = 20000) =>
    spawnSync("bun", [tool, ...args, ...flags], {
      cwd: dir,
      encoding: "utf8",
      timeout,
      env: { ...process.env, LIVE_PROJECT: dir, LIVE_CHROME_SWIFTSHADER: "1", LIVE_CHROME_CACHE_DIR: sharedChromeCache },
    });
  return { dir, sharedChromeCache, run };
};

test("chrome-profile allocates/reuses slots, reclaims dead-PID locks, falls back cleanly, and honors token ownership", (t) => {
  const root = makeTempDir(t, "chrome-profile-1-");
  const renders = join(root, "renders");
  const deadLock = JSON.stringify({ pid: 99999999, startedAt: "2020-01-01T00:00:00.000Z" });
  const readJ = (p) => JSON.parse(readFileSync(p, "utf8"));

  const first = acquireChromeProfile(renders);
  assert.ok(
    first.persistent && first.slot === 0 && first.dir === join(renders, ".chrome-cache", "slot-0"),
  );
  assert.ok(existsSync(first.dir) && first.lockPath && existsSync(first.lockPath));
  assert.ok(
    readJ(first.lockPath).pid === process.pid &&
      typeof readJ(first.lockPath).startedAt === "string",
  );
  writeFileSync(join(first.dir, "GrShaderCache.bin"), "compiled-shader-blob");

  const second = acquireChromeProfile(renders);
  assert.ok(second.persistent && second.slot === 1);
  first.release();
  first.release();
  second.release();
  assert.ok(!existsSync(first.lockPath) && !existsSync(second.lockPath));

  const reused = acquireChromeProfile(renders);
  assert.equal(reused.slot, 0);
  assert.equal(readFileSync(join(reused.dir, "GrShaderCache.bin"), "utf8"), "compiled-shader-blob");
  writeFileSync(
    reused.lockPath,
    JSON.stringify({ pid: process.pid, startedAt: "x", token: "other" }),
  );
  reused.release();
  assert.equal(readJ(reused.lockPath).token, "other");
  unlinkSync(reused.lockPath);

  writeFileSync(reused.lockPath, deadLock);
  const reclaimed = acquireChromeProfile(renders);
  assert.ok(reclaimed.slot === 0 && readJ(reused.lockPath).pid === process.pid);
  reclaimed.release();

  const s0 = acquireChromeProfile(renders, { maxSlots: 2 }),
    s1 = acquireChromeProfile(renders, { maxSlots: 2 });
  const busy = acquireChromeProfile(renders, { maxSlots: 2 });
  assert.ok(!busy.persistent && busy.slot === null && !busy.dir.startsWith(renders));
  busy.release();
  assert.ok(!existsSync(busy.dir));
  s0.release();
  s1.release();

  const fresh = acquireChromeProfile(renders, { fresh: true });
  assert.ok(!fresh.persistent && fresh.slot === null && !existsSync(reused.lockPath));
  fresh.release();
  assert.ok(!existsSync(fresh.dir));

  const blocked = join(root, "blocked-renders");
  writeFileSync(blocked, "not-a-directory");
  const unwritable = acquireChromeProfile(blocked);
  assert.equal(unwritable.persistent, false);
  unwritable.release();
  assert.ok(!existsSync(unwritable.dir));
});

test("chrome-profile guards corrupt/reclaim/ENOENT locks and rejects non-positive PIDs", (t) => {
  assert.deepEqual(
    [isPidAlive(0), isPidAlive(-1), isPidAlive(NaN), isPidAlive(process.pid)],
    [false, false, false, true],
  );
  const root = makeTempDir(t, "chrome-profile-2-");
  const cacheDir = join(root, "renders/.chrome-cache");
  mkdirSync(cacheDir, { recursive: true });
  const slot0Lock = join(cacheDir, "slot-0.lock"),
    guard = `${slot0Lock}.reclaim`;
  const fixedNow = Date.now(),
    now = () => fixedNow;
  const deadLock = JSON.stringify({ pid: 99999999, startedAt: "2020-01-01T00:00:00.000Z" });

  assert.equal(
    inspectLock(slot0Lock, () => true, now, 5000),
    "missing",
  );
  writeFileSync(slot0Lock, "{");
  utimesSync(slot0Lock, new Date(fixedNow - 500), new Date(fixedNow - 500));
  assert.equal(
    inspectLock(slot0Lock, () => true, now, 5000),
    "live",
  );
  const whileFresh = acquireChromeProfile(join(root, "renders"), { now, staleGraceMs: 5000 });
  assert.equal(whileFresh.slot, 1);
  whileFresh.release();

  utimesSync(slot0Lock, new Date(fixedNow - 10_000), new Date(fixedNow - 10_000));
  assert.equal(
    inspectLock(slot0Lock, () => true, now, 5000),
    "stale",
  );
  const afterExpiry = acquireChromeProfile(join(root, "renders"), { now, staleGraceMs: 5000 });
  assert.equal(afterExpiry.slot, 0);
  afterExpiry.release();

  writeFileSync(slot0Lock, deadLock);
  writeFileSync(guard, JSON.stringify({ pid: process.pid }));
  const contender = acquireChromeProfile(join(root, "renders"));
  assert.ok(contender.slot === 1 && existsSync(slot0Lock) && existsSync(guard));
  contender.release();
  unlinkSync(guard);

  let checks = 0;
  const interleaved = acquireChromeProfile(join(root, "renders"), {
    isAlive: (pid) => {
      checks++;
      if (checks === 1 && pid === 99999999) {
        writeFileSync(
          slot0Lock,
          JSON.stringify({ pid: process.pid, startedAt: "x", token: "winner" }),
        );
        return false;
      }
      return pid === process.pid;
    },
  });
  assert.ok(
    interleaved.slot === 1 && JSON.parse(readFileSync(slot0Lock, "utf8")).token === "winner",
  );
  assert.equal(existsSync(guard), false);
  interleaved.release();
  unlinkSync(slot0Lock);

  writeFileSync(slot0Lock, deadLock);
  let first = true;
  const enoentWin = acquireChromeProfile(join(root, "renders"), {
    isAlive: (pid) =>
      first && pid === 99999999
        ? ((first = false), unlinkSync(slot0Lock), false)
        : pid === process.pid,
  });
  assert.ok(enoentWin.persistent && enoentWin.slot === 0);
  enoentWin.release();

  writeFileSync(slot0Lock, deadLock);
  writeFileSync(guard, JSON.stringify({ pid: 99999999, token: "crashed" }));
  utimesSync(guard, new Date(fixedNow - 10_000), new Date(fixedNow - 10_000));
  const recovered = acquireChromeProfile(join(root, "renders"), { now, staleGraceMs: 5000 });
  assert.ok(recovered.persistent && recovered.slot === 0 && !existsSync(guard));
  recovered.release();
});

test("measureProbeTarget handles visibility, re-posed/zero-scale/sibling/unbound SkinnedMesh, InstancedMesh, and BatchedMesh", () => {
  const camera = makePerspectiveCamera();
  const makeSkinnedGeo = () => {
    const geo = new THREE.BoxGeometry(1, 1, 1),
      count = geo.attributes.position.count;
    const indices = new Uint16Array(count * 4),
      weights = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) weights[i * 4] = 1;
    geo.setAttribute("skinIndex", new THREE.BufferAttribute(indices, 4));
    geo.setAttribute("skinWeight", new THREE.BufferAttribute(weights, 4));
    return geo;
  };

  const group = new THREE.Group();
  const visibleChild = new THREE.Mesh(
    new THREE.BoxGeometry(2, 2, 2),
    new THREE.MeshBasicMaterial(),
  );
  const hiddenOutlier = new THREE.Mesh(
    new THREE.BoxGeometry(2, 2, 2),
    new THREE.MeshBasicMaterial(),
  );
  hiddenOutlier.position.set(100, 0, 0);
  hiddenOutlier.visible = false;
  group.add(visibleChild, hiddenOutlier);
  group.updateMatrixWorld(true);
  const measured = measureProbeTarget(group, "actor", camera);
  assert.deepEqual(
    [measured.visible, measured.bounds?.min, measured.bounds?.max, measured.bounds?.size],
    [true, [-1, -1, -1], [1, 1, 1], [2, 2, 2]],
  );
  const hiddenRoot = measureProbeTarget(hiddenOutlier, "outlier", camera);
  assert.deepEqual(
    [hiddenRoot.visible, hiddenRoot.bounds?.min, hiddenRoot.bounds?.max],
    [false, [99, -1, -1], [101, 1, 1]],
  );

  const m = (o, n) => measureProbeTarget(o, n, camera),
    bx = (n = 1) => new THREE.BoxGeometry(n, n, n),
    mt = () => new THREE.MeshBasicMaterial(),
    bmin = (o, n) => m(o, n).bounds?.min,
    bmax = (o, n) => m(o, n).bounds?.max;
  const root = new THREE.Group();
  root.position.set(2, 0, 0);
  const bone = new THREE.Bone(),
    skinned = new THREE.SkinnedMesh(makeSkinnedGeo(), mt());
  skinned.add(bone);
  root.add(skinned);
  root.updateMatrixWorld(true);
  skinned.bind(new THREE.Skeleton([bone]));
  skinned.computeBoundingBox();
  bone.position.set(5, 0, 0);
  assert.deepEqual(bmin(skinned, "rig"), [6.5, -0.5, -0.5]);
  assert.deepEqual(bmax(skinned, "rig"), [7.5, 0.5, 0.5]);

  const inst = new THREE.InstancedMesh(bx(), mt(), 2);
  inst.setMatrixAt(0, new THREE.Matrix4().makeTranslation(0, 0, 0));
  inst.setMatrixAt(1, new THREE.Matrix4().makeTranslation(1, 0, 0));
  inst.computeBoundingBox();
  inst.setMatrixAt(1, new THREE.Matrix4().makeTranslation(6, 0, 0));
  assert.deepEqual(bmin(inst, "cubes"), [-0.5, -0.5, -0.5]);
  assert.deepEqual(bmax(inst, "cubes"), [6.5, 0.5, 0.5]);
  inst.count = 0;
  assert.equal(m(inst, "cubes").bounds, null);

  const safeGroup = new THREE.Group(),
    validCube = new THREE.Mesh(bx(2), mt()),
    zeroBone = new THREE.Bone(),
    zeroSkinned = new THREE.SkinnedMesh(makeSkinnedGeo(), mt());
  validCube.position.set(1, 0, 0);
  zeroSkinned.add(zeroBone);
  zeroSkinned.bind(new THREE.Skeleton([zeroBone]));
  zeroSkinned.scale.set(0, 0, 0);
  safeGroup.add(validCube, zeroSkinned);
  assert.deepEqual(bmin(safeGroup, "safeGroup"), [0, -1, -1]);
  assert.deepEqual(bmax(safeGroup, "safeGroup"), [2, 1, 1]);

  const rigRoot = new THREE.Group(),
    sibBone = new THREE.Bone(),
    attached = new THREE.SkinnedMesh(makeSkinnedGeo(), mt());
  rigRoot.add(attached, sibBone);
  rigRoot.updateMatrixWorld(true);
  attached.bind(new THREE.Skeleton([sibBone]));
  rigRoot.position.set(10, 0, 0);
  assert.deepEqual(bmin(attached, "moved"), [9.5, -0.5, -0.5]);
  assert.equal(m(new THREE.SkinnedMesh(makeSkinnedGeo(), mt()), "unbound").bounds, null);

  const batched = new THREE.BatchedMesh(4, 100, 200, mt()),
    gid = batched.addGeometry(bx()),
    iid = batched.addInstance(gid);
  batched.setMatrixAt(iid, new THREE.Matrix4().makeTranslation(0, 0, 0));
  batched.computeBoundingBox();
  batched.setMatrixAt(iid, new THREE.Matrix4().makeTranslation(4, 2, 0));
  assert.deepEqual(bmin(batched, "batched"), [3.5, 1.5, -0.5]);
  assert.deepEqual(bmax(batched, "batched"), [4.5, 2.5, 0.5]);
  batched.deleteInstance(iid);
  assert.equal(m(batched, "batched").bounds, null);
});

test("findTarget, collectProbeTargets, and probeCheck merge/disambiguate dotted, duplicate, exact-match, and userData.bones targets", async () => {
  const mkHead = (name = "Head") => {
    const actor = new THREE.Group(),
      head = new THREE.Bone();
    head.name = name;
    actor.add(head);
    return { actor, head };
  };
  const { actor: dreamer, head: dHead } = mkHead(),
    menu = new THREE.Group(),
    s1 = new THREE.Scene();
  s1.add(dreamer, menu);
  const objs1 = [
    [dreamer, "diner.dreamer"],
    [menu, "menu"],
  ];
  assert.equal(findTarget({ scene: s1, objects: objs1 }, "diner.dreamer.Head"), dHead);
  assert.deepEqual(
    collectProbeTargets({ scene: s1, objects: objs1 }, "diner.dreamer.head|menu").map((x) => x.obj),
    [menu, dHead],
  );

  const diner = new THREE.Group(),
    branch = new THREE.Group();
  branch.name = "dreamer";
  const legHead = new THREE.Bone();
  legHead.name = "Head";
  branch.add(legHead);
  diner.add(branch);
  const { actor: otherActor } = mkHead();
  assert.equal(
    findTarget(
      {
        objects: [
          [diner, "diner"],
          [otherActor, "diner.dreamer"],
        ],
      },
      "diner.dreamer.Head",
    ),
    legHead,
  );

  const stage = new THREE.Group(),
    { actor: hero } = mkHead(),
    s2 = new THREE.Scene();
  stage.name = "diner-stage";
  stage.add(hero);
  s2.add(stage);
  assert.deepEqual(
    collectProbeTargets(
      { scene: s2, objects: [[hero, "diner.dreamer.hero"]] },
      "DINER.dreamer.hero.head",
    ).map((x) => x.name),
    ["Head"],
  );

  const { actor: steve } = mkHead(),
    { actor: alex, head: alexHead } = mkHead(),
    looseA = new THREE.Bone(),
    looseB = new THREE.Bone();
  looseA.name = looseB.name = "Grip";
  const names = (ts, q) => collectProbeTargets(ts, q).map((x) => x.name),
    objs = (ts, q) => collectProbeTargets(ts, q).map((x) => x.obj),
    lArm = new THREE.Group(),
    rArm = new THREE.Group(),
    lJ = new THREE.Bone(),
    rJ = new THREE.Bone();
  lArm.name = "leftArm";
  rArm.name = "rightArm";
  lJ.name = rJ.name = "Joint";
  lArm.add(lJ);
  rArm.add(rJ);
  steve.add(lArm, rArm);
  const s3 = new THREE.Scene();
  s3.add(steve, alex, looseA, looseB);
  const t3 = {
    scene: s3,
    objects: [
      [steve, "Steve"],
      [alex, "Alex"],
    ],
    bones: { gripLeft: looseA, gripRight: looseB },
  };
  assert.deepEqual(names(t3, "head"), ["Steve.Head", "Alex.Head"]);
  assert.deepEqual(
    collectProbeTargets(t3, "ALEX.head").map((x) => [x.name, x.obj]),
    [["Head", alexHead]],
  );
  assert.deepEqual(names(t3, "grip"), ["gripLeft", "gripRight"]);
  assert.deepEqual(names(t3, "joint"), ["Steve.leftArm.Joint", "Steve.rightArm.Joint"]);
  assert.deepEqual(collectProbeTargets(t3, "does_not_exist"), []);

  const scene = new THREE.Scene(),
    camera = makePerspectiveCamera(),
    { actor: cop, head: copHead } = mkHead(),
    { actor: copKitchen, head: ckHead } = mkHead(),
    woodsGirl = new THREE.Group(),
    handL = new THREE.Group(),
    offPivot = new THREE.Group(),
    shiftedBox = new THREE.Mesh(new THREE.BoxGeometry(1, 2, 1), new THREE.MeshBasicMaterial());
  cop.userData.bones = { head: copHead };
  copKitchen.visible = false;
  copKitchen.userData.bones = { head: ckHead };
  handL.name = "handL";
  woodsGirl.add(handL);
  woodsGirl.userData.bones = { handL };
  shiftedBox.position.set(0, 1, 0);
  offPivot.add(shiftedBox);
  scene.add(cop, copKitchen, woodsGirl, offPivot);
  scene.updateMatrixWorld(true);
  const tools = {
    scene,
    camera,
    objects: [
      [cop, "cop"],
      [copKitchen, "copKitchen"],
      [woodsGirl, "woodsGirl"],
      [offPivot, "offPivot"],
    ],
  };
  assert.deepEqual(objs(tools, "cop.head"), [copHead]);
  assert.deepEqual(objs(tools, "woodsGirl.handL"), [handL]);

  const posted = [];
  const check = probeCheck(
    Object.assign(() => {}, { tools }),
    {},
    async (url, body) => posted.push({ url, report: JSON.parse(body) }),
  );
  const l1 = await check("cop.head", 2),
    l2 = await check("offPivot", 2),
    l3 = await check("copKitchen.head", 2);
  assert.ok(posted.length === 3 && posted[1].url === "/still/probe_2s.json");
  assert.deepEqual(
    posted[1].report.targets.map((x) => x.name),
    ["Head", "offPivot"],
  );
  assert.deepEqual(
    posted[2].report.targets.map((x) => x.name),
    ["cop.Head", "offPivot", "copKitchen.Head"],
  );
  assert.ok(
    /center=\[0\.00,1\.00,0\.00\]/.test(l2.join("\n")) && /copKitchen\.Head/.test(l3.join("\n")),
  );
  assert.ok(l1.length > 0 && l3.length > 0);
});

test("projectBoundsToScreen handles perspective, near-plane straddle, behind/far, ortho, and cut-off past fractions", () => {
  const camera = makePerspectiveCamera(),
    v = (x, y, z) => new THREE.Vector3(x, y, z),
    b = (x0, y0, z0, x1, y1, z1) => new THREE.Box3(v(x0, y0, z0), v(x1, y1, z1));
  const front = projectBoundsToScreen(b(-1, 0.5, -0.5, 1, 1.5, 0.5), v(0, 1, 0), camera);
  assert.ok(front.inView && front.behind === undefined);
  assert.ok(Math.abs((front.x0 + front.x1) / 2 - 0.5) < 0.01);
  assert.ok(Math.abs((front.y0 + front.y1) / 2 - 0.5) < 0.01);

  const floor = projectBoundsToScreen(b(-10, -0.1, -10, 10, 0, 10), v(0, 0, 0), camera);
  assert.ok(floor.inView && floor.x0 === 0 && floor.x1 === 1 && floor.y1 === 1 && !floor.past);
  assert.ok(floor.y0 > 0.45);

  const right = projectBoundsToScreen(b(20, 0.5, -1, 21, 1.5, 0), v(20.5, 1, -0.5), camera);
  assert.ok(!right.inView && right.behind === undefined);
  const back = projectBoundsToScreen(b(-1, 0.5, 8, 1, 1.5, 10), v(0, 1, 9), camera);
  assert.ok(!back.inView && back.behind === true);
  const backPt = projectBoundsToScreen(null, v(0, 1, 9), camera);
  assert.ok(!backPt.inView && backPt.behind === true);
  const far = projectBoundsToScreen(b(-1, 0.5, -120, 1, 1.5, -110), v(0, 1, -115), camera);
  assert.ok(!far.inView && far.behind === undefined);

  const ortho = new THREE.OrthographicCamera(-4, 4, 2, -2, 0.1, 20);
  ortho.position.set(0, 0, 5);
  ortho.lookAt(0, 0, 0);
  ortho.updateMatrixWorld(true);
  ortho.updateProjectionMatrix();
  const os = projectBoundsToScreen(b(-2, -1, -0.5, 2, 1, 0.5), v(0, 0, 0), ortho);
  assert.ok(os.inView && os.x0 === 0.25 && os.y0 === 0.25 && os.x1 === 0.75 && os.y1 === 0.75);
  assert.equal(os.past, undefined);
  const head = projectBoundsToScreen(b(3, 1, -0.5, 5, 2.5, 0.5), v(4, 1.75, 0), ortho);
  assert.ok(head.inView && head.y0 === 0);
  assert.deepEqual(head.past, { top: 0.125, right: 0.125 });
});

test("probeCheck restores tools.free on success/error, maps sceneT, applies roll, and reports focus/blur", async () => {
  const scene = new THREE.Scene(),
    camera = makePerspectiveCamera();
  const mkBox = (s, z = 0) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(s, s, s), new THREE.MeshBasicMaterial());
    if (z) m.position.set(0, 1, z);
    return m;
  };
  const box = mkBox(1),
    near = mkBox(0.2, 3),
    far = mkBox(0.2, 0);
  far.position.set(0, 1, 0);
  scene.add(box, near, far);
  const free = {
    on: false,
    p: new THREE.Vector3(1, 2, 3),
    l: new THREE.Vector3(4, 5, 6),
    fov: 55,
    roll: 12,
  };
  const posted = [];
  const postStub = async (url, body) => posted.push({ url, report: JSON.parse(body) });

  setTiming({ speeds: [{ from: 0, to: 4, rate: 2 }], freezes: [{ at: 2, duration: 1 }] }, 4);
  try {
    const runProbe = (fn, inspect = [0, 1, 8, 0, 1, 0, 40], f = free) =>
      probeCheck(
        Object.assign(fn, { tools: { scene, camera, free: f, objects: [[box, "box"]] } }),
        {
          inspect,
        },
        postStub,
      )("box", 0.5);

    await runProbe(() => {
      assert.ok(free.on && free.fov === 40);
      free.roll = 99;
    });
    assert.ok(!free.on && free.fov === 55 && free.roll === 12);
    assert.deepEqual(free.p.toArray(), [1, 2, 3]);
    assert.deepEqual(free.l.toArray(), [4, 5, 6]);
    assert.ok(posted[0].url === "/still/probe_0.5s.json" && posted[0].report.t === 0.5);
    assert.equal(posted[0].report.sceneT, 1);

    await assert.rejects(
      () =>
        runProbe(() => {
          free.roll = -77;
          throw new Error("boom");
        }),
      /boom/,
    );
    assert.ok(!free.on && free.fov === 55 && free.roll === 12);
    assert.deepEqual(free.p.toArray(), [1, 2, 3]);

    const f2 = { on: false, fov: 55, p: new THREE.Vector3(1, 2, 3), l: new THREE.Vector3(4, 5, 6) };
    let seenRoll;
    await runProbe(() => (seenRoll = f2.roll), [0, 1, 8, 0, 1, 0, 40, 0.35], f2);
    assert.ok(seenRoll === 0.35 && !Object.hasOwn(f2, "roll"));
  } finally {
    setTiming({}, 0);
  }

  const optics = { mm: 50, fstop: 2, focusM: 2, focusTarget: "near" },
    objects = [
      [near, "near"],
      [far, "far"],
    ];
  const probe = (opts) =>
    probeCheck(
      Object.assign(() => {}, { tools: { scene, camera, optics: opts, objects } }),
      {},
      async () => {},
    )("*", 1);
  const lines = await probe(optics);
  assert.match(lines[0], / focus 2\.00 m on near, f\/2, 50 mm /);
  assert.match(
    lines.find((l) => l.startsWith("  near")),
    / blur 0\.0 px/,
  );
  assert.match(
    lines.find((l) => l.startsWith("  far")),
    / blur 20\.5 px/,
  );
  assert.doesNotMatch((await probe({ ...optics, fstop: 0 })).join("\n"), /focus|blur/);
});

test("render CLI validates pre-Chrome flags and skips dot-dirs", { timeout: 30000 }, (t) => {
  const { dir, run } = mkProbeFilm(t, "render-probe-cli-", 5);
  for (const bad of ["probe:", "probe:dish|,2", "probe:dish,1,2", "probe:dish,99"]) {
    const out = run(RENDER, ["stills"], ["--check", bad]);
    assert.ok(out.status === 2 && !/built in/i.test(out.stdout + out.stderr), bad);
  }
  assert.match(
    run(RENDER, ["clip"], ["--chunks", "0", "--chunks", "1"]).stderr,
    /--chunks is given twice/,
  );
  assert.match(
    run(RENDER, ["stills"], ["--lab", "view=desk"]).stderr,
    /--lab reaches only an --entry/,
  );

  for (const d of ["renders/.chrome-cache/slot-0", "renders/.prev", "renders/chunks"]) {
    mkdirSync(join(dir, d), { recursive: true });
  }
  writeFileSync(join(dir, "renders/.chrome-cache/slot-0/cache.mp4"), "ignored");
  writeFileSync(join(dir, "renders/.prev/old.mp4"), "ignored");
  writeFileSync(join(dir, "renders/chunks/c00.mp4"), "listed");
  const fc = run(FRAMECHECK, ["renders/missing.mp4"]);
  assert.ok(fc.status === 2 && /renders\/chunks\/c00\.mp4/.test(fc.stderr));
  assert.doesNotMatch(fc.stderr, /\.chrome-cache|\.prev/);
});

test("--check probe live Chrome, --inspect, cache, and warnings", { timeout: 180000 }, (t) => {
  const chrome = findBrowser();
  if (!chrome) return t.skip("no Chrome binary available for live --check probe verification");
  const { dir, sharedChromeCache, run } = mkProbeFilm(t, "render-probe-gl-", 5, chrome);
  writeFileSync(
    join(dir, "src/scene.ts"),
    `import * as THREE from "three";
export const DURATION = 5, SHOTS_OUT = [{ t: 0, what: "probe-stage" }];
export function buildScene(canvas, W, H) {
  const r = new THREE.WebGLRenderer({ canvas, preserveDrawingBuffer: true }); r.setSize(W, H, false);
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(50, W / H, 0.1, 100);
  scene.background = new THREE.Color(0x202020); scene.add(camera);
  const box = (w, h, d, c, x, y, z, n) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshBasicMaterial({ color: c }));
    m.name = n; m.position.set(x, y, z); return m;
  };
  const dish = box(2, 1, 0.5, 0xdd4422, 0, 1, 0, "dish_mesh"), elon = new THREE.Group();
  elon.name = "elon_root"; elon.position.set(2, 0, 0);
  const head = new THREE.Bone(); head.name = "head"; head.position.set(0, 1.6, 0); head.rotation.x = Math.PI / 2; elon.add(head);
  const hp = new THREE.Group(); hp.visible = false; const ghost = box(1, 1, 1, 0x22dd44, -2, 1, 0, "ghost_box"); hp.add(ghost);
  const behindBox = box(1, 1, 1, 0x2244dd, 0, 1, 10, "behind_box"), marker = box(0.4, 0.4, 0.4, 0xeecc22, -1.5, 0.2, 1, "extra_marker");
  scene.add(dish, elon, hp, behindBox, marker);
  const free = { on: false, p: new THREE.Vector3(0, 1, 5), l: new THREE.Vector3(0, 1, 0), fov: 50 }, look = new THREE.Vector3(0, 1, 0);
  const draw = (t) => {
    dish.position.set(t * 0.5, 1, 0);
    if (free.on) { camera.fov = free.fov; camera.position.copy(free.p); camera.lookAt(free.l); }
    else { camera.fov = 50; camera.position.set(0, 1, 5); camera.lookAt(look); }
    camera.aspect = W / H; camera.updateProjectionMatrix(); r.render(scene, camera);
  };
  draw.tools = { scene, camera, free, look, bones: { elonHead: head }, objects: [[dish, "dish"], [elon, "elon"], [ghost, "ghost"], [behindBox, "behindBox"]] };
  return draw;
}`,
  );
  const readP = (s) => JSON.parse(readFileSync(join(dir, `renders/probe_${s}s.json`), "utf8"));
  const mapBy = (r) => Object.fromEntries(r.targets.map((x) => [x.name, x]));
  const okRun = (flags) => {
    const res = run(RENDER, ["stills"], flags, 180000);
    assert.equal(res.status, 0, res.stdout + res.stderr);
    return res;
  };

  okRun(["--fresh-cache", "--check", "probe:*,1"]);
  const fNames = readP(1).targets.map((x) => x.name);
  assert.ok(fNames.includes("extra_marker") && fNames.includes("head"));
  assert.ok(!existsSync(join(dir, "renders/.chrome-cache")) && !existsSync(sharedChromeCache));

  const allRun = okRun(["--check", "probe:2"]);
  assert.doesNotMatch(allRun.stderr, /ignores --inspect\/--views/);
  assert.match(allRun.stdout, /wrote renders\/probe_2s\.json/);
  const rAll = readP(2),
    byName = mapBy(rAll),
    dish = byName.dish;
  assert.ok(rAll.t === 2 && rAll.sceneT === 2 && rAll.camera.mode === "film");
  assert.ok(rAll.camera.fov === 50 && dish.visible && dish.screen.inView);
  assert.deepEqual(rAll.camera.p, [0, 1, 5]);
  assert.deepEqual(rAll.camera.l, [0, 1, 0]);
  assert.deepEqual(Object.keys(byName).sort(), ["behindBox", "dish", "elon", "ghost"]);
  assert.ok(!byName.ghost.visible && !byName.behindBox.screen.inView);
  assert.equal(byName.behindBox.screen.behind, true);
  assert.deepEqual(dish.worldPos, [1, 1, 0]);
  assert.deepEqual(dish.bounds.min, [0, 0.5, -0.25]);
  assert.deepEqual(dish.bounds.max, [2, 1.5, 0.25]);
  assert.deepEqual(dish.bounds.size, [2, 1, 0.5]);
  assert.ok(Math.abs(dish.cameraDist - Math.hypot(1, 0, 5)) < 0.01);

  const slot0Dir = join(sharedChromeCache, "slot-0");
  assert.ok(!existsSync(join(dir, "renders/.chrome-cache")) && existsSync(slot0Dir) && !existsSync(join(sharedChromeCache, "slot-0.lock")));
  writeFileSync(join(slot0Dir, "keep-cache.marker"), "persisted");

  const inspRun = okRun(["--inspect", "1,1,9,1,1,0,40", "--check", "probe:dish|elon.head,2"]);
  assert.doesNotMatch(inspRun.stderr, /ignores --inspect\/--views/);
  const rInsp = readP(2),
    insp = mapBy(rInsp);
  assert.ok(rInsp.camera.mode === "inspect" && rInsp.camera.fov === 40);
  assert.deepEqual(rInsp.camera.p, [1, 1, 9]);
  assert.deepEqual(rInsp.camera.l, [1, 1, 0]);
  assert.deepEqual(Object.keys(insp).sort(), ["dish", "head"]);
  assert.ok(Math.abs(insp.dish.cameraDist - 9) < 0.01);
  assert.ok(Math.abs((insp.dish.screen.x0 + insp.dish.screen.x1) / 2 - 0.5) < 0.02);
  assert.equal(insp.head.bounds, null);
  assert.deepEqual(insp.head.worldPos, [2, 1.6, 0]);
  assert.deepEqual(insp.head.axes.y, [0, 0, 1]);
  assert.deepEqual(insp.head.axes.z, [0, -1, 0]);

  const chRun = okRun(["--inspect", "0,1,5,0,1,10,50", "--check", "probe:dish,2;seen:dish,2,2.1"]);
  assert.match(chRun.stderr, /--check seen measures.*ignores --inspect/);
  assert.equal(readP(2).targets[0].screen.behind, true);
  assert.doesNotMatch(chRun.stdout, /OUT OF FRAME|0\.0% of the frame/);

  const vWarn = okRun(["--views", "front:0,1,8,0,1,0,50", "--check", "text:0,1;probe:dish,1"]);
  assert.match(vWarn.stderr, /--check text measures.*ignores --inspect/);
  assert.match(vWarn.stderr, /--check probe uses the film's own camera under --views/);
  assert.equal(readFileSync(join(slot0Dir, "keep-cache.marker"), "utf8"), "persisted");
});
