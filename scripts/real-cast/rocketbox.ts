import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";

import { writeAtomic } from "../real-asset/ledger";
import { writeResponseToFile } from "../real-asset/stream";

export const ROCKETBOX_REPO = "https://github.com/microsoft/Microsoft-Rocketbox";
export const ROCKETBOX_SHA = "0943055db6ec570bcef9f2c8b41c9e5467c808f9";
const RAW = `https://raw.githubusercontent.com/microsoft/Microsoft-Rocketbox/${ROCKETBOX_SHA}`;
const TREE = `https://api.github.com/repos/microsoft/Microsoft-Rocketbox/git/trees/${ROCKETBOX_SHA}?recursive=1`;

export type TreeEntry = { path: string; type: string; size?: number };
export type Avatar = {
  name: string;
  group: string;
  folder: string;
  who: string;
  fbx: TreeEntry;
  textures: TreeEntry[];
  preview?: TreeEntry;
};

export function avatarsOf(tree: TreeEntry[]): Avatar[] {
  const found = new Map<string, Omit<Avatar, "fbx"> & { fbx?: TreeEntry }>();
  const ensure = (group: string, name: string) => {
    const key = `${group}/${name}`;
    const existing = found.get(key);
    if (existing) return existing;
    const avatar: Omit<Avatar, "fbx"> & { fbx?: TreeEntry } = {
      name,
      group,
      folder: `Assets/Avatars/${group}/${name}`,
      who: name.replace(/_\d+$/, "").replaceAll("_", " ").toLowerCase(),
      textures: [],
    };
    found.set(key, avatar);
    return avatar;
  };
  for (const entry of tree) {
    if (entry.type !== "blob") continue;
    const sub = /^Assets\/Avatars\/([^/]+)\/([^/]+)\/(Export|Textures)\/([^/]+)$/.exec(entry.path);
    if (sub) {
      const [, group = "", name = "", kind, file = ""] = sub;
      const avatar = ensure(group, name);
      if (kind === "Export" && file === `${name}_facial.fbx`) avatar.fbx = entry;
      if (kind === "Textures" && /\.(?:tga|png|jpe?g|webp|bmp|tif|tiff|dds)$/i.test(file)) {
        avatar.textures.push(entry);
      }
      continue;
    }
    const top = /^Assets\/Avatars\/([^/]+)\/([^/]+)\/([^/]+)$/.exec(entry.path);
    if (top) {
      const [, group = "", name = "", file = ""] = top;
      if (file === `${name}.png`) ensure(group, name).preview = entry;
    }
  }
  return [...found.values()]
    .flatMap((a) => (a.fbx && a.textures.length > 0 ? [{ ...a, fbx: a.fbx }] : []))
    .sort((a, b) => a.name.localeCompare(b.name) || a.group.localeCompare(b.group));
}

async function download(url: string, at: string, size?: number) {
  if (existsSync(at) && (size === undefined || statSync(at).size === size)) return;
  mkdirSync(dirname(at), { recursive: true });
  const res = await fetch(url, { signal: AbortSignal.timeout(600_000) });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  await writeResponseToFile(res, at, url, size);
}

export async function rocketboxAvatars(shelf: string): Promise<Avatar[]> {
  const cached = join(shelf, `tree-${ROCKETBOX_SHA.slice(0, 8)}.json`);
  if (!existsSync(cached)) {
    const res = await fetch(TREE, {
      headers: { Accept: "application/vnd.github+json" },
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) throw new Error(`GitHub tree of Microsoft Rocketbox: HTTP ${res.status}`);
    mkdirSync(shelf, { recursive: true });
    writeAtomic(cached, JSON.stringify((await res.json()).tree));
  }
  return avatarsOf(JSON.parse(readFileSync(cached, "utf8")));
}

const localPath = (shelf: string, e: TreeEntry) =>
  join(shelf, e.path.replace(/^Assets\/Avatars\//, ""));

export async function fetchRocketboxPreview(
  avatar: Avatar,
  shelf: string,
): Promise<string | undefined> {
  if (!avatar.preview) return undefined;
  const at = localPath(shelf, avatar.preview);
  await download(`${RAW}/${avatar.preview.path}`, at, avatar.preview.size);
  return at;
}

export async function fetchRocketbox(avatar: Avatar, shelf: string) {
  const local = (e: TreeEntry) => localPath(shelf, e);
  for (const e of [avatar.fbx, ...avatar.textures])
    await download(`${RAW}/${e.path}`, local(e), e.size);
  await download(`${RAW}/LICENSE.md`, join(shelf, "LICENSE.md"));
  return {
    fbx: local(avatar.fbx),
    textures: dirname(local(avatar.textures[0] ?? avatar.fbx)),
    license: join(shelf, "LICENSE.md"),
  };
}
