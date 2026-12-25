import { normalView, texture, vec3 } from "three/tsl";
import * as THREE from "three/webgpu";

export const LOOKDEV_DEBUG_MODES = [
  "off",
  "false-color",
  "normals",
  "albedo",
  "roughness",
  "clay",
] as const;
export type LookdevDebugMode = (typeof LOOKDEV_DEBUG_MODES)[number];

const isHelper = (material: THREE.Material) =>
  (material as THREE.ShadowMaterial).isShadowMaterial ||
  (!material.depthWrite && material.side === THREE.BackSide);

const isBackdrop = (mesh: THREE.Mesh) =>
  mesh.renderOrder <= -990 ||
  mesh.name === "Sky" ||
  mesh.constructor.name === "GroundedSkybox" ||
  [mesh.material].flat().every(isHelper);

const eachSurface = (scene: THREE.Scene, visit: (mesh: THREE.Mesh) => void) =>
  scene.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (mesh.isMesh && mesh.material) visit(mesh);
  });

const flat = (source: THREE.Material) => {
  const { alphaMap = null } = source as Partial<THREE.MeshStandardMaterial>;
  const { side, alphaTest, transparent, opacity } = source;
  return new THREE.MeshBasicNodeMaterial({ side, alphaTest, transparent, opacity, alphaMap });
};

const normalColors = () => {
  const material = new THREE.MeshBasicNodeMaterial();
  material.colorNode = normalView.mul(0.5).add(0.5);
  return material;
};

const PLAIN = {
  albedo(source: THREE.Material) {
    const from = source as THREE.MeshStandardNodeMaterial;
    const to = flat(source);
    if (from.color) to.color.copy(from.color);
    to.map = from.map ?? null;
    to.vertexColors = from.vertexColors;
    to.colorNode = from.colorNode ?? null;
    return to;
  },
  roughness(source: THREE.Material) {
    const { roughness = 1, roughnessMap } = source as Partial<THREE.MeshStandardMaterial>;
    const to = flat(source);
    to.color.setScalar(THREE.MathUtils.clamp(roughness, 0, 1));
    if (roughnessMap) to.colorNode = vec3(texture(roughnessMap).g.mul(to.color.r));
    return to;
  },
};

export interface Switchable {
  enabled: boolean;
}

export class DebugView {
  #mode: LookdevDebugMode = "off";
  readonly #undo: (() => void)[] = [];

  constructor(
    readonly scene: THREE.Scene,
    readonly falseColor: Switchable,
    readonly polish: () => readonly (Switchable | null)[],
  ) {}

  get mode(): LookdevDebugMode {
    return this.#mode;
  }

  set mode(mode: LookdevDebugMode) {
    if (!LOOKDEV_DEBUG_MODES.includes(mode))
      throw new Error(
        `Unknown lookdev debug mode ${JSON.stringify(mode)}. Expected one of: ${LOOKDEV_DEBUG_MODES.join(", ")}`,
      );
    const perMesh = mode === "albedo" || mode === "roughness";
    if (mode === this.#mode && !perMesh) return;
    this.off();
    this.#mode = mode;
    if (mode === "false-color") this.#switch(this.falseColor, true);
    if (mode === "normals") this.#override(normalColors());
    if (mode === "clay")
      this.#override(
        new THREE.MeshStandardMaterial({ color: 0x767676, roughness: 0.85, metalness: 0 }),
      );
    if (perMesh) this.#repaint(PLAIN[mode]);
    if (perMesh || mode === "normals")
      for (const part of this.polish()) if (part) this.#switch(part, false);
  }

  off(): void {
    for (const undo of this.#undo.splice(0).reverse()) undo();
    this.#mode = "off";
  }

  #switch(part: Switchable, enabled: boolean): void {
    const before = part.enabled;
    part.enabled = enabled;
    this.#undo.push(() => {
      part.enabled = before;
    });
  }

  #override(material: THREE.Material): void {
    const { scene } = this;
    const before = scene.overrideMaterial;
    scene.overrideMaterial = material;
    this.#undo.push(() => {
      if (scene.overrideMaterial === material) scene.overrideMaterial = before;
      material.dispose();
    });
    eachSurface(scene, (mesh) => {
      if (!isBackdrop(mesh)) return;
      const { visible } = mesh;
      mesh.visible = false;
      this.#undo.push(() => {
        mesh.visible = visible;
      });
    });
  }

  #repaint(paint: (source: THREE.Material) => THREE.Material): void {
    const painted = new Map<THREE.Material, THREE.Material>();
    const swap = (source: THREE.Material) => {
      const drawn = source as Partial<THREE.NodeMaterial>;
      if (isHelper(source) || drawn.fragmentNode) return source;
      const made = painted.get(source) ?? paint(source);
      painted.set(source, made);
      return made;
    };
    eachSurface(this.scene, (mesh) => {
      if (isBackdrop(mesh)) return;
      const { material } = mesh;
      mesh.material = Array.isArray(material) ? material.map(swap) : swap(material);
      this.#undo.push(() => {
        mesh.material = material;
      });
    });
    this.#undo.push(() => {
      for (const made of painted.values()) made.dispose();
    });
  }
}
