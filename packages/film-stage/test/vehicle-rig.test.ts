import { describe, expect, test } from "bun:test";
import * as THREE from "three";

import {
  buildVehicleRig,
  createTireContactShadows,
  createVehicleMotion,
  driveWaypoints,
  findWheelSpecs,
  type VehiclePose,
  type VehicleRig,
} from "../src/vehicle-rig.ts";

function makeWheelPoints(cx: number, cy: number, cz: number, r: number, w: number): THREE.Vector3[] {
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    for (const dx of [-w * 0.5, w * 0.5]) {
      pts.push(new THREE.Vector3(cx + dx, cy + Math.sin(a) * r, cz + Math.cos(a) * r));
    }
  }
  return pts;
}

function makeSyntheticCarRoot(): THREE.Group {
  const root = new THREE.Group();
  root.name = "SyntheticCar";

  const atlasData = new Uint8Array(8 * 8 * 4);
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      const i = (y * 8 + x) * 4;
      const inWindow = x >= 2 && x <= 5 && y >= 2 && y <= 5;
      atlasData[i] = inWindow ? 12 : 200;
      atlasData[i + 1] = inWindow ? 14 : 60;
      atlasData[i + 2] = inWindow ? 18 : 50;
      atlasData[i + 3] = 255;
    }
  }
  const atlas = new THREE.DataTexture(atlasData, 8, 8);
  atlas.needsUpdate = true;

  const bodyMat = new THREE.MeshStandardMaterial({ name: "Paint", map: atlas });
  const tireMat = new THREE.MeshStandardMaterial({ name: "TireMat", color: 0x222222 });
  const tailMat = new THREE.MeshStandardMaterial({ name: "TailLamp", color: 0xaa1111 });

  const bodyMesh = new THREE.Mesh(new THREE.BoxGeometry(1.8, 1.0, 4.4), bodyMat);
  bodyMesh.name = "BodyShell";
  bodyMesh.position.set(0, 0.85, 0);
  root.add(bodyMesh);

  const tailMesh = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.2, 0.1), tailMat);
  tailMesh.name = "TailLightMesh";
  tailMesh.position.set(0, 0.75, -2.2);
  root.add(tailMesh);

  const plinth = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.1, 4.8), bodyMat);
  plinth.name = "DisplayPlinth";
  plinth.position.set(0, -0.05, 0);
  root.add(plinth);

  const wheelPositions: [string, number, number, number][] = [
    ["WheelFL", 0.85, 0.35, 1.4],
    ["WheelFR", -0.85, 0.35, 1.4],
    ["WheelRL", 0.85, 0.35, -1.4],
    ["WheelRR", -0.85, 0.35, -1.4],
  ];
  for (const [name, x, y, z] of wheelPositions) {
    const geo = new THREE.CylinderGeometry(0.35, 0.35, 0.24, 16);
    geo.rotateZ(Math.PI / 2);
    const wMesh = new THREE.Mesh(geo, tireMat);
    wMesh.name = name;
    wMesh.position.set(x, y, z);
    if (name === "WheelFL") wMesh.rotation.y = 0.35;
    root.add(wMesh);
  }
  return root;
}

function makeSimpleRig(): VehicleRig {
  return buildVehicleRig(makeSyntheticCarRoot(), {
    name: "TestCar",
    length: 4.5,
    tires: /^TireMat /,
    tail: /^TailLamp /,
    drop: /Plinth/,
    straighten: [[/^WheelFL$/, /^WheelRL$/]],
  });
}

describe("findWheelSpecs", () => {
  test("clusters 4 wheel point clouds by X side and Z gap and ignores small noise", () => {
    const pts = [
      ...makeWheelPoints(0.85, 0.35, 1.4, 0.35, 0.24),
      ...makeWheelPoints(-0.85, 0.35, 1.4, 0.35, 0.24),
      ...makeWheelPoints(0.85, 0.35, -1.4, 0.35, 0.24),
      ...makeWheelPoints(-0.85, 0.35, -1.4, 0.35, 0.24),
      new THREE.Vector3(0.5, 0.05, 0.0),
      new THREE.Vector3(0.5, 0.1, 0.02),
    ];

    const specs = findWheelSpecs(pts);
    expect(specs.length).toBe(4);
    for (const s of specs) {
      expect(s.r).toBeCloseTo(0.35, 2);
      expect(s.w).toBeCloseTo(0.24, 2);
      expect(Math.abs(s.x)).toBeCloseTo(0.85, 2);
      expect(Math.abs(s.z)).toBeCloseTo(1.4, 2);
    }
  });
});

describe("buildVehicleRig", () => {
  test("normalizes length, drops plinth, straightens steered wheels, extracts 4 hubs, and cuts dark glass", () => {
    const rig = buildVehicleRig(makeSyntheticCarRoot(), {
      name: "RiggedSedan",
      length: 4.8,
      tires: /^TireMat /,
      tail: /^TailLamp /,
      drop: /Plinth/,
      straighten: [[/^WheelFL$/, /^WheelRL$/]],
      clearcoat: true,
      glass: { on: /^Paint /, boxes: [[0.25, 0.25, 0.75, 0.75]], darkThreshold: 40 },
    });

    expect(rig.wheels.length).toBe(4);
    expect(rig.length).toBe(4.8);
    expect(rig.brakeLights.length).toBe(1);
    expect(rig.brakeLights[0]!.emissiveIntensity).toBe(0);
    expect(rig.brakeLights[0]!).toBeInstanceOf(THREE.MeshPhysicalMaterial);
    expect((rig.brakeLights[0] as THREE.MeshPhysicalMaterial).clearcoat).toBe(1);

    rig.group.updateMatrixWorld(true);
    const bounds = new THREE.Box3().setFromObject(rig.group, true);
    expect(bounds.min.y).toBeCloseTo(0, 2);
    expect(bounds.max.z - bounds.min.z).toBeCloseTo(4.8, 2);

    let hasGlassMat = false;
    let hasClearcoat = false;
    rig.body.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      if (o.material instanceof THREE.MeshPhysicalMaterial && o.material.transparent) {
        hasGlassMat = true;
        expect(o.castShadow).toBe(false);
      }
      if (o.material instanceof THREE.MeshPhysicalMaterial && o.material.clearcoat === 1) {
        hasClearcoat = true;
      }
    });
    expect(hasGlassMat).toBe(true);
    expect(hasClearcoat).toBe(true);

    const rigWithTail = makeSimpleRig();
    expect(rigWithTail.brakeLights.length).toBe(1);
    expect(rigWithTail.brakeLights[0]!.emissiveIntensity).toBe(0);
  });
});

describe("driveWaypoints", () => {
  test("rejects unsorted waypoints and missing z anchor", () => {
    expect(() =>
      driveWaypoints(0, 2, [
        { t: 1, v: 5, z: 0 },
        { t: 1, v: 5 },
      ]),
    ).toThrow();
    expect(() =>
      driveWaypoints(0, 2, [
        { t: 0, v: 5 },
        { t: 2, v: 5 },
      ]),
    ).toThrow();
  });

  test("computes endpoint positions and velocities for both forwardSign directions", () => {
    const neg = driveWaypoints(0, 2, [
      { t: 0, v: 10, z: 20 },
      { t: 2, v: 20 },
    ]);
    expect(neg.z(0)).toBeCloseTo(20, 4);
    expect(neg.z(2)).toBeCloseTo(-10, 4);
    expect(neg.z.vel(0)).toBeCloseTo(-10, 4);
    expect(neg.z.vel(2)).toBeCloseTo(-20, 4);

    const pos = driveWaypoints(
      0,
      2,
      [
        { t: 0, v: 10, z: 0 },
        { t: 2, v: 20 },
      ],
      { forwardSign: 1 },
    );
    expect(pos.z(0)).toBeCloseTo(0, 4);
    expect(pos.z(2)).toBeCloseTo(30, 4);
    expect(pos.z.vel(0)).toBeCloseTo(10, 4);
    expect(pos.z.vel(2)).toBeCloseTo(20, 4);
  });
});

describe("createVehicleMotion", () => {
  test("is seek-invariant, dips nose on braking, activates brake lights, and hides outside trip", () => {
    const rig = makeSimpleRig();
    const trip = driveWaypoints(1, 4, [
      { t: 1, v: 20, z: 40 },
      { t: 2.5, v: 20 },
      { t: 3.5, v: 0 },
      { t: 4, v: 0 },
    ]);
    const motion = createVehicleMotion(rig, [trip]);

    const pre = motion.poseAt(0.5);
    expect(pre.visible).toBe(false);
    motion.at(0.5);
    expect(rig.group.visible).toBe(false);

    const cruise = motion.poseAt(1.5);
    const braking = motion.poseAt(3.0);
    expect(cruise.visible).toBe(true);
    expect(cruise.speed).toBeCloseTo(20, 1);
    expect(braking.pitch).toBeGreaterThan(0.02);

    motion.at(1.5);
    expect(rig.brakeLights[0]!.emissiveIntensity).toBeCloseTo(0.15, 2);
    const spinAtCruise = rig.wheels[0]!.spin.rotation.x;

    motion.at(3.0);
    expect(rig.brakeLights[0]!.emissiveIntensity).toBeCloseTo(2.2, 2);
    expect(rig.wheels[0]!.spin.rotation.x).toBeGreaterThan(spinAtCruise);

    const out: VehiclePose = {
      visible: false,
      x: 0,
      y: 0,
      z: 0,
      yaw: 0,
      speed: 0,
      heave: 0,
      pitch: 0,
      roll: 0,
    };
    const p1 = motion.poseAt(2.8);
    motion.at(3.9);
    motion.at(1.1);
    const p2 = motion.poseAt(2.8, out);
    expect(p2).toEqual(p1);
  });

  test("reacts to roadHeight hump and flat-tire corner drop", () => {
    const rig = makeSimpleRig();
    const hump = (_x: number, z: number) => (Math.abs(z) < 0.8 ? 0.15 * (1 - Math.abs(z) / 0.8) : 0);
    const trip = {
      ...driveWaypoints(0, 3, [
        { t: 0, v: 6, z: 8 },
        { t: 3, v: 6 },
      ]),
      flat: { at: 2.0, side: "left" as const },
    };
    const motion = createVehicleMotion(rig, [trip], { roadHeight: hump });

    const flatRoad = motion.poseAt(0.2);
    const overHump = motion.poseAt(1.33);
    expect(overHump.heave).toBeGreaterThan(flatRoad.heave + 0.02);

    const postFlat = motion.poseAt(2.3);
    expect(postFlat.roll).toBeLessThan(-0.01);
  });
});

describe("createTireContactShadows", () => {
  test("scales and fades shadows as wheel hub lifts above groundY", () => {
    const rig = makeSimpleRig();
    const shadows = createTireContactShadows(rig.wheels, { maxHeight: 0.8, maxOpacity: 0.8 });
    expect(shadows.group.children.length).toBe(4);

    shadows.update();
    const decal0 = shadows.group.children[0] as THREE.Mesh;
    const mat0 = decal0.material as THREE.MeshBasicMaterial;
    expect(mat0.opacity).toBeCloseTo(0.8, 1);
    expect(decal0.scale.x).toBeGreaterThan(0.4);

    const baseScale = decal0.scale.x;
    rig.wheels[0]!.hub.position.y += 0.4;
    shadows.update();
    expect(decal0.scale.x).toBeGreaterThan(baseScale);
    expect(mat0.opacity).toBeLessThan(0.5);

    rig.wheels[0]!.hub.position.y += 0.6;
    shadows.update();
    expect(mat0.opacity).toBeCloseTo(0, 4);

    shadows.dispose();
  });
});
