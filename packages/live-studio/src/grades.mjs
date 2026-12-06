import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, extname, join } from "node:path";

import { readLUT } from "film-stage/lut";
import * as z from "zod";

import { Grade } from "./contract.ts";
import { atomicWriteSync } from "./safe-fs.mjs";

export const DEFAULT_PRESETS_FILE = join(
  process.env.APPDATA ?? process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config"),
  "live-studio",
  "adjust-presets.json",
);
const Lut = z.object({
  name: z.string(),
  url: z.string().regex(/^\/studio-luts\/[a-f0-9]{64}\.(cube|3dl)$/),
});
export const LutUpload = z.object({
  name: z.string().min(1).max(200),
  source: z
    .string()
    .min(1)
    .max(16 * 1024 * 1024),
});
export const PresetUpload = z.object({ name: z.string().trim().min(1).max(100), grade: Grade });
const Preset = PresetUpload.extend({ id: z.uuid(), source: LutUpload.optional() });
const read = (path, schema) =>
  existsSync(path) ? schema.parse(JSON.parse(readFileSync(path, "utf8"))) : [];
const write = (path, value) => {
  atomicWriteSync(path, JSON.stringify(value, null, 1) + "\n");
};

export const openGrades = (publicDir, presetsFile = DEFAULT_PRESETS_FILE) => {
  const index = join(publicDir, "studio-luts", "index.json");
  const luts = () => read(index, z.array(Lut)),
    presets = () => read(presetsFile, z.array(Preset));
  const addLut = (data) => {
    const { name, source } = LutUpload.parse(data),
      format = extname(name).slice(1).toLowerCase();
    if (format !== "cube" && format !== "3dl") throw new Error("Choose a .cube or .3dl LUT");
    const texture = readLUT(source, format),
      title = texture.name || name;
    texture.dispose();
    const url = `/studio-luts/${createHash("sha256").update(source).digest("hex")}.${format}`,
      all = luts(),
      old = all.find((x) => x.url === url);
    if (old) return old;
    const lut = { name: title, url };
    const dest = join(publicDir, url);
    mkdirSync(dirname(index), { recursive: true });
    if (!existsSync(dest)) writeFileSync(dest, source, { flag: "wx" });
    write(index, [...all, lut]);
    return lut;
  };
  const removeLut = (urlOrName) => {
    const key = String(urlOrName ?? "").trim();
    if (!key) throw new Error("Specify LUT url or name to remove");
    const all = luts();
    const idx = all.findIndex((x) => x.url === key || x.name === key);
    if (idx < 0) throw new Error(`LUT "${key}" not found`);
    const target = Lut.parse(all[idx]);
    const next = all.filter((_, i) => i !== idx);
    write(index, next);
    if (!next.some((x) => x.url === target.url)) {
      rmSync(join(publicDir, target.url), { force: true });
    }
    return { removed: true, lut: target };
  };
  const savePreset = (name, grade) => {
    const next = PresetUpload.parse({ name, grade }),
      all = presets();
    const preset = { ...next, id: randomUUID() };
    if (next.grade.lut) {
      const lut = Lut.parse(next.grade.lut);
      preset.source = {
        name: `preset${extname(lut.url)}`,
        source: readFileSync(join(publicDir, lut.url), "utf8"),
      };
    }
    write(presetsFile, [...all, preset]);
    return { id: preset.id, name: preset.name };
  };
  const deletePreset = (idOrName) => {
    const key = String(idOrName ?? "").trim();
    if (!key) throw new Error("Specify preset id or name to delete");
    const all = presets();
    let idx = all.findIndex((p) => p.id === key);
    if (idx < 0) idx = all.findIndex((p) => p.name === key);
    if (idx < 0) throw new Error(`Preset "${key}" not found`);
    const target = all[idx];
    const next = all.filter((_, i) => i !== idx);
    write(presetsFile, next);
    return { deleted: true, id: target.id, name: target.name };
  };
  const applyPreset = (id) => {
    const preset = presets().find((p) => p.id === id);
    if (!preset) throw new Error("This preset no longer exists");
    const grade = structuredClone(preset.grade);
    if (preset.source) grade.lut = { ...grade.lut, ...addLut(preset.source) };
    return grade;
  };
  return {
    addLut,
    removeLut,
    savePreset,
    deletePreset,
    applyPreset,
    list: () => ({ luts: luts(), presets: presets().map(({ id, name }) => ({ id, name })) }),
  };
};
