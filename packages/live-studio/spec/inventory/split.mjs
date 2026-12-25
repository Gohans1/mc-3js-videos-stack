// Gives every file of the original Live Studio one owner in the port, and counts which part leans on which.
// usage: bun inventory/split.mjs <original repo> > docs/port/live-studio/split-files.tsv   (exit 1 when a file has no owner)
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

const home = path.join(process.argv[2], "packages/live-studio").replaceAll("\\", "/");

// The first rule that matches wins.
const RULES = [
  ["minecraft", /^src\/(asset-preview-.*|placed-lane)\.|^render\/asset-preview\.ts$|^app\/objects\/(ExpressionLibrary|ExpressionPreview)\.tsx$|^app\/objects\/(expression-library|path|placed-data)\.ts$/],
  ["stage", /^src\/(edit|lips|beats|frame|shutter|camera-bake|camera-bake-merge|narration|narration-bricks|file-json)\.ts$/],
  ["stage", /^src\/(camera-clock|camera-motion|velocity|warp)\./],
  ["stage", /^render\/(lab|target|page|encode|accum|lens|lighting|motion|order|pick|pops.*|probe|seen|spatial-.*|text|threshold-seam|touch|clearance)\.ts$/],
  ["stage", /^app\/picture\/(Stage|FilmView|FreeCamLens|GhostOverlay|FreeCameraControls)\.tsx$/],
  ["stage", /^app\/picture\/(camera-collision|camera-map|camera-monitor|capture|film-camera|filmcam|frame|freecam|live-gpu-draft|look|nightvision|pointer|release-scene|render|snapshot|still)\.ts$/],
  ["stage", /^app\/openfilm\/(render|onpicture)\.ts$|^app\/film\.d\.ts$|^app\/objects\/PropModelPreview\.tsx$/],
  ["checks-picture", /^checks\/|^framecheck\.mjs$|^qc\.mjs$|^sweep\.mjs$|^src\/(sweep|ref-coverage|ref-cuts|compare-video.*|scopes-math)\./],
  ["checks-film", /^check\.mjs$|^src\/(stale|weight|lookdev-guard|captions|repeated-warnings|bisect|final-ready|frozen-dissolve|grades|main-track)\./],
  ["render-jobs", /^render\.mjs$|^src\/(gpu-lock|gpu-queue|render-.*|draft-after|patch-draft|still-store|film-version|bake-store|json-slot)\./],
  ["render-page", /^src\/(page.*|chrome-.*|chunk-stream|views|note-thumb|byte-range|video|basis-assets|crop|owner-watch)\.|^vite\.config\.ts$/],
  ["server-sound", /^voice-mobile\/|^src\/(voice.*|sound.*|audio-.*|mouth-map|timing-audio-cli)\./],
  ["server-cli", /^(film|help|init|skills|wrong-place|collab|history|note|notes)\.mjs$|^src\/film-engine\/|^src\/(cli.*|media-.*|spatial-camera-cli|film-console|tool-write|merge-edits|note.*|md-heads|own-tools|lesson.*)\./],
  ["server-core", /^src\//],
  ["ui-lite", /^app\/lite\/|^app\/PhoneApp\.tsx$|^app\/shell\/PhoneBar\.tsx$|^app\/hooks\//],
  ["ui-frame", /^app\/(core|shell|components|timeline|keys|playback|activity|ports|options|lib|assets)\/|^app\/[^/]+$|^components\.json$/],
  ["ui-sound", /^app\/sound\//],
  ["ui-panels", /^app\//],
  ["checks-film", /^perf\//],
  ["server-core", /^demo\/|^(package\.json|tsconfig\.json|LICENSE|\.git.*|\.oxlintrc\.json)$/],
];

const files = [];
(function walk(dir) {
  for (const name of readdirSync(dir).sort()) {
    if (name === "node_modules" || name === ".studio" || name === "renders") continue;
    const at = `${dir}/${name}`;
    if (statSync(at).isDirectory()) walk(at);
    else files.push(at.slice(home.length + 1));
  }
})(home);

const imports = (file) => {
  if (!/\.(ts|tsx|mjs|js)$/.test(file)) return [];
  const text = readFileSync(`${home}/${file}`, "utf8");
  return [...text.matchAll(/(?:from\s*|import\s*\(?\s*|\(\s*)["'](\.{1,2}\/[^"']+)["']/g)]
    .map((m) => path.posix.normalize(path.posix.join(path.posix.dirname(file), m[1])))
    .flatMap((at) => [at, `${at}.ts`, `${at}.tsx`, `${at}.mjs`, `${at}/index.ts`].filter((f) => owners.has(f)).slice(0, 1));
};
const owners = new Map();
for (const file of files) if (!file.startsWith("test/")) owners.set(file, RULES.find(([, at]) => at.test(file))?.[0]);

// A test goes to the part most of its imports belong to. A test that imports nothing is placed by its name.
const BY_NAME = [
  ["ui-lite", /lite-ui|lite-range|voice-mobile$/], ["server-core", /lite|api|boot|ports|tailscale|net|safe-fs|collab/],
  ["ui-sound", /voice-.*view|sound-.*view/], ["server-sound", /voice|sound|audio|narration/],
  ["render-jobs", /render|gpu|draft|still/], ["checks-picture", /lens|light|pops|motion|frame|qc|sweep|compare/],
  ["checks-film", /check|lab-|bench/], ["ui-panels", /note|lesson|openfilm/], ["server-cli", /cli|film|help|skills|wrong|r2-/], ["ui-frame", /^/],
];
for (const file of files.filter((f) => f.startsWith("test/"))) {
  const votes = {};
  for (const at of imports(file)) if (!at.startsWith("test/")) votes[owners.get(at)] = (votes[owners.get(at)] ?? 0) + 1;
  const best = Object.entries(votes).sort((a, b) => b[1] - a[1])[0]?.[0];
  owners.set(file, best ?? BY_NAME.find(([, at]) => at.test(path.basename(file).split(".")[0]))[0]);
}

const lines = (file) => (/\.(ts|tsx|mjs|js|css|html|json|md)$/.test(file) ? readFileSync(`${home}/${file}`, "utf8").split("\n").length : 0);
const lost = files.filter((f) => !owners.get(f));
console.log("part\tkind\tlines\tfile");
const total = {}, edges = {};
for (const [file, part] of [...owners].sort((a, b) => String(a[1]).localeCompare(String(b[1])) || a[0].localeCompare(b[0]))) {
  const kind = file.startsWith("test/") ? "test" : "code";
  const count = lines(file);
  console.log(`${part}\t${kind}\t${count}\t${file}`);
  const t = (total[part] ??= { code: 0, codeLines: 0, test: 0, testLines: 0 });
  t[kind]++; t[`${kind}Lines`] += count;
  if (kind === "code") for (const at of imports(file)) if (owners.get(at) !== part) {
    const key = `${part} -> ${owners.get(at)}`;
    edges[key] = (edges[key] ?? 0) + 1;
  }
}
console.error(Object.entries(total).map(([p, t]) => `${p.padEnd(16)} ${String(t.code).padStart(4)} files ${String(t.codeLines).padStart(7)} lines  ${String(t.test).padStart(4)} tests ${String(t.testLines).padStart(7)} lines`).join("\n"));
console.error(Object.entries(edges).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${String(n).padStart(5)}  ${k}`).join("\n"));
if (lost.length) { console.error(`no owner:\n${lost.join("\n")}`); process.exit(1); }
