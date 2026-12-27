/**
 * Writes `blood/lib/entries/presets.json`: what `mc find` lists from TypeScript tables (transitions,
 * anims, titles, lenses, eases, acting beats, film-props). Run `bun scripts/find-presets.ts` after
 * changing one of those tables; `scripts/test/find-presets.test.ts` fails while the file is behind.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

import { ASSETS_CATALOG } from "../packages/camera-lab/src/assets/catalog.ts";
import { type ShakeName, SHAKES } from "../packages/film-kit/src/handheld";
import { PRIME_LENSES } from "../packages/film-kit/src/lens";
import { ANIM_CURVES, ANIMS } from "../packages/film-stage/src/animate-meta";
import { EASE_JOBS, EASES } from "../packages/film-stage/src/camera-meta";
import { ADJUSTMENTS } from "../packages/film-stage/src/grade-meta";
import { LOOK_IDS, LOOKS } from "../packages/film-stage/src/looks";
import {
  FONTS,
  SHAPE_IN,
  SHAPE_OUT,
  SHAPES,
  TEXT_IN,
  TEXT_OUT,
  TEXT_PRESETS,
  TITLE_EASES,
} from "../packages/film-stage/src/titles";
import { TRANSITION_EASES, TRANSITIONS } from "../packages/film-stage/src/transitions-meta";
import { VELOCITY_EFFECTS, VELOCITY_LOOKS } from "../packages/film-stage/src/velocity-meta";
import { sentenceSlug } from "../packages/live-studio/app/sound/groups";
import { listActingBeats } from "../packages/real-actor/src/beats/index.ts";
import { ROOT } from "./vault.mjs";

export const PRESETS_FILE = join(ROOT, "blood/lib/entries/presets.json");

type Entry = {
  kind: string;
  id: string;
  cat: string;
  title: string;
  about: string;
  src?: string;
  data?: Record<string, unknown>;
};

export function presetEntries(): Entry[] {
  type Preset = {
    id: string;
    title?: string;
    tip?: string;
    cat?: string;
    category?: string;
    group?: string;
  };
  const sub = (kind: string) => (kind.includes("-") ? sentenceSlug(kind.split("-")[1]!) : "");
  const list = (kind: string, xs: readonly (Preset & { file?: string })[], file: string) =>
    xs.map((x) => {
      const f = x.file ?? file;
      return {
        kind,
        ...(f && { src: f.includes("/") ? f : `film-stage/${f}.ts` }),
        id: x.id,
        cat: x.category ?? x.cat ?? x.group ?? sub(kind),
        title: x.title ?? x.id,
        about: x.tip ?? "",
        data: { ...x },
      };
    });
  const SHAKE_META: Partial<Record<ShakeName, { title: string; tip: string }>> = {
    INVESTIGATION: {
      title: "Investigation",
      tip: "Attentive handheld search drift (rotate and move, 24fps Shakify)",
    },
    THE_CLOSEUP: {
      title: "The Closeup",
      tip: "Subtle breathing poise for tight character shots and dialogue (rotate and move)",
    },
    THE_WEDDING: {
      title: "The Wedding",
      tip: "Warm, balanced documentary hand sway (rotate and move)",
    },
    WALK_TO_THE_STORE: {
      title: "Walk To The Store",
      tip: "Rhythmic walking footsteps cadence (rotate and move)",
    },
    HANDYCAM_RUN: {
      title: "Handycam Run",
      tip: "Urgent jogging chase bounce (rotate and move)",
    },
    OUT_CAR_WINDOW: {
      title: "Out Car Window",
      tip: "Engine hum and high-frequency road vibration (rotate and move)",
    },
    BIKE_ON_GRAVEL_2D: {
      title: "Bike On Gravel 2D",
      tip: "Coarse chatter without translation drift (rotate only)",
    },
    SPACESHIP_SHAKE_2D: {
      title: "Spaceship Shake 2D",
      tip: "Heavy low-frequency hull rumble (rotate only)",
    },
    THE_ZEEK_2D: {
      title: "The Zeek 2D",
      tip: "Loose erratic tremble (rotate only)",
    },
  };
  const lenses = [
    ...PRIME_LENSES,
    {
      id: "shotSize",
      cat: "Helpers",
      title: "Shot Size Distance",
      tip: "Distance in metres for ECU/CU/MCU/MS/WS/EWS from subject height and mm",
      pkg: "film-kit/lens",
      code: "const d = shotSize('MCU', { height: 1.8, mm: 50 });",
    },
    {
      id: "frameSubject",
      cat: "Helpers",
      title: "Frame Subject",
      tip: "Computes { p, l, fov, mm } around a target [x, y, z] by shot size, angle, headroom, thirdX",
      pkg: "film-kit/lens",
      code: "const key = frameSubject([0, 1.5, 0], { size: 'MCU', mm: 50, thirdX: -0.33 });",
    },
    {
      id: "dollyZoom",
      cat: "Helpers",
      title: "Vertigo Dolly-Zoom",
      tip: "New camera distance holding subject size while changing lens FOV",
      pkg: "film-kit/lens",
      imports: ["dollyZoom", "fovOf"],
      code: "const d1 = dollyZoom(3, fovOf(35, 16 / 9), fovOf(85, 16 / 9));",
    },
    {
      id: "followTarget",
      cat: "Helpers",
      title: "Damped Rig Follow",
      tip: "Deterministic critically damped 3D spring lag/lead chase tracker across [from, to]",
      pkg: "film-kit/spring",
      code: "const rig = followTarget((t) => [x(t), 1.5, z(t)], { from: 0, to: 10, smooth: 0.25, lead: 0.15 });",
      file: "film-kit/spring.ts",
    },
  ];
  const shakes = [
    ...SHAKES.map((id) => ({
      id,
      cat: "Shakify",
      ...(SHAKE_META[id] ?? { title: id, tip: "Camera Shakify handheld loop" }),
    })),
    {
      id: "hits",
      cat: "Trauma",
      title: "Shot Impact Trauma",
      tip: "shots.json shot.hits[] decaying impact rattle; keeps frame exempt from motion POPS",
      file: "film-stage/animate.ts",
    },
    {
      id: "shake",
      cat: "Trauma",
      title: "Procedural Trauma",
      tip: "Seeded simplex2d Eiserloh trauma^2 rotation-only ([yaw, pitch, roll] deg, no move) for custom rigs in scene.ts",
      file: "film-kit/shake.ts",
    },
  ];
  const eases = Object.entries(EASE_JOBS).flatMap(([group, { eases, job }]) =>
    eases.map((id) => ({
      id,
      group,
      tip: easeAbout((EASES as Record<string, (t: number) => number>)[id]!, job),
      gone: [0.25, 0.5, 0.75].map((t) => EASES[id as keyof typeof EASES](t).toFixed(2)).join(", "),
    })),
  );
  const vfx = [
    {
      id: "muzzle-flash",
      title: "Muzzle Flash",
      tip: "Gunshot flash sprite and point light at a gun's muzzle",
      imports: ["createMuzzleFlash"],
      code: "const flash = createMuzzleFlash(); scene.add(flash.sprite, flash.light); flash.set(muzzle, way, power); // power 0-1 from t",
    },
    {
      id: "tracers",
      title: "Tracers",
      tip: "Bullets seen as burning streaks, with an optional ricochet leg",
      imports: ["createTracers"],
      code: "const tracers = createTracers([{ at: 2, from, to }]); scene.add(tracers.mesh); tracers.set(t);",
    },
    {
      id: "casings",
      title: "Spent Casings",
      tip: "Spent brass casing (shell) ejected from a pistol or rifle, bouncing and lying on the floor",
      imports: ["createCasings"],
      code: "const brass = createCasings([{ at: 2, port, way, floor: 0 }], { caliber: 'rifle' }); scene.add(brass.mesh); brass.set(t);",
    },
  ].map((x) => ({ ...x, cat: "Gunfire", pkg: "film-stage/particles" }));
  return [
    ...list("transition", TRANSITIONS, "transitions-meta"),
    ...list("transition-ease", TRANSITION_EASES, "transitions-meta"),
    ...list("anim-in", ANIMS.in, "animate-meta"),
    ...list("anim-out", ANIMS.out, "animate-meta"),
    ...list("anim-combo", ANIMS.combo, "animate-meta"),
    ...list("anim-curve", ANIM_CURVES, "animate-meta"),
    ...list(
      "text-preset",
      TEXT_PRESETS.map((p) => ({ ...p, cat: "Subtitle Presets" })),
      "titles-catalog",
    ),
    ...list("text-in", TEXT_IN, "titles-catalog"),
    ...list("text-out", TEXT_OUT, "titles-catalog"),
    ...list(
      "shape",
      Object.entries(SHAPES).map(([id, s]) => ({ id, ...s, cat: "Marks" })),
      "titles-catalog",
    ),
    ...list("shape-in", SHAPE_IN, "titles-catalog"),
    ...list("shape-out", SHAPE_OUT, "titles-catalog"),
    ...list("font", FONTS, "titles-catalog"),
    ...list("adjust", ADJUSTMENTS, "grade-meta"),
    ...list(
      "look",
      LOOK_IDS.map((id) => ({ id, cat: "Look Presets", ...LOOKS[id]! })),
      "looks",
    ),
    ...list("lens", lenses, "film-kit/lens.ts"),
    ...list("shake", shakes, "film-kit/handheld.ts"),
    ...list(
      "velocity",
      VELOCITY_EFFECTS.map((id) => ({ id, ...VELOCITY_LOOKS[id] })),
      "velocity-meta",
    ),
    ...list("ease", eases, "camera-meta"),
    ...list("vfx", vfx, "particles"),
  ];
}

export function easeAbout(f: (t: number) => number, job?: string): string {
  const y = Array.from({ length: 101 }, (_, i) => f(i / 100));
  const step = y.slice(1).map((v, i) => v - y[i]!);
  const top = Math.max(...step),
    peak = step.indexOf(top) / 100;
  const [q1, half, q3] = [f(0.25), f(0.5), f(0.75)];
  const shape = y.every((v, i) => Math.abs(v - i / 100) < 0.02)
    ? "constant speed, no easing"
    : q1 > 0.35 && q3 < 0.65
      ? "fast at both ends, drifting slowly through the middle"
      : peak < 0.2
        ? q1 > 0.9
          ? "almost instant: lands at once, then a long still settle"
          : q1 > 0.75
            ? "fast start: a sharp snap that brakes hard into rest"
            : q1 > 0.55
              ? "fast start: a smooth glide that slows into rest"
              : q1 > 0.45
                ? "fast start: a gentle settle, slowing steadily into rest"
                : "a soft slow-down, barely braking"
        : peak > 0.8
          ? q3 < 0.25
            ? "slow start, fast end: a hard launch that barely moves, then rushes off"
            : q3 < 0.4
              ? "slow start, fast end: a strong build, speeding up hard"
              : q3 < 0.56
                ? "slow start, fast end: a steady build"
                : "slow start: a soft build, still gentle at the end"
          : `${top > 0.028 ? "a strong" : top < 0.014 ? "a very gentle" : "an"} S-curve${peak < 0.4 ? ": a short ease in, fastest early, then a long ease into rest" : peak > 0.55 ? ": a long slow build, fastest late, then a short ease into rest" : ", slow start and slow stop"}`;
  return [
    shape,
    Math.min(...y) < -0.01 && "pulls back first, a wind-up before it goes",
    Math.max(...y) > 1.01 && "overshoots the key and settles back",
    job && `for ${job}`,
    `${Math.round(q1 * 100)}% of the way a quarter of the time in, ${Math.round(half * 100)}% at half`,
  ]
    .filter(Boolean)
    .join("; ");
}

export function actingBeatEntries(): Entry[] {
  return listActingBeats().map((beat) => ({
    kind: "beat",
    id: `beat/${beat.id}`,
    cat: beat.category,
    title: beat.title,
    about: `${beat.description} (aliases: ${beat.aliases.join(", ")}; mood: ${beat.mood}; tags: ${beat.tags.join(", ")})`,
    src: "real-actor/beats",
    data: {
      ...beat,
      aliases: [...beat.aliases],
    },
  }));
}

const catalogProps = (): Entry[] =>
  ASSETS_CATALOG.map((item) => ({
    kind: "prop",
    id: `film-props:${item.id}`,
    cat: item.category,
    title: item.label,
    about: `${item.scale}${item.tags?.length ? ` (${item.tags.join(", ")})` : ""} via ${item.factory} from film-props/${item.subpath}`,
    src: "film-props",
    data: {
      source: "film-props",
      scope: "film-props",
      subpath: item.subpath,
      factory: item.factory,
      argsLiteral: item.argsLiteral,
      renderable: true,
    },
  }));

export const filmPropsEntries = (): Entry[] => {
  const out = catalogProps();
  const seenFactories = new Set(ASSETS_CATALOG.map((item) => `${item.subpath}#${item.factory}`));
  const propsDir = join(ROOT, "packages", "film-props", "src");
  if (existsSync(propsDir)) {
    const skip = new Set(["assets.d.ts", "materials.ts", "shared.ts", "types.ts", "index.ts"]);
    const relFiles = readdirSync(propsDir, { recursive: true, encoding: "utf8" })
      .map((f) => f.replaceAll("\\", "/"))
      .filter((f) => f.endsWith(".ts") && !skip.has(basename(f)));
    for (const rel of relFiles) {
      const subpath = rel.replace(/\.ts$/, "");
      const code = readFileSync(join(propsDir, rel), "utf8");
      for (const m of code.matchAll(/export\s+function\s+(create[A-Z]\w*)\s*\(/g)) {
        const factory = m[1]!;
        if (seenFactories.has(`${subpath}#${factory}`)) continue;
        seenFactories.add(`${subpath}#${factory}`);
        const rawLabel = factory
          .replace(/^create/, "")
          .replace(/([a-z0-9])([A-Z])/g, "$1 $2");
        const slug = rawLabel.toLowerCase().replace(/\s+/g, "-");
        const cat = subpath.startsWith("sets/") ? "sets" : subpath.split("/")[0]!;
        out.push({
          kind: "prop",
          id: `film-props:${subpath}:${slug}`,
          cat,
          title: rawLabel,
          about: `real-film procedural prop via ${factory} from film-props/${subpath}`,
          src: "film-props",
          data: {
            source: "film-props",
            scope: "film-props",
            subpath,
            factory,
            renderable: true,
          },
        });
      }
    }
  }
  return out;
};

const STAR_PREFIX: Record<string, string> = {
  transition: "transition:",
  "anim-in": "in:",
  "anim-out": "out:",
  "anim-combo": "combo:",
  "text-in": "text:text:in:",
  "text-out": "text:text:out:",
  "shape-in": "text:shape:in:",
  "shape-out": "text:shape:out:",
};
/** The id Studio stars an effect under. */
export const starOf = (x: { kind: string; id: string }) => ({
  kind: "effects" as const,
  id: x.kind === "prop" ? x.id : `${STAR_PREFIX[x.kind] ?? `${x.kind}:`}${x.id}`,
});

export const presetsText = () =>
  `${JSON.stringify({ entries: [...presetEntries(), ...actingBeatEntries()], props: catalogProps(), titleEases: TITLE_EASES }, null, 1)}\n`;

if (import.meta.main) writeFileSync(PRESETS_FILE, presetsText());
