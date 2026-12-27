import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { cliArgs, jsonFile } from "../packages/live-studio/src/cli.mjs";
import { checkVault } from "./vault.mjs";
import { worldAreas } from "./world-areas";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const FILMS = join(ROOT, "films");
const STARTERS = join(ROOT, "packages", "film-worlds", "starters");
const WORLDS = existsSync(STARTERS) ? readdirSync(STARTERS) : [];
const HELP = `A new film from a template, from the repo root: copies templates/<template> into films/<name>, connects it to the studio
(package.json link and scripts, bun install). The Minecraft template also links the vault into it and builds its empty picks zip.
  bun run new-film <name> [studio port] [--ratio 16:9|9:16] [--template film|real-film] [--world <place> [--area <names>]]
  name: lowercase-with-dashes; port: studio's (default one above films' highest)
  --template real-film  realistic film (default): GLB models, HDRI light, no Minecraft code or vault links
  --template film       Minecraft film (legacy): mc-actor, mc-assets, block models, the Minecraft vault
  --world <place>       real-film that opens inside a finished place of packages/film-worlds, with its light, look and
                        files (${WORLDS.join(", ")}); then change src/world.ts, cameras and acting
  --area <names>        with --world airport|korea-border: only these areas, comma-separated; brings only their files
                        and opens with one shot in each
Example: bun run new-film river-crossing | bun run new-film cave-escape 47920 --template film
  bun run new-film lunch-rush --world grand-buffet
  bun run new-film the-theft --world airport --area house,baggage
Both templates open with a portrait demo. Use --ratio 16:9 for a wide film.
The Minecraft template requires a prepared vault (new machine: bun run setup). Downloads dependencies; each child step has a 5-minute limit.
The film name must also be unused by any existing workspace package.
Rejects ports already assigned to another film; an unrelated running service can still occupy the port.
If a step fails, the film is kept and the error prints the recovery command. Rerunning new-film never overwrites it.
next: cd films/<name>, read src/world.ts (real-film) or ../../CAPABILITIES.md (Minecraft), run bun run check, then bun run studio:lite --detach (studio --detach for Minecraft). Data rules: bun run skills get core --ref contract.`;

const VALID_RATIOS = ["16:9", "9:16"] as const;
export type FilmRatio = (typeof VALID_RATIOS)[number];
const TEMPLATES = ["film", "real-film"] as const;
export type FilmTemplate = (typeof TEMPLATES)[number];
const TEMPLATE_SKIP_NAMES = ["node_modules", "renders", "__pycache__", ".studio"] as const;

function shouldCopyTemplateEntry(srcPath: string): boolean {
  return !(TEMPLATE_SKIP_NAMES as readonly string[]).includes(basename(srcPath));
}

function validateRatio(raw: string | undefined): FilmRatio | null {
  if (!raw) return null;
  return (VALID_RATIOS as readonly string[]).includes(raw) ? (raw as FilmRatio) : null;
}

export function parseNewFilmArgs(argv: string[]): {
  name?: string;
  portArg?: string;
  ratio?: string;
  duplicateRatio?: boolean;
  template?: string;
  duplicateTemplate?: boolean;
  world?: string;
  area?: string;
} {
  const words: string[] = [];
  const flags: { ratio?: string; template?: string; world?: string; area?: string } = {};
  const duplicates = new Set<string>();
  for (let i = 0; i < argv.length; i++) {
    const flag = (["ratio", "template", "world", "area"] as const).find((f) => argv[i] === `--${f}`);
    if (flag) {
      if (flag in flags) duplicates.add(flag);
      flags[flag] = argv[++i];
    } else {
      words.push(argv[i]!);
    }
  }
  return {
    name: words[0],
    portArg: words[1],
    ...flags,
    ...(duplicates.has("ratio") ? { duplicateRatio: true } : {}),
    ...(duplicates.has("template") ? { duplicateTemplate: true } : {}),
  };
}

export function parseTailscaleDnsName(jsonText: string): string | null {
  try {
    const parsed = JSON.parse(jsonText);
    const raw = typeof parsed?.Self?.DNSName === "string" ? parsed.Self.DNSName.trim() : "";
    const clean = raw.replace(/\.+$/, "").toLowerCase();
    if (!clean || !/^[a-z0-9.-]+$/.test(clean) || clean.startsWith(".") || clean.includes("..")) {
      return null;
    }
    return clean;
  } catch {
    return null;
  }
}

export type TailscaleRunner = (
  cmd: string,
  args: string[],
  opts: { encoding: "utf8"; windowsHide: boolean; timeout: number },
) => { status: number | null; stdout?: string; error?: Error };

function detectTailscaleHost(runCmd: TailscaleRunner = spawnSync): string | null {
  try {
    const r = runCmd("tailscale", ["status", "--json"], {
      encoding: "utf8",
      windowsHide: true,
      timeout: 3000,
    });
    if (r.error || r.status !== 0 || !r.stdout) return null;
    return parseTailscaleDnsName(r.stdout);
  } catch {
    return null;
  }
}

const SHOT = 4;
export function openingShots(world: string, areas: readonly string[]) {
  const records = worldAreas(world, areas);
  const views = jsonFile(join(ROOT, "packages/film-worlds/src", world, "views.json"), ROOT) as Record<string, string>;
  const shots: object[] = [];
  const cam: object[] = [];
  for (const [i, { label, about, view }] of records.entries()) {
    const spec = views[areas[i]!]!.split(";").find((v) => v.split(/[:@]/)[0] === view);
    if (!spec) throw new Error(`views.json of ${world} has no view "${view}" for ${areas[i]}`);
    const [title, numbers] = spec.split(":") as [string, string];
    const [px, py, pz, lx, ly, lz, fov] = numbers.split(",").map(Number) as [number, number, number, number, number, number, number];
    const t = i * SHOT;
    shots.push({ t, name: label, area: areas[i], size: "wide (WS)", what: about, clock: Number(title.split("@")[1] ?? SHOT), id: crypto.randomUUID() });
    const near = (from: number, to: number) => Number((from + (to - from) * 0.03).toFixed(3));
    const key = { l: [lx, ly, lz], fov, wave: 0 };
    cam.push({ t, p: [px, py, pz], ...key, cut: true, id: crypto.randomUUID() }, { t: t + SHOT - 0.01, p: [near(px, lx), near(py, ly), near(pz, lz)], ...key, id: crypto.randomUUID() });
  }
  return { shots, cam, end: areas.length * SHOT };
}

function main() {
  const argv = cliArgs(HELP, ["--ratio RATIO", "--template TEMPLATE", "--world PLACE", "--area NAMES"], 2);
  const {
    name,
    portArg,
    ratio: ratioArg,
    duplicateRatio,
    template: templateArg = "real-film",
    duplicateTemplate,
    world,
    area,
  } = parseNewFilmArgs(argv);
  if (
    !name ||
    !/^[a-z0-9][a-z0-9-]*$/.test(name) ||
    /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/.test(name)
  ) {
    console.error(
      `${name ? `"${name}" is no film name: lowercase letters, digits and dashes, no Windows device names, as cave-escape` : "which name?"}: bun run new-film <name> [studio port] [--ratio 16:9|9:16] [--template film|real-film]`,
    );
    process.exit(2);
  }
  if (portArg !== undefined && !(/^\d+$/.test(portArg) && +portArg >= 1024 && +portArg <= 65535)) {
    console.error(`the studio port is a number from 1024 to 65535, got ${portArg}`);
    process.exit(2);
  }
  if (duplicateRatio) {
    console.error(
      `--ratio was passed more than once; pass it once: --ratio ${VALID_RATIOS.join("|")}`,
    );
    process.exit(2);
  }
  if (duplicateTemplate) {
    console.error(
      `--template was passed more than once; pass it once: --template ${TEMPLATES.join("|")}`,
    );
    process.exit(2);
  }
  if (!(TEMPLATES as readonly string[]).includes(templateArg)) {
    console.error(`--template takes ${TEMPLATES.join(" or ")}, got ${JSON.stringify(templateArg)}`);
    process.exit(2);
  }
  if (world !== undefined && (templateArg !== "real-film" || !WORLDS.includes(world))) {
    console.error(`--world takes ${WORLDS.join(" or ")} with --template real-film, got ${JSON.stringify(world)}`);
    process.exit(2);
  }
  const areas = area?.split(",") ?? [];
  let opening: ReturnType<typeof openingShots> | undefined;
  if (areas.length) {
    try {
      if (!world) throw new Error("--area names areas of a place: add --world airport");
      opening = openingShots(world, areas);
    } catch (e) {
      console.error(e instanceof Error ? e.message : e);
      process.exit(2);
    }
  }
  const template = templateArg as FilmTemplate;
  const minecraft = template === "film";
  let ratio: FilmRatio | undefined;
  if (ratioArg !== undefined) {
    const valid = validateRatio(ratioArg);
    if (!valid) {
      console.error(`--ratio takes ${VALID_RATIOS.join(" or ")}, got ${JSON.stringify(ratioArg)}`);
      process.exit(2);
    }
    ratio = valid;
  }
  const film = join(FILMS, name);
  if (existsSync(film)) {
    console.error(
      `films/${name} exists already; it was not changed. Use another name. To finish an interrupted creation:\nnext: bun packages/live-studio/init.mjs films/${name}${minecraft ? `, then bun run link ${name}` : ""}, then cd films/${name} and bun run ${minecraft ? "studio" : "studio:lite"} --detach`,
    );
    process.exit(1);
  }
  const studio = join(ROOT, "packages/live-studio");

  const films = (existsSync(FILMS) ? readdirSync(FILMS) : []).filter((f) =>
    existsSync(join(FILMS, f, "package.json")),
  );
  const packageFiles = [
    join(ROOT, "package.json"),
    ...films.map((f) => join(FILMS, f, "package.json")),
    ...readdirSync(join(ROOT, "packages")).map((p) => join(ROOT, "packages", p, "package.json")),
  ].filter(existsSync);
  if (packageFiles.some((file) => jsonFile(file, ROOT).name === name)) {
    console.error(
      `workspace package "${name}" exists already; choose another film name.\nnext: bun run new-film <different-name> [port]`,
    );
    process.exit(2);
  }
  const used = films
    .map((f) =>
      Number(
        /live\.mjs (\d+)/.exec(
          jsonFile(join(FILMS, f, "package.json"), ROOT).scripts?.studio ?? "",
        )?.[1],
      ),
    )
    .filter(Boolean);
  const port = Number(portArg) || Math.max(4324, ...used.map((p) => p + 1));
  if (port > 65535 || used.includes(port)) {
    console.error(
      `studio port ${port} ${port > 65535 ? "exceeds 65535" : "is already assigned to a film"}: bun run new-film ${name} <unused port from 1024 to 65535>`,
    );
    process.exit(2);
  }
  if (minecraft) {
    try {
      checkVault();
    } catch (e) {
      console.error(e instanceof Error ? e.message : e);
      process.exit(1);
    }
  }

  cpSync(join(ROOT, "templates", template), film, {
    recursive: true,
    filter: shouldCopyTemplateEntry,
  });
  if (world) cpSync(join(STARTERS, world), film, { recursive: true });
  if (opening) {
    const { shots, cam, end } = opening;
    const edit = join(film, "src/edit.json");
    for (const [file, data] of [
      [edit, { ...jsonFile(edit, ROOT), end }],
      [join(film, "src/timeline/shots.json"), shots],
      [join(film, "src/timeline/cam.json"), cam],
    ] as const)
      writeFileSync(file, `${JSON.stringify(data, null, 1)}\n`);
  }
  mkdirSync(join(film, "assets/public"), { recursive: true });
  const pkg = join(film, "package.json");
  const pkgText = readFileSync(pkg, "utf8")
    .replace("__NAME__", name)
    .replace("__PORT__", String(port));
  if (ratio) {
    const parsed = JSON.parse(pkgText);
    parsed["live-studio"] = { ...parsed["live-studio"], ratio };
    writeFileSync(pkg, `${JSON.stringify(parsed, null, 2)}\n`);
  } else {
    writeFileSync(pkg, pkgText);
  }
  const hosts = films.map((f) => join(FILMS, f, ".live_hosts")).find(existsSync);
  if (hosts) copyFileSync(hosts, join(film, ".live_hosts"));
  else {
    const tsHost = detectTailscaleHost();
    if (tsHost) writeFileSync(join(film, ".live_hosts"), `${tsHost}\n`);
  }

  const run = (cmd: string, args: string[], cwd: string) => {
    const r = spawnSync(cmd, args, { cwd, stdio: "inherit", windowsHide: true, timeout: 300_000 });
    if (r.error || r.status !== 0) {
      console.error(
        `${cmd} ${args.join(" ")} failed in ${cwd}${r.error ? `: ${r.error.message}` : ""}. Film kept; fix the error.\nnext: bun packages/live-studio/init.mjs films/${name}${minecraft ? `, then bun run link ${name}` : ""}`,
      );
      process.exit(1);
    }
  };
  run("bun", [join(studio, "init.mjs"), film], ROOT);
  if (minecraft) run("bun", ["scripts/link.ts", name], ROOT);
  if (world) run("bun", ["scripts/real-asset.ts", "pack", "install", world, ...(area ? ["--area", area] : []), "--film", film], ROOT);
  const guide = minecraft
    ? "read ../../CAPABILITIES.md (package, acting, VFX and skill atlas)"
    : world
      ? `read src/world.ts (what the place takes: areas to leave out, people, words), then bun run find <word> --kind prop for single objects (film-worlds:${world}:<part>)`
      : "run bun run skills get core --ref film (what the repo already does for you: camera bake, acting, checks), read src/world.ts (HDRI + GLB loading), then bun run real-asset --help to fetch models, HDRIs and textures";
  console.log(`\nfilms/${name} created from templates/${template}${world ? ` inside film-worlds/${world}` : ""}, dependencies installed${minecraft ? " and vault linked" : ""} (studio port ${port}${ratio ? `, ratio ${ratio}` : ""}).
next: cd films/${name}, ${guide}, run bun run check, then bun run ${minecraft ? "studio" : "studio:lite"} --detach (check with --status, stop with --stop)`);
}

if (import.meta.main) {
  main();
}
