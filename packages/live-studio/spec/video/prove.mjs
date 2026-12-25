// Holds the proof that a finished video does not change: every frame that reaches the encoder, the encoder's settings, the
// arguments of FFmpeg and FFprobe, the decoded sound, and the pictures and videos written.
//   bun prove.mjs record  <subject.json> --out <folder> [--seconds 240] [case...]   play each case twice, write golden/
//   bun prove.mjs compare <subject.json> --out <folder> [--seconds 240] [case...]   play each case once, compare with golden/
//   bun prove.mjs compare ... --fault sound|picture   the film is a little wrong on purpose, so this has to find differences
// Finished cases are kept in <folder>. Exit code: 0 the same, 1 something differs or failed, 10 the seconds are over.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, linkSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { extname, join, relative, resolve } from "node:path";
import { makeFilm } from "./make-film.mjs";

const here = import.meta.dirname, spec = resolve(here, "..");
const json = (path) => JSON.parse(readFileSync(path, "utf8"));
const [mode, subjectPath, ...rest] = process.argv.slice(2);
const option = (name, otherwise) => {
  const i = rest.indexOf(name);
  return i < 0 ? otherwise : rest.splice(i, 2)[1];
};
const out = resolve(option("--out")), seconds = Number(option("--seconds", 1e9));
const fault = option("--fault");
const cases = json(join(here, "cases.json")).filter((c) => !rest.length || rest.includes(c.name));
const tools = json(join(here, "tools.json"));
const subject = json(subjectPath);
const began = performance.now();

const fill = (text) =>
  text.replace(/\{(root|film|spec|full|lite|PATH)\}/g, (_, key) =>
    ({ root: subject.root, film: `${subject.root}/films/none`, spec: spec.replaceAll("\\", "/"), PATH: process.env.PATH, ...subject.ports })[key]);

// The stand-ins, in a folder of their own per build.
const tapSource = createHash("sha256").update(readFileSync(join(here, "tap.mjs"))).update(readFileSync(join(here, "page-hook.js"))).digest("hex").slice(0, 12);
const taps = join(out, `tap-${tapSource}`);
if (!existsSync(join(taps, "ffprobe.exe"))) {
  mkdirSync(taps, { recursive: true });
  const built = spawnSync(process.execPath, ["build", "--compile", join(here, "tap.mjs"), "--outfile", join(taps, "ffmpeg.exe")], { stdio: "inherit" });
  if (built.status) process.exit(1);
  linkSync(join(taps, "ffmpeg.exe"), join(taps, "chrome-headless-shell.exe"));
  linkSync(join(taps, "ffmpeg.exe"), join(taps, "ffprobe.exe"));
}

const env = { ...process.env };
for (const name of subject.unset) delete env[name];
for (const line of subject.env) {
  const at = line.indexOf("=");
  const name = line.slice(0, at);
  for (const key of Object.keys(env)) if (key.toLowerCase() === name.toLowerCase()) delete env[key];
  env[name] = fill(line.slice(at + 1));
}
env.PATH = `${taps};${env.PATH}`;
env.CHROME = join(taps, "chrome-headless-shell.exe");
env.SPEC_TAP_FFMPEG = tools.ffmpeg;
env.SPEC_TAP_CHROME = tools.chrome;

const real = (program, args) => spawnSync(join(tools.ffmpeg, `${program}.exe`), args, { encoding: "utf8", maxBuffer: 1 << 28, windowsHide: true });
const sumOf = (...args) => {
  const r = real("ffmpeg", ["-v", "error", ...args, "-f", "hash", "-hash", "sha256", "-"]);
  return r.status === 0 ? r.stdout.trim().replace("SHA256=", "") : `unreadable: ${r.stderr.trim().split("\n")[0]}`;
};

const filesIn = (film) => {
  const found = new Map();
  for (const folder of ["renders", "sound"]) {
    if (!existsSync(join(film, folder))) continue;
    for (const entry of readdirSync(join(film, folder), { recursive: true, withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const path = join(entry.parentPath, entry.name), { mtimeMs, size } = statSync(path);
      found.set(relative(film, path).replaceAll("\\", "/"), `${mtimeMs} ${size}`);
    }
  }
  return found;
};

// What the finished file holds, apart from its container's own dates.
const contents = (film, name) => {
  const path = join(film, name), kind = extname(name).toLowerCase(), told = {};
  if (kind === ".mp4") {
    told.streams = JSON.parse(real("ffprobe", ["-v", "error", "-show_entries",
      "stream=codec_name,profile,level,width,height,pix_fmt,color_range,color_space,color_transfer,color_primaries,r_frame_rate,time_base,start_time,duration,nb_frames,sample_rate,channels:format=duration,start_time",
      "-of", "json", path]).stdout);
    told["packets"] = sumOf("-i", path, "-map", "0:v", "-c", "copy");
    told["decoded picture"] = sumOf("-i", path, "-map", "0:v");
    if (told.streams.streams.some((s) => s.channels)) told["decoded sound"] = sumOf("-i", path, "-map", "0:a", "-c:a", "pcm_f32le");
  } else if (kind === ".wav") told["decoded sound"] = sumOf("-i", path, "-c:a", "pcm_f32le");
  else if (/^\.(jpe?g|png)$/.test(kind)) {
    told.bytes = createHash("sha256").update(readFileSync(path)).digest("hex");
    told["decoded picture"] = sumOf("-i", path);
  }
  return told;
};

// Names that hold a process, a moment, a chance number or the hash of a program's own source.
const plain = (film) => (text) =>
  text.replaceAll("\\", "/").replaceAll(film.replaceAll("\\", "/"), "<film>").replaceAll(subject.root, "<root>")
    .replace(/<film>\/mix-[a-z0-9_]{8}\//g, "<film>/mix-<chance>/")
    .replace(/[A-Z]:\/[^"]*?\/Temp\/([a-z-]+-)[a-z0-9_]{6,8}(?=\/)/gi, "<temp>/$1<chance>")
    .replace(/\.(\d+)\.(\d{13})\.tmp/g, ".<process>.<moment>.tmp")
    .replace(/\.patch-\d+(-\w{6}(?=\/))?/g, (_, chance) => `.patch-<process>${chance ? "-<chance>" : ""}`)
    .replace(/(mix_cache\/(?:[\w.-]*?))[0-9a-f]{16,}/g, "$1<key>")
    .replace(/--user-data-dir=.*/, "--user-data-dir=<profile>").replace(/--disk-cache-dir=.*/, "--disk-cache-dir=<cache>")
    .replace(/127\.0\.0\.1:\d+/, "127.0.0.1:<port>");

const play = (one, round) => {
  const film = join(subject.root, "proof-films", `${subject.name}-${one.name}-${Date.now()}`);
  makeFilm(subject.root, film, one.film, fault);
  const tidy = plain(film), told = {}, versions = {};
  let before = filesIn(film);
  one.run.forEach((words, i) => {
    const step = `${i + 1} ${words.join(" ")}`, notes = join(out, "notes", `${round}-${one.name}-${Date.now()}`);
    mkdirSync(notes, { recursive: true });
    const [program, ...lead] = subject.commands.find((c) => c.name === words[0]).argv.map(fill);
    const at = performance.now();
    const done = spawnSync(program, [...lead, ...words.slice(1)], { cwd: film, env: { ...env, SPEC_TAP_OUT: notes }, encoding: "utf8", maxBuffer: 1 << 28, windowsHide: true });
    writeFileSync(join(notes, "said.txt"), `${done.stdout}\n--- stderr\n${done.stderr}`);
    console.log(`${one.name} ${step}: exit ${done.status}, ${Math.round((performance.now() - at) / 1000)} s`);
    const tell = (key, value) => { told[`${step} | ${key}`] = typeof value === "string" ? value : JSON.stringify(value); };
    tell("exit", String(done.status));
    const calls = [];
    let browsers = 0;
    for (const name of readdirSync(notes).filter((n) => n.endsWith(".jsonl")).sort()) {
      const lines = readFileSync(join(notes, name), "utf8").trim().split("\n").map((l) => JSON.parse(l));
      if (lines[0].program !== "chrome") { calls.push(...lines); continue; }
      const mine = `browser ${++browsers}`;
      for (const line of lines) {
        if (line.program) tell(`${mine} arguments`, line.args.map(tidy));
        else if (line.version) versions.chrome = line.version;
        else if (line.config) tell(`${mine} encoder ${line.configure} settings`, line.config);
        else { const { encoder, frame, ...facts } = line; tell(`${mine} encoder ${encoder} frame ${String(frame).padStart(4, "0")}`, facts); }
      }
    }
    // Some of them run at the same time, so the order they start in is not a promise.
    calls.map(({ program, args, read, exit, sounds }) => tidy(JSON.stringify({ program, args, read, exit, sounds }).replaceAll("\\\\", "/")))
      .sort().forEach((call, n) => tell(`call ${String(n + 1).padStart(3, "0")}`, call));
    const after = filesIn(film);
    for (const [name, stamp] of [...after].sort()) {
      if (before.get(name) === stamp || name.includes("mix_cache/")) continue;
      for (const [what, value] of Object.entries(contents(film, name))) tell(`${tidy(name)} ${what}`, value);
    }
    for (const name of before.keys()) if (!after.has(name)) tell(`${tidy(name)}`, "gone");
    before = after;
  });
  versions.ffmpeg = real("ffmpeg", ["-version"]).stdout.split("\n")[0].trim();
  return { versions, told };
};

const kept = (one, round) => {
  const path = join(out, round, `${one.name}.json`);
  if (existsSync(path)) return json(path);
  if ((performance.now() - began) / 1000 > seconds) process.exit(10);
  const result = play(one, round);
  mkdirSync(join(out, round), { recursive: true });
  writeFileSync(path, JSON.stringify(result, null, 1));
  return result;
};
const differ = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((key) => a[key] !== b[key]).sort();

let bad = 0;
for (const one of cases) {
  const golden = join(here, "golden", `${one.name}.json`);
  if (mode === "record") {
    const first = kept(one, "first"), second = kept(one, "second");
    const failed = Object.entries(first.told).filter(([key, value]) => key.endsWith("| exit") && value !== "0");
    if (failed.length) { console.log(`FAILED ${one.name}: ${failed.map(([key]) => key).join(", ")}`); bad++; continue; }
    const varies = Object.fromEntries(differ(first.told, second.told).map((key) => [key, [first.told[key] ?? null, second.told[key] ?? null]]));
    for (const key of Object.keys(varies)) delete first.told[key];
    mkdirSync(join(here, "golden"), { recursive: true });
    writeFileSync(golden, `${JSON.stringify({ versions: first.versions, same: first.told, varies }, null, 1)}\n`);
    console.log(`recorded ${one.name}: ${Object.keys(first.told).length} facts repeat, ${Object.keys(varies).length} do not`);
  } else {
    const was = json(golden), now = kept(one, "compared");
    if (JSON.stringify(was.versions) !== JSON.stringify(now.versions)) {
      console.log(`${one.name}: recorded with ${JSON.stringify(was.versions)}, this is ${JSON.stringify(now.versions)}: record again`); bad++; continue;
    }
    const wrong = differ(was.same, now.told).filter((key) => !(key in was.varies));
    for (const key of wrong.slice(0, 20)) console.log(`DIFFERS ${one.name} ${key}\n  was ${(was.same[key] ?? "nothing").slice(0, 400)}\n  now ${(now.told[key] ?? "nothing").slice(0, 400)}`);
    for (const [key, seen] of Object.entries(was.varies))
      if (!seen.includes(now.told[key] ?? null)) { wrong.push(key); console.log(`DIFFERS ${one.name} ${key}: neither of the two values the original gave`); }
    console.log(`${wrong.length ? "DIFFERS" : "same"} ${one.name}: ${Object.keys(was.same).length} facts, ${wrong.length} differ, ${Object.keys(was.varies).length} never repeated`);
    if (wrong.length) bad++;
  }
}
process.exit(bad ? 1 : 0);
