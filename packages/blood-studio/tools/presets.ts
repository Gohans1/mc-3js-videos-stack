import { readdirSync, readFileSync } from "node:fs";

export type Preset = {
  uid: string;
  kind: string;
  group: string;
  title: string;
  about?: string;
  from: string;
};

const NAMED: Record<string, [kind: string, group: string]> = {
  LIGHT: ["light-preset", "Lights"],
  KELVIN_CHIPS: ["kelvin", "Kelvin chips"],
  KELVIN_PAIRS: ["kelvin-pair", "Kelvin pairs"],
  GOBO: ["gobo", "Gobos"],
  ANIMATED_GOBO: ["animated-gobo", "Gobos"],
  SCREEN_EFFECT: ["screen-effect", "Screen effects"],
  SKY: ["sky-preset", "Sky"],
  PHYSICAL_SKY: ["physical-sky", "Physical sky"],
  VOLUMETRIC_CLOUD: ["cloud", "Clouds"],
  BACKDROP: ["backdrop", "Backdrops"],
  PARTICLE: ["particle", "Particles"],
  EMITTER: ["emitter", "Emitters"],
  MATERIAL: ["material", "Materials"],
  WATER: ["water", "Water"],
  ANALYTIC_WATER: ["analytic-water", "Water"],
  JERLOV_WATER: ["jerlov", "Water"],
  FLAME: ["flame", "Flames"],
  XRAY: ["xray", "X-ray"],
  SSS: ["sss", "Skin scattering"],
  AGX_LOOK: ["agx-look", "AgX looks"],
};

const DECLARED = /^export const ([A-Z][A-Z0-9_]*_(?:PRESETS|PROFILES|PRESET_IDS|TYPES|PAIRS|CHIPS))\b/gm;
const FORM = /_(PRESETS|PROFILES|PRESET_IDS|TYPES)$/;

const sentence = (text: string) => {
  const spaced = text.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").trim();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1).toLowerCase();
};

type Row = { title?: string; label?: string; description?: string; id?: string; name?: string };

export async function presetTables(src: string, skip: Set<string>) {
  const skipped = new Set([...skip].map((name) => name.replace(FORM, "")));
  const inputs: string[] = [src];
  const tables: { base: string; module: string; name: string; value: unknown }[] = [];
  for (const file of readdirSync(src).filter((name) => /(?<!\.d|\.test)\.ts$/.test(name)).sort()) {
    const path = `${src}/${file}`;
    inputs.push(path);
    const names = [...readFileSync(path, "utf8").matchAll(DECLARED)].map((found) => found[1]!);
    const listed = names.filter((name) => !skipped.has(name.replace(FORM, "")));
    if (!listed.length) continue;
    const module = await import(path);
    for (const name of listed) {
      tables.push({ base: name.replace(FORM, ""), module: file.replace(/\.ts$/, ""), name, value: module[name] });
    }
  }

  const rows: Preset[] = [];
  const seen = new Set<string>();
  for (const table of tables.sort((a, b) => Number(Array.isArray(a.value)) - Number(Array.isArray(b.value)))) {
    const [kind, group] = NAMED[table.base] ?? [table.base.toLowerCase().replaceAll("_", "-"), sentence(table.base)];
    const value = table.value as Record<string, Row> | (string | Row)[];
    const entries: [string, Row][] = Array.isArray(value)
      ? value.map((item) => (typeof item === "string" ? [item, {}] : [item.id ?? item.label ?? item.name ?? "", item]))
      : Object.entries(value);
    const main = tables.find((other) => other.base === table.base)!;
    for (const [id, row] of entries) {
      const uid = `${kind}:${id}`;
      if (!id || seen.has(uid)) continue;
      seen.add(uid);
      rows.push({
        uid,
        kind,
        group,
        title: row.title ?? row.label ?? sentence(id),
        about: row.description,
        from: `${main.module} ${main.name}`,
      });
    }
  }
  return { rows, inputs };
}
