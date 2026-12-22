import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join, relative } from "node:path";

import { relativeKeyAngleDeg } from "film-stage/lighting-craft";

import { parseFileJson } from "../src/file-json.ts";
import { cameraCutSeconds } from "../src/timing-state.mjs";
import { assertInsideDir } from "../src/voice-map.mjs";

const SOURCE_EXT = /\.[mc]?[jt]sx?$/;
const CEILING_POINT_RE = /(?:ceiling|tube|panel|fluorescent)/i;
const PORTAL_AREA_RE = /(?:window|portal|neon|sign|screen|monitor|tv|display|bounce|doorway)/i;
const SOFT_OR_NIGHT_HDRI_RE = /(?:night|moon|dark|overcast|studio|indoor|interior|room)/i;
const EMITTER_MAT_RE =
  /(?:light|lamp|bulb|neon|glow|emiss|screen|display|sign|flash|led|headlight|taillight|brake|beacon|fire|flame|window)/i;
const STRUCTURAL_MAT_RE =
  /(?:structure|background|wall|floor|carpet|table|chair|plant|baked|body|exterior|paint|wood|brick|concrete|plaster)/i;
const ENV_GLB_RE =
  /(?:city|street|alley|building|room|office|station|osaka|town|world|interior|exterior)/i;

interface PracticalLike {
  id?: string;
  name?: string;
  kind?: string;
  at?: unknown;
  target?: unknown;
  intensity?: number;
  distance?: number;
  castShadow?: boolean;
  gobo?: string;
}

interface LightKeyLike {
  id?: string;
  t?: number;
  cut?: boolean;
  exposure?: number;
  shadowExtent?: number;
  key?: {
    enabled?: boolean;
    color?: string;
    intensity?: number;
    azimuth?: number;
    elevation?: number;
    castShadow?: boolean;
    shadowExtent?: number;
  };
  world?: {
    skyColor?: string;
    ambientIntensity?: number;
    environmentIntensity?: number;
  };
  practicals?: PracticalLike[];
}

interface CamKeyLike {
  id?: string;
  t?: number;
  cut?: boolean;
  p?: unknown;
  l?: unknown;
}

function stripCommentsPreserveLines(src: string): string {
  let out = "";
  let i = 0;
  while (i < src.length) {
    const ch = src[i]!;
    const next = src[i + 1];
    if (ch === "/" && next === "/") {
      out += "  ";
      i += 2;
      while (i < src.length && src[i] !== "\n") {
        out += " ";
        i++;
      }
      continue;
    }
    if (ch === "/" && next === "*") {
      out += "  ";
      i += 2;
      while (i < src.length && !(src[i] === "*" && src[i + 1] === "/")) {
        out += src[i] === "\n" ? "\n" : " ";
        i++;
      }
      if (i < src.length) {
        out += "  ";
        i += 2;
      }
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      const quote = ch;
      out += quote;
      i++;
      while (i < src.length && src[i] !== quote) {
        if (src[i] === "\\" && i + 1 < src.length) {
          out += src[i]! + src[i + 1]!;
          i += 2;
          continue;
        }
        out += src[i]!;
        i++;
      }
      if (i < src.length) {
        out += quote;
        i++;
      }
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

function lineAt(text: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i++) {
    if (text[i] === "\n") line++;
  }
  return line;
}

function findMatchingDelim(text: string, openIndex: number, openCh: string, closeCh: string): number {
  let depth = 0;
  let i = openIndex;
  while (i < text.length) {
    const ch = text[i]!;
    if (ch === "'" || ch === '"' || ch === "`") {
      const q = ch;
      i++;
      while (i < text.length && text[i] !== q) {
        if (text[i] === "\\") i++;
        i++;
      }
      i++;
      continue;
    }
    if (ch === openCh) depth++;
    else if (ch === closeCh) {
      depth--;
      if (depth === 0) return i;
    }
    i++;
  }
  return -1;
}

function collectSourceFiles(projectDir: string): Array<{ rel: string; text: string }> {
  const srcDir = join(projectDir, "src");
  if (!statSync(srcDir, { throwIfNoEntry: false })?.isDirectory()) return [];
  const files: Array<{ rel: string; text: string }> = [];
  for (const entry of readdirSync(srcDir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !SOURCE_EXT.test(entry.name)) continue;
    const abs = join(entry.parentPath, entry.name);
    const rel = relative(projectDir, abs).replaceAll("\\", "/");
    files.push({ rel, text: stripCommentsPreserveLines(readFileSync(abs, "utf8")) });
  }
  files.sort((a, b) => a.rel.localeCompare(b.rel));
  return files;
}

function readJsonInside(projectDir: string, rel: string | undefined, label: string): unknown {
  if (!rel || typeof rel !== "string") return null;
  let abs: string;
  try {
    abs = assertInsideDir(projectDir, rel, label);
  } catch {
    return null;
  }
  if (!existsSync(abs)) return null;
  try {
    return parseFileJson(readFileSync(abs, "utf8"));
  } catch {
    return null;
  }
}

function isVec3(v: unknown): v is [number, number, number] {
  return (
    Array.isArray(v) &&
    v.length === 3 &&
    v.every((n) => typeof n === "number" && Number.isFinite(n))
  );
}

function dist3(a: [number, number, number], b: [number, number, number]): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function largestCluster(
  practicals: Array<{ id: string; at: [number, number, number] }>,
  radius: number,
): string[] {
  let best: string[] = [];
  for (const seed of practicals) {
    const members = practicals
      .filter((p) => dist3(seed.at, p.at) <= radius)
      .map((p) => p.id);
    if (members.length > best.length) best = members;
  }
  return best;
}

function hexHsv(hex: string): { s: number; v: number } | null {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const raw = m[1]!;
  const r = parseInt(raw.length === 3 ? raw[0]! + raw[0]! : raw.slice(0, 2), 16);
  const g = parseInt(raw.length === 3 ? raw[1]! + raw[1]! : raw.slice(2, 4), 16);
  const b = parseInt(raw.length === 3 ? raw[2]! + raw[2]! : raw.slice(4, 6), 16);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  return { s: max > 0 ? (max - min) / max : 0, v: max / 255 };
}

function readCamKeys(projectDir: string, conf: Record<string, unknown>): CamKeyLike[] {
  const camRel =
    typeof conf.camTimeline === "string" ? conf.camTimeline : "src/timeline/cam.json";
  const cam = readJsonInside(projectDir, camRel, "Camera timeline");
  const camKeys = Array.isArray(cam)
    ? cam
    : cam && typeof cam === "object" && Array.isArray((cam as { keys?: unknown }).keys)
      ? (cam as { keys: unknown[] }).keys
      : null;
  return (camKeys ?? []).filter((k): k is CamKeyLike => Boolean(k && typeof k === "object"));
}

function readShotAndCamCuts(
  projectDir: string,
  conf: Record<string, unknown>,
  camKeys: readonly CamKeyLike[],
): number[] {
  const cuts = new Set<number>();
  const shotsRel =
    typeof conf.shotsTimeline === "string" ? conf.shotsTimeline : "src/timeline/shots.json";
  const shots = readJsonInside(projectDir, shotsRel, "Shots timeline");
  if (Array.isArray(shots) && shots.length > 1) {
    for (let i = 1; i < shots.length; i++) {
      const t = (shots[i] as { t?: unknown })?.t;
      if (typeof t === "number" && Number.isFinite(t)) cuts.add(t);
    }
  }
  if (camKeys.length) {
    for (const c of cameraCutSeconds(camKeys as Array<{ t: number; cut?: boolean }>)) {
      if (Number.isFinite(c)) cuts.add(c);
    }
  }
  return [...cuts].sort((a, b) => a - b);
}

function scanGlbMaterialPoison(glbPath: string): string[] {
  let stat;
  try {
    stat = statSync(glbPath);
  } catch {
    return [];
  }
  if (!stat.isFile() || stat.size < 20) return [];
  let buf: Buffer;
  try {
    buf = readFileSync(glbPath);
  } catch {
    return [];
  }
  if (buf.length < 20 || buf.toString("ascii", 0, 4) !== "glTF") return [];
  const jsonLen = buf.readUInt32LE(12);
  const chunkType = buf.readUInt32LE(16);
  if (chunkType !== 0x4e4f534a || 20 + jsonLen > buf.length) return [];
  let doc: { materials?: Array<Record<string, unknown>> };
  try {
    doc = JSON.parse(buf.toString("utf8", 20, 20 + jsonLen)) as {
      materials?: Array<Record<string, unknown>>;
    };
  } catch {
    return [];
  }

  const hits: string[] = [];
  for (const rawMat of doc.materials ?? []) {
    const name = typeof rawMat.name === "string" && rawMat.name ? rawMat.name : "(unnamed)";
    const exts = (rawMat.extensions as Record<string, Record<string, unknown>> | undefined) ?? {};
    if (exts.KHR_materials_unlit && ENV_GLB_RE.test(basename(glbPath))) {
      hits.push(`"${name}" (KHR_materials_unlit)`);
      continue;
    }
    const ef = Array.isArray(rawMat.emissiveFactor) ? (rawMat.emissiveFactor as number[]) : [0, 0, 0];
    const maxEf = Math.max(0, ...ef.filter((n) => typeof n === "number" && Number.isFinite(n)));
    const esRaw = exts.KHR_materials_emissive_strength?.emissiveStrength;
    const es = typeof esRaw === "number" && Number.isFinite(esRaw) ? esRaw : 1;
    const eff = maxEf * es;
    if (EMITTER_MAT_RE.test(name)) continue;
    if (eff >= 3.0) {
      hits.push(`"${name}" (emissive strength ${eff.toFixed(1)})`);
    } else if (maxEf >= 0.4 && STRUCTURAL_MAT_RE.test(name)) {
      hits.push(`"${name}" (baked emissive ${eff.toFixed(1)})`);
    }
  }
  return hits;
}

export function lightingWarnings(
  projectDir: string,
  conf: Record<string, unknown> = {},
): string[] {
  const warnings: string[] = [];
  const files = collectSourceFiles(projectDir);
  const allSrc = files.map((f) => f.text).join("\n");

  const lightsRel =
    typeof conf.lightsTimeline === "string" && conf.lightsTimeline
      ? conf.lightsTimeline
      : "src/timeline/lights.json";
  const lightsDoc = readJsonInside(projectDir, lightsRel, "Lights timeline");
  const lightKeys: LightKeyLike[] = Array.isArray(lightsDoc)
    ? (lightsDoc as LightKeyLike[])
    : lightsDoc && typeof lightsDoc === "object" && Array.isArray((lightsDoc as { keys?: unknown }).keys)
      ? ((lightsDoc as { keys: LightKeyLike[] }).keys)
      : [];

  let maxActiveKeyIntensity = 0;
  const camKeys = readCamKeys(projectDir, conf);
  const cuts = readShotAndCamCuts(projectDir, conf, camKeys);
  const usesBounceProbe = /\b(?:bakeBounceLight|setupIndoorGI|LightProbeGrid)\b/.test(allSrc);
  const hasContactShade = /\b(?:bakeContactShade|film-stage\/contact)\b/.test(allSrc);
  const hasContactShadowDisabled = /\bcontactShadow\s*:\s*false\b/.test(allSrc);
  let hasAnyShadowCaster = /\bcastShadow\s*[:=]\s*true\b/.test(allSrc);
  const docShadowExtent =
    lightsDoc && typeof lightsDoc === "object" && !Array.isArray(lightsDoc)
      ? (lightsDoc as { shadowExtent?: unknown }).shadowExtent
      : undefined;
  if (typeof docShadowExtent === "number" && docShadowExtent > 50) {
    warnings.push(
      `⚠ ${lightsRel}: shadowExtent=${docShadowExtent} (> 50 m) starves shadow map texel density — keep shadowExtent <= 36 m and track lookAt`,
    );
  }

  for (let ki = 0; ki < lightKeys.length; ki++) {
    const k = lightKeys[ki];
    if (!k || typeof k !== "object") continue;
    const keyId = k.id || `[${ki}]`;
    const keyEnabled = k.key?.enabled !== false;
    const keyIntensity = typeof k.key?.intensity === "number" ? k.key.intensity : 0;
    if (keyEnabled && keyIntensity > maxActiveKeyIntensity) {
      maxActiveKeyIntensity = keyIntensity;
    }

    const keyExtent = k.key?.shadowExtent ?? k.shadowExtent;
    if (typeof keyExtent === "number" && keyExtent > 50) {
      warnings.push(
        `⚠ ${lightsRel} key "${keyId}": shadowExtent=${keyExtent} (> 50 m) starves shadow map texel density — keep shadowExtent <= 36 m and track lookAt`,
      );
    }

    const practicals = Array.isArray(k.practicals) ? k.practicals : [];
    const activePracticals = practicals.filter(
      (p) => p && typeof p === "object" && (typeof p.intensity !== "number" || p.intensity > 0),
    );

    const positioned = activePracticals
      .filter((p) => isVec3(p.at))
      .map((p, idx) => ({ id: p.id || `p${idx}`, at: p.at as [number, number, number] }));
    const cluster = largestCluster(positioned, 6.0);
    if (cluster.length > 6 || activePracticals.length >= 10) {
      const sample = (cluster.length > 6 ? cluster : activePracticals.map((p, i) => p.id || `p${i}`)).slice(0, 5);
      warnings.push(
        `⚠ ${lightsRel} key "${keyId}": ${cluster.length > 6 ? `${cluster.length} active practicals stacked inside a ~6m volume` : `${activePracticals.length} active practicals in one key`} (${sample.join(", ")}${sample.length < Math.max(cluster.length, activePracticals.length) ? ", ..." : ""}) — consolidate into 1-2 downward kind:"area" ceiling panels + 1 shadow-casting key + bakeBounceLight`,
      );
    }

    let shortInteriorCount = 0;
    let hasActiveArea = false;
    let hasShadowCaster = keyEnabled && k.key?.castShadow !== false && keyIntensity > 0;
    let spotShadows = 0;
    let spotGobos = 0;
    let pointShadows = 0;
    let hasAnyArea = false;

    for (const p of practicals) {
      if (!p || typeof p !== "object") continue;
      const kind = p.kind ?? "point";
      if (kind === "spot") {
        if (p.castShadow === true) spotShadows++;
        if (typeof p.gobo === "string" && p.gobo.trim()) spotGobos++;
      } else if (kind === "point") {
        if (p.castShadow === true) pointShadows++;
      } else if (kind === "area") {
        hasAnyArea = true;
      }
    }

    for (let pi = 0; pi < activePracticals.length; pi++) {
      const p = activePracticals[pi]!;
      const pid = p.id || `practicals[${pi}]`;
      const pname = p.name || pid;
      const kind = p.kind ?? "point";
      const intensity = typeof p.intensity === "number" ? p.intensity : 0;
      const distance = typeof p.distance === "number" ? p.distance : 0;

      if (distance > 0 && distance <= 10) shortInteriorCount++;
      if (p.castShadow === true && kind !== "area") hasShadowCaster = true;

      if (kind === "point") {
        const isCeilingLabel = CEILING_POINT_RE.test(`${pid} ${pname}`);
        const isHotCeiling = isCeilingLabel && distance > 0 && distance <= 10;
        const isShortIntense = distance > 0 && distance <= 6 && intensity >= 8;
        if (isHotCeiling || isShortIntense) {
          warnings.push(
            `⚠ ${lightsRel} key "${keyId}" practical "${pid}": PointLight ("${pname}", intensity=${intensity}, distance=${distance}) risks ceiling/wall hotspot (I/d²) — switch to kind:"area" (RectAreaLight) or downward spot with >= 0.45m clearance`,
          );
        }
      } else if (kind === "area") {
        hasActiveArea = true;
        if (intensity > 25) {
          warnings.push(
            `⚠ ${lightsRel} key "${keyId}" practical "${pid}": area light intensity ${intensity} is too high (RectAreaLight uses nits/cd/m², typically 1-12, not candela 40-500)`,
          );
        }
        if (isVec3(p.at) && isVec3(p.target) && !PORTAL_AREA_RE.test(`${pid} ${pname}`)) {
          const horiz = Math.hypot(p.target[0] - p.at[0], p.target[2] - p.at[2]);
          const dy = Math.abs(p.target[1] - p.at[1]);
          if (horiz > 0.1 && dy < 0.3 * horiz) {
            warnings.push(
              `⚠ ${lightsRel} key "${keyId}" practical "${pid}": horizontal/tilted kind:"area" light has an infinite front hemisphere that bleeds through thin walls in multi-room sets — aim straight down or use a shadow-casting SpotLight`,
            );
          }
        }
      }
    }

    const dirShadow = 1;
    const areaLuts = hasAnyArea ? 2 : 0;
    const probeGrid = usesBounceProbe ? 1 : 0;
    const engineSamplers = 2 + dirShadow + spotShadows + spotGobos + pointShadows + areaLuts + probeGrid;
    const estimatedTotal = engineSamplers + 5;
    if (estimatedTotal > 16) {
      warnings.push(
        `⚠ ${lightsRel} key "${keyId}": WebGL2 sampler budget overflow (~${estimatedTotal}/16 units: ${engineSamplers} lighting/env [dir=${dirShadow}, spotShadow=${spotShadows}, gobo=${spotGobos}, pointShadow=${pointShadows}, areaLUT=${areaLuts}, probe=${probeGrid}] + ~5 PBR maps) — cap active shadow casters/gobos or meshes will vanish with "program not valid"`,
      );
    } else if (estimatedTotal >= 14) {
      warnings.push(
        `⚠ ${lightsRel} key "${keyId}": WebGL2 sampler budget tight (~${estimatedTotal}/16 units: ${engineSamplers} lighting/env leaves only ${16 - engineSamplers} samplers for PBR maps) — trim shadow-casting spots/points or gobos`,
      );
    }

    if (hasShadowCaster) hasAnyShadowCaster = true;
    if (hasActiveArea && !hasShadowCaster && !hasContactShade) {
      warnings.push(
        `⚠ ${lightsRel} key "${keyId}": active kind:"area" practical(s) without any shadow-casting key or spot${hasContactShadowDisabled ? " and contactShadow: false" : ""} — RectAreaLight casts no shadows, so pair with 1 shadow-casting key/spot${hasContactShadowDisabled ? " or enable contactShadow" : ""} to prevent floating props/actors`,
      );
    }

    const envField =
      typeof k.world?.environmentIntensity === "number" ? "environmentIntensity" : "ambientIntensity";
    const effEnv =
      typeof k.world?.environmentIntensity === "number"
        ? k.world.environmentIntensity
        : typeof k.world?.ambientIntensity === "number"
          ? k.world.ambientIntensity
          : 0;
    if (shortInteriorCount >= 2 && effEnv >= 0.6) {
      warnings.push(
        `⚠ ${lightsRel} key "${keyId}": world.${envField}=${effEnv} with ${shortInteriorCount} short-range practicals leaks outdoor HDRI through walls — lower world.environmentIntensity to 0.05-0.18 and add bakeBounceLight / interior probe`,
      );
    }

    if (keyEnabled && keyIntensity > 0.3 && typeof k.key?.color === "string") {
      const hsv = hexHsv(k.key.color);
      if (hsv && hsv.s > 0.75 && hsv.v >= 0.25) {
        warnings.push(
          `⚠ ${lightsRel} key "${keyId}": unmotivated saturated key.color "${k.key.color}" (HSV S=${Math.round(hsv.s * 100)}%) washes the frame in neon — use natural Kelvin (#ffd9a8 to #dce8ff) and reserve saturated hues for neon/sign practicals`,
        );
      }
    }
    if (effEnv >= 0.2 && typeof k.world?.skyColor === "string") {
      const hsv = hexHsv(k.world.skyColor);
      if (hsv && hsv.s > 0.75 && hsv.v >= 0.25) {
        warnings.push(
          `⚠ ${lightsRel} key "${keyId}": unmotivated saturated world.skyColor "${k.world.skyColor}" (HSV S=${Math.round(hsv.s * 100)}%) tints shadows unnaturally — use natural Kelvin sky/night tones`,
        );
      }
    }

    if (camKeys.length > 0 && keyEnabled && typeof k.key?.azimuth === "number") {
      const elevation = typeof k.key?.elevation === "number" ? k.key.elevation : 45;
      const dominantKey = keyIntensity >= 1.8 || (keyIntensity >= 1.2 && activePracticals.length === 0);
      if (dominantKey && elevation < 50) {
        const keyT = typeof k.t === "number" && Number.isFinite(k.t) ? k.t : 0;
        const activeCam =
          camKeys.filter((c) => (typeof c.t === "number" ? c.t : 0) <= keyT + 0.05).at(-1) ??
          camKeys[0];
        if (activeCam && isVec3(activeCam.p) && isVec3(activeCam.l)) {
          const dx = activeCam.p[0] - activeCam.l[0];
          const dz = activeCam.p[2] - activeCam.l[2];
          if (Math.hypot(dx, dz) > 0.05) {
            const deltaAz = Math.abs(relativeKeyAngleDeg(activeCam.p, activeCam.l, k.key.azimuth));
            if (deltaAz < 20) {
              warnings.push(
                `⚠ ${lightsRel} key "${keyId}": flat frontal key (|deltaAz|=${deltaAz.toFixed(0)}°, elevation=${elevation}°, camera "${activeCam.id ?? activeCam.t ?? 0}") flattens subject depth — move key upstage 95°-125° via lights.upstage / computeUpstageRig`,
              );
            }
          }
        }
      }
    }

    if (ki > 0 && cuts.length > 0 && typeof k.t === "number" && Number.isFinite(k.t)) {
      const prev = lightKeys[ki - 1];
      const prevT = typeof prev?.t === "number" && Number.isFinite(prev.t) ? prev.t : k.t;
      const dt = k.t - prevT;
      const prevEnv = prev?.world?.environmentIntensity ?? prev?.world?.ambientIntensity ?? 0;
      const prevKey = prev?.key?.enabled === false ? 0 : (prev?.key?.intensity ?? 0);
      const curKey = keyEnabled ? keyIntensity : 0;
      const prevExp = typeof prev?.exposure === "number" ? prev.exposure : 1;
      const curExp = typeof k.exposure === "number" ? k.exposure : 1;

      const abruptStep =
        k.cut === true ||
        (dt <= 0.1 &&
          (Math.abs(effEnv - prevEnv) >= 0.35 ||
            Math.abs(curKey - prevKey) >= 1.5 ||
            Math.abs(curExp - prevExp) >= 0.4));
      if (abruptStep && !cuts.some((c) => Math.abs(c - k.t!) <= 0.35)) {
        warnings.push(
          `⚠ ${lightsRel} key "${keyId}" at ${k.t}s: abrupt lighting cut/jump has no matching shot cut in shots.json/cam.json within ±0.35s (causes mid-shot lighting teleport) — align with a shot cut or ramp smoothly`,
        );
      }
    }
  }

  for (const { rel, text } of files) {
    if (hasContactShadowDisabled && !hasAnyShadowCaster && !hasContactShade) {
      for (const m of text.matchAll(/\bnew\s+(?:THREE\.)?RectAreaLight\b/g)) {
        const line = lineAt(text, m.index);
        warnings.push(
          `⚠ ${rel}:${line}: interior close-up relies solely on shadowless RectAreaLight with contactShadow: false (props/actors float without grounding shadows) — enable contactShadow or add a shadow-casting key/SpotLight`,
        );
      }
    }
    for (const m of text.matchAll(/\bloadSky\s*\(/g)) {
      const openIdx = m.index + m[0].length - 1;
      const closeIdx = findMatchingDelim(text, openIdx, "(", ")");
      if (closeIdx < 0) continue;
      const callBody = text.slice(openIdx + 1, closeIdx);
      const urlMatch = /["'`]([^"'`\n]+\.(?:hdr|exr))["'`]/i.exec(callBody);
      const url = urlMatch?.[1] ?? "";
      if (
        maxActiveKeyIntensity > 0.5 &&
        /\bsun\s*:\s*["'`]sky["'`]/.test(callBody) &&
        (!url || !SOFT_OR_NIGHT_HDRI_RE.test(url))
      ) {
        const line = lineAt(text, m.index);
        warnings.push(
          `⚠ ${rel}:${line}: loadSky("${url || "..."}" , { sun: "sky" }) with active key light (intensity=${maxActiveKeyIntensity}) causes double-sun / double shadows — omit sun (defaults to "auto") or pass { sun: "key" }`,
        );
      }
    }

    for (const m of text.matchAll(/\bluminanceThreshold\s*:\s*(\d+(?:\.\d+)?)\b/g)) {
      const val = Number(m[1]);
      if (Number.isFinite(val) && val < 2.0) {
        const line = lineAt(text, m.index);
        warnings.push(
          `⚠ ${rel}:${line}: bloom luminanceThreshold ${m[1]} (< 2.0) triggers milky glare on matte surfaces under AgX — raise >= 2.5 or use profile: "photoreal"`,
        );
      }
    }

    for (const m of text.matchAll(/\bshadowExtent\s*:\s*(\d+(?:\.\d+)?)\b/g)) {
      const val = Number(m[1]);
      if (Number.isFinite(val) && val > 50) {
        const line = lineAt(text, m.index);
        warnings.push(
          `⚠ ${rel}:${line}: shadowExtent ${m[1]} (> 50 m) starves directional shadow texel density and causes shimmer — keep <= 36 m and track lookAt`,
        );
      }
    }

    for (const m of text.matchAll(/\bshadow\.bias\s*=\s*(-\d+(?:\.\d+)?)\b/g)) {
      const val = Number(m[1]);
      if (Number.isFinite(val) && val < -0.002) {
        const line = lineAt(text, m.index);
        warnings.push(
          `⚠ ${rel}:${line}: shadow.bias=${m[1]} (< -0.002) causes peter-panning / detached shadows — keep between -0.0005 and 0 and let texel-scaled normalBias fix acne`,
        );
      }
    }

    const tinted = new Set([...text.matchAll(/(\w+)\.setColorAt\s*\(/g)].map((m) => m[1]!));
    const tintedMeshes = [...text.matchAll(/(\w+)\s*=\s*new\s+(?:THREE\.)?InstancedMesh\s*(\()/g)]
      .filter((m) => tinted.has(m[1]!))
      .map((m) => {
        const from = m.index + m[0].length - 1;
        return { from, args: text.slice(from, findMatchingDelim(text, from, "(", ")")) };
      });
    for (const m of text.matchAll(/\bnew\s+(?:THREE\.)?(Mesh(?:Standard|Physical)Material)\s*\(\s*\{/g)) {
      const matKind = m[1]!;
      const braceIdx = m.index + m[0].length - 1;
      const closeIdx = findMatchingDelim(text, braceIdx, "{", "}");
      if (closeIdx < 0) continue;
      const body = text.slice(braceIdx + 1, closeIdx);
      const line = lineAt(text, m.index);

      const hasMap = /\b(?:map|alphaMap)\s*(?::|,|\})/.test(body);
      const hasEmissive = /\b(?:emissive|emissiveMap)\s*:/.test(body);
      const hasTransparentTrue = /\btransparent\s*:\s*true\b/.test(body);
      const hasTransmission = /\btransmission\s*:\s*(?!0(?:\.0+)?\b)/.test(body);

      if (matKind === "MeshPhysicalMaterial" && hasTransmission && hasTransparentTrue) {
        warnings.push(
          `⚠ ${rel}:${line}: MeshPhysicalMaterial combines transmission with transparent: true (breaks refraction & triggers extra pass) — remove transparent: true`,
        );
      }

      const colorMatch =
        /\bcolor\s*:\s*(?:new\s+(?:THREE\.)?Color\s*\(\s*)?(?:["'`]((?:#(?:fff|ffffff|000|000000)))["'`]|(0x(?:ffffff|000000))\b)/i.exec(
          body,
        );
      if (colorMatch) {
        const rawColor = (colorMatch[1] ?? colorMatch[2] ?? "").toLowerCase();
        const isPureWhite = rawColor === "#fff" || rawColor === "#ffffff" || rawColor === "0xffffff";
        const isPureBlack = rawColor === "#000" || rawColor === "#000000" || rawColor === "0x000000";
        const named = /(\w+)\s*=\s*$/.exec(text.slice(0, m.index))?.[1];
        const tintedBase = tintedMeshes.some(
          ({ from, args }) =>
            (m.index > from && m.index < from + args.length) ||
            (named !== undefined && new RegExp(`\\b${named}\\b`).test(args)),
        );
        if (isPureWhite && !tintedBase && !hasMap && !hasEmissive && !hasTransparentTrue && !hasTransmission) {
          warnings.push(
            `⚠ ${rel}:${line}: ${matKind} uses pure-white diffuse albedo (${colorMatch[1] ?? colorMatch[2]}) which blows out under AgX/bloom — keep diffuse albedos <= #d8d8d8${tinted.size ? " (fine for a base that only setColorAt instances wear)" : ""}`,
          );
        } else if (isPureBlack && !hasEmissive && !hasTransparentTrue) {
          warnings.push(
            `⚠ ${rel}:${line}: ${matKind} uses pure-black diffuse albedo (${colorMatch[1] ?? colorMatch[2]}) which crushes to zero reflectance — keep dark PBR albedos >= #282828`,
          );
        }
      }
    }
  }

  const sanitizesModels =
    /\bsanitize\s*:\s*(?:true\b|\{|(?!false\b|undefined\b|null\b)[A-Za-z_$])|\bsanitizeMaterials\s*\(|\bDEFAULT_REAL_SANITIZE\b/.test(
      allSrc,
    );
  const publicDir = join(projectDir, "assets/public");
  if (!sanitizesModels && statSync(publicDir, { throwIfNoEntry: false })?.isDirectory()) {
    const glbFiles: string[] = [];
    for (const entry of readdirSync(publicDir, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.toLowerCase().endsWith(".glb")) continue;
      const abs = join(entry.parentPath, entry.name);
      const relFromPublic = relative(publicDir, abs).replaceAll("\\", "/");
      if (allSrc.includes(relFromPublic) || allSrc.includes(basename(abs))) {
        glbFiles.push(abs);
      }
    }
    glbFiles.sort((a, b) => a.localeCompare(b));
    for (const glbAbs of glbFiles) {
      const hits = scanGlbMaterialPoison(glbAbs);
      if (!hits.length) continue;
      const rel = relative(projectDir, glbAbs).replaceAll("\\", "/");
      const preview = hits.slice(0, 3).join(", ");
      const more = hits.length > 3 ? ` (+${hits.length - 3} more)` : "";
      warnings.push(
        `⚠ ${rel}: GLB material poison ${preview}${more} causes flat self-glow or milky bloom — pass { sanitize: true } to loadModel() or call sanitizeMaterials()`,
      );
    }
  }

  return warnings;
}

export interface FlatRunBandingOptions {
  minRun?: number;
  minLuma?: number;
  maxLuma?: number;
  rect?: [x0: number, y0: number, x1: number, y1: number];
}

export interface FlatRunBandingResult {
  flatRun: number;
  runCount: number;
  flatPixels: number;
  totalPixels: number;
}

export interface ShimmerDeltaOptions {
  width?: number;
  height?: number;
  rect?: [x0: number, y0: number, x1: number, y1: number];
  threshold?: number;
}

export interface ShimmerDeltaResult {
  shimmer: number;
  meanDelta: number;
  expectedDelta: number;
  isAliased: boolean;
  sampleCount: number;
}

const pixelLuma = (rgba: Uint8Array | Uint8ClampedArray, offset: number): number =>
  0.2126 * (rgba[offset] ?? 0) +
  0.7152 * (rgba[offset + 1] ?? 0) +
  0.0722 * (rgba[offset + 2] ?? 0);

const clampRect = (
  rect: [number, number, number, number] | undefined,
  w: number,
  h: number,
): [number, number, number, number] => {
  if (!rect) return [0, 0, w, h];
  const x0 = Math.max(0, Math.min(w, Math.round(rect[0] * w)));
  const y0 = Math.max(0, Math.min(h, Math.round(rect[1] * h)));
  const x1 = Math.max(x0, Math.min(w, Math.round(rect[2] * w)));
  const y1 = Math.max(y0, Math.min(h, Math.round(rect[3] * h)));
  return [x0, y0, x1, y1];
};

export function measureFlatRunBanding(
  rgba: Uint8Array | Uint8ClampedArray,
  w: number,
  h: number,
  opts: FlatRunBandingOptions = {},
): FlatRunBandingResult {
  const minRun = opts.minRun ?? 6;
  const minLuma = opts.minLuma ?? 5;
  const maxLuma = opts.maxLuma ?? 255;
  if (w <= 0 || h <= 0 || rgba.length < w * h * 4) {
    return { flatRun: 0, runCount: 0, flatPixels: 0, totalPixels: 0 };
  }
  const [x0, y0, x1, y1] = clampRect(opts.rect, w, h);
  if (x1 <= x0 || y1 <= y0) {
    return { flatRun: 0, runCount: 0, flatPixels: 0, totalPixels: 0 };
  }

  let flatPixels = 0;
  let runCount = 0;
  let totalPixels = 0;
  for (let y = y0; y < y1; y++) {
    let run = 1;
    for (let x = x0 + 1; x <= x1; x++) {
      const cur = (y * w + x) * 4;
      const prev = (y * w + x - 1) * 4;
      const same =
        x < x1 &&
        rgba[cur] === rgba[prev] &&
        rgba[cur + 1] === rgba[prev + 1] &&
        rgba[cur + 2] === rgba[prev + 2];
      if (same) {
        run++;
      } else {
        if (run >= minRun) {
          const yVal = pixelLuma(rgba, prev);
          if (yVal > minLuma && yVal <= maxLuma) {
            flatPixels += run;
            runCount++;
          }
        }
        run = 1;
      }
      totalPixels++;
    }
  }
  return {
    flatRun: flatPixels / Math.max(totalPixels, 1),
    runCount,
    flatPixels,
    totalPixels,
  };
}

export function measureShimmerDelta(
  rgbaA: Uint8Array | Uint8ClampedArray,
  rgbaB: Uint8Array | Uint8ClampedArray,
  widthOrOpts?: number | ShimmerDeltaOptions,
  height?: number,
  maybeOpts?: ShimmerDeltaOptions,
): ShimmerDeltaResult {
  const opts =
    widthOrOpts !== null && typeof widthOrOpts === "object" ? widthOrOpts : (maybeOpts ?? {});
  const threshold = opts.threshold ?? 2.0;
  const len = Math.min(rgbaA.length, rgbaB.length);
  const totalPx = Math.floor(len / 4);
  if (totalPx < 3) {
    return { shimmer: 0, meanDelta: 0, expectedDelta: 0, isAliased: false, sampleCount: 0 };
  }
  const w = typeof widthOrOpts === "number" ? widthOrOpts : (opts.width ?? totalPx);
  const h =
    typeof widthOrOpts === "number" && typeof height === "number"
      ? height
      : (opts.height ?? (w > 0 ? Math.floor(totalPx / w) : 1));
  if (w < 3 || h < 1 || len < w * h * 4) {
    return { shimmer: 0, meanDelta: 0, expectedDelta: 0, isAliased: false, sampleCount: 0 };
  }
  const [x0, y0, x1, y1] = clampRect(opts.rect, w, h);

  let dif = 0;
  let grad = 0;
  let sampleCount = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0 + 1; x < x1 - 1; x++) {
      const idx = y * w + x;
      const yA = pixelLuma(rgbaA, idx * 4);
      const yB = pixelLuma(rgbaB, idx * 4);
      const yLeft = pixelLuma(rgbaA, (idx - 1) * 4);
      const yRight = pixelLuma(rgbaA, (idx + 1) * 4);
      dif += Math.abs(yA - yB);
      grad += Math.abs(yRight - yLeft) * 0.5;
      sampleCount++;
    }
  }
  if (sampleCount === 0) {
    return { shimmer: 0, meanDelta: 0, expectedDelta: 0, isAliased: false, sampleCount: 0 };
  }
  const meanDelta = dif / sampleCount;
  const expectedDelta = 0.5 * (grad / sampleCount);
  const shimmer = meanDelta / Math.max(expectedDelta, 0.05);
  return {
    shimmer,
    meanDelta,
    expectedDelta,
    isAliased: shimmer > threshold,
    sampleCount,
  };
}
