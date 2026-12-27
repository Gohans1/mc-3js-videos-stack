// Bakes the light of korea-border's buildings in Cycles: bun <this file> <area>... from a film that has the world installed.
import { existsSync, globSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { cpus } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { gunzipSync } from "node:zlib";

import { unwrap } from "./unwrap-airport.mjs";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { size: { type: "string", default: "4096" }, samples: { type: "string", default: "256" }, hours: { type: "string", default: "day,sunset,night" } },
});
if (!positionals.length) throw new Error("usage: bun bake-korea.mjs <area>... [--size 4096] [--samples 256] [--hours day,sunset,night]");
const film = process.cwd();
const here = dirname(fileURLToPath(import.meta.url));
const blender = process.env.BLENDER ?? /^BLENDER=(.*)$/m.exec(readFileSync(resolve(here, "../../../.env.local"), "utf8"))?.[1]?.trim().replace(/^["']|["']$/g, "");
if (!blender) throw new Error("BLENDER is not set in .env.local");
const run = (command, seconds) => {
  const r = Bun.spawnSync(command, { cwd: film, stdout: "pipe", stderr: "pipe", timeout: seconds * 1000 });
  const text = `${r.stdout}${r.stderr}`;
  if (r.exitCode !== 0) throw new Error(`${command.slice(0, 4).join(" ")} failed (${r.exitCode}):\n${text.slice(-3000)}`);
  return text;
};

const renders = join(film, "renders");
const work = join(renders, "bake");
const light = join(film, "assets/public/worlds/korea-border/light");
for (const dir of [work, light]) mkdirSync(dir, { recursive: true });
const page = (file, ...lab) => run(["bun", "run", "render", "stills", "--entry", relative(film, join(here, file)).replaceAll("\\", "/"), ...lab.flatMap((v) => ["--lab", v]), "--keep"], 3600);
console.log(page("bake-korea-page.ts", `area=${positionals.join()}`).match(/^.*triangles to light.*$/gm)?.join("\n"));

for (const area of positionals) {
  const setup = JSON.parse(readFileSync(join(renders, `bake_${area}.json`), "utf8"));
  const scene = join(work, `${area}.bin`);
  const bytes = gunzipSync(readFileSync(join(renders, `bake_${area}.bin.gz`)));
  writeFileSync(scene, bytes);
  const size = Number(values.size);
  const laid = unwrap(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), size, setup.room);
  console.log(`${area}: ${laid.charts} charts, ${laid.density.toFixed(0)} texels per metre`);
  const corners = join(work, `${area}.corners`);
  for (const [end, data] of Object.entries({ "": laid.corners, ".owner": laid.owner, ".seams": laid.seams, ".inside": laid.inside })) writeFileSync(corners + end, data);

  const text = new TextEncoder().encode(JSON.stringify({ meshes: laid.records }));
  const header = new Uint8Array(Math.ceil((text.length + 4) / 4) * 4).fill(32);
  new DataView(header.buffer).setUint32(0, header.length - 4, true);
  header.set(text, 4);
  const layout = Buffer.concat([header, ...laid.parts.map((p) => Buffer.from(p.buffer, p.byteOffset, p.byteLength))]);
  const file = join(light, `${area}.bin`);
  if (!existsSync(file) || !readFileSync(file).equals(layout)) for (const old of [light, work].flatMap((dir) => globSync(`${dir.replaceAll("\\", "/")}/${area}-*`))) rmSync(old);
  writeFileSync(file, layout);

  for (const state of setup.states.filter((s) => values.hours.split(",").includes(s.hour))) {
    const name = `${area}-${state.hour}`;
    const [job, report, kept] = ["job.json", "report.json", "kept"].map((end) => join(work, `${name}.${end}`));
    rmSync(report, { force: true });
    writeFileSync(job, JSON.stringify({ ...state, sky: { ...state.sky, file: join(renders, `sky_${area}_${state.hour}.hdr`) }, scene, corners, size, samples: Number(values.samples), kept, report, out: join(light, `${name}.exr`) }));
    const said = run([blender, "-b", "-t", String(Math.max(1, Math.floor(cpus().length / 2))), "--factory-startup", "-P", join(here, "bake-airport.py"), "--", job], 4 * 3600);
    if (!existsSync(report)) throw new Error(said.slice(-3000));
    for (const f of [`${report}.exr`, ...globSync(`${kept.replaceAll("\\", "/")}.*`)]) rmSync(f, { force: true });
    const { mean, p95 } = JSON.parse(readFileSync(report, "utf8"));
    console.log(`${name}: ${said.match(/baked in .*/)?.[0]}, mean ${mean.toFixed(3)}, p95 ${p95.toFixed(3)}`);
    console.log(page("bake-korea-probes.ts", `area=${area}`, `hour=${state.hour}`).match(/^.*: probes .*$/m)?.[0]);
    renameSync(join(renders, `${name}.probes`), join(light, `${name}.probes`));
  }
  for (const end of ["", ".owner", ".seams", ".inside"]) rmSync(corners + end, { force: true });
  rmSync(scene, { force: true });
}
