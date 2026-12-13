import * as THREE from "three";

import { createPaperSheet, createPhotoSnapshot } from "film-stage/canvas";
import { createEyelidsEffect } from "film-stage/eyelids";
import { createFilmRenderer, createPostPipeline } from "film-stage/post";
import { createInstancedBoxBatch, shadowed, wall } from "film-stage/set-kit";

import { createDrapedTablecloth, createFlagCloth } from "film-props/cloth";
import { createDocumentSheet, createMoneyStack, createOpenBook } from "film-props/documents";
import {
  createFlashlight,
  createKeyboardMouse,
  createMonitor,
  createSmartphone,
  createWallTV,
} from "film-props/electronics";
import { createCookware, createDialTimer, createShovel } from "film-props/hardware";
import {
  createCardboardBox,
  createGlassCup,
  createPictureFrame,
  createWallClock,
} from "film-props/home";
import { preloadPropTextures } from "film-props/materials";
import {
  createBinderCabinet,
  createExitSign,
  createMug,
  createServiceBell,
  createWhiteboard,
} from "film-props/office";
import { createBarricade, createTrafficCone, createTrafficSignal } from "film-props/street";
import { createInsectSwarm, createTrafficFlow } from "film-props/swarm";

const W = 640;
const H = 360;

function readRgb(renderer: THREE.WebGLRenderer, w: number, h: number): string {
  const gl = renderer.getContext();
  const rgba = new Uint8Array(w * h * 4);
  const rgb = new Uint8Array(w * h * 3);
  gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const from = ((h - 1 - y) * w + x) * 4;
      rgb.set(rgba.subarray(from, from + 3), (y * w + x) * 3);
    }
  }
  let s = "";
  for (let i = 0; i < rgb.length; i += 0x8000) {
    s += String.fromCharCode(...rgb.subarray(i, i + 0x8000));
  }
  return btoa(s);
}

function drainGlErrors(renderer: THREE.WebGLRenderer): number[] {
  const gl = renderer.getContext();
  const errs: number[] = [];
  let err = gl.getError();
  while (err !== gl.NO_ERROR && errs.length < 16) {
    errs.push(err);
    err = gl.getError();
  }
  return errs;
}

function makeCanvas(w: number, h: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  return canvas;
}

Object.assign(window, {
  async runSmokeRender() {
    await preloadPropTextures();
    const renderer = createFilmRenderer(makeCanvas(W, H), W, H, { pixelRatio: 1 });
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x2a3340);

    const key = new THREE.DirectionalLight(0xfff1dc, 2.6);
    key.position.set(3.5, 5.5, 4.2);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.camera.left = -4;
    key.shadow.camera.right = 4;
    key.shadow.camera.top = 4;
    key.shadow.camera.bottom = -4;
    key.shadow.bias = -0.0005;
    key.shadow.normalBias = 0.02;
    const hemi = new THREE.HemisphereLight(0xd9e6f6, 0x3a332b, 1.0);
    scene.add(key, hemi);

    const floorMat = new THREE.MeshStandardMaterial({ color: 0x5c5852, roughness: 0.85 });
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(14, 14), floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    scene.add(floor);

    const wallMat = new THREE.MeshStandardMaterial({ color: 0xbcb6ac, roughness: 0.85 });
    const backWall = wall(6.0, 2.8, 0.16, wallMat, [{ u0: 2.2, u1: 3.6, v0: 0.95, v1: 2.05 }]);
    backWall.position.set(-3.0, 0, -1.8);
    scene.add(backWall);

    const batch = createInstancedBoxBatch({ worldMetreUv: true });
    const woodMat = new THREE.MeshStandardMaterial({ color: 0x7a5c42, roughness: 0.72 });
    const metalMat = new THREE.MeshStandardMaterial({
      color: 0x4b5158,
      roughness: 0.42,
      metalness: 0.65,
    });
    batch.add([-1.1, 0, -0.55], [2.2, 0.74, 0.9], woodMat);
    batch.add([-1.05, 0, -0.5], [0.06, 0.74, 0.8], metalMat);
    batch.add([0.99, 0, -0.5], [0.06, 0.74, 0.8], metalMat);
    const deskBatch = shadowed(batch.build());
    scene.add(deskBatch);

    const snapshot = await createPhotoSnapshot(renderer, 128, 128, (sub) => {
      sub.background = new THREE.Color(0x3a526e);
      sub.add(new THREE.DirectionalLight(0xffffff, 2.0).translateX(2).translateY(3).translateZ(3));
      sub.add(new THREE.AmbientLight(0xffffff, 0.6));
      const ico = new THREE.Mesh(
        new THREE.IcosahedronGeometry(0.45, 0),
        new THREE.MeshStandardMaterial({ color: 0xd47a3e, roughness: 0.45 }),
      );
      sub.add(ico);
      const cam = new THREE.PerspectiveCamera(40, 1, 0.1, 20);
      cam.position.set(0.8, 0.6, 1.5);
      cam.lookAt(0, 0, 0);
      return cam;
    });

    const paper = createPaperSheet(
      0.24,
      0.32,
      (ctx, w, h) => {
        ctx.fillStyle = "#d4cfc4";
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = "#2b323b";
        ctx.font = "bold 24px sans-serif";
        ctx.fillText("EVIDENCE LOG", 20, 48);
      },
      { curl: 0.014 },
    );
    paper.rotation.x = -Math.PI / 2;
    paper.position.set(-0.65, 0.76, 0.12);
    scene.add(paper);

    const monitor = createMonitor({ screenMap: snapshot.texture });
    monitor.group.position.set(0, 0.74, -0.22);
    const kb = createKeyboardMouse();
    kb.group.position.set(0, 0.74, 0.12);
    const phone = createSmartphone({ screenMap: snapshot.texture });
    phone.group.rotation.x = -Math.PI / 2;
    phone.group.position.set(0.5, 0.75, 0.18);
    phone.setGlint(0.6);
    const wallTv = createWallTV({ headline: "LIVE FEED", ticker: "UNIT 04 ACTIVE" });
    wallTv.group.position.set(-1.9, 1.45, -1.62);
    const flashlight = createFlashlight();
    flashlight.group.rotation.y = Math.PI / 3;
    flashlight.group.position.set(0.76, 0.78, 0.22);
    flashlight.setBeam(0.7);
    scene.add(monitor.group, kb.group, phone.group, wallTv.group, flashlight.group);

    const whiteboard = createWhiteboard(1.2, 0.72, {
      title: "SCENE BOARD",
      rows: ["01 Interior", "02 Street", "03 Verify"],
    });
    whiteboard.position.set(1.5, 1.4, -1.63);
    const bell = createServiceBell();
    bell.group.position.set(-0.85, 0.74, 0.2);
    bell.ring(0.05);
    const exitSign = createExitSign();
    exitSign.position.set(0, 2.65, -1.55);
    const cabinet = createBinderCabinet();
    cabinet.position.set(1.65, 0, -1.25);
    const mug = createMug();
    mug.position.set(0.32, 0.74, -0.05);
    scene.add(whiteboard, bell.group, exitSign, cabinet, mug);

    const clock = createWallClock({ hour: 10, minute: 10 });
    clock.setTime(10, 10, 30);
    clock.group.position.set(-0.35, 2.25, -1.62);
    const frame = createPictureFrame(snapshot.texture, 0.26, 0.32);
    frame.position.set(-0.95, 1.58, -1.62);
    const box = createCardboardBox();
    box.setFlaps(0.5);
    box.group.position.set(-1.35, 0, -0.85);
    const cup = createGlassCup({ fill: 0.65 });
    cup.position.set(-0.38, 0.74, 0.22);
    scene.add(clock.group, frame, box.group, cup);

    const cloth = createDrapedTablecloth({ width: 0.75, depth: 0.55, topY: 0.62 });
    cloth.mesh.position.set(-1.75, 0, 0.15);
    const flag = createFlagCloth(0.55, 0.35, { windSpeed: 2.0 });
    flag.mesh.position.set(-2.5, 2.05, -1.35);
    flag.wave(1.25);
    scene.add(cloth.mesh, flag.mesh);

    const cone = createTrafficCone();
    cone.position.set(1.55, 0, 0.65);
    const signal = createTrafficSignal({ phase: "green" });
    signal.group.position.set(2.35, 0, -0.2);
    const barricade = createBarricade();
    barricade.position.set(-1.95, 0, 1.15);
    scene.add(cone, signal.group, barricade);

    const doc = createDocumentSheet({
      header: "CASE 07",
      title: "SMOKE TEST",
      bodyLines: ["Metric scale verified", "Deterministic canvas"],
      stamp: { text: "PASS" },
    });
    doc.rotation.x = -Math.PI / 2;
    doc.position.set(-0.52, 0.76, -0.15);
    const book = createOpenBook({ highlightPhrase: "verified" });
    book.setHighlight(0.85);
    book.group.rotation.x = -Math.PI / 2;
    book.group.position.set(-0.18, 0.77, 0.05);
    const cash = createMoneyStack({ count: 10 });
    cash.position.set(0.7, 0.74, -0.1);
    scene.add(doc, book.group, cash);

    const shovel = createShovel();
    shovel.group.position.set(1.15, 0, -1.1);
    const timer = createDialTimer();
    timer.setHour(6);
    timer.group.position.set(0.88, 0.74, -0.22);
    const pot = createCookware({ cutawayRad: 0.9 });
    pot.group.position.set(0.58, 0.74, -0.32);
    scene.add(shovel.group, timer.group, pot.group);

    const swarm = createInsectSwarm({ count: 14, radius: 0.35 });
    swarm.update(1.25, new THREE.Vector3(-0.3, 1.45, 0.2));
    const carTpl = new THREE.Group();
    carTpl.add(
      new THREE.Mesh(
        new THREE.BoxGeometry(0.9, 0.45, 1.8),
        new THREE.MeshStandardMaterial({ color: 0x3b6891, roughness: 0.4 }),
      ),
    );
    const traffic = createTrafficFlow(
      [{ x: 2.35, dirZ: 1, zMin: -4, zMax: 4, speed: 2.0, count: 2 }],
      [carTpl],
    );
    traffic.update(1.25);
    scene.add(swarm.group, traffic.group);

    const camera = new THREE.PerspectiveCamera(44, W / H, 0.1, 50);
    camera.position.set(0.15, 2.05, 4.1);
    camera.lookAt(0.05, 0.9, -0.45);

    const eyelids = createEyelidsEffect({
      aspect: W / H,
      open: 0.96,
      blur: 0.06,
      desaturate: 0.05,
    });
    const pipe = createPostPipeline(renderer, scene, camera, {
      profile: "photoreal",
      width: W,
      height: H,
      afterToneMap: [eyelids.effect],
    });
    pipe.render();

    const rgb = readRgb(renderer, W, H);
    const glErrors = drainGlErrors(renderer);

    pipe.dispose();
    snapshot.dispose();
    swarm.dispose();
    renderer.dispose();

    return { w: W, h: H, rgb, glErrors };
  },
});
