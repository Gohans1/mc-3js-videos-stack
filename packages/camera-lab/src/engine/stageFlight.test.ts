import { describe, expect, test } from "bun:test";

import * as THREE from "three";

import { sameReactVisibleState } from "../App";
import { PRESET_BY_ID, resolveParams } from "../presets";
import {
  type CameraLabState,
  DEFAULT_ASSET_ANGLE,
  DEFAULT_ASSET_ID,
  DEFAULT_DANCE_ANGLE,
  DEFAULT_PRESET_ID,
  DEFAULT_SKY_PRESET,
  DEFAULT_VIEW_MODE,
  SKY_PRESETS,
} from "../types";
import {
  attachStageMouseLook,
  clampFlySpeed,
  createStageFlight,
  createStageGround,
  FLY_SPEED,
  loadMoveMode,
  turnAbout,
} from "./stageFlight";

const floor = () => 0;

const holdFor = (seconds: number, run: (dt: number) => void) => {
  for (let i = 0; i < seconds * 60; i++) run(1 / 60);
};

describe("stage flight", () => {
  test("W flies camera and aim together along the level view direction at the chosen speed", () => {
    const camera = new THREE.PerspectiveCamera();
    camera.position.set(0, 3, 5);
    const target = new THREE.Vector3(0, 1, 0);
    const offset = camera.position.clone().sub(target);
    const flight = createStageFlight("spectator");

    flight.press("KeyW", 0);
    holdFor(4, (dt) => flight.step(dt, 6, camera, target, floor));
    const before = camera.position.z;
    holdFor(1, (dt) => flight.step(dt, 6, camera, target, floor));

    expect(before - camera.position.z).toBeCloseTo(6, 1);
    expect(camera.position.x).toBeCloseTo(0, 6);
    expect(camera.position.y).toBeCloseTo(3, 6);
    expect(camera.position.clone().sub(target).distanceTo(offset)).toBeCloseTo(0, 6);
  });

  test("double-tapping W sprints horizontally at double the chosen speed", () => {
    const camera = new THREE.PerspectiveCamera();
    camera.position.set(0, 3, 5);
    const target = new THREE.Vector3(0, 1, 0);
    const flight = createStageFlight("creative");

    flight.press("KeyW", 0);
    flight.release("KeyW");
    flight.press("KeyW", 0.15);
    holdFor(4, (dt) => flight.step(dt, 6, camera, target, floor));
    const before = camera.position.z;
    holdFor(1, (dt) => flight.step(dt, 6, camera, target, floor));

    expect(before - camera.position.z).toBeCloseTo(12, 1);
    expect(camera.position.y).toBeCloseTo(3, 6);
  });

  test("Space lifts camera and aim together", () => {
    const camera = new THREE.PerspectiveCamera();
    camera.position.set(0, 2, 5);
    const target = new THREE.Vector3(0, 1, 0);
    const flight = createStageFlight("creative");

    flight.press("Space", 0);
    holdFor(1, (dt) => flight.step(dt, FLY_SPEED.start, camera, target, floor));
    expect(camera.position.y).toBeGreaterThan(8);
    expect(target.y - 1).toBeCloseTo(camera.position.y - 2, 6);
  });

  test("double-tapping Space stays in free flight with no gravity regardless of mode", () => {
    const camera = new THREE.PerspectiveCamera();
    camera.position.set(0, 4, 5);
    const target = new THREE.Vector3(0, 3, 0);
    const flight = createStageFlight("creative");
    flight.setMode("creative");

    expect(flight.flying()).toBe(true);
    holdFor(1, (dt) => flight.step(dt, FLY_SPEED.start, camera, target, floor));
    expect(camera.position.y).toBe(4);

    flight.press("Space", 0);
    flight.release("Space");
    flight.press("Space", 0.2);
    flight.release("Space");
    holdFor(2, (dt) => flight.step(dt, FLY_SPEED.start, camera, target, floor));

    expect(flight.flying()).toBe(true);
    expect(camera.position.y).toBeGreaterThanOrEqual(4);
    expect(target.y - 3).toBeCloseTo(camera.position.y - 4, 6);
  });

  test("stage ground stays on the flat floor plane and ignores solid meshes", () => {
    const box = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2));
    box.position.y = 1;
    const root = new THREE.Group().add(box);
    root.updateMatrixWorld(true);

    const ground = createStageGround();
    ground.setSolids(root);
    expect(ground.below(0, 0, 5)).toBe(0);
    expect(ground.below(0, 0, 0.6)).toBe(0);
    expect(ground.below(3, 0, 5)).toBe(0);

    const raisedGround = createStageGround(1.5);
    raisedGround.setSolids(root);
    expect(raisedGround.below(0, 0, 5)).toBe(1.5);
    raisedGround.setSolids(null);
    expect(raisedGround.below(0, 0, 5)).toBe(1.5);
  });

  test("WASD flies horizontally straight through solid meshes with zero elevation change", () => {
    const obstacle = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2));
    obstacle.position.set(0, 1, 0);
    const root = new THREE.Group().add(obstacle);
    root.updateMatrixWorld(true);

    const ground = createStageGround();
    ground.setSolids(root);

    const camera = new THREE.PerspectiveCamera();
    camera.position.set(0, 1.5, 2.5);
    const target = new THREE.Vector3(0, 1.5, -2.5);
    const flight = createStageFlight("creative");

    flight.press("KeyW", 0);
    let maxY = camera.position.y;
    let minY = camera.position.y;
    holdFor(1, (dt) => {
      flight.step(dt, FLY_SPEED.start, camera, target, ground.below);
      maxY = Math.max(maxY, camera.position.y);
      minY = Math.min(minY, camera.position.y);
    });

    expect(camera.position.z).toBeLessThan(-2);
    expect(maxY).toBeCloseTo(1.5, 6);
    expect(minY).toBeCloseTo(1.5, 6);
    expect(flight.flying()).toBe(true);
  });

  test("Shift descends smoothly through elevated meshes and below the floor plane without stopping", () => {
    const roof = new THREE.Mesh(new THREE.BoxGeometry(4, 0.4, 4));
    roof.position.set(0, 2.5, 0);
    const root = new THREE.Group().add(roof);
    root.updateMatrixWorld(true);

    const ground = createStageGround();
    ground.setSolids(root);

    const camera = new THREE.PerspectiveCamera();
    camera.position.set(0, 4, 0);
    const target = new THREE.Vector3(0, 4, -5);
    const flight = createStageFlight("creative");

    flight.press("ShiftLeft", 0);
    holdFor(1.5, (dt) => flight.step(dt, FLY_SPEED.start, camera, target, ground.below));

    expect(camera.position.y).toBeLessThan(-1);
    expect(target.y - 4).toBeCloseTo(camera.position.y - 4, 6);
    expect(flight.flying()).toBe(true);
  });

  test("loadMoveMode resolves to spectator for unified free flight", () => {
    expect(loadMoveMode()).toBe("spectator");
  });

  test("dragging the mouse turns the aim around a fixed camera", () => {
    const camera = new THREE.Vector3(0, 1.5, 5);
    const aim = new THREE.Vector3(0, 1, 0);

    turnAbout(camera, aim, 0.5, 0);
    expect(camera.toArray()).toEqual([0, 1.5, 5]);
    expect(aim.distanceTo(camera)).toBeCloseTo(Math.hypot(0.5, 5), 6);
    expect(aim.x).not.toBeCloseTo(0, 2);

    turnAbout(camera, aim, 0, -10);
    expect(aim.y).toBeGreaterThan(camera.y);
    expect(aim.distanceTo(camera)).toBeCloseTo(Math.hypot(0.5, 5), 6);
  });

  test("fly speed setting stays inside its range", () => {
    expect(clampFlySpeed(0)).toBe(FLY_SPEED.min);
    expect(clampFlySpeed(1000)).toBe(FLY_SPEED.max);
    expect(clampFlySpeed(Number.NaN)).toBe(FLY_SPEED.start);
  });

  test("attachStageMouseLook tolerates setPointerCapture errors and clears drag on lostpointercapture", () => {
    const listeners = new Map<string, Set<(ev: unknown) => void>>();
    const canvas = {
      addEventListener(type: string, fn: (ev: unknown) => void) {
        const set = listeners.get(type) ?? new Set();
        set.add(fn);
        listeners.set(type, set);
      },
      removeEventListener(type: string, fn: (ev: unknown) => void) {
        listeners.get(type)?.delete(fn);
      },
      setPointerCapture() {
        throw new Error("NotFoundError");
      },
      hasPointerCapture: () => false,
      releasePointerCapture: () => {},
    } as unknown as HTMLCanvasElement;
    const emit = (type: string, ev: unknown) => {
      for (const fn of listeners.get(type) ?? []) fn(ev);
    };
    const camera = new THREE.PerspectiveCamera();
    camera.position.set(0, 2, 5);
    const target = new THREE.Vector3(0, 1, 0);
    let changes = 0;
    const detach = attachStageMouseLook(canvas, camera, target, () => {
      changes += 1;
    });
    try {
      emit("pointerdown", { pointerType: "mouse", button: 0, pointerId: 7, clientX: 10, clientY: 10 });
      emit("pointermove", { pointerId: 7, clientX: 25, clientY: 10 });
      expect(changes).toBe(1);
      emit("lostpointercapture", {});
      emit("pointermove", { pointerId: 7, clientX: 40, clientY: 10 });
      expect(changes).toBe(1);
    } finally {
      detach();
    }
  });

  test("sameReactVisibleState reacts to flySpeed and moveMode updates while ignoring t ticks", () => {
    const preset = PRESET_BY_ID[DEFAULT_PRESET_ID];
    const base: CameraLabState = {
      domain: "assets",
      presetId: preset.id,
      compareEnabled: false,
      compareId: null,
      playing: true,
      loop: true,
      playbackRate: 1,
      t: 0,
      viewMode: DEFAULT_VIEW_MODE,
      guides: [...preset.guides],
      theme: "dark",
      params: resolveParams(preset),
      danceId: "default",
      danceAngle: DEFAULT_DANCE_ANGLE,
      danceLoading: false,
      assetId: DEFAULT_ASSET_ID,
      assetAngle: DEFAULT_ASSET_ANGLE,
      assetCutaway: true,
      assetLoading: false,
      flySpeed: 8,
      moveMode: "creative",
      skyPreset: DEFAULT_SKY_PRESET,
      sunAzimuth: SKY_PRESETS[DEFAULT_SKY_PRESET].sunAzimuth,
      sunElevation: SKY_PRESETS[DEFAULT_SKY_PRESET].sunElevation,
      exposure: SKY_PRESETS[DEFAULT_SKY_PRESET].exposure,
    };
    expect(sameReactVisibleState(base, { ...base, t: 0.5 })).toBe(true);
    expect(sameReactVisibleState(base, { ...base, flySpeed: 16 })).toBe(false);
    expect(sameReactVisibleState(base, { ...base, moveMode: "spectator" })).toBe(false);
  });
});
