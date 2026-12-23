import * as THREE from "three";

const SHADOW_SIDE: Record<number, THREE.Side> = {
  [THREE.FrontSide]: THREE.BackSide,
  [THREE.BackSide]: THREE.FrontSide,
  [THREE.DoubleSide]: THREE.DoubleSide,
};

export function copyOntoShadowMaterial(own: any, m: any, shadowType: THREE.ShadowMapType) {
  own.visible = m.visible;
  own.wireframe = m.wireframe;
  own.side = m.shadowSide ?? (shadowType === THREE.VSMShadowMap ? m.side : SHADOW_SIDE[m.side]!);
  own.alphaTest = m.alphaToCoverage ? 0.5 : m.alphaTest;
  own.alphaMap = m.alphaMap;
  own.map = m.map;
  own.clipShadows = m.clipShadows;
  own.clippingPlanes = m.clippingPlanes;
  own.clipIntersection = m.clipIntersection;
  own.displacementMap = m.displacementMap;
  own.displacementScale = m.displacementScale;
  own.displacementBias = m.displacementBias;
  own.wireframeLinewidth = m.wireframeLinewidth;
  own.linewidth = m.linewidth;
}

export function uniformsThreeCopiesFromMaterial(m: any): Set<string> {
  const names = new Set<string>();
  const copies = (when: unknown, list: string) => {
    if (when) for (const name of list.split(" ")) names.add(name);
  };
  const maps = (list: string) => {
    for (const map of list.split(" ")) copies(m[map], `${map} ${map}Transform`);
  };

  copies(true, "opacity");
  copies(m.color, m.isShadowMaterial ? "color" : "diffuse");
  copies(m.emissive, "emissive");
  maps("alphaMap bumpMap normalMap displacementMap emissiveMap specularMap lightMap aoMap");
  copies(m.map, m.isPointsMaterial ? "map uvTransform" : "map mapTransform");
  copies(m.alphaTest > 0 && !m.isLineBasicMaterial, "alphaTest");
  copies(m.bumpMap, "bumpScale");
  copies(m.normalMap, "normalScale");
  copies(m.displacementMap, "displacementScale displacementBias");
  copies(m.lightMap, "lightMapIntensity");
  copies(m.aoMap, "aoMapIntensity");
  copies(m.envMap, "reflectivity ior refractionRatio");
  copies(m.envMap && !m.isMeshBasicMaterial, "envMapIntensity");
  copies(m.gradientMap, "gradientMap");
  copies(m.matcap, "matcap");
  copies(m.isMeshPhongMaterial, "specular shininess");
  copies(m.isMeshStandardMaterial, "metalness roughness");
  maps("metalnessMap roughnessMap");
  copies(m.isMeshDistanceMaterial, "referencePosition nearDistance farDistance");
  copies(m.isLineDashedMaterial, "dashSize totalSize scale");
  copies(m.isPointsMaterial, "size scale");
  copies(m.isSpriteMaterial, "rotation");

  if (!m.isMeshPhysicalMaterial) return names;
  copies(true, "ior specularIntensity specularColor");
  maps("specularColorMap specularIntensityMap");
  copies(m.dispersion > 0, "dispersion");
  copies(m.retroreflectivity > 0, "retroreflectivity");
  if (m.diffuseRoughness > 0) {
    copies(true, "diffuseRoughness");
    maps("diffuseRoughnessMap");
  }
  if (m.sheen > 0) {
    copies(true, "sheenColor sheenRoughness");
    maps("sheenColorMap sheenRoughnessMap");
  }
  if (m.clearcoat > 0) {
    copies(true, "clearcoat clearcoatRoughness");
    maps("clearcoatMap clearcoatRoughnessMap clearcoatNormalMap");
    copies(m.clearcoatNormalMap, "clearcoatNormalScale");
  }
  if (m.iridescence > 0) {
    copies(true, "iridescence iridescenceIOR iridescenceThicknessMinimum iridescenceThicknessMaximum");
    maps("iridescenceMap iridescenceThicknessMap");
  }
  if (m.transmission > 0) {
    copies(true, "transmission thickness attenuationDistance attenuationColor");
    maps("transmissionMap thicknessMap");
  }
  if (m.anisotropy > 0) {
    copies(true, "anisotropyVector");
    maps("anisotropyMap");
  }
  return names;
}
