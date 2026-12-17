import { getMaterialHookUniforms, listMaterialHookIds } from "film-stage/material-hooks";
import * as THREE from "three";

export const WEBGL2_DEFAULT_MAX_TEXTURE_UNITS = 16;

export type SamplerBudgetStatus = "pass" | "warn" | "fail";

export interface SamplerBudgetWorstMaterial {
  meshName: string;
  materialName: string;
  samplers: number;
  hookIds: string[];
}

export interface WebGLSamplerBudgetReport {
  maxTextureUnits: number;
  envSamplers: number;
  shadowSamplers: number;
  goboSamplers: number;
  areaLutSamplers: number;
  probeGridSamplers: number;
  engineSamplers: number;
  maxMaterialSamplers: number;
  totalSamplers: number;
  worstMaterial: SamplerBudgetWorstMaterial | null;
  status: SamplerBudgetStatus;
}

const MATERIAL_TEXTURE_SLOTS = [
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

function isTextureValue(value: unknown): value is THREE.Texture {
  return (
    value instanceof THREE.Texture ||
    (typeof value === "object" &&
      value !== null &&
      (value as { isTexture?: boolean }).isTexture === true)
  );
}

function countUniformTextureUnits(value: unknown): number {
  if (isTextureValue(value)) return 1;
  if (!Array.isArray(value) || value.length === 0) return 0;
  let hasTexture = false;
  for (const entry of value) {
    if (isTextureValue(entry)) {
      hasTexture = true;
    } else if (entry != null) {
      return 0;
    }
  }
  return hasTexture ? value.length : 0;
}

function countMaterialSamplers(mat: THREE.Material, sceneHasEnv: boolean): number {
  if (!mat.visible) return 0;
  const rec = mat as unknown as Record<string, unknown>;
  const seenKeys = new Set<string>();
  let count = 0;
  for (const slot of MATERIAL_TEXTURE_SLOTS) {
    if (rec[slot]) {
      seenKeys.add(slot);
      count++;
    }
  }
  if (sceneHasEnv) {
    seenKeys.add("envMap");
  } else if (rec.envMap) {
    seenKeys.add("envMap");
    count += 1;
  }

  const countUniformRecord = (uniforms: Record<string, THREE.IUniform> | undefined) => {
    if (!uniforms || typeof uniforms !== "object") return;
    for (const [key, uniform] of Object.entries(uniforms)) {
      if (seenKeys.has(key) || ENGINE_MANAGED_UNIFORMS.has(key)) continue;
      const units = countUniformTextureUnits(uniform?.value);
      if (units > 0) {
        seenKeys.add(key);
        count += units;
      }
    }
  };

  countUniformRecord(getMaterialHookUniforms(mat));
  const customUniforms = (mat as THREE.ShaderMaterial).uniforms;
  if (customUniforms) countUniformRecord(customUniforms);
  return count;
}

export function auditWebGLSamplerBudget(
  scene: THREE.Scene,
  maxTextureUnits = WEBGL2_DEFAULT_MAX_TEXTURE_UNITS,
): WebGLSamplerBudgetReport {
  const limit =
    typeof maxTextureUnits === "number" && Number.isFinite(maxTextureUnits) && maxTextureUnits > 0
      ? Math.floor(maxTextureUnits)
      : WEBGL2_DEFAULT_MAX_TEXTURE_UNITS;

  const sceneHasEnv = Boolean(scene.environment);
  let dirShadows = 0;
  let spotShadows = 0;
  let pointShadows = 0;
  let goboSamplers = 0;
  let hasAreaLight = false;
  let probeGridSamplers = 0;
  let hasPbrMaterial = false;
  let maxMaterialSamplers = 0;
  let worstMaterial: SamplerBudgetWorstMaterial | null = null;

  scene.traverseVisible((obj) => {
    if (obj instanceof THREE.DirectionalLight) {
      if (obj.castShadow) dirShadows++;
      return;
    }
    if (obj instanceof THREE.SpotLight) {
      if (obj.castShadow) spotShadows++;
      if (obj.map) goboSamplers++;
      return;
    }
    if (obj instanceof THREE.PointLight) {
      if (obj.castShadow) pointShadows++;
      return;
    }
    if (obj instanceof THREE.RectAreaLight) {
      hasAreaLight = true;
      return;
    }
    if (
      (obj as { isLightProbeGrid?: boolean }).isLightProbeGrid === true ||
      obj.constructor?.name?.includes("LightProbeGrid")
    ) {
      probeGridSamplers++;
      return;
    }
    if (obj instanceof THREE.Mesh) {
      const mats = Array.isArray(obj.material) ? obj.material : obj.material ? [obj.material] : [];
      for (const mat of mats) {
        if (!mat) continue;
        if (
          mat.visible &&
          (mat instanceof THREE.MeshStandardMaterial ||
            (mat as { isMeshStandardMaterial?: boolean }).isMeshStandardMaterial === true)
        ) {
          hasPbrMaterial = true;
        }
        const used = countMaterialSamplers(mat, sceneHasEnv);
        if (used > maxMaterialSamplers) {
          maxMaterialSamplers = used;
          worstMaterial = {
            meshName: obj.name || "(unnamed mesh)",
            materialName: mat.name || mat.type || "(unnamed material)",
            samplers: used,
            hookIds: listMaterialHookIds(mat),
          };
        }
      }
    }
  });

  const envSamplers = (sceneHasEnv ? 1 : 0) + (hasPbrMaterial || sceneHasEnv ? 1 : 0);
  const shadowSamplers = dirShadows + spotShadows + pointShadows;
  const areaLutSamplers = hasAreaLight ? 2 : 0;
  const engineSamplers =
    envSamplers + shadowSamplers + goboSamplers + areaLutSamplers + probeGridSamplers;
  const totalSamplers = engineSamplers + maxMaterialSamplers;
  const status: SamplerBudgetStatus =
    totalSamplers > limit ? "fail" : totalSamplers >= limit - 2 ? "warn" : "pass";

  return {
    maxTextureUnits: limit,
    envSamplers,
    shadowSamplers,
    goboSamplers,
    areaLutSamplers,
    probeGridSamplers,
    engineSamplers,
    maxMaterialSamplers,
    totalSamplers,
    worstMaterial,
    status,
  };
}
