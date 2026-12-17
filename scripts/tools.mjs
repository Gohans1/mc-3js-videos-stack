import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import { LOCAL } from "./vault.mjs";

const both = (pkg) => ({ win32: pkg, darwin: pkg, linux: pkg });
const TOOLS = [
  { name: "curl", why: "downloads", needed: true, pkg: both("curl") },
  { name: "ffmpeg", why: "sound conversion and takes", needed: true, pkg: both("ffmpeg") },
  { name: "ffprobe", why: "sound lengths", needed: true, pkg: both("ffmpeg") },
  { name: "aria2c", why: "Sonniss torrent packs, bun run fetch:sound-raw", pkg: both("aria2") },
  {
    name: "python",
    why: "Jev ranking in bun run find, beat detection",
    pkg: { ...both("python"), linux: "python3" },
  },
  {
    name: "uv",
    why: "the earshot and ASR (voice:align) venvs",
    pkg: { win32: "uv", darwin: "uv" },
  },
  { name: "earshot", why: "listening for the AI", pkg: {} },
  {
    name: "rubberband",
    why: "speed and pitch changes",
    pkg: { ...both("rubberband"), linux: "rubberband-cli" },
  },
];
const findRubberband = (platform = process.platform) => {
  if (process.env.RUBBERBAND?.trim() && existsSync(process.env.RUBBERBAND.trim())) {
    return process.env.RUBBERBAND.trim();
  }
  const bin = platform === "win32" ? "rubberband.exe" : "rubberband";
  const roots = [
    join(LOCAL, "tools"),
    join(homedir(), ".local", "share", "live-studio", "tools"),
  ];
  for (const dir of roots) {
    if (!existsSync(dir)) continue;
    if (existsSync(join(dir, "rubberband", bin))) return join(dir, "rubberband", bin);
    try {
      const dirs = readdirSync(dir, { withFileTypes: true })
        .filter((e) => e.isDirectory() && /^rubberband(?:-|$)/i.test(e.name))
        .map((e) => e.name)
        .sort((a, b) => b.localeCompare(a, "en", { numeric: true }));
      for (const name of dirs) {
        if (existsSync(join(dir, name, bin))) return join(dir, name, bin);
        if (existsSync(join(dir, name, "bin", bin))) return join(dir, name, "bin", bin);
      }
    } catch {}
  }
  return null;
};
const MANAGER = { win32: "scoop install", darwin: "brew install", linux: "sudo apt install" };

export const toolCheck = (which = Bun.which, platform = process.platform) => {
  const stop = [],
    later = [];
  for (const { name, why, needed, pkg } of TOOLS) {
    if (which(name) || (name === "rubberband" && Boolean(findRubberband(platform)))) continue;
    const how = pkg[platform] ? `${MANAGER[platform]} ${pkg[platform]}` : "see INSTALL.md";
    (needed ? stop : later).push(`${name} (${why}): ${how}`);
  }
  if (platform === "win32" && (stop.length || later.length) && !which("scoop"))
    (stop.length ? stop : later).unshift("scoop (installs the rest): see https://scoop.sh");
  return { stop, later };
};
