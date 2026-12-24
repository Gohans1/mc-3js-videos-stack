import * as THREE from "three";

import { createFilmRenderer } from "../../src/post";
import { createWetGround } from "../../src/surfaces";
import { buildVehicleRig } from "../../src/vehicle-rig";

const W = 256;
const H = 160;

function makeCanvas(w = W, h = H): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
}

const renderer = createFilmRenderer(makeCanvas(), W, H, {
  pixelRatio: 1,
  checkShaderErrors: true,
});
renderer.debug.checkShaderErrors = true;

function drainGlErrors(): number[] {
  const gl = renderer.getContext();
  const out: number[] = [];
  let e = gl.getError();
  while (e !== gl.NO_ERROR && out.length < 32) {
    out.push(e);
    e = gl.getError();
  }
  return out;
}

function readRgb(w: number, h: number): string {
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
  for (let i = 0; i < rgb.length; i += 0x8000) s += String.fromCharCode(...rgb.subarray(i, i + 0x8000));
  return btoa(s);
}

Object.assign(window, {
  verifyWave6WetGroundAndVehicleMasks() {
    drainGlErrors();
    const size = 64;
    renderer.setSize(size, size, false);

    const wetScene = new THREE.Scene();
    wetScene.background = new THREE.Color(0x102030);
    const cube = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshBasicMaterial({ color: 0xeeaa44 }),
    );
    cube.position.set(0, 0.8, 0);
    wetScene.add(cube);

    const wet = createWetGround({ res: 64, strength: 0.8, multisample: 4 });
    wetScene.add(wet.mesh);

    const cam = new THREE.PerspectiveCamera(45, 1, 0.1, 30);
    cam.position.set(0, 1.5, 4);
    cam.lookAt(0, 0.2, 0);
    cam.updateMatrixWorld(true);

    const overrideMat = new THREE.MeshBasicMaterial({ color: 0xff0000 });
    const prevAutoReset = renderer.info.autoReset;
    renderer.info.autoReset = false;
    let callsOverride = 0;
    let callsDry = 0;
    let callsActive = 0;
    try {
      wetScene.overrideMaterial = overrideMat;
      renderer.info.reset();
      renderer.render(wetScene, cam);
      callsOverride = renderer.info.render.calls;

      wetScene.overrideMaterial = null;
      wet.setStrength(0);
      renderer.info.reset();
      renderer.render(wetScene, cam);
      callsDry = renderer.info.render.calls;

      wet.setStrength(0.8);
      renderer.info.reset();
      renderer.render(wetScene, cam);
      callsActive = renderer.info.render.calls;
    } finally {
      renderer.info.autoReset = prevAutoReset;
    }
    const glErrorsWet = drainGlErrors();

    overrideMat.dispose();
    wet.dispose();
    cube.geometry.dispose();
    (cube.material as THREE.Material).dispose();
    wetScene.clear();

    const w = 13;
    const h = 13;
    const atlasData = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const centerWindow = x >= 4 && x <= 8 && y >= 4 && y <= 8;
        atlasData[i] = centerWindow ? 8 : 220;
        atlasData[i + 1] = centerWindow ? 10 : 180;
        atlasData[i + 2] = centerWindow ? 12 : 60;
        atlasData[i + 3] = 255;
      }
    }
    const atlas = new THREE.DataTexture(atlasData, w, h);
    atlas.needsUpdate = true;

    const root = new THREE.Group();
    const bodyMat = new THREE.MeshStandardMaterial({ name: "Paint", map: atlas });
    const tireMat = new THREE.MeshStandardMaterial({ name: "TireMat", color: 0x222222 });
    const body = new THREE.Mesh(new THREE.BoxGeometry(1.8, 1.0, 4.4), bodyMat);
    body.name = "BodyShell";
    body.position.set(0, 0.85, 0);
    root.add(body);
    for (const [name, x, z] of [
      ["WheelFL", 0.85, 1.4],
      ["WheelFR", -0.85, 1.4],
      ["WheelRL", 0.85, -1.4],
      ["WheelRR", -0.85, -1.4],
    ] as const) {
      const geo = new THREE.CylinderGeometry(0.35, 0.35, 0.24, 12);
      geo.rotateZ(Math.PI / 2);
      const wheel = new THREE.Mesh(geo, tireMat);
      wheel.name = name;
      wheel.position.set(x, 0.35, z);
      root.add(wheel);
    }

    const rig = buildVehicleRig(root, {
      name: "GpuMaskCar",
      length: 4.5,
      tires: /^TireMat /,
      glass: { on: /^Paint /, boxes: [[0, 0, 1, 1]], darkThreshold: 40 },
    });

    let paintMask: THREE.DataTexture | null = null;
    let glassMask: THREE.DataTexture | null = null;
    rig.body.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      const m = o.material as THREE.MeshStandardMaterial;
      if (!m.alphaMap) return;
      if (m.transparent) glassMask = m.alphaMap as THREE.DataTexture;
      else paintMask = m.alphaMap as THREE.DataTexture;
    });

    const maskScene = new THREE.Scene();
    maskScene.background = new THREE.Color(0x000000);
    const ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
    ortho.position.set(0, 0, 2);

    const paintQuadMat = new THREE.MeshBasicMaterial({
      color: 0x00ff00,
      alphaMap: paintMask,
      alphaTest: 0.5,
    });
    const quadGeo = new THREE.PlaneGeometry(2, 2);
    const quad = new THREE.Mesh(quadGeo, paintQuadMat);
    maskScene.add(quad);
    renderer.render(maskScene, ortho);
    const paintRgb = readRgb(size, size);

    const glassQuadMat = new THREE.MeshBasicMaterial({
      color: 0x0000ff,
      alphaMap: glassMask,
      transparent: true,
    });
    quad.material = glassQuadMat;
    renderer.render(maskScene, ortho);
    const glassRgb = readRgb(size, size);
    const glErrorsMasks = drainGlErrors();

    quadGeo.dispose();
    paintQuadMat.dispose();
    glassQuadMat.dispose();
    paintMask?.dispose();
    glassMask?.dispose();
    atlas.dispose();
    bodyMat.dispose();
    tireMat.dispose();
    maskScene.clear();

    return {
      size,
      callsOverride,
      callsDry,
      callsActive,
      glErrorsWet,
      glErrorsMasks,
      paintRgb,
      glassRgb,
    };
  },
});
