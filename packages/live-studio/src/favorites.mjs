import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import * as z from "zod";

import { openSoundKit, SOUND_KIT_FILE, withFileLock } from "./sound-kit.mjs";

export const FAVORITES_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "../../../favorites");
export const FAVORITES = join(FAVORITES_DIR, "default.json");
const LEGACY = join(
  process.env.APPDATA ?? process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config"),
  "live-studio",
  "favorites.json",
);
export const LIST_NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;
const Favorites = z.object({
  sounds: z.array(z.string()).default([]),
  effects: z.array(z.string()).default([]),
  kitStarsImported: z.literal(true).optional(),
});
export const FavoriteChange = z.object({
  kind: z.enum(["sounds", "effects"]),
  id: z.string().min(1).max(200),
  on: z.boolean(),
});

const kitStarIds = (kit) =>
  Object.values(kit.items)
    .filter((item) => item.tier === 1)
    .map((item) => item.id);

export const openFavorites = (
  file = FAVORITES,
  legacyKitFile = resolve(file) === FAVORITES ? SOUND_KIT_FILE : undefined,
) => {
  const legacy = resolve(file) === FAVORITES ? LEGACY : undefined;
  let cachedShown = null;
  const sourceStamp = () => {
    const from = [file, legacy].find((f) => f && existsSync(f));
    if (!from) return "missing";
    const st = statSync(from, { throwIfNoEntry: false });
    return st?.isFile() ? `${from}:${st.size}:${st.mtimeMs}:${st.ctimeMs}` : "missing";
  };
  const readStored = () => {
    const from = [file, legacy].find((f) => f && existsSync(f));
    return Favorites.parse(from ? JSON.parse(readFileSync(from, "utf8")) : {});
  };
  const write = (all) => {
    mkdirSync(dirname(file), { recursive: true });
    const fresh = `${file}.${process.pid}.tmp`;
    writeFileSync(fresh, JSON.stringify(all, null, 1) + "\n");
    renameSync(fresh, file);
  };
  const readKitStars = (stored) =>
    !stored.kitStarsImported && legacyKitFile
      ? kitStarIds(openSoundKit(legacyKitFile).shown())
      : [];
  const withKitStars = (stored, ids) => {
    if (stored.kitStarsImported || !ids.length) return stored;
    return { ...stored, sounds: [...new Set([...stored.sounds, ...ids])], kitStarsImported: true };
  };
  const publicFields = ({ sounds, effects }) => ({ sounds, effects });
  const persistKitStars = (ids) =>
    withFileLock(file, () => {
      const stored = readStored();
      const all = withKitStars(stored, ids);
      if (all !== stored) write(all);
      cachedShown = null;
      return publicFields(all);
    });
  const importKitStars = (kit) => {
    const ids = kitStarIds(kit);
    if (ids.length) persistKitStars(ids);
  };
  const read = () => {
    const stored = readStored();
    const ids = readKitStars(stored);
    if (!ids.length) return publicFields(stored);
    try {
      return persistKitStars(ids);
    } catch (e) {
      console.warn(`favorites: could not save imported Kit stars (${e.message})`);
      return publicFields(withKitStars(stored, ids));
    }
  };
  const set = ({ kind, id, on }) =>
    withFileLock(file, () => {
      const stored = readStored();
      const all = withKitStars(stored, readKitStars(stored)),
        rest = all[kind].filter((x) => x !== id);
      all[kind] = on ? [...rest, id] : rest;
      write(all);
      const res = publicFields(all);
      cachedShown = { stamp: sourceStamp(), data: res };
      return res;
    });
  const shown = () => {
    const stamp = sourceStamp();
    if (cachedShown && cachedShown.stamp === stamp) return cachedShown.data;
    try {
      const data = read();
      cachedShown = { stamp: sourceStamp(), data };
      return data;
    } catch (e) {
      console.warn(
        `favorites: ${file} doesn't parse (${e.message}); no stars shown until it's fixed`,
      );
      const empty = { sounds: [], effects: [] };
      cachedShown = { stamp, data: empty };
      return empty;
    }
  };
  return { file, read, shown, set, importKitStars };
};

export const favoriteLists = (dir = FAVORITES_DIR) => {
  const open = (name = "default") => openFavorites(join(dir, `${name}.json`));
  const lists = () => {
    const names = existsSync(dir)
      ? readdirSync(dir).flatMap((f) => (f.endsWith(".json") ? [f.slice(0, -5)] : []))
      : [];
    return [...new Set(["default", ...names.filter((n) => LIST_NAME.test(n))])].map((name) => {
      const { sounds, effects } = open(name).shown();
      return { name, count: sounds.length + effects.length };
    });
  };
  return { dir, lists, open };
};
