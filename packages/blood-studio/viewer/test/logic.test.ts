import { afterAll, describe, expect, test } from "bun:test";
import * as THREE from "three";

import type { ViewportLayout } from "../../../camera-lab/src/types";
import { Clock } from "../src/clock";
import { fetchBytes, fileUrl } from "../src/files";
import { fitDistance } from "../src/framing";
import { parseCommand, type ViewerRecord } from "../src/messages";
import { inPicture } from "../src/kinds/finder";
import { KINDS } from "../src/registry";

const kindOf = (kind: string, loader: string, extra: Partial<ViewerRecord["preview"]> = {}, file = "") =>
  KINDS.find((k) => k.matches({ uid: "x:1", kind, title: "x", file, preview: { loader, ...extra } }))?.id;

describe("which viewer shows a catalog record", () => {
  test.each([
    ["avatar", "avatar", { thumb: "a.png" }, "", "media"],
    ["avatar", "gltf", { model: "a.glb" }, "", "character"],
    ["mocap", "fbx-clip", { model: "a.fbx" }, "", "character"],
    ["mocap", "ual-clip", {}, "", "character"],
    ["dance", "dance", { model: "a.bin" }, "", "character"],
    ["animal", "gltf", { model: "a.glb" }, "", "model"],
    ["film-asset", "gltf", { model: "a.glb" }, "", "model"],
    ["camera", "camera", {}, "", "camera"],
    ["prop", "film-prop", {}, "", "prop"],
    ["hdri", "hdri", { model: "a.hdr" }, "", "hdri"],
    ["texture", "", {}, "wood_diff.jpg", "texture"],
    ["film", "film", { video: "final.mp4" }, "", "media"],
    ["sfx", "sound", { audio: "a.ogg" }, "", "media"],
    ["voice", "remote-audio", { audio: "https://x/y.mp3" }, "", "media"],
    ["film-asset", "", { thumb: "a.png" }, "a.png", "media"],
    ["prop", "world-part", {}, "", "part"],
    ["shader", "shader", { model: "a.glsl" }, "", "shader"],
  ] as const)("%s/%s goes to %#", (kind, loader, preview, file, expected) => {
    expect(kindOf(kind, loader, preview, file)).toBe(expected);
  });

  test("code with nothing to show has no viewer", () => {
    expect(kindOf("acting", "code", {}, "gaze.ts")).toBeUndefined();
    expect(kindOf("item", "minecraft")).toBeUndefined();
    expect(kindOf("avatar", "recipe")).toBeUndefined();
  });
});

describe("framing", () => {
  const boxes = {
    person: new THREE.Box3(new THREE.Vector3(-0.3, 0, -0.2), new THREE.Vector3(0.3, 1.8, 0.2)),
    table: new THREE.Box3(new THREE.Vector3(-2, 0, -0.5), new THREE.Vector3(2, 0.8, 0.5)),
  };

  test.each([
    ["person", 16 / 9, new THREE.Vector3(0, 0, 1)],
    ["person", 9 / 16, new THREE.Vector3(1, 0.3, 1)],
    ["table", 1, new THREE.Vector3(0.7, 0.5, 0.5)],
  ] as const)("the whole %s fits and fills the frame (aspect %d)", (name, aspect, from) => {
    const box = boxes[name];
    const target = box.getCenter(new THREE.Vector3());
    const direction = from.clone().normalize();
    const camera = new THREE.PerspectiveCamera(30, aspect, 0.01, 100);
    camera.position.copy(target).addScaledVector(direction, fitDistance(box, direction, 30, aspect, 1));
    camera.lookAt(target);
    camera.updateMatrixWorld();

    let widest = 0;
    for (let i = 0; i < 8; i++) {
      const corner = new THREE.Vector3(
        i & 1 ? box.max.x : box.min.x,
        i & 2 ? box.max.y : box.min.y,
        i & 4 ? box.max.z : box.min.z,
      ).project(camera);
      widest = Math.max(widest, Math.abs(corner.x), Math.abs(corner.y));
    }
    expect(widest).toBeLessThanOrEqual(1.001);
    expect(widest).toBeGreaterThan(0.98);
  });
});

describe("playback clock", () => {
  test("wraps when looping and stops at the end when not", () => {
    const clock = new Clock(2, true);
    clock.advance(2.5);
    expect(clock.time).toBeCloseTo(0.5);
    clock.apply({ type: "loop", loop: false });
    clock.advance(5);
    expect([clock.time, clock.playing]).toEqual([2, false]);
  });

  test("play after the end starts over, and seek stays inside the clip", () => {
    const clock = new Clock(2, false);
    clock.apply({ type: "loop", loop: false });
    clock.apply({ type: "seek", time: 9 });
    expect(clock.time).toBe(2);
    clock.apply({ type: "play" });
    expect(clock.time).toBe(0);
  });

  test("something that does not move never plays", () => {
    const clock = new Clock(0, true);
    clock.apply({ type: "play" });
    expect(clock.playing).toBe(false);
  });

  test("changing from a moving clip to a still one stops at a valid time", () => {
    const clock = new Clock(2, true);
    clock.advance(1);
    clock.start(0, true);
    clock.advance(0.1);
    expect([clock.time, clock.playing]).toEqual([0, false]);
  });
});

describe("messages from a host", () => {
  test("accepts the JSON string a WebView2 host posts", () => {
    expect(parseCommand('{"type":"seek","time":1.5}')).toEqual({ type: "seek", time: 1.5 });
  });

  test.each([
    [{ type: "launch" }, "unknown viewer command"],
    [{ type: "seek", time: "1" }, "time"],
    [{ type: "show", record: { uid: "a" } }, "record"],
  ])("rejects %j", (input, reason) => {
    expect(() => parseCommand(input)).toThrow(reason);
  });
});

describe("files by uid", () => {
  const body = new Uint8Array(200_000).fill(7);
  const server = Bun.serve({
    port: 0,
    fetch: (req) =>
      new URL(req.url).searchParams.get("uid") === "polyhaven:a b"
        ? new Response(body)
        : new Response("no", { status: 404 }),
  });
  afterAll(() => server.stop(true));
  const base = `http://localhost:${server.port}`;

  test("downloads with progress up to the full length", async () => {
    let last: [number, number] = [0, 0];
    const bytes = await fetchBytes(fileUrl(base, "polyhaven:a b", "model"), new AbortController().signal, (l, t) => {
      last = [l, t];
    });
    expect(bytes.byteLength).toBe(body.length);
    expect(last).toEqual([body.length, body.length]);
  });

  test("a missing file is explained, not just numbered", async () => {
    const missing = fetchBytes(fileUrl(base, "nothing", "model"), new AbortController().signal, () => {});
    expect(missing).rejects.toThrow("The file of this item is not on this computer.");
  });

  test("a sibling of a glTF is asked for by its relative path", () => {
    expect(fileUrl("", "a:b", "model", "textures/x y.jpg")).toBe("/api/file?uid=a%3Ab&part=model&rel=textures%2Fx+y.jpg");
  });
});

describe("the finder of a camera", () => {
  const layout = { width: 200, height: 100, cameraA: { x: 0, y: 20, w: 100, h: 60 } } as ViewportLayout;

  test.each([
    ["its middle", 100, 100, [0, 0]],
    ["its upper left corner", 0, 40, [-1, 1]],
    ["the bar above it", 100, 20, null],
    ["the other picture", 300, 100, null],
  ])("%s", (_, x, y, expected) => {
    const at = inPicture(x, y, 400, 200, layout);
    if (expected) expected.forEach((value, i) => expect(at![i]).toBeCloseTo(value));
    else expect(at).toBeNull();
  });
});
