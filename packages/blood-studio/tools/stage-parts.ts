export interface StagePart {
  module: string;
  factory: string;
  group: "Trees" | "Effects";
  title: string;
  about: string;
}

export const STAGE_PARTS: readonly StagePart[] = [
  { module: "nature", factory: "createAcaciaTree", group: "Trees", title: "Umbrella acacia", about: "Grown savanna acacia with a flat crown; crown, height, reach, trunk and seed are options" },
  { module: "nature", factory: "growGardenTreeSpecies", group: "Trees", title: "Garden tree", about: "Grown round-crowned garden tree as trunk and leaf parts, ready to plant many times" },
  { module: "nature", factory: "createSpruceTree", group: "Trees", title: "Spruce", about: "Grown spruce; height, reach, skirt and seed are options" },
  { module: "volumetric-fx", factory: "createVolumetricFire", group: "Effects", title: "Volumetric fire", about: "Ray-marched flame column with soot and blackbody colour" },
  { module: "volumetric-fx", factory: "createVolumetricExplosion", group: "Effects", title: "Volumetric explosion", about: "Fireball, smoke, shockwave ring and embers from one trigger time" },
  { module: "volumetric-fx", factory: "createElectricalArc", group: "Effects", title: "Electrical arc", about: "Branching, flickering arc between two points" },
  { module: "water-fft", factory: "createFftOcean", group: "Effects", title: "FFT ocean", about: "Wind-driven ocean surface with foam; wind, depth and sun are options" },
  { module: "particles", factory: "createSandBurst", group: "Effects", title: "Sand burst", about: "Grains, clods and dust thrown up where something lands on sand" },
  { module: "particles", factory: "createWaterSplashes", group: "Effects", title: "Water splash", about: "Crown and column of drops where something falls into water" },
  { module: "particles", factory: "createWaterSpray", group: "Effects", title: "Water spray", about: "Beads and mist thrown sideways off moving water" },
];
