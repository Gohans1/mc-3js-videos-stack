import { describe, expect, it } from "bun:test";
import * as THREE from "three";

import {
  createCanvas,
  createCanvasTexture,
  createPaperSheet,
  createPhotoPrint,
  createPhotoSnapshot,
  createSoftSnapshot,
  drawPaperGrain,
  drawStamp,
  drawTextLines,
  drawWrappedText,
} from "../src/canvas";
import { compileOrbitKeys, fstopFor, orbitPoint } from "../src/orbit";

function makePixelContext(w: number, h: number) {
  const buffer = new Uint8ClampedArray(w * h * 4);
  const texts: { text: string; x: number; y: number }[] = [];
  const rects: { x: number; y: number; w: number; h: number }[] = [];
  let savedDepth = 0;
  let arcs = 0;
  const ctx = {
    fillStyle: "#000000",
    strokeStyle: "#000000",
    lineWidth: 1,
    font: "12px sans-serif",
    textAlign: "left",
    textBaseline: "alphabetic",
    filter: "none",
    save() {
      savedDepth++;
    },
    restore() {
      savedDepth--;
    },
    translate() {},
    rotate() {},
    beginPath() {},
    arc() {
      arcs++;
    },
    stroke() {},
    fillRect(x: number, y: number, rw: number, rh: number) {
      rects.push({ x, y, w: rw, h: rh });
      if (this.fillStyle === "#d6d2c8") buffer.fill(210);
    },
    strokeRect(x: number, y: number, rw: number, rh: number) {
      rects.push({ x, y, w: rw, h: rh });
    },
    createImageData(iw: number, ih: number) {
      return { data: new Uint8ClampedArray(iw * ih * 4), width: iw, height: ih };
    },
    getImageData() {
      const copy = new Uint8ClampedArray(buffer.length);
      copy.set(buffer);
      return { data: copy, width: w, height: h };
    },
    putImageData(img: { data: Uint8ClampedArray }) {
      buffer.set(img.data);
    },
    measureText(text: string) {
      return { width: text.length * 10 };
    },
    fillText(text: string, x: number, y: number) {
      texts.push({ text, x, y });
    },
    drawImage() {},
  };
  return {
    ctx: ctx as unknown as CanvasRenderingContext2D,
    buffer,
    texts,
    rects,
    getState: () => ({ savedDepth, arcs }),
  };
}

describe("canvas helpers & textures", () => {
  it("creates CanvasLike in headless Bun and clamps CanvasTexture dimensions to maxPx", () => {
    const c = createCanvas(128, 64);
    expect(c.width).toBe(128);
    expect(c.height).toBe(64);
    expect(c.getContext("2d")).not.toBeNull();

    let drawnW = 0;
    let drawnH = 0;
    const tex = createCanvasTexture(
      4,
      2,
      (_ctx, w, h) => {
        drawnW = w;
        drawnH = h;
      },
      { pxPerM: 1400, maxPx: 1024, repeat: [2, 3], srgb: true },
    );
    expect(drawnW).toBe(1024);
    expect(drawnH).toBe(512);
    expect(tex.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(tex.wrapS).toBe(THREE.RepeatWrapping);
    expect(tex.repeat.toArray()).toEqual([2, 3]);
    tex.dispose();
  });

  it("draws deterministic grain, wrapped text, text lines, and stamps", () => {
    const a = makePixelContext(8, 8);
    const b = makePixelContext(8, 8);
    const c = makePixelContext(8, 8);
    drawPaperGrain(a.ctx, 8, 8, { seed: 42, amplitude: 20 });
    drawPaperGrain(b.ctx, 8, 8, { seed: 42, amplitude: 20 });
    drawPaperGrain(c.ctx, 8, 8, { seed: 99, amplitude: 20 });
    expect(a.buffer).toEqual(b.buffer);
    expect(a.buffer).not.toEqual(c.buffer);

    drawTextLines(a.ctx, 10, 20, 100, 4, 12, { seed: 7 });
    expect(a.rects.length).toBe(5);

    const endY = drawWrappedText(a.ctx, "alpha beta gamma delta", 10, 10, 95, 16);
    expect(a.texts.length).toBeGreaterThanOrEqual(2);
    expect(endY).toBe(10 + a.texts.length * 16);

    const cjkEndY = drawWrappedText(a.ctx, "業務委託契約書", 10, 10, 35, 14);
    expect(cjkEndY).toBeGreaterThan(24);

    drawStamp(a.ctx, "APPROVED", 50, 50, { shape: "circle", radius: 24 });
    drawStamp(a.ctx, "URGENT", 50, 120, { shape: "rect", width: 80, height: 30 });
    expect(a.getState().savedDepth).toBe(0);
    expect(a.getState().arcs).toBe(1);
  });

  it("builds curled paper sheets and grounded photo prints", () => {
    const sheet = createPaperSheet(0.21, 0.297, () => {}, {
      curl: 0.01,
      curlSegments: 8,
      emissiveIntensity: 0.3,
    });
    const pos = sheet.geometry.getAttribute("position") as THREE.BufferAttribute;
    let centerZ = 0;
    let edgeZ = 0;
    for (let i = 0; i < pos.count; i++) {
      const x = Math.abs(pos.getX(i));
      if (x < 1e-4) centerZ = pos.getZ(i);
      if (x > 0.1) edgeZ = Math.max(edgeZ, pos.getZ(i));
    }
    expect(centerZ).toBeCloseTo(0, 5);
    expect(edgeZ).toBeCloseTo(0.01, 4);
    const mat = sheet.material as THREE.MeshStandardMaterial;
    expect(mat.side).toBe(THREE.DoubleSide);
    expect(mat.emissiveIntensity).toBe(0.3);

    const print = createPhotoPrint(mat.map!, 0.15, 0.1, { border: 0.01, thickness: 0.004 });
    const bounds = new THREE.Box3().setFromObject(print);
    expect(bounds.min.y).toBeCloseTo(0, 5);
    expect(bounds.max.y).toBeGreaterThan(0.004);
    const cardMat = (print.children[0] as THREE.Mesh).material as THREE.MeshStandardMaterial;
    const srgbCard = cardMat.color.clone().convertLinearToSRGB();
    expect(Math.max(srgbCard.r, srgbCard.g, srgbCard.b)).toBeLessThanOrEqual(0.85);
    mat.map!.dispose();
    mat.dispose();
    sheet.geometry.dispose();
  });

  it("renders photo snapshots while restoring renderer target and shadow state", async () => {
    const initialTarget = new THREE.WebGLRenderTarget(16, 16);
    let currentTarget: THREE.WebGLRenderTarget | null = initialTarget;
    let renderedSize = [0, 0];
    const fakeRenderer = {
      capabilities: { getMaxAnisotropy: () => 8 },
      shadowMap: { enabled: true },
      getRenderTarget: () => currentTarget,
      setRenderTarget(t: THREE.WebGLRenderTarget | null) {
        currentTarget = t;
      },
      clear() {},
      render(_scene: THREE.Scene, cam: THREE.PerspectiveCamera) {
        if (currentTarget) renderedSize = [currentTarget.width, currentTarget.height];
        expect(cam.position.z).toBeGreaterThan(0);
      },
      readRenderTargetPixels(
        _rt: THREE.WebGLRenderTarget,
        _x: number,
        _y: number,
        w: number,
        h: number,
        dst: Uint8Array,
      ) {
        dst.fill(180);
        expect(dst.length).toBe(w * h * 4);
      },
    } as unknown as THREE.WebGLRenderer;

    const snap = await createPhotoSnapshot(fakeRenderer, 120, 80, () => {
      const cam = new THREE.PerspectiveCamera(40, 1.5, 0.1, 20);
      cam.position.set(0, 1, 2);
      return cam;
    });
    expect(renderedSize).toEqual([120, 80]);
    expect(currentTarget).toBe(initialTarget);
    expect(fakeRenderer.shadowMap.enabled).toBe(true);
    expect(snap.texture.colorSpace).toBe(THREE.SRGBColorSpace);
    snap.dispose();

    const soft = await createSoftSnapshot(fakeRenderer, 100, 60, 4, () => {
      const cam = new THREE.PerspectiveCamera(40, 100 / 60, 0.1, 20);
      cam.position.set(0, 1, 2);
      return cam;
    });
    expect(renderedSize).toEqual([124, 84]);
    expect(currentTarget).toBe(initialTarget);
    expect(fakeRenderer.shadowMap.enabled).toBe(true);
    soft.dispose();
    initialTarget.dispose();
  });
});

describe("orbitPoint, fstopFor & compileOrbitKeys", () => {
  it("computes spherical orbit coordinates, monotonic fstops, and canonical cam rows", () => {
    const front = orbitPoint([1, 2, 3], 0, 0, 5);
    expect(front[0]).toBeCloseTo(1, 5);
    expect(front[1]).toBeCloseTo(2, 5);
    expect(front[2]).toBeCloseTo(8, 5);

    const right = orbitPoint([0, 0, 0], 90, 0, 4);
    expect(right[0]).toBeCloseTo(4, 5);
    expect(right[2]).toBeCloseTo(0, 5);

    const top = orbitPoint([0, 1, 0], 45, 90, 3);
    expect(top[1]).toBeCloseTo(4, 5);

    expect(fstopFor(0.2, { minFstop: 2, maxFstop: 11 })).toBe(2);
    expect(fstopFor(3, { minFstop: 2, maxFstop: 11, scale: 1.5 })).toBe(4.5);
    expect(fstopFor(20, { minFstop: 2, maxFstop: 11 })).toBe(11);
    expect(fstopFor(4)).toBeGreaterThanOrEqual(fstopFor(1));

    const compiled = compileOrbitKeys([
      {
        t: 0,
        look: [0, 1.5, 0],
        azDeg: 0,
        elDeg: 0,
        dist: 2,
        fov: 35,
        autoFstop: true,
        cut: true,
        ease: "out",
      },
      {
        t: 2.5,
        look: { target: "hero.head", offset: [0, 0.1, 0], space: "world" },
        azDeg: 90,
        elDeg: 0,
        dist: 1.5,
        fstop: 2.8,
        motion: "orbit",
        focus: "hero.head",
      },
    ]);

    expect(compiled.length).toBe(2);
    expect(compiled[0]).toEqual({
      t: 0,
      p: [0, 1.5, 2],
      l: [0, 1.5, 0],
      fov: 35,
      fstop: 3.2,
      ease: "out",
      cut: true,
    });
    expect(compiled[1]).toEqual({
      t: 2.5,
      p: { target: "hero.head", offset: [1.5, 0.1, 0], space: "world" },
      l: { target: "hero.head", offset: [0, 0.1, 0], space: "world" },
      fstop: 2.8,
      motion: "orbit",
      focus: "hero.head",
    });

    expect(() =>
      compileOrbitKeys([
        { t: 2, look: [0, 0, 0], azDeg: 0, elDeg: 0, dist: 2 },
        { t: 2, look: [0, 0, 0], azDeg: 10, elDeg: 0, dist: 2 },
      ]),
    ).toThrow(/strictly increasing/i);

    expect(() =>
      compileOrbitKeys([{ t: 0, look: [0, 0, 0], azDeg: 0, elDeg: 0, dist: -1 }]),
    ).toThrow(/invalid spherical/i);
  });
});
