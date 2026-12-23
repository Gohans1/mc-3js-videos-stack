import { describe, expect, test } from "bun:test";
import * as THREE from "three";

import { createCasings, createTracers } from "../src/particles";

const at = (mesh: THREE.InstancedMesh, i = 0) => {
  const m = new THREE.Matrix4();
  mesh.getMatrixAt(i, m);
  return {
    place: new THREE.Vector3().setFromMatrixPosition(m),
    along: new THREE.Vector3().setFromMatrixColumn(m, 0),
  };
};
const picture = (mesh: THREE.InstancedMesh) => mesh.instanceMatrix.array.slice(0, mesh.count * 16);

describe("tracers", () => {
  const shot = {
    at: 2,
    from: new THREE.Vector3(0, 1, 0),
    to: new THREE.Vector3(0, 1, -50),
    skip: new THREE.Vector3(0, 11, -80),
    speed: 100,
    length: 4,
  };

  test("a shot is a streak behind its bullet, then its skip leg, then nothing", () => {
    const tracers = createTracers([shot]);
    tracers.set(1.9);
    expect(tracers.mesh.count).toBe(0);
    tracers.set(2.2);
    expect(tracers.mesh.count).toBe(1);
    expect(at(tracers.mesh).place.z).toBeCloseTo(-18);
    expect(at(tracers.mesh).along.z).toBeCloseTo(-4);
    expect(tracers.flight(shot)).toBeCloseTo(0.5);
    tracers.set(2.6);
    expect(tracers.mesh.count).toBe(1);
    expect(at(tracers.mesh).place.y).toBeGreaterThan(1);
    tracers.set(4);
    expect(tracers.mesh.count).toBe(0);
    tracers.dispose();
  });

  test("scrubbing back gives the picture a fresh draw gives", () => {
    const scrubbed = createTracers([shot, { ...shot, at: 2.1 }]);
    const fresh = createTracers([shot, { ...shot, at: 2.1 }]);
    scrubbed.set(2.7);
    scrubbed.set(2.2);
    fresh.set(2.2);
    expect(picture(scrubbed.mesh)).toEqual(picture(fresh.mesh));
  });
});

test("a gun that moves after the shot takes neither its bullet nor its case along", () => {
  const gun = new THREE.Vector3(0, 1.4, 0);
  const aim = new THREE.Vector3(1, 0, 0);
  const target = new THREE.Vector3(20, 1, 0);
  const shot = { at: 0, from: gun, to: target, skip: new THREE.Vector3(30, 4, 0) };
  const tracers = createTracers([shot]);
  const casings = createCasings([{ at: 0, port: gun, way: aim, floor: 0 }]);
  const draw = (t: number) => {
    tracers.set(t);
    casings.set(t);
    return [picture(tracers.mesh), picture(casings.mesh)];
  };
  const before = [draw(0.1), draw(0.25), draw(5)];
  const flown = tracers.flight(shot);
  gun.x += 3;
  aim.set(0, 0, 1);
  target.z += 3;
  shot.skip.z += 3;
  expect([draw(0.1), draw(0.25), draw(5)]).toEqual(before);
  expect(tracers.flight(shot)).toBe(flown);
});

describe("casings", () => {
  const spent = {
    at: 1,
    port: new THREE.Vector3(0, 1.4, 0),
    way: new THREE.Vector3(1, 0, 0),
    floor: 0,
  };

  test("a case leaves the port, never sinks, and comes to rest on the floor", () => {
    const casings = createCasings([spent], { caliber: "rifle" });
    casings.set(0.9);
    expect(casings.mesh.count).toBe(0);
    casings.set(1.05);
    expect(at(casings.mesh).place.x).toBeGreaterThan(0);
    expect(at(casings.mesh).place.y).toBeGreaterThan(1.4);
    for (let t = 1; t < 4; t += 1 / 60) {
      casings.set(t);
      expect(at(casings.mesh).place.y).toBeGreaterThan(0);
    }
    casings.set(5);
    const rest = picture(casings.mesh);
    expect(at(casings.mesh).place.y).toBeLessThan(0.01);
    casings.set(60);
    expect(picture(casings.mesh)).toEqual(rest);
    casings.dispose();
  });

  test("linger takes a case away, and scrubbing back returns it", () => {
    const casings = createCasings([spent], { linger: 1 });
    casings.set(1.5);
    const shown = picture(casings.mesh);
    casings.set(2.5);
    expect(casings.mesh.count).toBe(0);
    casings.set(1.5);
    expect(picture(casings.mesh)).toEqual(shown);
  });
});
