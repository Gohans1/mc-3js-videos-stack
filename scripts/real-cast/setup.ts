import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  statSync,
} from "node:fs";
import { dirname, join } from "node:path";

import { writeAtomic } from "../real-asset/ledger";
import { writeResponseToFile } from "../real-asset/stream";
import { unzipFileInside } from "../real-asset/unzip";

export { writeResponseToFile };

export const MPFB = {
  version: "2.0.18",
  url: "https://extensions.blender.org/download/sha256:c075b3e9b94b8e5556a5f03f4653602d02ea306de08126e8f55ed6dee28a2dad/add-on-mpfb-v2.0.18.zip",
  size: 45_956_992,
  sha256: "c075b3e9b94b8e5556a5f03f4653602d02ea306de08126e8f55ed6dee28a2dad",
};
type Pack = { file: string; url: string; size: number };

const STREAM_CHUNK_BYTES = 256 * 1024;

const sha256File = (path: string): string => {
  const hash = createHash("sha256");
  const fd = openSync(path, "r");
  const buf = new Uint8Array(STREAM_CHUNK_BYTES);
  try {
    while (true) {
      const n = readSync(fd, buf, 0, STREAM_CHUNK_BYTES, null);
      if (n === 0) break;
      hash.update(buf.subarray(0, n));
    }
  } finally {
    closeSync(fd);
  }
  return hash.digest("hex");
};

const download = async (url: string, to: string, size?: number) => {
  if (existsSync(to) && (size === undefined || statSync(to).size === size)) return false;
  mkdirSync(dirname(to), { recursive: true });
  const r = await fetch(url, { signal: AbortSignal.timeout(1_800_000) });
  if (!r.ok) throw new Error(`${url} answered ${r.status}`);
  await writeResponseToFile(r, to, url, size);
  return true;
};

const blenderSays = (blender: string, args: string[]) => {
  const run = spawnSync(blender, args, { encoding: "utf8", windowsHide: true, timeout: 300_000 });
  if (run.status !== 0)
    throw new Error(
      `blender ${args.join(" ")} failed: ${run.error?.message ?? (run.stderr || run.stdout || "").slice(-800)}`,
    );
  return run.stdout;
};

export async function setupMpfb(
  blender: string,
  zips: string,
  packs: Pack[],
  log: (line: string) => void,
) {
  const extensions = /EXTENSIONS_DIR (.+)/
    .exec(
      blenderSays(blender, [
        "-b",
        "--factory-startup",
        "--python-expr",
        "import bpy; print('EXTENSIONS_DIR', bpy.utils.user_resource('EXTENSIONS'))",
      ]),
    )?.[1]
    ?.trim();
  if (!extensions) throw new Error("Blender did not name its extensions folder");
  const mpfb = join(extensions, "user_default", "mpfb");
  const plugin = join(zips, `add-on-mpfb-v${MPFB.version}.zip`);
  const manifest = join(mpfb, "blender_manifest.toml");
  const installed = existsSync(manifest)
    ? /^version = "(.+)"$/m.exec(readFileSync(manifest, "utf8"))?.[1]
    : undefined;
  if (installed !== MPFB.version) {
    await download(MPFB.url, plugin, MPFB.size);
    if (sha256File(plugin) !== MPFB.sha256)
      throw new Error(
        `${plugin} does not match the MPFB ${MPFB.version} checksum: delete it and rerun`,
      );
    blenderSays(blender, [
      "--command",
      "extension",
      "install-file",
      "-r",
      "user_default",
      "-e",
      plugin,
    ]);
    log(`installed MPFB ${MPFB.version} into ${mpfb}`);
  }
  const data = join(extensions, ".user", "user_default", "mpfb", "data");
  mkdirSync(data, { recursive: true });
  const doneList = join(data, ".real-cast-packs.json");
  const done: string[] = existsSync(doneList) ? JSON.parse(readFileSync(doneList, "utf8")) : [];
  for (const [i, pack] of packs.entries()) {
    if (done.includes(pack.file)) continue;
    const zip = join(zips, pack.file);
    const fetched = await download(pack.url, zip, pack.size);
    unzipFileInside(zip, data, pack.file);
    done.push(pack.file);
    writeAtomic(doneList, `${JSON.stringify(done, null, 2)}\n`);
    log(`[${i + 1}/${packs.length}] ${pack.file}${fetched ? " downloaded and" : ""} unpacked`);
  }
  return { data, packs: done.length };
}
