import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

import { makePlayer, PX, SKIN_UV } from "../src/player";
import { colorsFromSkin, wearToonFace } from "../src/toon-face";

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

function makePixelCanvas(w = 64, h = 64, fill?: [number, number, number, number]) {
  let width = w,
    height = h,
    data = new Uint8ClampedArray(width * height * 4);
  if (fill) for (let i = 0; i < data.length; i += 4) data.set(fill, i);
  const stack: Array<[string, number, string]> = [];
  const canvas = {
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
    getContext: () => ctx,
  };
  const blend = (ti: number, sr: number, sg: number, sb: number, alpha: number, srcAlpha = 255) => {
    const mul = ctx.globalCompositeOperation === "multiply";
    const [r, g, b] = mul
      ? [sr, sg, sb].map((c, j) => Math.round((data[ti + j]! * c) / 255))
      : [sr, sg, sb];
    data[ti] = mul ? r! : Math.round(data[ti]! * (1 - alpha) + r! * alpha);
    data[ti + 1] = mul ? g! : Math.round(data[ti + 1]! * (1 - alpha) + g! * alpha);
    data[ti + 2] = mul ? b! : Math.round(data[ti + 2]! * (1 - alpha) + b! * alpha);
    if (!mul)
      data[ti + 3] = Math.round(
        Math.min(255, data[ti + 3]! * (1 - alpha) + srcAlpha * ctx.globalAlpha),
      );
  };
  const ctx = {
    canvas,
    fillStyle: "#000000",
    globalAlpha: 1,
    globalCompositeOperation: "source-over",
    save() {
      stack.push([this.fillStyle, this.globalAlpha, this.globalCompositeOperation]);
    },
    restore() {
      const s = stack.pop();
      if (s) [this.fillStyle, this.globalAlpha, this.globalCompositeOperation] = s;
    },
    clearRect(x: number, y: number, rw: number, rh: number) {
      for (let py = Math.max(0, y); py < Math.min(height, y + rh); py++)
        for (let px = Math.max(0, x); px < Math.min(width, x + rw); px++)
          data.fill(0, (py * width + px) * 4, (py * width + px) * 4 + 4);
    },
    fillRect(x: number, y: number, rw: number, rh: number) {
      const [r, g, b, a] = parseColor(this.fillStyle);
      const alpha = Math.max(0, Math.min(1, this.globalAlpha)) * (a / 255);
      for (let py = Math.max(0, y); py < Math.min(height, y + rh); py++)
        for (let px = Math.max(0, x); px < Math.min(width, x + rw); px++)
          blend((py * width + px) * 4, r, g, b, alpha);
    },
    drawImage(
      src: { width: number; height: number; data: Uint8ClampedArray },
      dx: number,
      dy: number,
    ) {
      const alpha = Math.max(0, Math.min(1, this.globalAlpha));
      for (let py = 0; py < src.height; py++) {
        const ty = py + dy;
        if (ty < 0 || ty >= height) continue;
        for (let px = 0; px < src.width; px++) {
          const tx = px + dx;
          if (tx < 0 || tx >= width) continue;
          const si = (py * src.width + px) * 4;
          blend(
            (ty * width + tx) * 4,
            src.data[si]!,
            src.data[si + 1]!,
            src.data[si + 2]!,
            (src.data[si + 3]! / 255) * alpha,
            src.data[si + 3]!,
          );
        }
      }
    },
    getImageData(x: number, y: number, rw: number, rh: number) {
      const out = new Uint8ClampedArray(rw * rh * 4);
      for (let py = 0; py < rh; py++)
        for (let px = 0; px < rw; px++)
          out.set(
            data.subarray(((y + py) * width + x + px) * 4, ((y + py) * width + x + px) * 4 + 4),
            (py * rw + px) * 4,
          );
      return { data: out, width: rw };
    },
    putImageData(img: { data: Uint8ClampedArray; width: number }, x: number, y: number) {
      const rh = img.data.length / 4 / img.width;
      for (let py = 0; py < rh; py++)
        for (let px = 0; px < img.width; px++)
          data.set(
            img.data.subarray((py * img.width + px) * 4, (py * img.width + px) * 4 + 4),
            ((y + py) * width + x + px) * 4,
          );
    },
  };
  return canvas;
}

type PixelContext = ReturnType<ReturnType<typeof makePixelCanvas>["getContext"]>;

const readPixel = (ctx: PixelContext, x: number, y: number) => [
  ...ctx.getImageData(x, y, 1, 1).data,
];

async function loadPlayerTemplate(): Promise<THREE.Object3D> {
  const vaultRoot = process.env.MC_VAULT_ROOT;
  const glbPath = vaultRoot ? join(vaultRoot, "mcprep/player.glb") : null;
  if (glbPath && existsSync(glbPath)) {
    const buf = readFileSync(glbPath);
    const gltf = await new Promise<{ scene: THREE.Object3D }>((res, rej) =>
      new GLTFLoader().parse(
        buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
        "",
        res,
        rej,
      ),
    );
    return gltf.scene;
  }
  const template = new THREE.Group();
  const byName: Record<string, THREE.Bone> = {};
  const rigTree =
    "center,,0,12,0 Body,center,0,0,0 Chest,Body,0,6,0 Head,Chest,0,6,0 ArmLeftUpper,Chest,6,4,0 ArmLeftLower,ArmLeftUpper,0,-6,0 ArmRightUpper,Chest,-6,4,0 ArmRightLower,ArmRightUpper,0,-6,0 LegLeftUpper,center,2,0,0 LegLeftLower,LegLeftUpper,0,-6,0 LegRightUpper,center,-2,0,0 LegRightLower,LegRightUpper,0,-6,0";
  for (const row of rigTree.split(" ")) {
    const [name, parent, x, y, z] = row.split(",");
    const b = new THREE.Bone();
    b.name = name!;
    b.position.set(+x! * PX, +y! * PX, +z! * PX);
    (parent ? byName[parent]! : template).add(b);
    byName[name!] = b;
  }
  const bones = Object.values(byName);
  for (const [name, size] of [
    ["BodyMesh", 8 * PX],
    ["BodyLayer2", 8.5 * PX],
  ] as const) {
    const geo = new THREE.BoxGeometry(size, size, size).translate(0, 28 * PX, 0);
    const n = geo.attributes.position.count,
      si = new Uint16Array(n * 4),
      sw = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) [si[i * 4], sw[i * 4]] = [3, 1];
    geo.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(si, 4));
    geo.setAttribute("skinWeight", new THREE.Float32BufferAttribute(sw, 4));
    const mesh = new THREE.SkinnedMesh(geo, new THREE.MeshStandardMaterial());
    mesh.name = name;
    mesh.bind(new THREE.Skeleton(bones));
    template.add(mesh);
  }
  return template;
}

const prevDoc = (globalThis as { document?: unknown }).document;
afterEach(() => ((globalThis as { document?: unknown }).document = prevDoc));

function installPixelDocument(drawToon = false, onGetImageData?: (c: unknown) => void) {
  (globalThis as { document?: unknown }).document = {
    createElement: () => {
      const canvas = makePixelCanvas(64, 64);
      const rawCtx = canvas.getContext();
      if (onGetImageData) {
        const orig = rawCtx.getImageData.bind(rawCtx);
        rawCtx.getImageData = (x, y, w, h) => (onGetImageData(canvas), orig(x, y, w, h));
      }
      if (!drawToon) return canvas;
      const ctx = new Proxy(rawCtx, {
        get: (t, k) => (Reflect.has(t, k) ? Reflect.get(t, k) : () => ({ addColorStop() {} })),
      });
      canvas.getContext = () => ctx;
      return canvas;
    },
  };
}

function getSkinMaterials(player: Awaited<ReturnType<typeof makePlayer>>) {
  let inner: THREE.MeshStandardMaterial | undefined, outer: THREE.MeshStandardMaterial | undefined;
  player.rig.traverse((o) => {
    if (!(o as THREE.SkinnedMesh).isSkinnedMesh) return;
    const m = (o as THREE.SkinnedMesh).material as THREE.MeshStandardMaterial;
    if (/Layer2/.test(o.name)) outer = m;
    else inner = m;
  });
  return { inner: inner!, outer: outer! };
}

function getHeadFaceMaterials(player: Awaited<ReturnType<typeof makePlayer>>) {
  const mats: THREE.MeshStandardMaterial[] = [];
  player.bones.head.traverse((o) => {
    const m = (o as THREE.Mesh).material;
    if ((o as THREE.Mesh).isMesh && m instanceof THREE.MeshStandardMaterial) mats.push(m);
  });
  return mats;
}

const plainSkin = () => {
  const c = makePixelCanvas(64, 64, [200, 160, 120, 255]);
  c.getContext().clearRect(32, 0, 32, 16);
  return c;
};

describe("mc-actor player rig primitives", () => {
  test("face: 'skin', emissive glow clamping, and blink height coverage", async () => {
    installPixelDocument();
    const template = await loadPlayerTemplate();
    const baseSkin = makePixelCanvas(64, 64, [210, 170, 140, 255]);

    const skinOnly = await makePlayer(template, baseSkin, { face: "skin" });
    expect(skinOnly.bones.head.children.filter((c) => (c as THREE.Mesh).isMesh)).toHaveLength(0);

    const gamePlayer = await makePlayer(template, baseSkin, { glow: 0.5, face: "game" });
    const headMeshes = gamePlayer.bones.head.children.filter((c) => (c as THREE.Mesh).isMesh);
    expect(headMeshes.length).toBeGreaterThan(5);
    const whiteEmissive = (pl: typeof gamePlayer) =>
      getHeadFaceMaterials(pl).find((m) => m.color.getHexString() === "f4f4f4")!.emissiveIntensity;
    expect(whiteEmissive(gamePlayer)).toBeLessThanOrEqual(0.08);
    expect(whiteEmissive(await makePlayer(template, baseSkin, { glow: 0, face: "game" }))).toBe(0);

    const byOffset = (f: number) =>
      (headMeshes as THREE.Mesh[]).filter(
        (m) =>
          !Array.isArray(m.material) &&
          (m.material as THREE.MeshStandardMaterial).polygonOffsetFactor === f,
      );
    const isWhite = (m: THREE.Mesh) =>
      (m.material as THREE.MeshStandardMaterial).color.getHexString() === "f4f4f4";
    const whites = byOffset(-1).filter(isWhite);
    const lids = byOffset(-4);
    const mood = { y: 0, tilt: 0, open: 1, squint: 0, pupil: 1, smile: 0 };
    const meshH = (m: THREE.Mesh) =>
      (m.geometry as THREE.PlaneGeometry).parameters.height * m.scale.y;
    gamePlayer.face(mood, [0, 0, 0, 0], 1, [0, 0]);
    expect(whites.every((m) => !m.visible)).toBe(true);
    const visibleLids = lids.filter((m) => m.visible);
    expect(visibleLids).toHaveLength(2);
    expect(meshH(visibleLids[0]!)).toBeGreaterThan(meshH(whites[0]!) * 1.1);
    gamePlayer.face(mood, [0, 0, 0, 0], 0, [0, 0]);
    expect(whites.every((m) => m.visible)).toBe(true);

    gamePlayer.setFace("skin");
    expect(headMeshes.every((m) => !m.visible)).toBe(true);
    expect(readPixel(gamePlayer.skin, 9, 12)).toEqual([210, 170, 140, 255]);
  });

  test("wearToonFace mounts identically on posed/resting heads, preserves overlays, and rolls back invalid presets", async () => {
    installPixelDocument(true);
    const template = await loadPlayerTemplate();
    const base = makePixelCanvas(64, 64, [210, 170, 140, 255]);
    const rest = await makePlayer(template, base, { face: "skin" });
    const posed = await makePlayer(template, base, { face: "skin" });
    posed.setPose({ root: { x: 0.5, ry: 20 }, head: [15, 35, -12] });
    const dot = (c: PixelContext, x: number, y: number, fill: string) => {
      c.fillStyle = fill;
      c.fillRect(x, y, 1, 1);
    };
    posed.paintSkinOverlay((c) => dot(c, 8, 8, "#ff00ff"));

    const ref = wearToonFace(rest, { derive: false, skin: false });
    const worn = wearToonFace(posed, { derive: false, skin: false });
    expect(worn.mesh.position.distanceTo(ref.mesh.position)).toBeLessThan(1e-6);
    expect(worn.mesh.quaternion.angleTo(ref.mesh.quaternion)).toBeLessThan(1e-6);

    const before = worn.face;
    expect(() => worn.set({ extras: { sparkels: 1 } })).toThrow("sparkels");
    expect(worn.face).toEqual(before);
    ref.dispose();
    worn.dispose();
    expect(readPixel(posed.skin, 8, 8)).toEqual([255, 0, 255, 255]);

    const irisCanvas = makePixelCanvas(64, 64, [170, 114, 89, 255]);
    const ctx = irisCanvas.getContext();
    dot(ctx, 9, 12, "#ffffff");
    dot(ctx, 10, 12, "#523d89");
    const irisHex = colorsFromSkin(ctx as unknown as CanvasRenderingContext2D).iris;
    const hsl = new THREE.Color(irisHex).getHSL({ h: 0, s: 0, l: 0 }, THREE.SRGBColorSpace);
    expect(hsl.l).toBeLessThan(0.45);
    expect(hsl.h).toBeGreaterThan(0.62);
  });

  test("holdProp mounts inside wrist groups and prunes emptied wrists on remount", async () => {
    installPixelDocument();
    const p = await makePlayer(await loadPlayerTemplate(), plainSkin(), { face: "skin" });
    p.g.updateMatrixWorld(true);
    expect(p.handR.getWorldScale(new THREE.Vector3()).x).toBeCloseTo(1, 5);

    const prop = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.2, 0.1));
    const wristR = p.holdProp("R", prop, { pos: [0.05, -0.1, 0.2], rot: [0.5, 0.25, 0] });
    expect(wristR.parent === p.handR && prop.parent === wristR).toBe(true);

    const wristL = p.holdProp("L", prop);
    expect(
      wristL.parent === p.handL && wristR.parent === null && p.handR.children.length === 0,
    ).toBe(true);
    expect(() => p.holdProp("X" as "R", prop)).toThrow();
  });

  test("paintSkinOverlay and setSkin composite deterministically across scrubs, Layer2 sync, and resizes", async () => {
    installPixelDocument();
    const p = await makePlayer(
      await loadPlayerTemplate(),
      makePixelCanvas(64, 64, [200, 160, 120, 255]),
      { face: "skin" },
    );
    const { inner, outer } = getSkinMaterials(p);

    p.skin.globalAlpha = 0.1;
    p.skin.globalCompositeOperation = "multiply";
    p.paintSkinOverlay((ctx: PixelContext) => {
      expect(ctx.globalAlpha).toBe(1);
      ctx.fillStyle = "#ff0000";
      ctx.fillRect(10, 10, 2, 2);
    });
    expect(outer.map).toBe(inner.map);
    expect(readPixel(p.skin, 10, 10)).toEqual([255, 0, 0, 255]);

    p.paintSkinOverlay(null);
    expect(readPixel(p.skin, 10, 10)).toEqual([200, 160, 120, 255]);

    const oldMap = inner.map!;
    let disposed = false;
    const origDispose = oldMap.dispose.bind(oldMap);
    oldMap.dispose = () => {
      disposed = true;
      origDispose();
    };
    p.setSkin(makePixelCanvas(64, 64, [110, 140, 170, 255]));
    expect([disposed, inner.map === oldMap]).toEqual([false, true]);

    p.setSkin(makePixelCanvas(128, 128, [80, 90, 100, 255]));
    expect(disposed).toBe(true);
    expect(inner.map !== oldMap && outer.emissiveMap === inner.map).toBe(true);
    expect(p.skin.canvas.width).toBe(128);
    expect(() => p.setSkin({ width: 0, height: 64 })).toThrow();
  });

  test("setSkin recolors gameFace and respects cloned faceColors across lazy setFace and eyeWhite", async () => {
    installPixelDocument();
    const makeFaceSkin = (cheek: [number, number, number], iris: [number, number, number]) => {
      const c = makePixelCanvas(64, 64, [20, 20, 20, 255]);
      const setPx = (x: number, y: number, rgb: [number, number, number]) =>
        c.data.set([...rgb, 255], (y * 64 + x) * 4);
      setPx(9, 13, cheek);
      setPx(10, 12, iris);
      setPx(11, 8, [80, 48, 32]);
      setPx(11, 14, [176, 80, 64]);
      return c;
    };

    const irisCol = new THREE.Color("#2288ee");
    const faceColors = { brow: "#3a2518", iris: irisCol, white: "#ddeeff" };
    const p = await makePlayer(
      await loadPlayerTemplate(),
      makeFaceSkin([210, 160, 120], [40, 110, 210]),
      { face: "skin", faceColors },
    );
    faceColors.brow = "#ff0000";
    irisCol.set("#00ff00");
    p.setFace("game");

    const mats = getHeadFaceMaterials(p);
    const lidMat = mats.find((m) => m.polygonOffsetFactor === -4)!;
    const irisMat = mats.find(
      (m) => m.polygonOffsetFactor === -2 && !["efeee4", "b9534f"].includes(m.color.getHexString()),
    )!;
    const browMat = mats.find((m) => !m.polygonOffset)!;
    expect(browMat.color.getHexString()).toBe("3a2518");
    expect(irisMat.color.getHexString()).toBe("2288ee");
    expect(mats.some((m) => m.color.getHexString() === "ddeeff")).toBe(true);

    p.setSkin(makeFaceSkin([140, 100, 80], [30, 180, 90]));
    expect(browMat.color.getHexString()).toBe("3a2518");
    expect(lidMat.color.getHexString()).toBe(
      new THREE.Color("rgb(140,100,80)").multiplyScalar(0.9).getHexString(),
    );

    p.eyeWhite("#ff99aa");
    expect(getHeadFaceMaterials(p).map((m) => m.color.getHexString())).toContain("ff99aa");
    p.eyeWhite(null);
    expect(getHeadFaceMaterials(p).map((m) => m.color.getHexString())).toContain("ddeeff");
  });

  test("tintParts and showParts isolate/recolor skin parts, hide toon face, and validate part names", async () => {
    installPixelDocument(true);
    const p = await makePlayer(await loadPlayerTemplate(), plainSkin());
    p.tintParts({ head: "#ff8000" });
    expect(readPixel(p.skin, 12, 12)).toEqual([200, 80, 0, 255]);
    expect(readPixel(p.skin, 24, 24)).toEqual([200, 160, 120, 255]);
    p.tintParts(null);
    expect(readPixel(p.skin, 12, 12)).toEqual([200, 160, 120, 255]);
    expect(() => p.tintParts({ hands: "#fff" })).toThrow(/SKIN_UV/);

    const gameFaceMats = getHeadFaceMaterials(p);
    p.showParts(["armR"]);
    expect(readPixel(p.skin, 44, 24)).toEqual([200, 160, 120, 255]);
    expect(readPixel(p.skin, 12, 12)[3]).toBe(0);
    expect(getSkinMaterials(p).inner.alphaTest).toBe(0.5);
    expect(gameFaceMats.every((m) => !m.visible)).toBe(true);

    const wear = wearToonFace(p, { derive: false, skin: false, face: "smitten" });
    expect(wear.mesh.visible).toBe(false);
    p.showParts(null);
    expect(getSkinMaterials(p).inner.alphaTest).toBe(0);
    expect(wear.mesh.visible).toBe(true);
    wear.dispose();
    p.setFace("game");
    expect(gameFaceMats.every((m) => m.visible)).toBe(true);
    expect(() => p.showParts(["hand"])).toThrow(/head, body, armR, armL, legR, legL/);
  });

  test("SKIN_UV boxes stay inside 64x64 with zero overlap", () => {
    const rects: Array<{ name: string; r: readonly [number, number, number, number] }> = [];
    for (const [part, box] of Object.entries(SKIN_UV)) {
      for (const [face, r] of Object.entries(box)) {
        const [x, y, w, h] = r;
        expect(x >= 0 && y >= 0 && w > 0 && h > 0 && x + w <= 64 && y + h <= 64).toBe(true);
        rects.push({ name: `${part}.${face}`, r });
      }
    }
    for (let i = 0; i < rects.length; i++) {
      const [ax, ay, aw, ah] = rects[i]!.r;
      for (let j = i + 1; j < rects.length; j++) {
        const [bx, by, bw, bh] = rects[j]!.r;
        const hit = ax < bx + bw && ax + aw > bx && ay < by + bh && ay + ah > by;
        expect(hit, `${rects[i]!.name} overlaps ${rects[j]!.name}`).toBe(false);
      }
    }
  });

  test("player.skin.canvas matches skinned mesh texture image for direct writers without GPU readbacks in redrawSkin", async () => {
    type PixelCanvas = ReturnType<typeof makePixelCanvas>;
    const readbacks = new WeakMap<PixelCanvas, number>();
    installPixelDocument(false, (c) =>
      readbacks.set(c as PixelCanvas, (readbacks.get(c as PixelCanvas) ?? 0) + 1),
    );

    const p = await makePlayer(await loadPlayerTemplate(), plainSkin());
    const skinCanvas = p.skin.canvas as unknown as PixelCanvas;
    let meshCount = 0;
    p.rig.traverse((o: THREE.Object3D) => {
      if (!(o as THREE.SkinnedMesh).isSkinnedMesh) return;
      meshCount++;
      const mt = (o as THREE.SkinnedMesh).material as THREE.MeshStandardMaterial;
      expect(mt.map?.image === skinCanvas && mt.emissiveMap?.image === skinCanvas).toBe(true);
    });
    expect(meshCount).toBeGreaterThan(0);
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
    expect(inner.map?.image === skinCanvas && outer.map?.image === skinCanvas).toBe(true);
    expect(skinCanvas.width).toBe(128);
    p.skin.putImageData({ data: new Uint8ClampedArray([123, 74, 110, 255]), width: 1 }, 16, 26);
    inner.map!.needsUpdate = true;
    const texImg = inner.map!.image as PixelCanvas;
    const idx = (26 * texImg.width + 16) * 4;
    expect(Array.from(texImg.data.subarray(idx, idx + 4))).toEqual([123, 74, 110, 255]);
  });
});
