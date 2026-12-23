import { spawn, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

export const MIN_REFERENCE_RUNS = 3;
const TILE = 32;
const SLACK = 1.5;
const ROUNDING = 0.5;
const NOISE_CEILING = 4;
const VISIBLE = 20;

const worst = (tiles) => (tiles ? tiles.reduce((max, v) => Math.max(max, v), 0) : Infinity);

export const differsVisibly = (tiles) => worst(tiles) > VISIBLE;

export const judgePicture = ({ refs, noise, candidates }) => {
  const nearest = (i) =>
    Math.min(...noise.filter((pair) => pair.i === i || pair.j === i).map((pair) => worst(pair.tiles)));
  const kept = Array.from({ length: refs }, (_, i) => i).filter((i) => nearest(i) <= NOISE_CEILING);
  const pairs = noise.filter((pair) => kept.includes(pair.i) && kept.includes(pair.j));
  const loudest = Math.max(0, ...pairs.map((pair) => worst(pair.tiles)));
  if (!candidates.length || kept.length < MIN_REFERENCE_RUNS || loudest > NOISE_CEILING)
    return { state: "unchecked", noise: { max: loudest }, outside: [] };
  const limit = (tile) => Math.max(0, ...pairs.map((pair) => pair.tiles[tile] ?? 0)) * SLACK + ROUNDING;
  const within = (tiles) => Boolean(tiles) && tiles.every((v, tile) => v <= limit(tile));
  const outside = candidates.flatMap((diffs, i) => (kept.some((ref) => within(diffs[ref])) ? [] : [i]));
  return { state: outside.length ? "changed" : "same", noise: { max: loudest }, outside };
};

const probe = (file) => {
  const run = spawnSync(
    "ffprobe",
    ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", file],
    { encoding: "utf8", windowsHide: true, timeout: 60_000 },
  );
  if (run.status !== 0) throw new Error(`ffprobe could not read ${file}: ${run.stderr}`);
  return run.stdout.trim().split(/\r?\n/)[0];
};

async function* frames(file, size) {
  const child = spawn(
    "ffmpeg",
    ["-v", "error", "-i", file, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
    { stdio: ["ignore", "pipe", "inherit"], windowsHide: true },
  );
  const frame = Buffer.allocUnsafe(size);
  let filled = 0;
  try {
    for await (const chunk of child.stdout) {
      let at = 0;
      while (at < chunk.length) {
        const took = chunk.copy(frame, filled, at, at + Math.min(chunk.length - at, size - filled));
        at += took;
        filled += took;
        if (filled === size) {
          yield Buffer.from(frame);
          filled = 0;
        }
      }
    }
  } finally {
    child.kill();
  }
}

const tileMeans = (one, two, width, height) => {
  const columns = Math.ceil(width / TILE);
  const sums = new Float64Array(columns * Math.ceil(height / TILE));
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 3;
      const d = Math.abs(one[i] - two[i]) + Math.abs(one[i + 1] - two[i + 1]) + Math.abs(one[i + 2] - two[i + 2]);
      if (d) sums[Math.floor(y / TILE) * columns + Math.floor(x / TILE)] += d;
    }
  return sums.map((sum, tile) => {
    const across = Math.min(TILE, width - (tile % columns) * TILE);
    const down = Math.min(TILE, height - Math.floor(tile / columns) * TILE);
    return sum / (across * down * 3);
  });
};

export const comparePictures = async (fileA, fileB) => {
  const bytesA = readFileSync(fileA);
  if (bytesA.equals(readFileSync(fileB))) return { tiles: [] };
  if (fileA.endsWith(".txt")) return { tiles: [255] };
  const dims = probe(fileA);
  if (dims !== probe(fileB)) return { tiles: null };
  const [width, height] = dims.split(",").map(Number);
  const a = frames(fileA, width * height * 3),
    b = frames(fileB, width * height * 3);
  let tiles = null;
  try {
    for (;;) {
      const [x, y] = await Promise.all([a.next(), b.next()]);
      if (x.done !== y.done) return { tiles: null };
      if (x.done) break;
      const found = tileMeans(x.value, y.value, width, height);
      tiles = tiles ? tiles.map((v, t) => Math.max(v, found[t])) : found;
    }
  } finally {
    await Promise.all([a.return(), b.return()]);
  }
  return { tiles: tiles && Array.from(tiles, (v) => Math.round(v * 100) / 100) };
};
