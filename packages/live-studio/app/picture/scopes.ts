import { S } from "../core/state";
import { get, studio } from "../core/store";
import { tone } from "../timeline/canvas";

const W = 256,
  H = 144,
  LEVELS = 256;
type ScopeCanvas = { c: HTMLCanvasElement; x: CanvasRenderingContext2D; img: ImageData };
const tmp = (w: number, h: number): ScopeCanvas => {
  const c = Object.assign(document.createElement("canvas"), { width: w, height: h });
  return { c, x: c.getContext("2d")!, img: new ImageData(w, h) };
};
let parade: ScopeCanvas,
  wave: ScopeCanvas,
  vector: ScopeCanvas,
  bins: [Uint16Array, Uint16Array, Uint16Array],
  vCount: Uint16Array,
  vSum: Float32Array,
  rgba: Uint8Array,
  ready = false;

const ensureBuffers = () => {
  if (ready) return;
  ready = true;
  parade = tmp(W * 3, LEVELS);
  wave = tmp(W, LEVELS);
  vector = tmp(LEVELS, LEVELS);
  bins = [new Uint16Array(W * LEVELS), new Uint16Array(W * LEVELS), new Uint16Array(W * LEVELS)];
  vCount = new Uint16Array(LEVELS * LEVELS);
  vSum = new Float32Array(LEVELS * LEVELS * 3);
  rgba = new Uint8Array(W * H * 4);
};

const glow = (count: number, per: number) => Math.min(255, Math.sqrt(count / per) * 900);

const clipped = { black: 0, white: 0 };

type ScopeReadState =
  | { kind: "idle"; asked: number }
  | { kind: "reading"; asked: number; runId: number; queued: ImageBitmap | null };

let scopeState: ScopeReadState = { kind: "idle", asked: 0 };
let nextReadRunId = 0;
let last = 0;
export const measureScopes = (src: HTMLCanvasElement | null) => {
  if (!src || !get().scopes || S.el?.scopes?.hidden) return;
  ensureBuffers();
  const now = performance.now();
  if ((S.playing || S.scrubbing) && now - last < 100) return;
  last = now;
  const id = ++scopeState.asked;
  createImageBitmap(src, { resizeWidth: W, resizeHeight: H, resizeQuality: "low" }).then(
    (copy) => {
      if (id !== scopeState.asked) {
        copy.close();
        return;
      }
      if (scopeState.kind === "reading") {
        scopeState.queued?.close();
        scopeState.queued = copy;
        return;
      }
      const runId = ++nextReadRunId;
      scopeState = { kind: "reading", asked: scopeState.asked, runId, queued: copy };
      void readAll(runId);
    },
    () => {},
  );
};
const readAll = async (runId: number) => {
  try {
    while (scopeState.kind === "reading" && scopeState.runId === runId && scopeState.queued) {
      const copy = scopeState.queued;
      scopeState.queued = null;
      try {
        const px = await pixels(copy);
        if (px && scopeState.kind === "reading" && scopeState.runId === runId) read(px);
      } finally {
        copy.close();
      }
    }
  } finally {
    if (scopeState.kind === "reading" && scopeState.runId === runId) {
      scopeState.queued?.close();
      scopeState = { kind: "idle", asked: scopeState.asked };
    }
  }
};

type Gpu = { device: GPUDevice; frame: GPUTexture; out: GPUBuffer } | null;
let gpu: Promise<Gpu> | null = null,
  gpuEpoch = 0,
  flat: OffscreenCanvasRenderingContext2D | null = null;
const destroyGpuObj = (g: Gpu) => {
  if (!g) return;
  try {
    g.frame.destroy();
  } catch {}
  try {
    g.out.destroy();
  } catch {}
  try {
    g.device.destroy();
  } catch {}
};
export const disposeScopesGpu = () => {
  gpuEpoch++;
  if (scopeState.kind === "reading") {
    scopeState.queued?.close();
    scopeState.queued = null;
  }
  scopeState = { kind: "idle", asked: scopeState.asked + 1 };
  const active = gpu;
  gpu = null;
  if (active) {
    void active.then((g) => destroyGpuObj(g)).catch(() => {});
  }
};
studio.subscribe((next, prev) => {
  if (prev.scopes && !next.scopes) disposeScopesGpu();
});
const startGpu = async (epoch: number): Promise<Gpu> => {
  const device = await (await navigator.gpu?.requestAdapter())?.requestDevice();
  if (!device) return null;
  if (epoch !== gpuEpoch) {
    try {
      device.destroy();
    } catch {}
    return null;
  }
  device.lost.then(() => {
    if (epoch === gpuEpoch) gpu = null;
  });
  return {
    device,
    frame: device.createTexture({
      size: [W, H],
      format: "rgba8unorm",
      usage:
        GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC | GPUTextureUsage.RENDER_ATTACHMENT,
    }),
    out: device.createBuffer({
      size: rgba.byteLength,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    }),
  };
};
const readPixels2D = (copy: ImageBitmap): Uint8Array => {
  flat ??= new OffscreenCanvas(W, H).getContext("2d", { willReadFrequently: true })!;
  flat.drawImage(copy, 0, 0);
  return new Uint8Array(flat.getImageData(0, 0, W, H).data.buffer);
};

const pixels = async (copy: ImageBitmap): Promise<Uint8Array | null> => {
  const epoch = gpuEpoch;
  const g = await (gpu ??= startGpu(epoch).catch(() => null));
  if (epoch !== gpuEpoch) return null;
  if (!g) return readPixels2D(copy);
  try {
    g.device.queue.copyExternalImageToTexture({ source: copy }, { texture: g.frame }, [W, H]);
    const work = g.device.createCommandEncoder();
    work.copyTextureToBuffer({ texture: g.frame }, { buffer: g.out, bytesPerRow: W * 4 }, [W, H]);
    g.device.queue.submit([work.finish()]);
    await g.out.mapAsync(GPUMapMode.READ);
    if (epoch !== gpuEpoch) {
      try {
        g.out.unmap();
      } catch {}
      return null;
    }
    rgba.set(new Uint8Array(g.out.getMappedRange()));
    g.out.unmap();
    return rgba;
  } catch {
    if (epoch === gpuEpoch) {
      gpu = null;
      destroyGpuObj(g);
    }
    return readPixels2D(copy);
  }
};
const read = (px: Uint8Array) => {
  for (const b of bins) b.fill(0);
  vCount.fill(0);
  vSum.fill(0);
  let black = 0,
    white = 0;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4,
        r = px[i],
        g = px[i + 1],
        b = px[i + 2];
      bins[0][x * LEVELS + r]++;
      bins[1][x * LEVELS + g]++;
      bins[2][x * LEVELS + b]++;
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      if (luma < 1.5) black++;
      else if (luma > 253.5) white++;
      const cb = (b - luma) / 1.8556 / 255,
        cr = (r - luma) / 1.5748 / 255;
      const vx = Math.max(0, Math.min(LEVELS - 1, Math.round(LEVELS / 2 + cb * LEVELS))),
        vy = Math.max(0, Math.min(LEVELS - 1, Math.round(LEVELS / 2 - cr * LEVELS)));
      const k = vy * LEVELS + vx;
      vCount[k]++;
      vSum[k * 3] += r;
      vSum[k * 3 + 1] += g;
      vSum[k * 3 + 2] += b;
    }
  clipped.black = black / (W * H);
  clipped.white = white / (W * H);
  drawLevels();
  drawVector();
  paint(S.el.parade, parade.c, "parade");
  paint(S.el.wave, wave.c, "wave");
  paint(S.el.vector, vector.c, "vector");
};

const drawLevels = () => {
  const p = parade.img.data,
    w = wave.img.data;
  p.fill(0);
  w.fill(0);
  for (let c = 0; c < 3; c++)
    for (let x = 0; x < W; x++)
      for (let v = 0; v < LEVELS; v++) {
        const count = bins[c][x * LEVELS + v];
        if (!count) continue;
        const a = glow(count, H),
          row = LEVELS - 1 - v;
        const pi = (row * W * 3 + c * W + x) * 4;
        p[pi + c] = a;
        p[pi + 3] = 255;
        const wi = (row * W + x) * 4;
        w[wi + c] = a;
        w[wi + 3] = 255;
      }
  parade.x.putImageData(parade.img, 0, 0);
  wave.x.putImageData(wave.img, 0, 0);
};
const drawVector = () => {
  const d = vector.img.data;
  d.fill(0);
  for (let k = 0; k < vCount.length; k++) {
    const count = vCount[k];
    if (!count) continue;
    const r = vSum[k * 3] / count,
      g = vSum[k * 3 + 1] / count,
      b = vSum[k * 3 + 2] / count,
      top = Math.max(r, g, b, 1),
      a = glow(count, 6) / 255;
    d[k * 4] = (155 + (r / top) * 100) * a;
    d[k * 4 + 1] = (155 + (g / top) * 100) * a;
    d[k * 4 + 2] = (155 + (b / top) * 100) * a;
    d[k * 4 + 3] = 255;
  }
  vector.x.putImageData(vector.img, 0, 0);
};

const TARGETS = [
  [191, 0, 0, "R"],
  [191, 0, 191, "Mg"],
  [0, 0, 191, "B"],
  [0, 191, 191, "Cy"],
  [0, 191, 0, "G"],
  [191, 191, 0, "Yl"],
] as const;

const paint = (
  pane: HTMLCanvasElement,
  from: HTMLCanvasElement,
  kind: "parade" | "wave" | "vector",
) => {
  const grid = tone("hairline-strong"),
    label = tone("muted-foreground");
  const dpr = devicePixelRatio,
    w = Math.round(pane.clientWidth * dpr),
    h = Math.round(pane.clientHeight * dpr);
  if (!w || !h) return;
  if (pane.width !== w || pane.height !== h) {
    pane.width = w;
    pane.height = h;
  }
  const x = pane.getContext("2d")!;
  x.clearRect(0, 0, w, h);
  x.font = `${11 * dpr}px ui-sans-serif, system-ui, sans-serif`;
  x.textBaseline = "middle";
  if (kind === "vector") {
    const s = Math.min(w, h) - 8 * dpr,
      ox = (w - s) / 2,
      oy = (h - s) / 2,
      cx = w / 2,
      cy = h / 2;
    x.drawImage(from, ox, oy, s, s);
    x.strokeStyle = grid;
    x.lineWidth = dpr;
    x.beginPath();
    x.arc(cx, cy, s / 2, 0, Math.PI * 2);
    x.moveTo(cx - s / 2, cy);
    x.lineTo(cx + s / 2, cy);
    x.moveTo(cx, cy - s / 2);
    x.lineTo(cx, cy + s / 2);
    x.stroke();
    const skin = (-123 * Math.PI) / 180;
    x.beginPath();
    x.moveTo(cx, cy);
    x.lineTo(cx + (Math.cos(skin) * s) / 2, cy + (Math.sin(skin) * s) / 2);
    x.stroke();
    x.fillStyle = label;
    x.textAlign = "center";
    for (const [r, g, b, name] of TARGETS) {
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b,
        tx = cx + ((b - luma) / 1.8556 / 255) * s,
        ty = cy - ((r - luma) / 1.5748 / 255) * s;
      x.strokeRect(tx - 4 * dpr, ty - 4 * dpr, 8 * dpr, 8 * dpr);
      x.fillText(name, tx + (tx < cx ? -12 : 12) * dpr, ty);
    }
    return;
  }
  const pad = 26 * dpr,
    top = 6 * dpr,
    bottom = h - 6 * dpr,
    at = (v: number) => bottom - (v / 1023) * (bottom - top);
  x.imageSmoothingEnabled = true;
  x.drawImage(from, pad, top, w - pad - 4 * dpr, bottom - top);
  x.strokeStyle = grid;
  x.lineWidth = dpr;
  x.fillStyle = label;
  x.textAlign = "right";
  for (const v of [0, 256, 512, 768, 1023]) {
    x.beginPath();
    x.moveTo(pad, at(v));
    x.lineTo(w - 4 * dpr, at(v));
    x.stroke();
    if (v % 512 === 0 || v === 1023) x.fillText(String(v), pad - 4 * dpr, at(v));
  }
  if (kind === "parade")
    for (const k of [1, 2]) {
      const sx = pad + ((w - pad - 4 * dpr) * k) / 3;
      x.beginPath();
      x.moveTo(sx, top);
      x.lineTo(sx, bottom);
      x.stroke();
    }
  if (kind === "wave") {
    const pct = (f: number) => (f > 0 && f < 0.01 ? "<1" : String(Math.round(f * 100))),
      y = bottom - 9 * dpr;
    const black = `Black ${pct(clipped.black)}%`,
      white = `White ${pct(clipped.white)}%   `,
      bw = x.measureText(black).width,
      ww = x.measureText(white).width;
    x.fillStyle = tone("scrim-strong");
    x.fillRect(w - 12 * dpr - bw - ww, y - 8 * dpr, bw + ww + 8 * dpr, 16 * dpr);
    x.textAlign = "right";
    x.fillStyle = clipped.black > 0.02 ? tone("warn") : label;
    x.fillText(black, w - 8 * dpr, y);
    x.fillStyle = clipped.white > 0.02 ? tone("warn") : label;
    x.fillText(white, w - 8 * dpr - bw, y);
  }
};
