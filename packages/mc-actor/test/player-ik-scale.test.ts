import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

import { makeFeet } from "../src/feet";
import { retargeter } from "../src/mocap";
import { GESTURES, makePlayer, PX } from "../src/player";

function makeStubCanvas(w = 64, h = 64) {
  const canvas = {
    width: w,
    height: h,
    getContext: () => ctx,
  };
  const ctx = {
    canvas,
    fillStyle: "#000000",
    globalAlpha: 1,
    globalCompositeOperation: "source-over",
    save() {},
    restore() {},
    clearRect() {},
    fillRect() {},
    drawImage() {},
    getImageData: (_x: number, _y: number, rw: number, rh: number) => ({
      data: new Uint8ClampedArray(rw * rh * 4).fill(180),
    }),
  };
  return canvas;
}

async function loadPlayerTemplate(): Promise<THREE.Object3D> {
  const vaultRoot = process.env.MC_VAULT_ROOT;
  const glbPath = vaultRoot ? join(vaultRoot, "mcprep/player.glb") : null;
  if (glbPath && existsSync(glbPath)) {
    const buf = readFileSync(glbPath);
    const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    const gltf = await new Promise<{ scene: THREE.Object3D }>((res, rej) =>
      new GLTFLoader().parse(ab, "", res, rej),
    );
    return gltf.scene;
  }

  const template = new THREE.Group();
  const byName: Record<string, THREE.Bone> = {};
  for (const [name, parent, x, y, z] of [
    ["center", "", 0, 12, 0],
    ["Body", "center", 0, 0, 0],
    ["Chest", "Body", 0, 6, 0],
    ["Head", "Chest", 0, 6, 0],
    ["ArmLeftUpper", "Chest", 6, 4, 0],
    ["ArmLeftLower", "ArmLeftUpper", 0, -6, 0],
    ["ArmRightUpper", "Chest", -6, 4, 0],
    ["ArmRightLower", "ArmRightUpper", 0, -6, 0],
    ["LegLeftUpper", "center", 2, 0, 0],
    ["LegLeftLower", "LegLeftUpper", 0, -6, 0],
    ["LegRightUpper", "center", -2, 0, 0],
    ["LegRightLower", "LegRightUpper", 0, -6, 0],
  ] as const) {
    const b = new THREE.Bone();
    b.name = name;
    b.position.set(x * PX, y * PX, z * PX);
    (parent ? byName[parent]! : template).add(b);
    byName[name] = b;
  }
  template.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(Object.values(byName));
  for (const [boneIdx, cx, cy, w, h, d] of [
    [1, 0, 15, 8, 6, 4],
    [2, 0, 21, 8, 6, 4],
    [3, 0, 28, 8, 8, 8],
    [4, 6, 21, 4, 6, 4],
    [5, 6, 15, 4, 6, 4],
    [6, -6, 21, 4, 6, 4],
    [7, -6, 15, 4, 6, 4],
    [8, 2, 9, 4, 6, 4],
    [9, 2, 3, 4, 6, 4],
    [10, -2, 9, 4, 6, 4],
    [11, -2, 3, 4, 6, 4],
  ] as const) {
    const geo = new THREE.BoxGeometry(w * PX, h * PX, d * PX);
    geo.translate(cx * PX, cy * PX, 0);
    const count = geo.attributes.position.count;
    const si = new Uint16Array(count * 4),
      sw = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
      si[i * 4] = boneIdx;
      sw[i * 4] = 1;
    }
    geo.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(si, 4));
    geo.setAttribute("skinWeight", new THREE.Float32BufferAttribute(sw, 4));
    const mesh = new THREE.SkinnedMesh(geo, new THREE.MeshStandardMaterial());
    mesh.name = `Part_${boneIdx}`;
    mesh.bind(skeleton);
    template.add(mesh);
  }
  return template;
}

const prevDoc = (globalThis as { document?: unknown }).document;
afterEach(() => {
  (globalThis as { document?: unknown }).document = prevDoc;
});

async function createRig() {
  (globalThis as { document?: unknown }).document = {
    createElement: () => makeStubCanvas(64, 64),
  };
  const player = await makePlayer(await loadPlayerTemplate(), makeStubCanvas(64, 64), {
    face: "skin",
  });
  player.setPose({});
  player.g.updateMatrixWorld(true);

  const armEndLocal = (sd: "L" | "R") => {
    const e0 = player.bones[`la${sd}`].getWorldPosition(new THREE.Vector3());
    return player.bones[`la${sd}`].worldToLocal(new THREE.Vector3(e0.x, 12 * PX - 0.02, e0.z));
  };
  const s0 = player.bones.uaR.getWorldPosition(new THREE.Vector3());
  const e0 = player.bones.laR.getWorldPosition(new THREE.Vector3());
  const baseArmReachR = s0.distanceTo(e0) + Math.max(0.05, e0.y - (12 * PX - 0.02));
  const h0 = player.bones.head.getWorldPosition(new THREE.Vector3());
  return {
    player,
    handEndL: armEndLocal("L"),
    handEndR: armEndLocal("R"),
    baseArmReachR,
    baseLegReach: player.legReach,
    headFrame: {
      centerLocal: player.bones.head.worldToLocal(h0.clone().add(new THREE.Vector3(0, 4 * PX, 0))),
      forwardLocal: player.bones.head.worldToLocal(h0.clone().add(new THREE.Vector3(0, 4 * PX, 1))),
    },
  };
}

describe("mc-actor scale-aware IK and feet", () => {
  test("armTo hits targets and clamps reach under non-uniform, leaning, and scaled-parent transforms", async () => {
    const { player, handEndR, handEndL, baseArmReachR } = await createRig();
    const v3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
    const expectArmHit = (
      sd: "L" | "R",
      end: THREE.Vector3,
      target: THREE.Vector3,
      base = {},
      pole?: [number, number, number],
    ) => {
      player.setPose({ ...base, ...player.armTo(sd, target, pole) });
      player.g.updateMatrixWorld(true);
      expect(player.bones[`la${sd}`].localToWorld(end.clone()).distanceTo(target)).toBeLessThan(
        0.01,
      );
    };
    player.g.position.set(1.2, 0.1, -0.8);
    player.g.rotation.y = 0.45;
    player.g.scale.set(1.3, 1.55, 1.3);
    const basePose = { chest: [16, -12, 0] };
    player.setPose(basePose);
    player.g.updateMatrixWorld(true);

    const rotY = v3(0, 1, 0);
    expectArmHit(
      "L",
      handEndL,
      player.bones.uaL
        .getWorldPosition(v3(0, 0, 0))
        .add(v3(-0.08 * 1.3, -0.15 * 1.55, 0.36 * 1.3).applyAxisAngle(rotY, 0.45)),
      basePose,
      [0.6, -1, 0.25],
    );

    player.setPose({});
    player.g.updateMatrixWorld(true);
    const sh = player.bones.uaR.getWorldPosition(v3(0, 0, 0));
    const clampR = (target: THREE.Vector3) => {
      player.setPose(player.armTo("R", target));
      player.g.updateMatrixWorld(true);
      return player.bones.laR.localToWorld(handEndR.clone());
    };
    expect(
      Math.abs(clampR(sh.clone().add(v3(0, 0, 5))).distanceTo(sh) - 1.3 * baseArmReachR),
    ).toBeLessThan(0.01);
    const diagDir = v3(0, 1, 1).normalize();
    expect(
      clampR(sh.clone().addScaledVector(diagDir, 5)).sub(sh).normalize().dot(diagDir),
    ).toBeGreaterThan(0.998);

    const pRig = await createRig();
    const parent = new THREE.Group();
    parent.position.set(-2, 0.5, 3);
    parent.rotation.y = -0.8;
    parent.scale.set(1.25, 1.45, 1.25);
    parent.add(pRig.player.g);
    parent.updateMatrixWorld(true);
    const pTarget = pRig.player.bones.uaR
      .getWorldPosition(new THREE.Vector3())
      .add(new THREE.Vector3(-0.35, -0.25, 0.3));
    pRig.player.setPose(pRig.player.armTo("R", pTarget));
    parent.updateMatrixWorld(true);
    expect(
      pRig.player.bones.laR.localToWorld(pRig.handEndR.clone()).distanceTo(pTarget),
    ).toBeLessThan(0.01);
  });

  test("legTo places sole and clamps reach across non-uniform, lying, and scaled transforms", async () => {
    for (const c of [
      { scale: [1.3, 1.55, 1.3] as const },
      { scale: [1.4, 1.4, 1.4] as const, rotX: -Math.PI / 2 },
    ]) {
      const { player } = await createRig();
      player.g.position.set(-0.5, 0, 1.1);
      player.g.scale.set(...c.scale);
      if (c.rotX) player.g.rotation.x = c.rotX;
      player.setPose({ ulR: [-25, 0, 0], llR: [50, 0, 0] });
      player.g.updateMatrixWorld(true);
      const local = new THREE.Vector3(0.05 * c.scale[0], -0.52 * c.scale[1], 0.25 * c.scale[2]);
      if (c.rotX) local.applyAxisAngle(new THREE.Vector3(1, 0, 0), c.rotX);
      const target = player.bones.ulR.getWorldPosition(new THREE.Vector3()).add(local);
      player.setPose(player.legTo("R", target));
      player.g.updateMatrixWorld(true);
      expect(player.soleAt("R").distanceTo(target)).toBeLessThan(0.01);
    }

    const { player, baseLegReach } = await createRig();
    player.g.scale.setScalar(1.6);
    player.g.updateMatrixWorld(true);
    const hip = player.bones.ulL.getWorldPosition(new THREE.Vector3());
    const dir = new THREE.Vector3(0, -0.8, 0.6).normalize();
    player.setPose(player.legTo("L", hip.clone().addScaledVector(dir, 5)));
    player.g.updateMatrixWorld(true);
    const vec = player.soleAt("L").sub(hip);
    expect(Math.abs(vec.length() - 1.6 * baseLegReach)).toBeLessThan(0.01);
    expect(vec.normalize().dot(dir)).toBeGreaterThan(0.998);
  });

  test("headTo aims from scaled/oriented/pose-lying head center", async () => {
    const checkGaze = (
      player: Awaited<ReturnType<typeof createRig>>["player"],
      headFrame: Awaited<ReturnType<typeof createRig>>["headFrame"],
      basePose: Record<string, unknown>,
      target: THREE.Vector3,
    ) => {
      const headCenter = player.bones.head.localToWorld(headFrame.centerLocal.clone());
      player.setPose({ ...basePose, head: player.headTo(target) });
      player.g.updateMatrixWorld(true);
      const cWorld = player.bones.head.localToWorld(headFrame.centerLocal.clone());
      const fWorld = player.bones.head.localToWorld(headFrame.forwardLocal.clone());
      expect(
        fWorld.sub(cWorld).normalize().dot(target.clone().sub(headCenter).normalize()),
      ).toBeGreaterThan(0.998);
    };

    const lying = await createRig();
    lying.player.g.rotation.x = -Math.PI / 2;
    lying.player.g.scale.setScalar(1.3);
    lying.player.g.updateMatrixWorld(true);
    const hcLying = lying.player.bones.head.localToWorld(lying.headFrame.centerLocal.clone());
    checkGaze(
      lying.player,
      lying.headFrame,
      {},
      hcLying.clone().add(new THREE.Vector3(0.4, 1.0, -0.35)),
    );

    const poseLying = await createRig();
    poseLying.player.setPose({ root: GESTURES.lie().root });
    poseLying.player.g.updateMatrixWorld(true);
    const hcPose = poseLying.player.bones.head.localToWorld(
      poseLying.headFrame.centerLocal.clone(),
    );
    const [down, yaw] = poseLying.player.headTo(hcPose.clone().add(new THREE.Vector3(0, 0.7, 0)));
    expect(Math.abs(down)).toBeLessThan(0.5);
    expect(Math.abs(yaw)).toBeLessThan(0.5);

    const lean = await createRig();
    lean.player.g.scale.set(1.3, 1.55, 1.3);
    const leanBase = { chest: [12, -15, 0] };
    lean.player.setPose(leanBase);
    lean.player.g.updateMatrixWorld(true);
    const hcLean = lean.player.bones.head.localToWorld(lean.headFrame.centerLocal.clone());
    checkGaze(
      lean.player,
      lean.headFrame,
      leanBase,
      hcLean.clone().add(new THREE.Vector3(0.4, -0.3, 1.2)),
    );
  });

  test("legReach and makeFeet scale thresholds with world/parent/rig scale and track legsSig", async () => {
    const { player, baseLegReach } = await createRig();
    player.g.scale.set(1.3, 1.55, 1.3);
    expect(player.legReach).toBeCloseTo(baseLegReach * 1.55, 5);

    const parent = new THREE.Group();
    parent.position.set(1.5, 0, -2.5);
    parent.rotation.y = 0.7;
    parent.scale.setScalar(1.4);
    player.g.scale.setScalar(1.0);
    parent.add(player.g);
    expect(player.legReach).toBeCloseTo(baseLegReach * 1.4, 5);

    const body = () => ({ at: [0.6, 0, -0.4], yaw: 35, pose: {}, gait: null });
    const f = makeFeet(player, () => 0.6, body, {})([{ t: 0, at: [0.6, 0, -0.4], yaw: 35 }], 0.3);
    expect(f.mode("L")).toBe("l1");
    player.g.position.set(0.6, 0, -0.4);
    player.g.rotation.set(0, 35 * THREE.MathUtils.DEG2RAD, 0);
    parent.updateMatrixWorld(true);
    expect(f.L!.distanceTo(player.soleAt("L"))).toBeLessThan(1e-4);

    const sigBase = player.legsSig();
    player.setPose({ ulL: [-30, 0, 0], llL: [60, 0, 0] });
    expect(player.legsSig()).toBe(sigBase);
    parent.scale.setScalar(1.5);
    expect(player.legsSig()).not.toBe(sigBase);

    for (const [scale, wantMode] of [
      [0.6, "f0"],
      [1.6, "l1"],
    ] as const) {
      const r = await createRig();
      r.player.g.scale.setScalar(scale);
      const aDeg = (Math.acos(1 - 0.06 / r.player.legReach) * 180) / Math.PI;
      const liftFeet = makeFeet(
        r.player,
        () => 0.5,
        () => ({
          at: [0, 0, 0],
          yaw: 0,
          pose: { ulL: [-aDeg, 0, 0], llL: [2 * aDeg, 0, 0] },
          gait: null,
        }),
        {},
      );
      expect(liftFeet([{ t: 0, at: [0, 0, 0], yaw: 0 }], 0.2).mode("L")).toBe(wantMode);
    }

    const kid = await createRig();
    kid.player.g.scale.setScalar(0.6);
    const kidFeet = makeFeet(
      kid.player,
      () => 1.2,
      (_m: unknown, t: number) => ({
        at: [0, 0, t > 0.2 ? Math.min(0.12, (t - 0.2) * 0.5) : 0],
        yaw: 0,
        pose: { root: { y: -0.05 } },
        gait: null,
      }),
      {},
    );
    let stepped = false;
    for (let t = 0.25; t <= 1.1; t += 0.05)
      if (
        kidFeet([{ t: 0, at: [0, 0, 0], yaw: 0 }], t)
          .mode("L")
          .startsWith("s")
      )
        stepped = true;
    expect(stepped).toBe(true);
  });

  test("retargeter scales world hip travel linearly on scaled actors without mutating rig transforms", async () => {
    const makeUprightMocapSource = () => {
      const shift = new THREE.Vector3(),
        idQ = new THREE.Quaternion();
      const base: Record<string, [number, number, number]> = Object.fromEntries(
        [
          ["hips", 0, 0.9, 0],
          ["waist", 0, 1.15, 0],
          ["neck", 0, 1.5, 0],
          ["shoulderL", 0.22, 1.42, 0],
          ["elbowL", 0.22, 1.12, 0],
          ["wristL", 0.22, 0.84, 0],
          ["shoulderR", -0.22, 1.42, 0],
          ["elbowR", -0.22, 1.12, 0],
          ["wristR", -0.22, 0.84, 0],
          ["hipL", 0.1, 0.9, 0],
          ["kneeL", 0.1, 0.48, 0],
          ["ankleL", 0.1, 0.06, 0],
          ["toeL", 0.1, 0.02, 0.14],
          ["hipR", -0.1, 0.9, 0],
          ["kneeR", -0.1, 0.48, 0],
          ["ankleR", -0.1, 0.06, 0],
          ["toeR", -0.1, 0.02, 0.14],
        ].map(([k, x, y, z]) => [k, [x, y, z]]),
      );
      return {
        setShift: (x: number, y: number, z: number) => shift.set(x, y, z),
        update() {},
        atNow: (role: string, out = new THREE.Vector3()) =>
          out.set(base[role]![0] + shift.x, base[role]![1] + shift.y, base[role]![2] + shift.z),
        quatNow: (_role: string, out = new THREE.Quaternion()) => out.copy(idQ),
        headNow: () => idQ.clone(),
      };
    };

    const unit = await createRig();
    const scaled = await createRig();
    const parent = new THREE.Group();
    parent.position.set(3, 0.5, -2);
    parent.scale.setScalar(1.2);
    parent.add(scaled.player.g);
    scaled.player.g.position.set(0.4, 0.2, -0.6);
    scaled.player.g.rotation.set(0.1, 0.8, -0.2);
    scaled.player.g.scale.setScalar(1.4);
    scaled.player.rig.scale.setScalar(1.15);
    const gPosBefore = scaled.player.g.position.toArray();
    const rigScaleBefore = scaled.player.rig.scale.toArray();

    const srcUnit = makeUprightMocapSource();
    const srcScaled = makeUprightMocapSource();
    const rtUnit = retargeter(srcUnit, unit.player, { floor: true, own: true });
    const rtScaled = retargeter(srcScaled, scaled.player, { floor: true, own: true });
    expect(rtScaled.k).toBeCloseTo(scaled.baseLegReach / 0.84, 5);

    srcUnit.setShift(0.1, -0.15, 0.35);
    srcScaled.setShift(0.1, -0.15, 0.35);
    const poseUnit = rtUnit.pose(0);
    const poseScaled = rtScaled.pose(0);
    expect(poseScaled.root.z).toBeCloseTo(poseUnit.root.z, 5);
    for (const joint of ["chest", "head", "uaL", "laL", "ulR", "llR"]) {
      for (let i = 0; i < 3; i++) expect(poseScaled[joint][i]).toBeCloseTo(poseUnit[joint][i], 3);
    }
    expect(scaled.player.g.parent).toBe(parent);
    expect(scaled.player.g.position.toArray()).toEqual(gPosBefore);
    expect(scaled.player.rig.scale.toArray()).toEqual(rigScaleBefore);

    const tall = await createRig();
    tall.player.g.scale.setScalar(1.6);
    tall.player.g.updateMatrixWorld(true);
    const tallSrc = makeUprightMocapSource();
    const tallRt = retargeter(tallSrc, tall.player, { floor: true, own: true });
    tallSrc.setShift(0, 0, 0.5);
    tall.player.setPose(tallRt.pose(0));
    tall.player.g.updateMatrixWorld(true);
    expect(tall.player.bones.root.getWorldPosition(new THREE.Vector3()).z).toBeCloseTo(
      1.6 * (tall.baseLegReach / 0.84) * 0.5,
      3,
    );
    expect(Math.abs(Math.min(tall.player.soleAt("L").y, tall.player.soleAt("R").y))).toBeLessThan(
      0.02,
    );
  });

  test("IK handles zero/mirrored scale, coincident targets, dirty matrices, and elbow/knee pole directions", async () => {
    const allFinite = (vals: number[]) => vals.every((n) => Number.isFinite(n));

    const { player } = await createRig();
    const zeroTarget = new THREE.Vector3(0.3, 1.0, 0.5);
    player.g.scale.set(1, 0, 1);
    expect(
      allFinite([
        ...player.armTo("R", zeroTarget).uaR,
        ...player.legTo("R", zeroTarget).ulR,
        ...player.headTo(zeroTarget),
      ]),
    ).toBe(true);
    const sh0 = player.bones.uaR.getWorldPosition(new THREE.Vector3());
    expect(allFinite([...player.armTo("R", sh0, [-1, -1, 0]).uaR, ...player.headTo(sh0)])).toBe(
      true,
    );

    const mirrored = await createRig();
    mirrored.player.g.scale.set(-1, 1, 1);
    mirrored.player.g.updateMatrixWorld(true);
    const mArmTarget = mirrored.player.bones.uaR
      .getWorldPosition(new THREE.Vector3())
      .add(new THREE.Vector3(-0.1, -0.25, 0.3));
    mirrored.player.setPose(mirrored.player.armTo("R", mArmTarget));
    mirrored.player.g.updateMatrixWorld(true);
    expect(
      mirrored.player.bones.laR.localToWorld(mirrored.handEndR.clone()).distanceTo(mArmTarget),
    ).toBeLessThan(0.01);

    const dirty = await createRig();
    dirty.player.g.position.set(1.5, 0, -2.0);
    dirty.player.g.scale.setScalar(1.4);
    const prevSh = dirty.player.bones.uaR.getWorldPosition(new THREE.Vector3()).clone();
    dirty.player.g.position.x += 1.0;
    const dTarget = prevSh.clone().add(new THREE.Vector3(1.0, -0.3, 0.45));
    dirty.player.setPose(dirty.player.armTo("R", dTarget));
    dirty.player.g.updateMatrixWorld(true);
    expect(
      dirty.player.bones.laR.localToWorld(dirty.handEndR.clone()).distanceTo(dTarget),
    ).toBeLessThan(0.01);

    const pole = await createRig();
    pole.player.g.scale.setScalar(1.5);
    pole.player.g.updateMatrixWorld(true);
    const pSh = pole.player.bones.uaL.getWorldPosition(new THREE.Vector3());
    pole.player.setPose(
      pole.player.armTo("L", pSh.clone().add(new THREE.Vector3(0, 0, 0.55)), [1, 0, 0]),
    );
    pole.player.g.updateMatrixWorld(true);
    expect(pole.player.bones.laL.getWorldPosition(new THREE.Vector3()).x).toBeGreaterThan(
      pSh.x + 0.1,
    );
  });
});
