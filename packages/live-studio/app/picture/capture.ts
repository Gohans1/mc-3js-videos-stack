import { engine } from "../core/engine";
import { S } from "../core/state";
import { frameSize } from "./frame";

export interface CapturedFrame {
  dataUrl: string;
  rgba: Uint8ClampedArray;
  width: number;
  height: number;
}

let previewCanvas: HTMLCanvasElement | null = null;
let pixelCanvas: HTMLCanvasElement | null = null;

const getPooledCanvas = (w: number, h: number, withPixels: boolean): HTMLCanvasElement => {
  let c = withPixels ? pixelCanvas : previewCanvas;
  if (!c) {
    c = document.createElement("canvas");
    if (withPixels) pixelCanvas = c;
    else previewCanvas = c;
  }
  if (c.width !== w || c.height !== h) {
    c.width = w;
    c.height = h;
  }
  return c;
};

async function captureAt(
  at: number,
  longSide: number,
  withPixels: boolean,
): Promise<CapturedFrame | null> {
  if (S.clipExporting || !S.render || !S.el?.canvas || !S.el.canvas.width || !S.el.canvas.height)
    return null;

  let result: CapturedFrame | null = null;
  const drawFilm = engine.renderFilmFrame ?? engine.render;
  await drawFilm(at, () => {
    if (S.clipExporting) return;
    const src = S.el?.canvas;
    if (!src || !src.width || !src.height) return;
    const [w, h] = frameSize(longSide);
    const c = getPooledCanvas(w, h, withPixels);
    const ctx = c.getContext("2d", withPixels ? { willReadFrequently: true } : undefined);
    if (!ctx) return;
    ctx.drawImage(src, 0, 0, w, h);
    const rgba = withPixels ? ctx.getImageData(0, 0, w, h).data : new Uint8ClampedArray(0);
    result = {
      dataUrl: c.toDataURL("image/jpeg", withPixels ? 0.82 : 0.88),
      rgba,
      width: w,
      height: h,
    };
  });
  if (!result || S.clipExporting) return null;
  return result;
}

export const captureFrameDataUrl = async (at: number, longSide = 960): Promise<string | null> =>
  (await captureAt(at, longSide, false))?.dataUrl ?? null;

export const captureFramePixels = (at: number, longSide = 160): Promise<CapturedFrame | null> =>
  captureAt(at, longSide, true);
