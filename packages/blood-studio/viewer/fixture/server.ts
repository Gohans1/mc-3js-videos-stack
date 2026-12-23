
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { basename, join, resolve } from "node:path";

import type { ViewerRecord } from "../src/messages";

const REPO = resolve(import.meta.dir, "../../../..");
const SHELF = "E:/mc_vault/real";
const built = resolve(process.argv[2] ?? join(import.meta.dir, "../../dist"));
const port = Number(process.argv[3] ?? 8931);

interface Item {
  record: ViewerRecord;
  files: Partial<Record<"file" | "model" | "thumb" | "audio" | "video", string>>;
  siblings?: string[];
}

const items = new Map<string, Item>();

function add(uid: string, kind: string, title: string, loader: string, files: Item["files"], extra: Partial<ViewerRecord> = {}, siblings?: string[]) {
  for (const path of Object.values(files))
    if (!existsSync(path!) && !uid.startsWith("missing:")) return console.warn(`skipped ${uid}: no ${path}`);
  const preview: NonNullable<ViewerRecord["preview"]> = { loader };
  for (const part of ["model", "thumb", "audio", "video"] as const) if (files[part]) preview[part] = files[part];
  items.set(uid, { record: { uid, kind, title, file: files.file ?? files.model ?? "", preview, ...extra }, files, siblings });
}

const person = (uid: string, title: string, film: string, name: string) =>
  add(uid, "avatar", title, "gltf", { model: `${REPO}/films/${film}/assets/public/cast/${name}.glb` });
person("rocketbox:Female_Adult_08", "Female Adult 08", "dance-outro-demo", "Female_Adult_08");
person("rocketbox:Male_Adult_05", "Male Adult 05", "dance-outro-demo", "Male_Adult_05");
person("makehuman:man_asian", "Man Asian", "dance-outro-demo", "man_asian");
person("cast:salaryman", "Salaryman", "japan-vanish", "salaryman");
add("rocketbox:Female_Adult_01", "avatar", "Female Adult 01", "avatar", {}, { cli: "bun run real-cast rocketbox:Female_Adult_01" });

const mixamo = (stem: string, title: string) =>
  add(`mocap:mixamo/${stem}`, "mocap", title, "fbx-clip", { model: `${REPO}/vault/motion/mixamo/${stem}.fbx` });
mixamo("Silly_Dancing_The_Twist_c9c65aac", "Silly Dancing The Twist");
mixamo("Walking_1ead39af", "Walking");
mixamo("Walking_While_Swatting_At_Bugs_In_The_Air_c9c8ea4a", "Walking While Swatting At Bugs");
for (const [clip, file, sibling] of [
  ["ual1/Idle_Loop", "ual1/AnimationLibrary_Godot_Standard.gltf", "ual1/AnimationLibrary_Godot_Standard.bin"],
  ["ual2/Farm_Harvest", "ual2/UAL2_Standard.glb", ""],
])
  add(`mocap:${clip}`, "mocap", clip!, "ual-clip", { model: `${REPO}/vault/motion/${file}` }, {}, sibling ? [`${REPO}/vault/motion/${sibling}`] : []);
add("dance:floss", "dance", "Floss", "dance", { model: `${REPO}/packages/camera-lab/public/dances/floss.bin` });

const shelf = JSON.parse(readFileSync(`${SHELF}/catalog.json`, "utf8")) as Record<
  string,
  { name: string; type: string; files: string[]; categories?: string[] }
>;
function shelfItem(id: string) {
  const entry = shelf[id];
  if (!entry) return console.warn(`skipped ${id}: not on the shelf`);
  const files = entry.files.map((f) => `${SHELF}/${f}`);
  const animal = entry.categories?.some((c) => /animal/i.test(c));
  if (entry.type === "model") add(id, animal ? "animal" : "model", entry.name, "gltf", { model: files[0]! }, {}, files);
  else if (entry.type === "hdri") add(id, "hdri", entry.name, "hdri", { model: files[0]! });
  else add(id, "texture", entry.name, "", { file: files[0]! });
}
for (const id of [
  "polyhaven:wooden_stool_02",
  "sketchfab:787834f9caa2474d9f1814b807c072d7",
  "sketchfab:aec25699660043a29595f9572149d1e8",
  "sketchfab:b8c251d79e104922bc0497a5d2fdf822",
  "polyhaven:abandoned_hall_01",
  "polyhaven:forrest_ground_01",
])
  shelfItem(id);
add("film-asset:crocodile", "animal", "Nile crocodile (film)", "gltf", {
  model: `${REPO}/films/homesick-crocodile/assets/public/models/nile-crocodile-4k.glb`,
});

const lab = `${REPO}/packages/camera-lab/public`;
add("camera:dolly-in", "camera", "Dolly in", "camera", { file: `${lab}/presets.json` });
for (const prop of ["office-executive-desk", "office-safe", "set-executive-office"])
  add(`film-props:${prop}`, "prop", prop, "film-prop", {});

add("film:farm-stay", "film", "Farm stay", "film", { video: `${REPO}/films/farm-stay/renders/draft_video.mp4` });
const sfx = `${REPO}/vault/sound/sfx/ambience`;
const wav = readdirSync(sfx).find((n) => n.endsWith(".wav"))!;
add("sfx:ambience", "sfx", wav, "sound", { audio: `${sfx}/${wav}` });
add("asset:thumb", "film-asset", "Camera thumbnail", "", { thumb: `${lab}/thumbs/camera/crane.webp` });

add("broken:glb", "model", "Damaged file", "gltf", { model: join(import.meta.dir, "server.ts") });
add("missing:glb", "model", "Missing file", "gltf", { model: `${SHELF}/nothing-here.glb` });

const HARNESS = Bun.file(join(import.meta.dir, "harness.html"));

function send(path: string, req: Request): Response {
  const file = Bun.file(path);
  if (!existsSync(path)) return new Response("not found", { status: 404 });
  const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.get("range") ?? "");
  const headers = { "accept-ranges": "bytes", "cache-control": "no-store" };
  if (!range) return new Response(file, { headers });
  const from = Number(range[1]);
  const to = range[2] ? Number(range[2]) : file.size - 1;
  return new Response(file.slice(from, to + 1), {
    status: 206,
    headers: { ...headers, "content-type": file.type, "content-range": `bytes ${from}-${to}/${file.size}` },
  });
}

const server = Bun.serve({
  hostname: "127.0.0.1",
  port,
  fetch(req) {
    const url = new URL(req.url);
    if (url.pathname === "/") return new Response(HARNESS, { headers: { "content-type": "text/html; charset=utf-8" } });
    if (url.pathname === "/api/records") return Response.json([...items.values()].map((i) => i.record));
    if (url.pathname === "/api/file") {
      const item = items.get(url.searchParams.get("uid") ?? "");
      const part = (url.searchParams.get("part") ?? "file") as keyof Item["files"];
      const path = item?.files[part];
      if (!path) return new Response("no such file", { status: 404 });
      const rel = url.searchParams.get("rel");
      if (rel === null) return send(path, req);
      const sibling = item.siblings?.find((s) => basename(s) === basename(rel));
      return sibling ? send(sibling, req) : new Response("no such sibling", { status: 404 });
    }
    const name = basename(url.pathname);
    return send(join(built, name), req);
  },
});
console.log(`viewer fixture: http://127.0.0.1:${server.port}/ (${items.size} items)`);
