import sharp from "sharp";

import { HEIGHT, WIDTH } from "./store";

const BARS = 60;
const STEP = WIDTH / BARS;
const BAR = 4;
const REMOTE_BYTES = 49_152;
const COLORS: Record<string, [number, number, number]> = {
  bgm: [167, 139, 250],
  voice: [251, 191, 96],
  take: [251, 146, 100],
  mc: [120, 200, 120],
  sfx: [84, 196, 208],
};

async function samples(source: string): Promise<Float32Array> {
  const remote = /^https?:/.test(source);
  let head: ArrayBuffer | null = null;
  if (remote) {
    const response = await fetch(source, {
      headers: { range: `bytes=0-${REMOTE_BYTES - 1}` },
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw new Error(`the sample answered ${response.status}`);
    head = await response.arrayBuffer();
  }
  const ffmpeg = Bun.spawn(
    ["ffmpeg", "-v", "error", "-threads", "1", "-i", remote ? "pipe:0" : source, "-vn", "-ac", "1", "-ar", "4000", "-f", "f32le", "pipe:1"],
    { stdin: head ? new Uint8Array(head) : "ignore", stdout: "pipe", stderr: "pipe", windowsHide: true },
  );
  const [bytes, problem] = await Promise.all([new Response(ffmpeg.stdout).arrayBuffer(), new Response(ffmpeg.stderr).text()]);
  await ffmpeg.exited;
  if (bytes.byteLength < 4) throw new Error(`no sound in it: ${problem.trim().split("\n")[0]}`);
  return new Float32Array(bytes, 0, Math.floor(bytes.byteLength / 4));
}

export function barHeights(wave: ArrayLike<number>, bars = BARS): number[] {
  const peaks = Array.from({ length: bars }, (_, bar) => {
    const from = Math.floor((bar * wave.length) / bars);
    const to = Math.max(from + 1, Math.floor(((bar + 1) * wave.length) / bars));
    let peak = 0;
    for (let i = from; i < to; i++) peak = Math.max(peak, Math.abs(wave[i] ?? 0));
    return peak;
  });
  const loudest = Math.max(...peaks, 1e-6);
  return peaks.map((peak) => Math.sqrt(peak / loudest));
}

export async function soundPicture(kind: string, source: string, peaks?: readonly number[]): Promise<sharp.Sharp> {
  const heights = barHeights(peaks ?? (await samples(source)));
  const [r, g, b] = COLORS[kind] ?? COLORS.sfx!;
  const pixels = Buffer.alloc(WIDTH * HEIGHT * 3);
  for (let i = 0; i < pixels.length; i += 3) pixels.set([24, 25, 29], i);
  for (const [bar, height] of heights.entries()) {
    const half = Math.max(2, Math.round(height * HEIGHT * 0.36));
    const x0 = Math.round(bar * STEP + (STEP - BAR) / 2);
    for (let y = HEIGHT / 2 - half; y < HEIGHT / 2 + half; y++)
      for (let x = x0; x < x0 + BAR; x++) pixels.set([r, g, b], (Math.floor(y) * WIDTH + x) * 3);
  }
  return sharp(pixels, { raw: { width: WIDTH, height: HEIGHT, channels: 3 } });
}
