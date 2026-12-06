import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

import { FACES, makePlayer, PX, SKIN_UV } from "../src/player";
import { colorsFromSkin, wearToonFace } from "../src/toon-face";

interface PixelCanvas {
  width: number;
  height: number;
  data: Uint8ClampedArray;
  getContext: () => PixelContext;
}

interface PixelContext {
  canvas: PixelCanvas;
  fillStyle: string;
  globalAlpha: number;
  globalCompositeOperation: string;
  save: () => void;
  restore: () => void;
  clearRect: (x: number, y: number, w: number, h: number) => void;
  fillRect: (x: number, y: number, w: number, h: number) => void;
  drawImage: (src: PixelCanvas, dx: number, dy: number) => void;
  getImageData: (
    x: number,
    y: number,
    w: number,
    h: number,
  ) => { data: Uint8ClampedArray; width: number };
  putImageData: (img: { data: Uint8ClampedArray; width: number }, x: number, y: number) => void;
}

function parseColor(style: string): [number, number, number, number] {
  const rgb = /^rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)$/i.exec(style);
  if (rgb) return [+rgb[1]!, +rgb[2]!, +rgb[3]!, 255];
  const hex = /^#([0-9a-f]{6})$/i.exec(style);
  if (hex) {
    const n = parseInt(hex[1]!, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 255];
  }
  return [0, 0, 0, 255];
}

function makePixelCanvas(w = 64, h = 64, fill?: [number, number, number, number]): PixelCanvas {
  let width = w;
  let height = h;
  let data = new Uint8ClampedArray(width * height * 4);
  if (fill) {
    for (let i = 0; i < data.length; i += 4) {
      data[i] = fill[0];
      data[i + 1] = fill[1];
      data[i + 2] = fill[2];
      data[i + 3] = fill[3];
    }
  }
  const stack: Array<{ fillStyle: string; globalAlpha: number; globalCompositeOperation: string }> =
    [];
  const canvas: PixelCanvas = {
    get width() {
      return width;
    },
    set width(v: number) {
      width = v;
      data = new Uint8ClampedArray(width * height * 4);
    },
    get height() {
      return height;
    },
    set height(v: number) {
      height = v;
      data = new Uint8ClampedArray(width * height * 4);
    },
    get data() {
      return data;
    },
    getContext() {
      return ctx;
    },
  };
  const ctx: PixelContext = {
    canvas,
    fillStyle: "#000000",
    globalAlpha: 1,
    globalCompositeOperation: "source-over",
    save() {
      stack.push({
        fillStyle: this.fillStyle,
        globalAlpha: this.globalAlpha,
        globalCompositeOperation: this.globalCompositeOperation,
      });
    },
    restore() {
      const prev = stack.pop();
      if (prev) {
        this.fillStyle = prev.fillStyle;
        this.globalAlpha = prev.globalAlpha;
        this.globalCompositeOperation = prev.globalCompositeOperation;
      }
    },
    clearRect(x, y, rw, rh) {
      for (let py = Math.max(0, y); py < Math.min(height, y + rh); py++) {
        for (let px = Math.max(0, x); px < Math.min(width, x + rw); px++) {
          const i = (py * width + px) * 4;
          data[i] = data[i + 1] = data[i + 2] = data[i + 3] = 0;
        }
      }
    },
    fillRect(x, y, rw, rh) {
      const [r, g, b, a] = parseColor(this.fillStyle);
      const alpha = Math.max(0, Math.min(1, this.globalAlpha)) * (a / 255);
      const mul = this.globalCompositeOperation === "multiply";
      for (let py = Math.max(0, y); py < Math.min(height, y + rh); py++) {
        for (let px = Math.max(0, x); px < Math.min(width, x + rw); px++) {
          const i = (py * width + px) * 4;
          const sr = mul ? Math.round((data[i]! * r) / 255) : r;
          const sg = mul ? Math.round((data[i + 1]! * g) / 255) : g;
          const sb = mul ? Math.round((data[i + 2]! * b) / 255) : b;
          data[i] = Math.round(data[i]! * (1 - alpha) + sr * alpha);
          data[i + 1] = Math.round(data[i + 1]! * (1 - alpha) + sg * alpha);
          data[i + 2] = Math.round(data[i + 2]! * (1 - alpha) + sb * alpha);
          data[i + 3] = Math.min(255, Math.round(data[i + 3]! + (255 - data[i + 3]!) * alpha));
        }
      }
    },
    drawImage(src, dx, dy) {
      const alpha = Math.max(0, Math.min(1, this.globalAlpha));
      const mul = this.globalCompositeOperation === "multiply";
      for (let py = 0; py < src.height; py++) {
        const ty = py + dy;
        if (ty < 0 || ty >= height) continue;
        for (let px = 0; px < src.width; px++) {
          const tx = px + dx;
          if (tx < 0 || tx >= width) continue;
          const si = (py * src.width + px) * 4;
          const ti = (ty * width + tx) * 4;
          const sa = (src.data[si + 3]! / 255) * alpha;
          if (mul) {
            data[ti] = Math.round((data[ti]! * src.data[si]!) / 255);
            data[ti + 1] = Math.round((data[ti + 1]! * src.data[si + 1]!) / 255);
            data[ti + 2] = Math.round((data[ti + 2]! * src.data[si + 2]!) / 255);
          } else {
            data[ti] = Math.round(data[ti]! * (1 - sa) + src.data[si]! * sa);
            data[ti + 1] = Math.round(data[ti + 1]! * (1 - sa) + src.data[si + 1]! * sa);
            data[ti + 2] = Math.round(data[ti + 2]! * (1 - sa) + src.data[si + 2]! * sa);
            data[ti + 3] = Math.round(
              Math.min(255, data[ti + 3]! * (1 - sa) + src.data[si + 3]! * alpha),
            );
          }
        }
      }
    },
    getImageData(x, y, rw, rh) {
      const out = new Uint8ClampedArray(rw * rh * 4);
      for (let py = 0; py < rh; py++) {
        for (let px = 0; px < rw; px++) {
          const si = ((y + py) * width + (x + px)) * 4;
          const di = (py * rw + px) * 4;
          out[di] = data[si] ?? 0;
          out[di + 1] = data[si + 1] ?? 0;
          out[di + 2] = data[si + 2] ?? 0;
          out[di + 3] = data[si + 3] ?? 0;
        }
      }
      return { data: out, width: rw };
    },
    putImageData(img, x, y) {
      const rh = img.data.length / 4 / img.width;
      for (let py = 0; py < rh; py++)
        for (let px = 0; px < img.width; px++)
          for (let c = 0; c < 4; c++)
            data[((y + py) * width + (x + px)) * 4 + c] = img.data[(py * img.width + px) * 4 + c]!;
    },
  };
  return canvas;
}

function readPixel(ctx: PixelContext, x: number, y: number): [number, number, number, number] {
  const d = ctx.getImageData(x, y, 1, 1).data;
  return [d[0]!, d[1]!, d[2]!, d[3]!];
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
  const bone = (name: string, x: number, y: number, z: number) => {
    const b = new THREE.Bone();
    b.name = name;
    b.position.set(x, y, z);
    return b;
  };
  const root = bone("center", 0, 12 * PX, 0);
  const body = bone("Body", 0, 0, 0);
  const chest = bone("Chest", 0, 6 * PX, 0);
  const head = bone("Head", 0, 6 * PX, 0);
  const uaL = bone("ArmLeftUpper", 6 * PX, 4 * PX, 0);
  const laL = bone("ArmLeftLower", 0, -6 * PX, 0);
  const uaR = bone("ArmRightUpper", -6 * PX, 4 * PX, 0);
  const laR = bone("ArmRightLower", 0, -6 * PX, 0);
  const ulL = bone("LegLeftUpper", 2 * PX, 0, 0);
  const llL = bone("LegLeftLower", 0, -6 * PX, 0);
  const ulR = bone("LegRightUpper", -2 * PX, 0, 0);
  const llR = bone("LegRightLower", 0, -6 * PX, 0);
  template.add(root);
  root.add(body, ulL, ulR);
  body.add(chest);
  chest.add(head, uaL, uaR);
  uaL.add(laL);
  uaR.add(laR);
  ulL.add(llL);
  ulR.add(llR);

  const bones = [root, body, chest, head, uaL, laL, uaR, laR, ulL, llL, ulR, llR];
  const makeSkinned = (name: string, size: number) => {
    const geo = new THREE.BoxGeometry(size, size, size);
    geo.translate(0, 28 * PX, 0);
    const count = geo.attributes.position.count;
    const skinIndices = new Uint16Array(count * 4);
    const skinWeights = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
      skinIndices[i * 4] = 3;
      skinWeights[i * 4] = 1;
    }
    geo.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(skinIndices, 4));
    geo.setAttribute("skinWeight", new THREE.Float32BufferAttribute(skinWeights, 4));
    const mesh = new THREE.SkinnedMesh(geo, new THREE.MeshStandardMaterial());
    mesh.name = name;
    mesh.bind(new THREE.Skeleton(bones));
    return mesh;
  };
  template.add(makeSkinned("BodyMesh", 8 * PX), makeSkinned("BodyLayer2", 8.5 * PX));
  return template;
}

const prevDoc = (globalThis as { document?: unknown }).document;
afterEach(() => {
  (globalThis as { document?: unknown }).document = prevDoc;
});

function installPixelDocument(drawToon = false) {
  (globalThis as { document?: unknown }).document = {
    createElement: () => {
      const canvas = makePixelCanvas(64, 64);
      if (!drawToon) return canvas;
      const ctx = new Proxy(canvas.getContext(), {
        get: (target, key) => Reflect.has(target, key)
          ? Reflect.get(target, key)
          : () => ({ addColorStop() {} }),
      });
      canvas.getContext = () => ctx;
      return canvas;
    },
  };
}

function getSkinMaterials(player: Awaited<ReturnType<typeof makePlayer>>): {
  inner: THREE.MeshStandardMaterial;
  outer: THREE.MeshStandardMaterial;
} {
  const innerList: THREE.MeshStandardMaterial[] = [];
  const outerList: THREE.MeshStandardMaterial[] = [];
  player.rig.traverse((o: THREE.Object3D) => {
    if (!(o as THREE.SkinnedMesh).isSkinnedMesh) return;
    const m = (o as THREE.SkinnedMesh).material as THREE.MeshStandardMaterial;
    if (/Layer2/.test(o.name)) outerList.push(m);
    else innerList.push(m);
  });
  if (!innerList[0] || !outerList[0]) {
    throw new Error("expected inner and Layer2 outer SkinnedMesh materials");
  }
  return { inner: innerList[0], outer: outerList[0] };
}

function getHeadFaceMaterials(
  player: Awaited<ReturnType<typeof makePlayer>>,
): THREE.MeshStandardMaterial[] {
  const mats: THREE.MeshStandardMaterial[] = [];
  player.bones.head.traverse((o: THREE.Object3D) => {
    if (
      (o as THREE.Mesh).isMesh &&
      (o as THREE.Mesh).material instanceof THREE.MeshStandardMaterial
    ) {
      mats.push((o as THREE.Mesh).material as THREE.MeshStandardMaterial);
    }
  });
  return mats;
}

describe("mc-actor player rig primitives", () => {
  test("face: 'skin' is registered, creates no floating face meshes, and switching from 'game' hides them", async () => {
    installPixelDocument();
    expect(FACES.some((f: { id: string }) => f.id === "skin")).toBe(true);

    const template = await loadPlayerTemplate();
    const baseSkin = makePixelCanvas(64, 64, [210, 170, 140, 255]);

    const skinOnly = await makePlayer(template, baseSkin, { face: "skin" });
    const headPlanesSkin = skinOnly.bones.head.children.filter(
      (c: THREE.Object3D) => (c as THREE.Mesh).isMesh,
    );
    expect(headPlanesSkin).toHaveLength(0);

    const gamePlayer = await makePlayer(template, baseSkin, { face: "game" });
    const headMeshes = gamePlayer.bones.head.children.filter(
      (c: THREE.Object3D) => (c as THREE.Mesh).isMesh,
    );
    expect(headMeshes.length).toBeGreaterThan(5);
    gamePlayer.setFace("skin");
    expect(headMeshes.every((m: THREE.Object3D) => !m.visible)).toBe(true);
    expect(readPixel(gamePlayer.skin, 9, 12)).toEqual([210, 170, 140, 255]);
  });

  test("eye-white and teeth emissive intensity is restrained by glow and never hardcoded at 0.25", async () => {
    installPixelDocument();
    const template = await loadPlayerTemplate();
    const baseSkin = makePixelCanvas(64, 64, [200, 160, 130, 255]);

    const eyeWhiteEmissive = async (glow: number) => {
      const p = await makePlayer(template, baseSkin, { glow, face: "game" });
      const mats = getHeadFaceMaterials(p);
      const white = mats.find((m) => m.color.getHexString() === "f4f4f4");
      const teeth = mats.find((m) => m.color.getHexString() === "efeee4");
      expect(white).toBeDefined();
      expect(teeth).toBeDefined();
      return { white: white!.emissiveIntensity, teeth: teeth!.emissiveIntensity };
    };

    const atDefault = await eyeWhiteEmissive(0.08);
    expect(atDefault.white).toBeLessThanOrEqual(0.08);
    expect(atDefault.white).toBeGreaterThan(0);
    expect(atDefault.teeth).toBeLessThanOrEqual(0.08);

    const atWarmInterior = await eyeWhiteEmissive(0.03);
    expect(atWarmInterior.white).toBeLessThanOrEqual(0.03);
    expect(atWarmInterior.white).toBeGreaterThanOrEqual(0);

    const atZero = await eyeWhiteEmissive(0);
    expect(atZero.white).toBe(0);
    expect(atZero.teeth).toBe(0);

    const atHighGlow = await eyeWhiteEmissive(0.5);
    expect(atHighGlow.white).toBeLessThanOrEqual(0.08);
    expect(atHighGlow.teeth).toBeLessThanOrEqual(0.08);
  });

  test("gives a posed player the same head-local toon mount as a resting player", async () => {
    installPixelDocument(true);
    const template = await loadPlayerTemplate();
    const base = makePixelCanvas(64, 64);
    const rest = await makePlayer(template, base, { face: "skin" });
    const posed = await makePlayer(template, base, { face: "skin" });
    posed.setPose({ root: { x: 0.5, ry: 20 }, head: [15, 35, -12] });
    const head = posed.bones.head.quaternion.clone();
    const root = posed.bones.root.position.clone();

    const reference = wearToonFace(rest, { derive: false, skin: false });
    const worn = wearToonFace(posed, { derive: false, skin: false });
    expect(posed.bones.head.quaternion.toArray()).toEqual(head.toArray());
    expect(posed.bones.root.position.toArray()).toEqual(root.toArray());
    expect(worn.mesh.position.distanceTo(reference.mesh.position)).toBeLessThan(1e-6);
    expect(worn.mesh.quaternion.angleTo(reference.mesh.quaternion)).toBeLessThan(1e-6);
    reference.dispose();
    worn.dispose();
  });

  test("leaves the player and its current face intact when a toon preset cannot be drawn", async () => {
    installPixelDocument(true);
    const base = makePixelCanvas(64, 64, [210, 170, 140, 255]);
    const player = await makePlayer(await loadPlayerTemplate(), base);
    const children = [...player.bones.head.children];
    const visible = children.map((child) => child.visible);
    const options = { derive: false, skin: false } as const;
    const badFace = { extras: { sparkels: 1 } };

    expect(() => wearToonFace(player, { ...options, face: "no-such-face" as never })).toThrow("no-such-face");
    expect(() => wearToonFace(player, { ...options, face: badFace })).toThrow("sparkels");
    expect(player.bones.head.children.map((child) => child.uuid)).toEqual(children.map((child) => child.uuid));
    expect(children.map((child) => child.visible)).toEqual(visible);

    const worn = wearToonFace(player, { ...options, face: "smile" });
    const before = worn.face;
    for (let attempt = 0; attempt < 2; attempt++) {
      expect(() => worn.set(badFace)).toThrow("sparkels");
      expect(worn.face).toEqual(before);
    }
    worn.dispose();
  });

  test("disposing a toon face with skin disabled preserves the film's overlay", async () => {
    installPixelDocument(true);
    const base = makePixelCanvas(64, 64, [210, 170, 140, 255]);
    const player = await makePlayer(await loadPlayerTemplate(), base, { face: "skin" });
    player.paintSkinOverlay((ctx) => {
      ctx.fillStyle = "#ff00ff";
      ctx.fillRect(8, 8, 1, 1);
    });

    wearToonFace(player, { derive: false, skin: false }).dispose();
    expect(readPixel(player.skin, 8, 8)).toEqual([255, 0, 255, 255]);
  });

  test("skin-derived toon irises retain a dark display color and the source hue", () => {
    const canvas = makePixelCanvas(64, 64, [170, 114, 89, 255]);
    const ctx = canvas.getContext();
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(9, 12, 1, 1);
    ctx.fillRect(14, 12, 1, 1);
    ctx.fillStyle = "#523d89";
    ctx.fillRect(10, 12, 1, 1);
    ctx.fillRect(13, 12, 1, 1);
    const { iris } = colorsFromSkin(ctx as unknown as CanvasRenderingContext2D);
    const display = new THREE.Color(iris).getHSL({ h: 0, s: 0, l: 0 }, THREE.SRGBColorSpace);
    expect(display.l).toBeLessThan(0.45);
    expect(display.h).toBeGreaterThan(0.62);
    expect(display.h).toBeLessThan(0.76);
  });

  test("exposes handR, handL, and holdProp mounting props inside clean wrist groups and pruning emptied wrists on remount", async () => {
    installPixelDocument();
    const template = await loadPlayerTemplate();
    const baseSkin = makePixelCanvas(64, 64, [180, 150, 120, 255]);
    const p = await makePlayer(template, baseSkin, { face: "skin" });

    expect(p.handR).toBe(p.hand);
    expect(p.handR).toBeInstanceOf(THREE.Group);
    expect(p.handL).toBeInstanceOf(THREE.Group);
    expect(p.handR.name).toBe("handR");
    expect(p.handL.name).toBe("handL");

    p.g.updateMatrixWorld(true);
    const scaleR = p.handR.getWorldScale(new THREE.Vector3());
    expect(scaleR.x).toBeCloseTo(1, 5);
    expect(scaleR.y).toBeCloseTo(1, 5);
    expect(scaleR.z).toBeCloseTo(1, 5);

    const handRPosBefore = p.handR.position.toArray();
    const propR = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.2, 0.1));
    const wristR = p.holdProp("R", propR, { pos: [0.05, -0.1, 0.2], rot: [0.5, 0.25, 0] });
    expect(wristR).toBeInstanceOf(THREE.Group);
    expect(wristR.parent).toBe(p.handR);
    expect(propR.parent).toBe(wristR);
    expect(wristR.position.toArray()).toEqual([0.05, -0.1, 0.2]);
    expect(wristR.rotation.x).toBeCloseTo(0.5, 6);
    expect(wristR.rotation.y).toBeCloseTo(0.25, 6);
    expect(p.handR.position.toArray()).toEqual(handRPosBefore);

    const wristMoved = p.holdProp("L", propR);
    expect(wristMoved.parent).toBe(p.handL);
    expect(propR.parent).toBe(wristMoved);
    expect(wristR.parent).toBeNull();
    expect(p.handR.children).toHaveLength(0);

    expect(() => p.holdProp("X" as "R", propR)).toThrow();
  });

  test("paintSkinOverlay and setSkin composite deterministically across scrubs, same-size updates, Layer2 sync, and resizes", async () => {
    installPixelDocument();
    const template = await loadPlayerTemplate();
    const baseSkin = makePixelCanvas(64, 64, [200, 160, 120, 255]);
    const p = await makePlayer(template, baseSkin, { face: "skin" });
    const { inner, outer } = getSkinMaterials(p);

    p.skin.globalAlpha = 0.1;
    p.skin.globalCompositeOperation = "multiply";

    const ver0 = inner.map!.version;
    p.paintSkinOverlay((ctx: PixelContext) => {
      expect(ctx.globalAlpha).toBe(1);
      expect(ctx.globalCompositeOperation).toBe("source-over");
      ctx.globalAlpha = 0.5;
      ctx.fillStyle = "#ff0000";
      ctx.fillRect(10, 10, 2, 2);
    });
    expect(inner.map!.version).toBeGreaterThan(ver0);
    expect(outer.map).toBe(inner.map);
    expect(readPixel(p.skin, 10, 10)[0]).toBeGreaterThan(220);

    const ver1 = inner.map!.version;
    p.paintSkinOverlay((ctx: PixelContext) => {
      expect(ctx.globalAlpha).toBe(1);
      expect(ctx.globalCompositeOperation).toBe("source-over");
      ctx.fillStyle = "#0000ff";
      ctx.fillRect(12, 12, 1, 1);
    });
    expect(inner.map!.version).toBeGreaterThan(ver1);
    expect(readPixel(p.skin, 10, 10)).toEqual([200, 160, 120, 255]);
    expect(readPixel(p.skin, 12, 12)).toEqual([0, 0, 255, 255]);

    p.paintSkinOverlay(null);
    expect(readPixel(p.skin, 12, 12)).toEqual([200, 160, 120, 255]);

    const sameMapBefore = inner.map;
    let sameSizeDisposed = false;
    const origDisposeSame = sameMapBefore!.dispose.bind(sameMapBefore);
    sameMapBefore!.dispose = () => {
      sameSizeDisposed = true;
      origDisposeSame();
    };
    const altSkin64 = makePixelCanvas(64, 64, [110, 140, 170, 255]);
    p.setSkin(altSkin64);
    expect(sameSizeDisposed).toBe(false);
    expect(inner.map).toBe(sameMapBefore);
    expect(outer.map).toBe(sameMapBefore);
    expect(readPixel(p.skin, 12, 12)).toEqual([110, 140, 170, 255]);

    p.setFace("noeyes");
    p.paintSkinOverlay((ctx: PixelContext) => {
      expect(ctx.globalAlpha).toBe(1);
      expect(ctx.globalCompositeOperation).toBe("source-over");
      ctx.fillStyle = "#00ff00";
      ctx.fillRect(20, 20, 1, 1);
    });
    expect(readPixel(p.skin, 20, 20)).toEqual([0, 255, 0, 255]);
    expect(readPixel(p.skin, 9, 12)[0]).toBe((110 * 0.95) | 0);

    const oldMap = inner.map;
    let disposed = false;
    const origDispose = oldMap!.dispose.bind(oldMap);
    oldMap!.dispose = () => {
      disposed = true;
      origDispose();
    };
    const hdSkin = makePixelCanvas(128, 128, [80, 90, 100, 255]);
    p.setFace("skin");
    p.paintSkinOverlay(null);
    p.setSkin(hdSkin);
    expect(disposed).toBe(true);
    expect(inner.map).not.toBe(oldMap);
    expect(inner.emissiveMap).toBe(inner.map);
    expect(outer.map).toBe(inner.map);
    expect(outer.emissiveMap).toBe(inner.map);
    expect(p.skin.canvas.width).toBe(128);
    expect(readPixel(p.skin, 100, 100)).toEqual([80, 90, 100, 255]);

    p.paintSkinOverlay((ctx: PixelContext, w: number, h: number) => {
      expect(w).toBe(128);
      expect(h).toBe(128);
      expect(ctx.globalAlpha).toBe(1);
      expect(ctx.globalCompositeOperation).toBe("source-over");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(100, 100, 1, 1);
    });
    expect(readPixel(p.skin, 100, 100)).toEqual([255, 255, 255, 255]);
    p.paintSkinOverlay(null);
    expect(readPixel(p.skin, 100, 100)).toEqual([80, 90, 100, 255]);
    expect(() => p.setSkin({ width: 0, height: 64 })).toThrow();
  });

  test("setSkin recolors gameFace eyelids, iris, brows, and mouth deterministically across scrubs and 128x128 HD skins", async () => {
    installPixelDocument();
    const template = await loadPlayerTemplate();

    const paintFaceSamples = (
      canvas: PixelCanvas,
      scale: number,
      cols: { skin: string; iris: string; hair: string; lip: string },
    ) => {
      const c = canvas.getContext();
      const setPx = (fx: number, fy: number, hex: string) => {
        c.fillStyle = hex;
        c.fillRect((8 + fx) * scale, (8 + fy) * scale, scale, scale);
      };
      setPx(1, 5, cols.skin);
      setPx(2, 4, cols.iris);
      setPx(3, 0, cols.hair);
      setPx(3, 6, cols.lip);
    };

    const skinA = makePixelCanvas(64, 64, [20, 20, 20, 255]);
    paintFaceSamples(skinA, 1, {
      skin: "#c88c64",
      iris: "#2266dd",
      hair: "#503020",
      lip: "#b05040",
    });

    const skinB = makePixelCanvas(128, 128, [10, 10, 10, 255]);
    paintFaceSamples(skinB, 2, {
      skin: "#5080c0",
      iris: "#22bb44",
      hair: "#ccaa22",
      lip: "#8833aa",
    });

    const p = await makePlayer(template, skinA, { face: "game" });
    const mats = getHeadFaceMaterials(p);
    const lidMat = mats.find((m) => m.polygonOffsetFactor === -4)!;
    const irisMat = mats.find(
      (m) =>
        m.polygonOffsetFactor === -2 &&
        m.color.getHexString() !== "efeee4" &&
        m.color.getHexString() !== "b9534f",
    )!;
    const browMat = mats.find((m) => !m.polygonOffset)!;
    const mouthMat = mats.find(
      (m) => m.polygonOffsetFactor === -1 && m.color.getHexString() !== "f4f4f4",
    )!;
    expect(lidMat).toBeDefined();
    expect(irisMat).toBeDefined();
    expect(browMat).toBeDefined();
    expect(mouthMat).toBeDefined();

    const expA = {
      lid: new THREE.Color("#c88c64").multiplyScalar(0.9).getHexString(),
      iris: new THREE.Color("#2266dd").getHexString(),
      brow: new THREE.Color("#503020").multiplyScalar(0.75).getHexString(),
      mouth: new THREE.Color("#b05040").multiplyScalar(0.35).getHexString(),
    };
    const expB = {
      lid: new THREE.Color("#5080c0").multiplyScalar(0.9).getHexString(),
      iris: new THREE.Color("#22bb44").getHexString(),
      brow: new THREE.Color("#ccaa22").multiplyScalar(0.75).getHexString(),
      mouth: new THREE.Color("#8833aa").multiplyScalar(0.35).getHexString(),
    };

    const assertAll = (exp: typeof expA) => {
      for (const [mat, want] of [
        [lidMat, exp.lid],
        [irisMat, exp.iris],
        [browMat, exp.brow],
        [mouthMat, exp.mouth],
      ] as const) {
        expect(mat.color.getHexString()).toBe(want);
        expect(mat.emissive.getHexString()).toBe(want);
      }
    };

    assertAll(expA);
    p.setSkin(skinB);
    assertAll(expB);
    p.setSkin(skinA);
    assertAll(expA);
  });

  test("makePlayer faceColors overrides selected game-face channels and persists across setSkin and lazy setFace", async () => {
    installPixelDocument();
    const rig = await loadPlayerTemplate();

    const makeDistinctSkin = (colors: {
      cheek: [number, number, number];
      iris: [number, number, number];
      brow: [number, number, number];
      mouth: [number, number, number];
    }) => {
      const c = makePixelCanvas(64, 64, [20, 20, 20, 255]);
      const setPx = (x: number, y: number, rgb: [number, number, number]) => {
        const i = (y * 64 + x) * 4;
        c.data[i] = rgb[0];
        c.data[i + 1] = rgb[1];
        c.data[i + 2] = rgb[2];
        c.data[i + 3] = 255;
      };
      setPx(9, 13, colors.cheek);
      setPx(10, 12, colors.iris);
      setPx(11, 8, colors.brow);
      setPx(11, 14, colors.mouth);
      return c;
    };

    const skinBald = makeDistinctSkin({
      cheek: [210, 160, 120],
      iris: [40, 110, 210],
      brow: [210, 160, 120],
      mouth: [180, 90, 80],
    });
    const skinNext = makeDistinctSkin({
      cheek: [140, 100, 80],
      iris: [30, 180, 90],
      brow: [240, 240, 240],
      mouth: [120, 40, 40],
    });

    const irisCol = new THREE.Color("#2288ee");
    const lazyFaceColors = { brow: "#3a2518", iris: irisCol };
    const p = await makePlayer(rig, skinBald, {
      face: "skin",
      faceColors: lazyFaceColors,
    });
    lazyFaceColors.brow = "#ff0000";
    irisCol.set("#00ff00");
    p.setFace("game");

    const pickMats = (player: Awaited<ReturnType<typeof makePlayer>>) => {
      const mats = getHeadFaceMaterials(player);
      return {
        lidMat: mats.find((m) => m.polygonOffsetFactor === -4)!,
        irisMat: mats.find(
          (m) =>
            m.polygonOffsetFactor === -2 &&
            m.color.getHexString() !== "efeee4" &&
            m.color.getHexString() !== "b9534f",
        )!,
        browMat: mats.find((m) => !m.polygonOffset)!,
        mouthMat: mats.find(
          (m) => m.polygonOffsetFactor === -1 && m.color.getHexString() !== "f4f4f4",
        )!,
      };
    };
    const expectMat = (mat: THREE.MeshStandardMaterial, hex: string) => {
      expect(mat.color.getHexString()).toBe(hex);
      expect(mat.emissive.getHexString()).toBe(hex);
    };

    const lazy = pickMats(p);
    expectMat(lazy.browMat, new THREE.Color("#3a2518").getHexString());
    expectMat(lazy.irisMat, new THREE.Color("#2288ee").getHexString());
    expectMat(lazy.lidMat, new THREE.Color("rgb(210,160,120)").multiplyScalar(0.9).getHexString());
    expectMat(lazy.mouthMat, new THREE.Color("rgb(180,90,80)").multiplyScalar(0.35).getHexString());

    p.setSkin(skinNext);
    expectMat(lazy.browMat, new THREE.Color("#3a2518").getHexString());
    expectMat(lazy.irisMat, new THREE.Color("#2288ee").getHexString());
    expectMat(lazy.lidMat, new THREE.Color("rgb(140,100,80)").multiplyScalar(0.9).getHexString());
    expectMat(lazy.mouthMat, new THREE.Color("rgb(120,40,40)").multiplyScalar(0.35).getHexString());

    const eagerPlayer = await makePlayer(rig, skinBald, {
      faceColors: { lid: "#aabbcc", mouth: 0x000000 },
    });
    const eager = pickMats(eagerPlayer);
    expectMat(eager.lidMat, new THREE.Color("#aabbcc").getHexString());
    expectMat(eager.mouthMat, "000000");
    expectMat(eager.irisMat, new THREE.Color("rgb(40,110,210)").getHexString());
    expectMat(
      eager.browMat,
      new THREE.Color("rgb(210,160,120)").multiplyScalar(0.75).getHexString(),
    );

    eagerPlayer.setSkin(skinNext);
    expectMat(eager.lidMat, new THREE.Color("#aabbcc").getHexString());
    expectMat(eager.mouthMat, "000000");
    expectMat(eager.irisMat, new THREE.Color("rgb(30,180,90)").getHexString());
    expectMat(
      eager.browMat,
      new THREE.Color("rgb(240,240,240)").multiplyScalar(0.75).getHexString(),
    );
  });

  const plainSkin = () => {
    const c = makePixelCanvas(64, 64, [200, 160, 120, 255]);
    c.getContext().clearRect(32, 0, 32, 16);
    return c;
  };

  test("faceColors.white colours the eye whites", async () => {
    installPixelDocument();
    const p = await makePlayer(await loadPlayerTemplate(), plainSkin(), {
      faceColors: { white: "#ddeeff" },
    });
    const faceMats = getHeadFaceMaterials(p);
    expect(faceMats.some((m) => m.color.getHexString() === "ddeeff")).toBe(true);
    expect(faceMats.some((m) => m.color.getHexString() === "f4f4f4")).toBe(false);
  });

  test("eyeWhite recolours the eye whites, and null brings back the film's faceColors.white", async () => {
    installPixelDocument();
    const p = await makePlayer(await loadPlayerTemplate(), plainSkin(), {
      faceColors: { white: "#ddeeff" },
    });
    const whites = () => getHeadFaceMaterials(p).map((m) => m.color.getHexString());
    p.eyeWhite("#ff99aa");
    expect(whites()).toContain("ff99aa");
    expect(whites()).not.toContain("ddeeff");
    p.eyeWhite(null);
    expect(whites()).toContain("ddeeff");
    expect(whites()).not.toContain("ff99aa");
  });

  test("tintParts multiplies a SKIN_UV part's pixels and the lids follow it, through setSkin until cleared", async () => {
    installPixelDocument();
    const p = await makePlayer(await loadPlayerTemplate(), plainSkin());
    p.tintParts({ head: "#ff8000" });
    expect(readPixel(p.skin, 12, 12)).toEqual([200, 80, 0, 255]);
    expect(readPixel(p.skin, 44, 12)).toEqual([0, 0, 0, 0]);
    expect(readPixel(p.skin, 24, 24)).toEqual([200, 160, 120, 255]);
    const lid = getHeadFaceMaterials(p).find((m) => m.polygonOffsetFactor === -4)!;
    expect(lid.color.getHexString()).toBe(
      new THREE.Color("rgb(200,80,0)").multiplyScalar(0.9).getHexString(),
    );
    p.setSkin(plainSkin());
    expect(readPixel(p.skin, 12, 12)).toEqual([200, 80, 0, 255]);
    p.tintParts(null);
    expect(readPixel(p.skin, 12, 12)).toEqual([200, 160, 120, 255]);
    expect(() => p.tintParts({ hands: "#fff" })).toThrow(/SKIN_UV/);
  });

  test("showParts keeps only the named parts and their overlay, hides the face, through setSkin until cleared", async () => {
    installPixelDocument();
    const p = await makePlayer(await loadPlayerTemplate(), plainSkin());
    const faceMats = getHeadFaceMaterials(p);
    const { inner } = getSkinMaterials(p);
    p.showParts(["armR"]);
    expect(readPixel(p.skin, 44, 24)).toEqual([200, 160, 120, 255]);
    expect(readPixel(p.skin, 44, 40)).toEqual([200, 160, 120, 255]);
    for (const [x, y] of [
      [12, 12],
      [24, 24],
      [36, 52],
      [4, 24],
      [24, 40],
    ] as const)
      expect(readPixel(p.skin, x, y)[3]).toBe(0);
    expect(inner.alphaTest).toBe(0.5);
    expect(faceMats.every((m) => !m.visible)).toBe(true);
    p.setSkin(plainSkin());
    expect(readPixel(p.skin, 24, 24)[3]).toBe(0);
    p.showParts(null);
    expect(readPixel(p.skin, 24, 24)).toEqual([200, 160, 120, 255]);
    expect(inner.alphaTest).toBe(0);
    expect(faceMats.every((m) => m.visible)).toBe(true);
    expect(() => p.showParts(["hand"])).toThrow(/head, body, armR, armL, legR, legL/);
  });

  test("SKIN_UV maps canonical 64x64 Steve UV rects for all 12 Layer-1 and Layer-2 boxes with zero overlap", () => {
    const parts = [
      "head",
      "hat",
      "body",
      "jacket",
      "armR",
      "sleeveR",
      "armL",
      "sleeveL",
      "legR",
      "pantR",
      "legL",
      "pantL",
    ] as const;
    const faces = ["top", "bottom", "right", "front", "left", "back"] as const;

    expect(SKIN_UV.head.front).toEqual([8, 8, 8, 8]);
    expect(SKIN_UV.hat.front).toEqual([40, 8, 8, 8]);
    expect(SKIN_UV.body.front).toEqual([20, 20, 8, 12]);
    expect(SKIN_UV.jacket.front).toEqual([20, 36, 8, 12]);
    expect(SKIN_UV.armR.front).toEqual([44, 20, 4, 12]);
    expect(SKIN_UV.sleeveR.front).toEqual([44, 36, 4, 12]);
    expect(SKIN_UV.armL.front).toEqual([36, 52, 4, 12]);
    expect(SKIN_UV.sleeveL.front).toEqual([52, 52, 4, 12]);
    expect(SKIN_UV.legR.front).toEqual([4, 20, 4, 12]);
    expect(SKIN_UV.pantR.front).toEqual([4, 36, 4, 12]);
    expect(SKIN_UV.legL.front).toEqual([20, 52, 4, 12]);
    expect(SKIN_UV.pantL.front).toEqual([4, 52, 4, 12]);

    const rects: Array<{ name: string; r: readonly [number, number, number, number] }> = [];
    for (const part of parts) {
      for (const face of faces) {
        const r = SKIN_UV[part][face];
        expect(r).toHaveLength(4);
        const [x, y, w, h] = r;
        expect(x).toBeGreaterThanOrEqual(0);
        expect(y).toBeGreaterThanOrEqual(0);
        expect(w).toBeGreaterThan(0);
        expect(h).toBeGreaterThan(0);
        expect(x + w).toBeLessThanOrEqual(64);
        expect(y + h).toBeLessThanOrEqual(64);
        rects.push({ name: `${part}.${face}`, r: [x, y, w, h] });
      }
    }

    for (let i = 0; i < rects.length; i++) {
      const [ax, ay, aw, ah] = rects[i]!.r;
      for (let j = i + 1; j < rects.length; j++) {
        const [bx, by, bw, bh] = rects[j]!.r;
        const overlap = ax < bx + bw && ax + aw > bx && ay < by + bh && ay + ah > by;
        expect(overlap, `${rects[i]!.name} overlaps ${rects[j]!.name}`).toBe(false);
      }
    }
  });

  test("full blink hides sclera/iris/pupil meshes and extends eyelid past both eye edges without leaving a 1px slit", async () => {
    installPixelDocument();
    const p = await makePlayer(await loadPlayerTemplate(), plainSkin());
    const faceMeshes: THREE.Mesh[] = [];
    p.g.traverse((o) => {
      const m = o as THREE.Mesh;
      if (
        m.isMesh &&
        !Array.isArray(m.material) &&
        (m.material as THREE.MeshStandardMaterial).polygonOffset
      ) {
        faceMeshes.push(m);
      }
    });
    const byOffset = (factor: number) =>
      faceMeshes.filter(
        (m) => (m.material as THREE.MeshStandardMaterial).polygonOffsetFactor === factor,
      );
    const whites = byOffset(-1).filter(
      (m) => (m.material as THREE.MeshStandardMaterial).color.getHexString() === "f4f4f4",
    );
    const irises = byOffset(-2).filter((m) => {
      const { width, height } = (m.geometry as THREE.PlaneGeometry).parameters;
      return Math.abs(width / height - 0.95) < 0.01;
    });
    const pupils = byOffset(-3);
    const lids = byOffset(-4);
    expect(whites).toHaveLength(2);
    expect(irises).toHaveLength(2);
    expect(pupils).toHaveLength(2);
    expect(lids).toHaveLength(4);

    p.face({ y: 0, tilt: 0, open: 1, squint: 0, pupil: 1, smile: 0 }, [0, 0, 0, 0], 1, [0, 0]);
    expect(whites.every((m) => !m.visible)).toBe(true);
    expect(irises.every((m) => !m.visible)).toBe(true);
    expect(pupils.every((m) => !m.visible)).toBe(true);
    const visibleLids = lids.filter((m) => m.visible);
    expect(visibleLids).toHaveLength(2);
    const whiteH =
      (whites[0]!.geometry as THREE.PlaneGeometry).parameters.height * whites[0]!.scale.y;
    const lidH =
      (visibleLids[0]!.geometry as THREE.PlaneGeometry).parameters.height * visibleLids[0]!.scale.y;
    expect(lidH).toBeGreaterThan(whiteH * 1.1);

    p.face({ y: 0, tilt: 0, open: 1, squint: 0, pupil: 1, smile: 0 }, [0, 0, 0, 0], 0, [0, 0]);
    expect(whites.every((m) => m.visible)).toBe(true);
    expect(irises.every((m) => m.visible)).toBe(true);
    expect(pupils.every((m) => m.visible)).toBe(true);
  });

  test("makePlayer attaches lowercase bones on g.userData.bones and showParts hides attached wearToonFace when head is hidden", async () => {
    installPixelDocument(true);
    const p = await makePlayer(await loadPlayerTemplate(), plainSkin());
    expect(p.g.userData.bones?.head).toBe(p.bones.head);
    expect(p.g.userData.bones?.handR).toBe(p.handR);
    expect(p.g.userData.bones?.handL).toBe(p.handL);

    const isWorldVisible = (o: THREE.Object3D) => {
      for (let cur: THREE.Object3D | null = o; cur; cur = cur.parent) {
        if (!cur.visible) return false;
      }
      return true;
    };

    const wear = wearToonFace(p, { derive: false, skin: false, face: "smitten" });
    expect(isWorldVisible(wear.mesh)).toBe(true);
    expect(isWorldVisible(wear.marks)).toBe(true);

    p.showParts(["armR", "armL"]);
    expect(isWorldVisible(wear.mesh)).toBe(false);
    expect(isWorldVisible(wear.marks)).toBe(false);

    wear.set("admiring");
    expect(isWorldVisible(wear.mesh)).toBe(false);
    expect(isWorldVisible(wear.marks)).toBe(false);

    p.showParts(null);
    expect(isWorldVisible(wear.mesh)).toBe(true);
    expect(isWorldVisible(wear.marks)).toBe(true);
    wear.dispose();

    const cleanWear = wearToonFace(p, { derive: false, skin: false, face: "deadpan", marks: false });
    expect(cleanWear.marks.visible).toBe(false);
    expect(cleanWear.face.extras).toEqual({});
    cleanWear.set("smitten");
    expect(cleanWear.marks.visible).toBe(false);
    expect(cleanWear.face.extras).toEqual({});
    cleanWear.dispose();
  });

  test("player.skin.canvas matches skinned mesh texture image for direct writers without GPU readbacks in redrawSkin", async () => {
    const readbacks = new WeakMap<PixelCanvas, number>();
    (globalThis as { document?: unknown }).document = {
      createElement: () => {
        const canvas = makePixelCanvas(64, 64);
        const origCtx = canvas.getContext();
        const origGetImageData = origCtx.getImageData.bind(origCtx);
        origCtx.getImageData = (x, y, w, h) => {
          readbacks.set(canvas, (readbacks.get(canvas) ?? 0) + 1);
          return origGetImageData(x, y, w, h);
        };
        return canvas;
      },
    };

    const p = await makePlayer(await loadPlayerTemplate(), plainSkin());
    const skinCanvas = p.skin.canvas as unknown as PixelCanvas;
    const matchedMaps = new Set<THREE.Texture>();
    const allSkinnedMeshes: THREE.SkinnedMesh[] = [];
    p.rig.traverse((o: THREE.Object3D) => {
      if (!(o as THREE.SkinnedMesh).isSkinnedMesh) return;
      const mesh = o as THREE.SkinnedMesh;
      allSkinnedMeshes.push(mesh);
      const map = (mesh.material as THREE.MeshStandardMaterial).map;
      if (map?.image === skinCanvas) matchedMaps.add(map);
    });

    expect(allSkinnedMeshes.length).toBeGreaterThan(0);
    expect(matchedMaps.size).toBeGreaterThan(0);
    for (const mesh of allSkinnedMeshes) {
      const mat = mesh.material as THREE.MeshStandardMaterial;
      expect(mat.map?.image).toBe(skinCanvas);
      expect(mat.emissiveMap?.image).toBe(skinCanvas);
    }

    expect(readbacks.get(skinCanvas) ?? 0).toBe(0);

    p.setFace("noeyes");
    p.tintParts({ body: "#804020" });
    p.paintSkinOverlay((ctx: PixelContext) => {
      ctx.getImageData(8, 8, 8, 8);
      ctx.fillStyle = "#123456";
      ctx.fillRect(10, 10, 1, 1);
    });
    p.showParts(["head", "body"]);
    p.setSkin(makePixelCanvas(128, 128, [180, 140, 100, 255]));

    expect(readbacks.get(skinCanvas) ?? 0).toBe(0);

    const { inner, outer } = getSkinMaterials(p);
    expect(inner.map?.image).toBe(skinCanvas);
    expect(outer.map?.image).toBe(skinCanvas);
    expect(skinCanvas.width).toBe(128);

    const mark = { data: new Uint8ClampedArray([123, 74, 110, 255]), width: 1 };
    p.skin.putImageData(mark, 16, 26);
    inner.map!.needsUpdate = true;

    const texImg = inner.map!.image as PixelCanvas;
    const idx = (26 * texImg.width + 16) * 4;
    expect([texImg.data[idx], texImg.data[idx + 1], texImg.data[idx + 2], texImg.data[idx + 3]]).toEqual([
      123, 74, 110, 255,
    ]);
  });
});
