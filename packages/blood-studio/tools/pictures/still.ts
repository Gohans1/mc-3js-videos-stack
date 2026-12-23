import { readFile } from "node:fs/promises";
import { basename } from "node:path";

import { unzipSync } from "fflate";
import sharp from "sharp";

import { HEIGHT, WIDTH } from "./store";

const LONGEST_MS = 30_000;
const VIDEO = /\.(mp4|webm|mov|m4v)$/i;

async function frameOf(video: string): Promise<Buffer> {
  const probe = Bun.spawn(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", video], { windowsHide: true, timeout: LONGEST_MS });
  const seconds = Number((await new Response(probe.stdout).text()).trim()) || 0;
  const ffmpeg = Bun.spawn(
    ["ffmpeg", "-v", "error", "-ss", String(seconds * 0.4), "-i", video, "-frames:v", "1", "-f", "image2pipe", "-c:v", "png", "pipe:1"],
    { stdout: "pipe", stderr: "pipe", windowsHide: true, timeout: LONGEST_MS },
  );
  const frame = Buffer.from(await new Response(ffmpeg.stdout).arrayBuffer());
  if (frame.length === 0) throw new Error(`no frame in ${video}: ${(await new Response(ffmpeg.stderr).text()).trim().split("\n")[0]}`);
  return frame;
}

async function scanIn(archive: string): Promise<Buffer> {
  const name = basename(archive).split("_")[0]!;
  const wanted = [`${name}.png`, `${basename(archive, ".zip")}_Color.jpg`];
  const files = unzipSync(await readFile(archive), { filter: (file) => wanted.includes(file.name) });
  const found = wanted.map((file) => files[file]).find(Boolean);
  if (!found) throw new Error(`no colour picture in ${archive}`);
  return Buffer.from(found);
}

const read = (source: string) => (VIDEO.test(source) ? frameOf(source) : source.endsWith(".zip") ? scanIn(source) : source);

const FRAME = { width: WIDTH * 2, height: HEIGHT * 2 };

export async function stillPicture(source: string): Promise<sharp.Sharp> {
  const picture = sharp(await read(source), { limitInputPixels: false });
  const { width, height, hasAlpha } = await picture.metadata();
  if (!hasAlpha && width / height > 0.9) return picture;
  const { data, info } = await (hasAlpha ? sharp(await picture.trim().png().toBuffer()) : picture)
    .resize({ ...(hasAlpha ? { width: 660, height: 410 } : FRAME), fit: "inside", withoutEnlargement: !hasAlpha && width > 64, kernel: width > 64 ? "lanczos3" : "nearest" })
    .png()
    .toBuffer({ resolveWithObject: true });
  const back = hasAlpha
    ? sharp({ create: { ...FRAME, channels: 3, background: "#2a2c32" } })
    : sharp(await sharp(data).resize({ ...FRAME, fit: "cover" }).blur(36).modulate({ brightness: 0.55 }).png().toBuffer());
  return sharp(
    await back
      .composite([{ input: data, left: Math.round((FRAME.width - info.width) / 2), top: Math.round((FRAME.height - info.height) / 2) }])
      .png()
      .toBuffer(),
  );
}

export async function collagePicture(sources: string[]): Promise<sharp.Sharp> {
  const gap = 6;
  const width = (FRAME.width - gap) / 2;
  const height = (FRAME.height - gap) / 2;
  const parts = await Promise.all(
    sources.map(async (source, i) => ({
      input: await (await stillPicture(source)).resize({ width, height, fit: "cover" }).png().toBuffer(),
      left: (i % 2) * (width + gap),
      top: Math.floor(i / 2) * (height + gap),
    })),
  );
  return sharp(await sharp({ create: { ...FRAME, channels: 3, background: "#1d1e22" } }).composite(parts).png().toBuffer());
}

export async function remotePicture(url: string): Promise<sharp.Sharp> {
  const response = await fetch(url, { signal: AbortSignal.timeout(LONGEST_MS) });
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return sharp(Buffer.from(await response.arrayBuffer()));
}
