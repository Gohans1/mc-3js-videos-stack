import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export const ROCKETBOX_REPO = "https://github.com/microsoft/Microsoft-Rocketbox";
export const ROCKETBOX_SHA = "0943055db6ec570bcef9f2c8b41c9e5467c808f9";
const RAW = `https://raw.githubusercontent.com/microsoft/Microsoft-Rocketbox/${ROCKETBOX_SHA}`;
const TREE = `https://api.github.com/repos/microsoft/Microsoft-Rocketbox/git/trees/${ROCKETBOX_SHA}?recursive=1`;

export type TreeEntry = { path: string; type: string; size?: number };
export type Avatar = {
  name: string;
  folder: string;
  who: string;
  fbx: TreeEntry;
  textures: TreeEntry[];
};

export function avatarsOf(tree: TreeEntry[]): Avatar[] {
  const found = new Map<string, Omit<Avatar, "fbx"> & { fbx?: TreeEntry }>();
  for (const entry of tree) {
    const m = /^Assets\/Avatars\/([^/]+)\/([^/]+)\/(Export|Textures)\/([^/]+)$/.exec(entry.path);
    if (!m || entry.type !== "blob") continue;
    const [, group = "", name = "", kind, file = ""] = m;
    const avatar = found.get(name) ?? {
      name,
      folder: `Assets/Avatars/${group}/${name}`,
      who: name.replace(/_\d+$/, "").replaceAll("_", " ").toLowerCase(),
      textures: [],
    };
    if (kind === "Export" && file === `${name}_facial.fbx`) avatar.fbx = entry;
    if (kind === "Textures" && /\.tga$/i.test(file)) avatar.textures.push(entry);
    found.set(name, avatar);
  }
  return [...found.values()]
    .flatMap((a) => (a.fbx ? [{ ...a, fbx: a.fbx }] : []))
    .sort((a, b) => a.name.localeCompare(b.name));
}

async function download(url: string, at: string, size?: number) {
  if (existsSync(at) && (size === undefined || statSync(at).size === size)) return;
  mkdirSync(dirname(at), { recursive: true });
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  writeFileSync(`${at}.part`, new Uint8Array(await res.arrayBuffer()));
  renameSync(`${at}.part`, at);
}

export async function rocketboxAvatars(shelf: string): Promise<Avatar[]> {
  const cached = join(shelf, `tree-${ROCKETBOX_SHA.slice(0, 8)}.json`);
  if (!existsSync(cached)) {
    const res = await fetch(TREE, { headers: { Accept: "application/vnd.github+json" } });
    if (!res.ok) throw new Error(`GitHub tree of Microsoft Rocketbox: HTTP ${res.status}`);
    mkdirSync(shelf, { recursive: true });
    writeFileSync(cached, JSON.stringify((await res.json()).tree));
  }
  return avatarsOf(JSON.parse(readFileSync(cached, "utf8")));
}

export async function fetchRocketbox(avatar: Avatar, shelf: string) {
  const local = (e: TreeEntry) => join(shelf, e.path.replace(/^Assets\/Avatars\//, ""));
  for (const e of [avatar.fbx, ...avatar.textures])
    await download(`${RAW}/${e.path}`, local(e), e.size);
  await download(`${RAW}/LICENSE.md`, join(shelf, "LICENSE.md"));
  return {
    fbx: local(avatar.fbx),
    textures: dirname(local(avatar.textures[0] ?? avatar.fbx)),
    license: join(shelf, "LICENSE.md"),
  };
}
