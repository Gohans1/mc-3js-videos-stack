// Refuses a subject that would touch anything outside one folder: a scenario empties and rewrites the folders its subject
// names, and starts studios on its ports. Links count as the place they lead to.
// usage: bun guard.mjs <folder everything must be in> <subject file>...     exit 1 and one line for each thing it refuses
import { existsSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

const plain = (path) => path.replaceAll("\\", "/").toLowerCase();
const [allowed, ...subjects] = process.argv.slice(2);
if (!allowed || !subjects.length) throw new Error("usage: bun guard.mjs <allowed folder> <subject file>...");
const home = `${plain(realpathSync.native(allowed))}/`;
const refuse = (why) => { console.log(`refused: ${why}`); process.exitCode = 1; };

// Where a path leads. What does not exist yet is judged by the nearest folder that does.
const leads = (path) => { let at = resolve(path); while (!existsSync(at)) at = dirname(at); return plain(realpathSync.native(at)); };
const inside = (path, what) => {
  const asked = plain(resolve(path)), real = leads(path);
  if (!`${asked}/`.startsWith(home) || !`${real}/`.startsWith(home)) refuse(`${what} ${path} leads to ${real}`);
};
const links = (dir, deep) => {
  for (const one of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, one.name);
    if (one.isSymbolicLink()) {
      try { inside(realpathSync.native(path), `link ${path}:`); } catch { refuse(`link ${path} leads nowhere`); }
    } else if (one.isDirectory() && (one.name.startsWith("@") || (deep && !(basename(dir) === "node_modules")))) links(path, deep);
  }
};

for (const file of subjects) {
  const s = JSON.parse(readFileSync(file, "utf8"));
  const fill = (text) => text.replaceAll("{root}", s.root).replaceAll("{film}", s.film);
  const dirs = [...new Set([s.film, ...s.folders.map((f) => fill(f.dir))])];
  for (const dir of [s.root, ...dirs]) inside(dir, "folder");
  for (const line of s.env ?? []) {
    const value = fill(line.slice(line.indexOf("=") + 1));
    if (/^[a-z]:[\\/]/i.test(value)) inside(value, `variable ${line.split("=")[0]}`);
  }
  if (!existsSync(s.root)) continue;
  // The films a studio finds by itself are all that lie in films/: only the subject's own may be there.
  const films = join(s.root, "films"), own = new Set(dirs.filter((d) => plain(dirname(resolve(d))) === plain(resolve(films))).map((d) => basename(d)));
  if (existsSync(films)) {
    for (const name of readdirSync(films)) if (!own.has(name)) refuse(`${films}\\${name} is no film of this subject`);
    links(films, true);
  }
  links(s.root, false);
  const packages = join(s.root, "node_modules");
  if (existsSync(packages)) links(packages, false);
}
