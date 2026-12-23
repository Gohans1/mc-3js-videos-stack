import { spawn, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

export const MIN_REFERENCE_RUNS = 3;
const COUNT_SLACK = 1.5;

const DIFFERENT = { max: 255, count: Number.MAX_SAFE_INTEGER };

export const judgePicture = ({ noise, candidates }) => {
  const limit = {
    max: Math.max(0, ...noise.map((d) => d.max)),
    count: Math.max(0, ...noise.map((d) => d.count)),
  };
  const within = (d) => d.max <= limit.max && d.count <= Math.ceil(limit.count * COUNT_SLACK);
  if (!candidates.length || candidates.some((refs) => refs.length < MIN_REFERENCE_RUNS))
    return { state: "unchecked", noise: limit, outside: [] };
  const outside = candidates.flatMap((refs, i) => (refs.some(within) ? [] : [i]));
  return { state: outside.length ? "changed" : "same", noise: limit, outside };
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

export const comparePictures = async (fileA, fileB) => {
  const bytesA = readFileSync(fileA);
  if (bytesA.equals(readFileSync(fileB))) return { max: 0, count: 0 };
  if (fileA.endsWith(".txt")) return DIFFERENT;
  const dims = probe(fileA);
  if (dims !== probe(fileB)) return DIFFERENT;
  const [width, height] = dims.split(",").map(Number);
  const a = frames(fileA, width * height * 3),
    b = frames(fileB, width * height * 3);
  let max = 0,
    count = 0,
    total = 0;
  try {
    for (;;) {
      const [x, y] = await Promise.all([a.next(), b.next()]);
      if (x.done !== y.done) return DIFFERENT;
      if (x.done) break;
      total++;
      if (x.value.equals(y.value)) continue;
      let differing = 0;
      for (let i = 0; i < x.value.length; i++) {
        const d = x.value[i] - y.value[i];
        if (!d) continue;
        differing++;
        if (d > max || -d > max) max = Math.abs(d);
      }
      count = Math.max(count, differing);
    }
  } finally {
    await Promise.all([a.return(), b.return()]);
  }
  return total ? { max, count } : DIFFERENT;
};
