import * as THREE from "three";

import { mulberry32 } from "./random";

export interface CanvasLike {
  width: number;
  height: number;
  getContext: (contextId: "2d") => CanvasRenderingContext2D | null;
}

export type CanvasDraw = (ctx: CanvasRenderingContext2D, width: number, height: number) => void;

function createFallbackCanvas(width: number, height: number): CanvasLike {
  const pixels = new Uint8ClampedArray(width * height * 4);
  const noop = (): void => {};
  const gradient = () => ({ addColorStop: noop });
  const ctx = {
    fillStyle: "#000000",
    strokeStyle: "#000000",
    lineWidth: 1,
    lineCap: "butt" as CanvasLineCap,
    lineJoin: "miter" as CanvasLineJoin,
    font: "10px sans-serif",
    textAlign: "left" as CanvasTextAlign,
    textBaseline: "alphabetic" as CanvasTextBaseline,
    globalAlpha: 1,
    filter: "none",
    shadowBlur: 0,
    shadowColor: "rgba(0,0,0,0)",
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    fillRect: noop,
    strokeRect: noop,
    clearRect: noop,
    beginPath: noop,
    closePath: noop,
    moveTo: noop,
    lineTo: noop,
    arc: noop,
    ellipse: noop,
    quadraticCurveTo: noop,
    bezierCurveTo: noop,
    rect: noop,
    fill: noop,
    stroke: noop,
    clip: noop,
    save: noop,
    restore: noop,
    translate: noop,
    rotate: noop,
    scale: noop,
    setTransform: noop,
    resetTransform: noop,
    fillText: noop,
    strokeText: noop,
    drawImage: noop,
    measureText: (text: string) => ({ width: text.length * 8 }),
    createLinearGradient: gradient,
    createRadialGradient: gradient,
    createImageData: (w: number, h: number) => {
      const iw = Math.max(1, Math.round(w));
      const ih = Math.max(1, Math.round(h));
      return { data: new Uint8ClampedArray(iw * ih * 4), width: iw, height: ih };
    },
    getImageData: (_x: number, _y: number, w: number, h: number) => {
      const iw = Math.max(1, Math.min(width, Math.round(w)));
      const ih = Math.max(1, Math.min(height, Math.round(h)));
      const data = new Uint8ClampedArray(iw * ih * 4);
      data.set(pixels.subarray(0, data.length));
      return { data, width: iw, height: ih };
    },
    putImageData: (img: { data: Uint8ClampedArray }) => {
      pixels.set(img.data.subarray(0, pixels.length));
    },
  };

  return {
    width,
    height,
    getContext(contextId: "2d") {
      return contextId === "2d" ? (ctx as unknown as CanvasRenderingContext2D) : null;
    },
  };
}

export function createCanvas(width: number, height: number): CanvasLike {
  const w = Math.max(1, Math.round(Number.isFinite(width) ? width : 1));
  const h = Math.max(1, Math.round(Number.isFinite(height) ? height : 1));
  if (typeof document !== "undefined" && typeof document.createElement === "function") {
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    return canvas;
  }
  if (typeof OffscreenCanvas !== "undefined") {
    return new OffscreenCanvas(w, h) as unknown as CanvasLike;
  }
  return createFallbackCanvas(w, h);
}

export function createCanvasTexture(
  widthM: number,
  heightM: number,
  draw: CanvasDraw,
  opts: {
    pxPerM?: number;
    maxPx?: number;
    repeat?: readonly [number, number];
    anisotropy?: number;
    srgb?: boolean;
  } = {},
): THREE.CanvasTexture {
  const pxPerM = opts.pxPerM ?? 1400;
  const maxPx = opts.maxPx ?? 2048;
  const rawW = Math.max(1, widthM * pxPerM);
  const rawH = Math.max(1, heightM * pxPerM);
  const scale = Math.min(1, maxPx / Math.max(rawW, rawH));
  const w = Math.max(1, Math.round(rawW * scale));
  const h = Math.max(1, Math.round(rawH * scale));
  const canvas = createCanvas(w, h);
  const ctx = canvas.getContext("2d");
  if (ctx) draw(ctx, w, h);

  const tex = new THREE.CanvasTexture(canvas as unknown as HTMLCanvasElement);
  tex.colorSpace = opts.srgb === false ? THREE.NoColorSpace : THREE.SRGBColorSpace;
  tex.anisotropy = opts.anisotropy ?? 8;
  if (opts.repeat) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(opts.repeat[0], opts.repeat[1]);
  }
  tex.needsUpdate = true;
  return tex;
}

export function createPaperSheet(
  widthM: number,
  heightM: number,
  draw: CanvasDraw,
  opts: {
    roughness?: number;
    emissiveIntensity?: number;
    pxPerM?: number;
    maxPx?: number;
    curl?: number;
    curlSegments?: number;
  } = {},
): THREE.Mesh {
  const map = createCanvasTexture(widthM, heightM, draw, {
    pxPerM: opts.pxPerM,
    maxPx: opts.maxPx,
  });
  const material = new THREE.MeshStandardMaterial({
    map,
    roughness: opts.roughness ?? 0.85,
    side: THREE.DoubleSide,
    ...(opts.emissiveIntensity
      ? {
          emissiveMap: map,
          emissive: new THREE.Color(0xffffff),
          emissiveIntensity: opts.emissiveIntensity,
        }
      : {}),
  });
  const curl = opts.curl ?? 0;
  const segX = curl !== 0 ? Math.max(2, Math.round(opts.curlSegments ?? 8)) : 1;
  const geometry = new THREE.PlaneGeometry(widthM, heightM, segX, 1);
  if (curl !== 0 && widthM > 1e-6) {
    const pos = geometry.getAttribute("position") as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const nx = (2 * pos.getX(i)) / widthM;
      pos.setZ(i, curl * nx * nx);
    }
    geometry.computeVertexNormals();
  }
  const mesh = new THREE.Mesh(geometry, material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

export function drawPaperGrain(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  opts: { base?: string; amplitude?: number; seed?: number } = {},
): void {
  const base = opts.base ?? "#d6d2c8";
  const amplitude = opts.amplitude ?? 10;
  const rand = mulberry32(opts.seed ?? 1);
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, w, h);
  const img = ctx.getImageData(0, 0, w, h);
  const data = img.data;
  for (let i = 0; i < data.length; i += 4) {
    const n = (rand() - 0.5) * amplitude;
    data[i] = Math.max(0, Math.min(255, data[i]! + n));
    data[i + 1] = Math.max(0, Math.min(255, data[i + 1]! + n));
    data[i + 2] = Math.max(0, Math.min(255, data[i + 2]! + n));
  }
  ctx.putImageData(img, 0, 0);
}

export function drawTextLines(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  rows: number,
  gap: number,
  opts: { color?: string; seed?: number; lineHeight?: number } = {},
): void {
  const rand = mulberry32(opts.seed ?? 1);
  const lineH = opts.lineHeight ?? Math.max(2, gap * 0.28);
  ctx.fillStyle = opts.color ?? "#555555";
  for (let i = 0; i < rows; i++) {
    const len = width * (0.52 + 0.48 * rand());
    ctx.fillRect(x, y + i * gap, len, lineH);
  }
}

export function drawWrappedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number,
): number {
  let cursorY = y;
  const paragraphs = text.split(/\r?\n/);

  for (const para of paragraphs) {
    if (para.length === 0) {
      cursorY += lineHeight;
      continue;
    }
    const hasSpaces = /\s/.test(para);
    if (hasSpaces) {
      const words = para.split(/\s+/).filter(Boolean);
      let line = "";
      for (const word of words) {
        const candidate = line ? `${line} ${word}` : word;
        if (ctx.measureText(candidate).width <= maxWidth) {
          line = candidate;
          continue;
        }
        if (line) {
          ctx.fillText(line, x, cursorY);
          cursorY += lineHeight;
          line = "";
        }
        if (ctx.measureText(word).width <= maxWidth) {
          line = word;
        } else {
          let rest = word;
          while (rest.length > 0) {
            let n = rest.length;
            while (n > 1 && ctx.measureText(rest.slice(0, n)).width > maxWidth) n--;
            ctx.fillText(rest.slice(0, n), x, cursorY);
            cursorY += lineHeight;
            rest = rest.slice(n);
          }
        }
      }
      if (line) {
        ctx.fillText(line, x, cursorY);
        cursorY += lineHeight;
      }
    } else {
      let rest = para;
      while (rest.length > 0) {
        let n = rest.length;
        while (n > 1 && ctx.measureText(rest.slice(0, n)).width > maxWidth) n--;
        ctx.fillText(rest.slice(0, n), x, cursorY);
        cursorY += lineHeight;
        rest = rest.slice(n);
      }
    }
  }
  return cursorY;
}

export type TextLine = string | { text: string; size?: number; color?: string };

export interface FittedTextOptions {
  color?: string;
  font?: string;
  weight?: string;
}

export function drawFittedText(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  lines: readonly TextLine[],
  opts: FittedTextOptions = {},
): void {
  const rows = lines.map((line) => ({ size: 1, ...(typeof line === "string" ? { text: line } : line) }));
  const total = rows.reduce((sum, row) => sum + row.size, 0);
  const family = opts.font ?? "Arial, sans-serif";
  const set = (px: number) => (ctx.font = `${opts.weight ?? "bold"} ${px}px ${family}`);
  let unit = (0.75 * height) / total;
  unit *= Math.min(
    1,
    ...rows.map((row) => {
      set(unit * row.size);
      return width / ctx.measureText(row.text).width;
    }),
  );
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  let top = y;
  for (const row of rows) {
    const rowHeight = (height * row.size) / total;
    set(unit * row.size);
    ctx.fillStyle = row.color ?? opts.color ?? "#f2f2f2";
    ctx.fillText(row.text, x + width / 2, top + rowHeight / 2);
    top += rowHeight;
  }
}

export function createTextPlate(
  widthM: number,
  heightM: number,
  lines: readonly TextLine[],
  opts: FittedTextOptions & {
    bg?: string;
    margin?: number;
    roughness?: number;
    emissiveIntensity?: number;
    pxPerM?: number;
    maxPx?: number;
  } = {},
): THREE.Mesh {
  const mesh = createPaperSheet(
    widthM,
    heightM,
    (ctx, w, h) => {
      ctx.fillStyle = opts.bg ?? "#1d2228";
      ctx.fillRect(0, 0, w, h);
      const pad = (opts.margin ?? 0.08) * Math.min(w, h);
      drawFittedText(ctx, pad, pad, w - 2 * pad, h - 2 * pad, lines, opts);
    },
    { ...opts, roughness: opts.roughness ?? 0.4 },
  );
  (mesh.material as THREE.Material).side = THREE.FrontSide;
  return mesh;
}

export function drawStamp(
  ctx: CanvasRenderingContext2D,
  text: string,
  cx: number,
  cy: number,
  opts: {
    shape?: "circle" | "rect";
    color?: string;
    angleRad?: number;
    font?: string;
    width?: number;
    height?: number;
    radius?: number;
  } = {},
): void {
  const shape = opts.shape ?? "circle";
  const color = opts.color ?? "#c81e1e";
  const radius = opts.radius ?? 36;
  const width = opts.width ?? 110;
  const height = opts.height ?? 44;

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(opts.angleRad ?? -0.2);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = Math.max(2, (shape === "circle" ? radius : height) * 0.1);
  if (shape === "circle") {
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, Math.PI * 2);
    ctx.stroke();
  } else {
    ctx.strokeRect(-width * 0.5, -height * 0.5, width, height);
  }
  ctx.font = opts.font ?? `bold ${Math.round((shape === "circle" ? radius : height) * 0.55)}px sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, 0, 0, shape === "circle" ? radius * 1.7 : width * 0.88);
  ctx.restore();
}

export interface BakeStaticTextureOptions {
  samples?: number;
  depthBuffer?: boolean;
  type?: THREE.TextureDataType;
  format?: THREE.PixelFormat;
  colorSpace?: THREE.ColorSpace;
  minFilter?: THREE.MinificationTextureFilter;
  magFilter?: THREE.MagnificationTextureFilter;
  generateMipmaps?: boolean;
  anisotropy?: number;
}

export function bakeToStaticTexture(
  renderer: THREE.WebGLRenderer,
  width: number,
  height: number,
  renderFn: (target: THREE.WebGLRenderTarget) => void,
  opts: BakeStaticTextureOptions = {},
): { texture: THREE.Texture; dispose: () => void } {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const type = opts.type ?? THREE.UnsignedByteType;
  const format = opts.format ?? THREE.RGBAFormat;
  const samples = Math.max(0, Math.round(opts.samples ?? 4));
  const generateMipmaps = opts.generateMipmaps ?? true;
  const minFilter =
    opts.minFilter ?? (generateMipmaps ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter);
  const magFilter = opts.magFilter ?? THREE.LinearFilter;

  const bakeRt = new THREE.WebGLRenderTarget(w, h, {
    samples,
    depthBuffer: opts.depthBuffer ?? true,
    stencilBuffer: false,
    type,
    format,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    generateMipmaps: false,
  });
  const staticRt = new THREE.WebGLRenderTarget(w, h, {
    samples: 0,
    depthBuffer: false,
    stencilBuffer: false,
    type,
    format,
    minFilter,
    magFilter,
    generateMipmaps,
  });
  if (opts.colorSpace !== undefined) staticRt.texture.colorSpace = opts.colorSpace;
  if (opts.anisotropy !== undefined) staticRt.texture.anisotropy = opts.anisotropy;

  const prevTarget = renderer.getRenderTarget();
  const prevAutoClear = renderer.autoClear;
  const prevToneMapping = renderer.toneMapping;
  const hasViewport =
    typeof renderer.getViewport === "function" && typeof renderer.setViewport === "function";
  const hasScissor =
    typeof renderer.getScissor === "function" &&
    typeof renderer.setScissor === "function" &&
    typeof renderer.getScissorTest === "function" &&
    typeof renderer.setScissorTest === "function";
  const prevViewport = hasViewport ? renderer.getViewport(new THREE.Vector4()) : null;
  const prevScissor = hasScissor ? renderer.getScissor(new THREE.Vector4()) : null;
  const prevScissorTest = hasScissor ? renderer.getScissorTest() : false;

  const blitGeo = new THREE.PlaneGeometry(2, 2);
  const blitMat = new THREE.ShaderMaterial({
    uniforms: { tSource: { value: bakeRt.texture } },
    vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
    fragmentShader: `uniform sampler2D tSource; varying vec2 vUv; void main() { gl_FragColor = texture2D(tSource, vUv); }`,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    blending: THREE.NoBlending,
  });
  const blitScene = new THREE.Scene();
  blitScene.add(new THREE.Mesh(blitGeo, blitMat));
  const blitCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 2);
  blitCam.position.set(0, 0, 1);

  try {
    renderFn(bakeRt);
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.autoClear = false;
    if (hasScissor) renderer.setScissorTest(false);
    if (hasViewport) renderer.setViewport(0, 0, w, h);
    renderer.setRenderTarget(staticRt);
    renderer.render(blitScene, blitCam);
  } catch (err) {
    staticRt.dispose();
    throw err;
  } finally {
    renderer.setRenderTarget(prevTarget);
    renderer.autoClear = prevAutoClear;
    renderer.toneMapping = prevToneMapping;
    if (hasViewport && prevViewport) renderer.setViewport(prevViewport);
    if (hasScissor && prevScissor) {
      renderer.setScissor(prevScissor);
      renderer.setScissorTest(prevScissorTest);
    }
    bakeRt.dispose();
    blitMat.dispose();
    blitGeo.dispose();
  }

  let disposed = false;
  return {
    texture: staticRt.texture,
    dispose() {
      if (disposed) return;
      disposed = true;
      staticRt.dispose();
    },
  };
}

export async function createPhotoSnapshot(
  renderer: THREE.WebGLRenderer,
  width: number,
  height: number,
  build: (scene: THREE.Scene) => Promise<THREE.Camera> | THREE.Camera,
  opts: { samples?: number; shadows?: boolean; srgb?: boolean } = {},
): Promise<{ texture: THREE.Texture; dispose: () => void }> {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const scene = new THREE.Scene();
  const camera = await build(scene);
  scene.updateMatrixWorld(true);

  const maxAniso = renderer.capabilities?.getMaxAnisotropy?.() ?? 8;
  const prevShadows = renderer.shadowMap.enabled;
  renderer.shadowMap.enabled = opts.shadows ?? false;
  try {
    return bakeToStaticTexture(
      renderer,
      w,
      h,
      (rt) => {
        renderer.setRenderTarget(rt);
        renderer.clear();
        renderer.render(scene, camera);
      },
      {
        samples: opts.samples ?? 4,
        generateMipmaps: true,
        minFilter: THREE.LinearMipmapLinearFilter,
        colorSpace: opts.srgb === false ? THREE.NoColorSpace : THREE.SRGBColorSpace,
        anisotropy: Math.min(8, maxAniso),
      },
    );
  } finally {
    renderer.shadowMap.enabled = prevShadows;
  }
}

export async function createSoftSnapshot(
  renderer: THREE.WebGLRenderer,
  width: number,
  height: number,
  blurPx: number,
  build: (scene: THREE.Scene) => Promise<THREE.PerspectiveCamera> | THREE.PerspectiveCamera,
): Promise<{ texture: THREE.CanvasTexture; dispose: () => void }> {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const blur = Math.max(0, blurPx);
  const margin = Math.ceil(blur * 3);
  const fullW = w + margin * 2;
  const fullH = h + margin * 2;

  const scene = new THREE.Scene();
  const camera = await build(scene);
  if (margin > 0) {
    camera.setViewOffset(w, h, -margin, -margin, fullW, fullH);
  }
  scene.updateMatrixWorld(true);

  const rt = new THREE.WebGLRenderTarget(fullW, fullH, {
    samples: 4,
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
  });
  const px = new Uint8Array(fullW * fullH * 4);
  const prevTarget = renderer.getRenderTarget();
  const prevShadows = renderer.shadowMap.enabled;
  renderer.shadowMap.enabled = false;
  try {
    renderer.setRenderTarget(rt);
    renderer.clear();
    renderer.render(scene, camera);
    renderer.readRenderTargetPixels(rt, 0, 0, fullW, fullH, px);
  } finally {
    renderer.setRenderTarget(prevTarget);
    renderer.shadowMap.enabled = prevShadows;
    rt.dispose();
  }

  const sharp = createCanvas(fullW, fullH);
  const sharpCtx = sharp.getContext("2d");
  if (sharpCtx) {
    const img = sharpCtx.createImageData(fullW, fullH);
    for (let y = 0; y < fullH; y++) {
      img.data.set(px.subarray((fullH - 1 - y) * fullW * 4, (fullH - y) * fullW * 4), y * fullW * 4);
    }
    sharpCtx.putImageData(img, 0, 0);
  }

  const out = createCanvas(w, h);
  const outCtx = out.getContext("2d");
  if (outCtx) {
    if (blur > 0) outCtx.filter = `blur(${blur}px)`;
    outCtx.drawImage(sharp as unknown as CanvasImageSource, -margin, -margin);
  }

  const texture = new THREE.CanvasTexture(out as unknown as HTMLCanvasElement);
  texture.needsUpdate = true;
  return {
    texture,
    dispose: () => texture.dispose(),
  };
}

export function createPhotoPrint(
  map: THREE.Texture,
  widthM: number,
  heightM: number,
  opts: {
    border?: number;
    thickness?: number;
    cardColor?: THREE.ColorRepresentation;
    roughness?: number;
  } = {},
): THREE.Group {
  const border = opts.border ?? 0.012;
  const thickness = opts.thickness ?? 0.002;
  const group = new THREE.Group();
  group.name = "photo-print";

  const card = new THREE.Mesh(
    new THREE.BoxGeometry(widthM, thickness, heightM),
    new THREE.MeshStandardMaterial({
      color: opts.cardColor ?? "#d6d4ce",
      roughness: opts.roughness ?? 0.6,
    }),
  );
  card.position.y = thickness * 0.5;
  card.castShadow = true;
  card.receiveShadow = true;

  const pic = new THREE.Mesh(
    new THREE.PlaneGeometry(
      Math.max(1e-4, widthM - 2 * border),
      Math.max(1e-4, heightM - 2 * border),
    ),
    new THREE.MeshStandardMaterial({
      map,
      roughness: 0.35,
    }),
  );
  pic.rotation.x = -Math.PI * 0.5;
  pic.position.y = thickness + 0.0002;
  pic.receiveShadow = true;

  group.add(card, pic);
  return group;
}
