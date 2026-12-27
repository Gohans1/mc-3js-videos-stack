import { createHash } from "node:crypto";
import { existsSync, globSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { cpus } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { unwrap } from "./unwrap-airport.mjs";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { size: { type: "string", default: "4096" }, samples: { type: "string", default: "256" }, times: { type: "string", default: "day,sunset,night,overcast,dark,dawn,boarding" } },
});
if (!positionals.length) throw new Error("usage: bun bake-airport.mjs <area>... [--size 4096] [--samples 256] [--times day,sunset,night,overcast,dark,dawn,boarding]");
const times = values.times.split(",");
const film = process.cwd();
const here = dirname(fileURLToPath(import.meta.url));
const env = readFileSync(resolve(here, "../../../.env.local"), "utf8");
const blender = process.env.BLENDER ?? /^BLENDER=(.*)$/m.exec(env)?.[1]?.trim().replace(/^["']|["']$/g, "");
if (!blender) throw new Error("BLENDER is not set in .env.local");
const run = (command, limit, env = {}) => {
  const r = Bun.spawnSync(command, { cwd: film, env: { ...process.env, ...env }, stdout: "pipe", stderr: "pipe", timeout: limit * 1000 });
  const text = `${r.stdout}${r.stderr}`;
  if (r.exitCode !== 0) throw new Error(`${command.slice(0, 4).join(" ")} failed (${r.exitCode}):\n${text.slice(-3000)}`);
  return text;
};

const work = join(film, "renders", "bake");
mkdirSync(work, { recursive: true });
const newest = Math.max(...[...globSync(join(here, "../src/airport/**/*.ts")), ...globSync(join(film, "assets/public/worlds/airport/!(light|faces)/**/*.*"))].map((f) => statSync(f).mtimeMs));
const stale = positionals.filter((area) => {
  const [pack, setup] = ["bin.gz", "json"].map((end) => statSync(join(film, "renders", `bake_${area}.${end}`), { throwIfNoEntry: false })?.mtimeMs ?? 0);
  return pack < newest || setup < pack;
});
if (stale.length) console.log(`packing ${stale.join(", ")}`);
if (stale.length) run(["bun", "run", "render", "stills", "--entry", relative(film, join(here, "bake-airport-page.ts")).replaceAll("\\", "/"), "--lab", `area=${stale.join()}`, "--keep"], 4 * 3600, { LIVE_CHROME_SWIFTSHADER: "1" });
const light = join(film, "assets/public/worlds/airport/light");
mkdirSync(light, { recursive: true });
for (const area of positionals) {
  try {
    bake(area);
  } catch (error) {
    console.error(`${area}: ${error.message}`);
    process.exitCode = 1;
  }
}

function readLayout(file) {
  const bytes = readFileSync(file);
  const end = 4 + bytes.readUInt32LE(0);
  return { ...JSON.parse(bytes.toString("utf8", 4, end)), parts: bytes.subarray(end) };
}

function bake(area) {
  const scene = join(film, "renders", `bake_${area}.bin`);
  writeFileSync(scene, gunzipSync(readFileSync(`${scene}.gz`)));
  const setup = JSON.parse(readFileSync(join(film, "renders", `bake_${area}.json`), "utf8"));
  const size = Number(values.size);
  const bytes = readFileSync(scene);
  console.time("unwrapped");
  const laid = unwrap(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), size, setup.room);
  console.timeEnd("unwrapped");
  const key = createHash("sha1").update(bytes).update(String(size));
  console.log(`${laid.charts} charts, ${laid.seams.length / 8} smooth seams, ${laid.density.toFixed(0)} texels per metre`);
  const corners = join(work, `${area}.corners`);
  writeFileSync(corners, laid.corners);
  writeFileSync(`${corners}.owner`, laid.owner);
  writeFileSync(`${corners}.seams`, laid.seams);
  writeFileSync(`${corners}.inside`, laid.inside);

  const layout = join(light, `${area}.bin`);
  const parts = Buffer.concat(laid.parts.map((p) => Buffer.from(p.buffer, p.byteOffset, p.byteLength)));
  const before = existsSync(layout) ? readLayout(layout) : undefined;
  const same = before && before.parts.equals(parts) && JSON.stringify(before.meshes) === JSON.stringify(laid.records);
  if (!same) {
    if (!times.includes("day")) throw new Error("its fixed things changed since the daylight was baked: bake day first");
    rmSync(layout, { force: true });
    for (const state of setup.states) rmSync(join(light, `${area}${state.suffix}.exr`), { force: true });
  }

  const means = same ? { ...before.means } : {};
  const writeLayout = () => {
    const text = new TextEncoder().encode(JSON.stringify({ meshes: laid.records, means }));
    const header = new Uint8Array(Math.ceil((text.length + 4) / 4) * 4).fill(32);
    new DataView(header.buffer).setUint32(0, header.length - 4, true);
    header.set(text, 4);
    writeFileSync(layout, Buffer.concat([header, parts]));
  };
  for (const state of setup.states) {
    if (!times.includes(state.suffix.slice(1) || "day")) continue;
    const job = join(work, `${area}${state.suffix}.json`);
    const report = join(work, `${area}${state.suffix}.report.json`);
    const kept = join(work, `${area}${state.suffix}-${key.copy().update(JSON.stringify(state)).digest("hex").slice(0, 12)}`);
    writeFileSync(
      job,
      JSON.stringify({
        ...state,
        sky: state.sky && { ...state.sky, file: resolve(film, "assets/public/worlds/airport", state.sky.file) },
        scene,
        corners,
        size,
        samples: Number(values.samples),
        kept,
        out: join(light, `${area}${state.suffix}.exr`),
        report,
      }),
    );
    const text = run([blender, "-b", "-t", String(Math.max(1, Math.floor(cpus().length / 2))), "--factory-startup", "-P", join(here, "bake-airport.py"), "--", job], 4 * 3600);
    if (!existsSync(report)) throw new Error(text.slice(-3000));
    for (const f of [`${report}.exr`, ...globSync(`${kept.replaceAll("\\", "/")}.*`)]) rmSync(f, { force: true });
    const r = JSON.parse(readFileSync(report, "utf8"));
    console.log(`${area}${state.suffix}: ${text.match(/goes on after \d+|\d+ samples after \d+ s|baked in .*/g)?.join(", ")}, mean ${r.mean.toFixed(3)}, p95 ${r.p95.toFixed(3)}`);
    means[state.suffix] = r.mean;
    writeLayout();
  }
  for (const file of [scene, corners, `${corners}.owner`, `${corners}.seams`, `${corners}.inside`]) rmSync(file, { force: true });
}
