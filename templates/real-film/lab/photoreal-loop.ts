import { getMaterialHookUniforms, listMaterialHookIds } from "film-stage/material-hooks";
import type { LookdevDebugMode } from "film-stage/post";
import { canvas, config, done, log, still } from "live-studio/lab";
import * as THREE from "three";

import { buildScene, DURATION, SHOTS_OUT } from "../src/scene";

interface LabConfig {
  W: number;
  H: number;
  draft?: boolean;
  lab?: Record<string, string>;
}

const VALID_DEBUG_MODES = new Set<LookdevDebugMode>([
  "off",
  "false-color",
  "normals",
  "albedo",
  "roughness",
  "clay",
]);

const STANDARD_TEXTURE_SLOTS = [
  "map",
  "normalMap",
  "roughnessMap",
  "metalnessMap",
  "aoMap",
  "emissiveMap",
  "alphaMap",
  "bumpMap",
  "lightMap",
  "specularMap",
  "specularIntensityMap",
  "specularColorMap",
  "clearcoatMap",
  "clearcoatNormalMap",
  "clearcoatRoughnessMap",
  "sheenColorMap",
  "sheenRoughnessMap",
  "transmissionMap",
  "thicknessMap",
  "iridescenceMap",
  "iridescenceThicknessMap",
  "anisotropyMap",
] as const;

const ENGINE_MANAGED_UNIFORMS = new Set([
  "directionalShadowMap",
  "spotShadowMap",
  "pointShadowMap",
  "sunShadowMap",
  "spotLightMap",
  "ltc_1",
  "ltc_2",
  "dfgLUT",
  "probesSH",
]);

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function isTextureLike(v: unknown): v is THREE.Texture {
  return (
    v instanceof THREE.Texture ||
    (typeof v === "object" && v !== null && (v as { isTexture?: boolean }).isTexture === true)
  );
}

function countUniformUnits(v: unknown): number {
  if (isTextureLike(v)) return 1;
  if (!Array.isArray(v) || v.length === 0) return 0;
  let hasTex = false;
  for (const item of v) {
    if (isTextureLike(item)) hasTex = true;
    else if (item != null) return 0;
  }
  return hasTex ? v.length : 0;
}

function countUniformSamplers(
  record: Record<string, THREE.IUniform> | undefined,
  seenKeys: Set<string>,
): number {
  if (!record || typeof record !== "object") return 0;
  let added = 0;
  for (const [key, uniform] of Object.entries(record)) {
    if (seenKeys.has(key) || ENGINE_MANAGED_UNIFORMS.has(key)) continue;
    const units = countUniformUnits(uniform?.value);
    if (units > 0) {
      seenKeys.add(key);
      added += units;
    }
  }
  return added;
}

function countMaterialSamplers(mat: THREE.Material, hasSceneEnv: boolean): number {
  if (!mat.visible) return 0;
  const seenKeys = new Set<string>();
  const record = mat as unknown as Record<string, unknown>;
  let count = 0;
  for (const slot of STANDARD_TEXTURE_SLOTS) {
    if (record[slot]) {
      seenKeys.add(slot);
      count += 1;
    }
  }
  if (hasSceneEnv) {
    seenKeys.add("envMap");
  } else if (record.envMap) {
    seenKeys.add("envMap");
    count += 1;
  }
  count += countUniformSamplers(getMaterialHookUniforms(mat), seenKeys);
  if (mat instanceof THREE.ShaderMaterial) {
    count += countUniformSamplers(mat.uniforms, seenKeys);
  }
  return count;
}

function parseDebugMode(raw: string | undefined): LookdevDebugMode {
  const mode = raw?.trim() as LookdevDebugMode | undefined;
  return mode && VALID_DEBUG_MODES.has(mode) ? mode : "off";
}

function sanitizeOutputName(raw: string | undefined): string {
  const trimmed = raw?.trim();
  if (!trimmed) return "photoreal-loop.jpg";
  const base = trimmed.replaceAll(/[^A-Za-z0-9._-]/g, "_").replaceAll(/\.{2,}/g, "_");
  return /\.(?:jpg|jpeg|png)$/i.test(base) ? base : `${base}.jpg`;
}

const cfg = (await config()) as LabConfig;
const lab = cfg.lab ?? {};
const element = canvas();
if (!(element instanceof HTMLCanvasElement)) throw new Error("The lab has no render canvas");

const targetT = clamp(Number.isFinite(Number(lab.t)) ? Number(lab.t) : 0, 0, Math.max(0, DURATION));
const draft = lab.draft !== undefined ? lab.draft === "1" || lab.draft === "true" : Boolean(cfg.draft);
const debugMode =
  lab.falsecolor === "1" || lab.falsecolor === "true"
    ? "false-color"
    : parseDebugMode(lab.debug);
const outName = sanitizeOutputName(lab.out);

element.width = cfg.W;
element.height = cfg.H;

const shotIdx = Math.max(0, SHOTS_OUT.filter((s) => targetT >= s.t).length - 1);
const shotEntry = SHOTS_OUT[shotIdx];
let draw: Awaited<ReturnType<typeof buildScene>> | undefined;
let prevAutoReset: boolean | undefined;

try {
  draw = await buildScene(element, cfg.W, cfg.H, draft, log);
  const { renderer, scene, post, optics } = draw.tools;
  if (debugMode !== "off") draw.tools.setDebugMode(debugMode);

  prevAutoReset = renderer.info.autoReset;
  renderer.info.autoReset = false;
  renderer.info.reset();
  await draw.renderFrame(targetT);

  const sceneCalls = renderer.info.render.calls;
  const sceneTris = renderer.info.render.triangles;
  const maxUnits = renderer.capabilities.maxTextures || 16;
  const hasSceneEnv = Boolean(scene.environment);

  let dirShadows = 0;
  let spotShadows = 0;
  let pointShadows = 0;
  let goboMaps = 0;
  let areaLights = 0;
  let probeGrids = 0;
  let hasPbr = false;
  let maxMatSamplers = 0;
  let worstMatLabel = "none";
  let worstMatHooks: string[] = [];
  let lowRoughnessDielectrics = 0;
  let extremeAlbedos = 0;
  let totalVisibleMaterials = 0;

  const seenMats = new Set<THREE.Material>();
  scene.traverseVisible((obj) => {
    if (obj instanceof THREE.DirectionalLight) {
      if (obj.castShadow) dirShadows += 1;
      return;
    }
    if (obj instanceof THREE.SpotLight) {
      if (obj.castShadow) spotShadows += 1;
      if (obj.map) goboMaps += 1;
      return;
    }
    if (obj instanceof THREE.PointLight) {
      if (obj.castShadow) pointShadows += 1;
      return;
    }
    if (obj instanceof THREE.RectAreaLight) {
      areaLights += 1;
      return;
    }
    if (
      (obj as { isLightProbeGrid?: boolean }).isLightProbeGrid === true ||
      obj.constructor?.name?.includes("LightProbeGrid")
    ) {
      probeGrids += 1;
      return;
    }
    if (!(obj instanceof THREE.Mesh) || !obj.material) return;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const mat of mats) {
      if (!(mat instanceof THREE.Material) || !mat.visible) continue;
      const isPbr =
        mat instanceof THREE.MeshStandardMaterial ||
        (mat as { isMeshStandardMaterial?: boolean }).isMeshStandardMaterial === true;
      if (isPbr) hasPbr = true;
      const samplers = countMaterialSamplers(mat, hasSceneEnv);
      if (samplers > maxMatSamplers) {
        maxMatSamplers = samplers;
        worstMatLabel = `${obj.name || obj.type}[${mat.name || mat.type}]`;
        worstMatHooks = listMaterialHookIds(mat);
      }
      if (seenMats.has(mat)) continue;
      seenMats.add(mat);
      totalVisibleMaterials += 1;
      if (mat instanceof THREE.MeshStandardMaterial) {
        if (mat.metalness < 0.2 && !mat.roughnessMap && mat.roughness < 0.08) {
          lowRoughnessDielectrics += 1;
        }
        if (!mat.map && mat.emissiveIntensity === 0) {
          const lum = 0.2126 * mat.color.r + 0.7152 * mat.color.g + 0.0722 * mat.color.b;
          if (lum < 0.015 || (mat.metalness < 0.5 && lum > 0.78)) extremeAlbedos += 1;
        }
      }
    }
  });

  const envSamplers = (hasSceneEnv ? 1 : 0) + (hasPbr || hasSceneEnv ? 1 : 0);
  const engineSamplers =
    envSamplers +
    dirShadows +
    spotShadows +
    pointShadows +
    goboMaps +
    (areaLights > 0 ? 2 : 0) +
    probeGrids;
  const totalSamplers = engineSamplers + maxMatSamplers;
  const shotLabel = [shotEntry?.size, shotEntry?.what ?? shotEntry?.name].filter(Boolean).join(" · ");
  const focusLabel = optics.focusM != null ? `${optics.focusM}m` : "inf";

  await log(
    `[photoreal-loop] t=${targetT.toFixed(2)}s · shot=${shotIdx}${shotLabel ? ` (${shotLabel})` : ""} · ${cfg.W}x${cfg.H} · draft=${draft} · debug=${debugMode}`,
  );
  await log(
    `[photoreal-loop] optics: ${optics.mm ?? "?"}mm · f/${optics.fstop ?? 0} · focus=${focusLabel} · exposure=${renderer.toneMappingExposure.toFixed(2)} · tone=${post.config.toneMapping} (${post.config.agxLook ?? "base"}) · env=${scene.environmentIntensity.toFixed(2)}`,
  );
  await log(
    `[photoreal-loop] samplers: ${totalSamplers}/${maxUnits} (engine=${engineSamplers} [shadow=${dirShadows + spotShadows + pointShadows}, gobo=${goboMaps}, area=${areaLights}, probe=${probeGrids}] + maxMat=${maxMatSamplers} on ${worstMatLabel}${worstMatHooks.length ? ` hooks=${worstMatHooks.join(",")}` : ""})`,
  );
  await log(
    `[photoreal-loop] materials=${totalVisibleMaterials} · lowRoughDielectrics=${lowRoughnessDielectrics} · extremeAlbedos=${extremeAlbedos} · calls=${sceneCalls} · tris=${sceneTris}`,
  );
  if (totalSamplers > maxUnits) {
    await log(`WARN [photoreal-loop] sampler count ${totalSamplers}/${maxUnits} exceeds ceiling — shader link failure risk`);
  } else if (totalSamplers >= maxUnits - 2) {
    await log(`WARN [photoreal-loop] sampler count ${totalSamplers}/${maxUnits} is tight against the ${maxUnits}-unit WebGL2 ceiling`);
  }
  if (lowRoughnessDielectrics > 0) {
    await log(
      `WARN [photoreal-loop] ${lowRoughnessDielectrics} untextured dielectric material(s) have roughness < 0.08 (plastic glare risk)`,
    );
  }
  if (extremeAlbedos > 0) {
    await log(
      `WARN [photoreal-loop] ${extremeAlbedos} material(s) have out-of-range linear albedo (<0.015 or dielectric >0.78)`,
    );
  }

  await still(outName, element);
  await log(
    `[photoreal-loop] saved renders/${outName} — next: generate photoreal target from this still via agy image-generator, diff material/lighting/water/weathering, refine scene, and re-run`,
  );
  await done();
} finally {
  if (draw && prevAutoReset !== undefined) {
    draw.tools.renderer.info.autoReset = prevAutoReset;
  }
  draw?.tools.setDebugMode("off");
  draw?.dispose?.();
}
