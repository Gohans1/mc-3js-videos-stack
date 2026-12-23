import * as THREE from "three";
import * as csm from "three/addons/csm/CSMShader.js";

const UNROLLED_AREA_LIGHT_LOOP =
  /#pragma unroll_loop_start\s+(for \( int i = 0; i < NUM_RECT_AREA_LIGHTS; i \+\+ \) \{\s*rectAreaLight = rectAreaLights\[ i \];\s*RE_Direct_RectArea\( [^;]+;\s*\})\s+#pragma unroll_loop_end/;

function loopAreaLights(owner: { lights_fragment_begin: string }): void {
  const chunk = owner.lights_fragment_begin;
  const looped = chunk.replace(UNROLLED_AREA_LIGHT_LOOP, "$1");
  const done = /(?<!unroll_loop_start\s*)for \( int i = 0; i < NUM_RECT_AREA_LIGHTS;/;
  if (!done.test(looped))
    throw new Error(
      "film-stage/programs: three.js changed its area light loop in lights_fragment_begin: update UNROLLED_AREA_LIGHT_LOOP, or delete loopAreaLights if three.js no longer unrolls it",
    );
  owner.lights_fragment_begin = looped;
}

loopAreaLights(THREE.ShaderChunk);
loopAreaLights((csm as unknown as { CSMShader: { lights_fragment_begin: string } }).CSMShader);

export const shaderLinks: {
  onWait?: (linked: number, total: number, seconds: number) => void;
} = {};

function waitAloud(renderer: THREE.WebGLRenderer, before: ReadonlySet<unknown>): void {
  if (!shaderLinks.onWait) return;
  const fresh = (renderer.info.programs ?? []).filter((p) => !before.has(p));
  const gl = renderer.getContext();
  const started = performance.now();
  fresh.forEach((p, i) => {
    gl.getProgramParameter(p.program as WebGLProgram, gl.LINK_STATUS);
    shaderLinks.onWait?.(i + 1, fresh.length, (performance.now() - started) / 1000);
  });
}

class CompileList extends THREE.Object3D {
  objects: THREE.Mesh[] = [];
  override traverse(callback: (object: THREE.Object3D) => unknown): void {
    this.objects.forEach(callback);
  }
}

function drawnBy(scene: THREE.Scene, camera: THREE.Camera): { key: string; meshes: THREE.Mesh[] } {
  let lights = "";
  const meshes: THREE.Mesh[] = [];
  scene.traverseVisible((object) => {
    const light = object as THREE.SpotLight;
    const mesh = object as THREE.Mesh;
    if (!light.isLight) {
      if (mesh.material !== undefined && object.layers.test(camera.layers)) meshes.push(mesh);
    } else if (object.layers.test(camera.layers))
      lights += `${light.type} ${light.castShadow} ${Boolean(light.map)},`;
  });
  return { key: `${lights} ${scene.fog?.constructor.name}`, meshes };
}

function shown(material: THREE.Material | THREE.Material[]): boolean {
  if (!Array.isArray(material)) return Boolean(material?.visible);
  return Array.from(material).every(Boolean) && material.some((one) => one.visible);
}

export function programLinker(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
): (camera: THREE.Camera) => void {
  const linked = new Map<string, WeakMap<THREE.Mesh, THREE.Material | THREE.Material[]>>();
  const list = new CompileList();
  return (camera) => {
    if (!renderer.compile) return;
    const { key, meshes } = drawnBy(scene, camera);
    const known = linked.get(key) ?? new WeakMap<THREE.Mesh, THREE.Material | THREE.Material[]>();
    linked.set(key, known);
    list.objects = meshes.filter(
      (mesh) => known.get(mesh) !== mesh.material && shown(mesh.material),
    );
    if (!list.objects.length) return;
    for (const mesh of list.objects) known.set(mesh, mesh.material);
    const before = new Set<unknown>(renderer.info?.programs);
    renderer.compile(list, camera, scene);
    waitAloud(renderer, before);
  };
}

export function linkedTogether<T>(renderer: THREE.WebGLRenderer, scene: THREE.Scene, draw: () => T): T {
  const before = scene.onBeforeRender;
  const link = programLinker(renderer, scene);
  scene.onBeforeRender = function (...args) {
    scene.onBeforeRender = before;
    before.apply(this, args);
    link(args[2]);
  };
  try {
    return draw();
  } finally {
    scene.onBeforeRender = before;
  }
}
