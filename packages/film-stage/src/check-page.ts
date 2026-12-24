import { renderOutput, texture as textureNode } from "three/tsl";
import * as THREE from "three/webgpu";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { FBXLoader } from "three/addons/loaders/FBXLoader.js";
import { KTX2Loader } from "three/addons/loaders/KTX2Loader.js";

import { clearModelTextureLoader, loadModel, setModelTextureLoader } from "./assets";
import { Picture } from "./picture";
import { createFilmRenderer, type FilmRenderer } from "./renderer";

export function bindCheckModelKtx2Loader(renderer: FilmRenderer): () => void {
  const ktx2 = new KTX2Loader().setTranscoderPath("/__basis/").detectSupport(renderer);
  setModelTextureLoader(ktx2);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    clearModelTextureLoader(ktx2);
    ktx2.dispose();
  };
}

const TILE = 512;

export interface RenderResult {
  views: { label: string; jpegBase64: string }[];
  runtimeSize: [number, number, number] | null;
  runtimeMin: [number, number, number] | null;
  runtimeMax: [number, number, number] | null;
  runtimeErrors: string[];
  maps?: DrawnMap[];
}

export interface DrawnMap {
  source: string;
  materials: string[];
  width: number;
  height: number;
  pngBase64: string | null;
}

async function encode(picture: Picture, type: string, quality?: number): Promise<string> {
  const { width, height } = picture;
  const canvas = new OffscreenCanvas(width, height);
  const pixels = new Uint8ClampedArray(await picture.read());
  canvas.getContext("2d")!.putImageData(new ImageData(pixels, width, height), 0, 0);
  const blob = await canvas.convertToBlob({ type, quality });
  const url = await new Promise<string>((done, fail) => {
    const reader = new FileReader();
    reader.onload = () => done(reader.result as string);
    reader.onerror = () => fail(reader.error);
    reader.readAsDataURL(blob);
  });
  return url.slice(url.indexOf(",") + 1);
}

async function drawMap(renderer: FilmRenderer, texture: THREE.Texture, edge: number) {
  const image = texture.image as { width?: number; height?: number } | null | undefined;
  const width = image?.width ?? 0;
  const height = image?.height ?? 0;
  if (!width || !height) return { width, height, pngBase64: null };
  const flat = texture.clone();
  flat.offset.set(0, 0);
  flat.repeat.set(1, 1);
  flat.rotation = 0;
  flat.channel = 0;
  flat.colorSpace = THREE.SRGBColorSpace;
  const geometry = new THREE.PlaneGeometry(2, 2);
  const uv = geometry.getAttribute("uv");
  if (!texture.flipY) for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i));
  const material = new THREE.MeshBasicMaterial({ map: flat, transparent: true, toneMapped: false });
  const scene = new THREE.Scene();
  scene.add(new THREE.Mesh(geometry, material));
  const scale = Math.min(1, edge / Math.max(width, height));
  const picture = new Picture(
    renderer,
    Math.max(1, Math.round(width * scale)),
    Math.max(1, Math.round(height * scale)),
  );
  picture.clear(0x808080);
  picture.over(scene, new THREE.OrthographicCamera(-1, 1, 1, -1, -1, 1));
  const pngBase64 = await encode(picture, "image/png");
  picture.dispose();
  geometry.dispose();
  material.dispose();
  flat.dispose();
  return { width, height, pngBase64 };
}

async function modelColourMaps(
  renderer: FilmRenderer,
  model: THREE.Object3D,
  edge: number,
): Promise<DrawnMap[]> {
  const found = new Map<THREE.Texture["source"], { texture: THREE.Texture; names: Set<string> }>();
  model.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    for (const material of [o.material].flat() as THREE.MeshPhongMaterial[]) {
      for (const texture of [material.map, material.emissiveMap]) {
        if (!texture) continue;
        const map = found.get(texture.source) ?? { texture, names: new Set<string>() };
        map.names.add(material.name || "(unnamed)");
        found.set(texture.source, map);
      }
    }
  });
  const maps: DrawnMap[] = [];
  for (const { texture, names } of found.values())
    maps.push({
      source: texture.name,
      materials: [...names],
      ...(await drawMap(renderer, texture, edge)),
    });
  return maps;
}

const r3 = (x: number) => Math.round(x * 1000) / 1000;

function makeHumanRef(): THREE.Group {
  const g = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({
    color: 0x627c9c,
    roughness: 0.72,
    metalness: 0.05,
  });
  const add = (geo: THREE.BufferGeometry, x: number, y: number, z: number) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.castShadow = true;
    m.receiveShadow = true;
    g.add(m);
  };
  add(new THREE.CylinderGeometry(0.068, 0.055, 0.86, 16), -0.1, 0.43, 0);
  add(new THREE.CylinderGeometry(0.068, 0.055, 0.86, 16), 0.1, 0.43, 0);
  add(new THREE.CapsuleGeometry(0.16, 0.34, 8, 16), 0, 1.15, 0);
  add(new THREE.CylinderGeometry(0.048, 0.04, 0.62, 12), -0.23, 1.12, 0);
  add(new THREE.CylinderGeometry(0.048, 0.04, 0.62, 12), 0.23, 1.12, 0);
  add(new THREE.CylinderGeometry(0.05, 0.055, 0.1, 12), 0, 1.52, 0);
  add(new THREE.SphereGeometry(0.115, 20, 16), 0, 1.685, 0);
  const foot = new THREE.BoxGeometry(0.11, 0.05, 0.24);
  add(foot, -0.1, 0.025, 0.05);
  add(foot, 0.1, 0.025, 0.05);
  return g;
}

function frameBox(
  camera: THREE.PerspectiveCamera,
  box: THREE.Box3,
  azimuthDeg: number,
  elevationDeg: number,
  padding = 1.24,
) {
  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  const radius = Math.max(size.length() * 0.5, 0.02);
  const halfFov = THREE.MathUtils.degToRad(camera.fov * 0.5);
  const dist = (radius / Math.sin(halfFov)) * padding;
  const az = THREE.MathUtils.degToRad(azimuthDeg);
  const el = THREE.MathUtils.degToRad(elevationDeg);
  const horiz = dist * Math.cos(el);
  camera.position.set(
    center.x + Math.sin(az) * horiz,
    center.y + Math.sin(el) * dist,
    center.z + Math.cos(az) * horiz,
  );
  camera.near = Math.max(0.002, dist * 0.01);
  camera.far = Math.max(100, dist * 12);
  camera.updateProjectionMatrix();
  camera.lookAt(center);
}

function disposeObjectTree(roots: readonly THREE.Object3D[]): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();
  const skeletons = new Set<THREE.Skeleton>();
  const instanced = new Set<THREE.InstancedMesh>();

  for (const root of roots) {
    root.traverse((obj) => {
      if (obj instanceof THREE.InstancedMesh) instanced.add(obj);
      if (obj instanceof THREE.SkinnedMesh && obj.skeleton) skeletons.add(obj.skeleton);
      const withGeo = obj as THREE.Object3D & { geometry?: THREE.BufferGeometry };
      if (withGeo.geometry) geometries.add(withGeo.geometry);
      const withMat = obj as THREE.Object3D & { material?: THREE.Material | THREE.Material[] };
      if (withMat.material) {
        const list = Array.isArray(withMat.material) ? withMat.material : [withMat.material];
        for (const mat of list) {
          if (!mat) continue;
          materials.add(mat);
          for (const val of Object.values(mat)) {
            if (val instanceof THREE.Texture) textures.add(val);
          }
        }
      }
    });
  }

  for (const mesh of instanced) mesh.dispose();
  for (const skel of skeletons) skel.dispose();
  for (const geo of geometries) geo.dispose();
  for (const tex of textures) tex.dispose();
  for (const mat of materials) mat.dispose();
}

export interface CheckViewsOptions {
  ktx2Urls?: string[];
  mapEdge?: number;
}

export async function renderCheckViews(
  url: string,
  options: CheckViewsOptions = {},
): Promise<RenderResult> {
  const runtimeErrors: string[] = [];
  const origError = console.error;
  console.error = (...args: unknown[]) => {
    runtimeErrors.push(args.map(String).join(" "));
    origError(...args);
  };
  const onErr = (ev: ErrorEvent) => runtimeErrors.push(ev.message);
  window.addEventListener("error", onErr);

  let renderer: FilmRenderer | null = null;
  let releaseKtx2: (() => void) | null = null;
  let pmrem: THREE.PMREMGenerator | null = null;
  let envTarget: THREE.RenderTarget | null = null;
  let key: THREE.DirectionalLight | null = null;
  let fill: THREE.DirectionalLight | null = null;
  let lit: THREE.RenderTarget | null = null;
  const tone = new THREE.NodeMaterial();
  tone.depthTest = tone.depthWrite = false;
  const disposables: THREE.Object3D[] = [];

  try {
    renderer = await createFilmRenderer(document.createElement("canvas"), TILE, TILE);
    releaseKtx2 = bindCheckModelKtx2Loader(renderer);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x2a2f38);

    pmrem = new THREE.PMREMGenerator(renderer);
    const room = new RoomEnvironment();
    try {
      envTarget = pmrem.fromScene(room, 0.04);
    } finally {
      room.dispose();
    }
    scene.environment = envTarget.texture;
    scene.environmentIntensity = 0.85;

    key = new THREE.DirectionalLight(0xfffaf0, 1.9);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.bias = -0.0005;
    scene.add(key);

    fill = new THREE.DirectionalLight(0xd8e6ff, 0.45);
    fill.position.set(-4, 2, -5);
    scene.add(fill);

    let model: THREE.Object3D;
    try {
      if (/\.fbx(?:$|\?)/i.test(url)) {
        const res = await fetch(url);
        if (!res.ok) throw new Error(`HTTP ${res.status} loading ${url}`);
        const buf = await res.arrayBuffer();
        const slash = url.lastIndexOf("/");
        const basePath = slash >= 0 ? url.slice(0, slash + 1) : "";
        const manager = new THREE.LoadingManager();
        const texturesLoaded = new Promise<void>((done) => {
          manager.onLoad = done;
        });
        manager.itemStart(url);
        model = new FBXLoader(manager).parse(buf, basePath);
        manager.itemEnd(url);
        await texturesLoaded;
        model.traverse((o: THREE.Object3D) => {
          if (o instanceof THREE.Mesh) {
            if (o instanceof THREE.SkinnedMesh) o.frustumCulled = false;
            o.castShadow = o.receiveShadow = true;
          }
        });
      } else {
        model = await loadModel(url, { cache: false });
      }
    } catch (err) {
      runtimeErrors.push(err instanceof Error ? err.message : String(err));
      return {
        views: [],
        runtimeSize: null,
        runtimeMin: null,
        runtimeMax: null,
        runtimeErrors,
      };
    }

    disposables.push(model);
    scene.add(model);
    model.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(model, true);
    const hasGeo = !box.isEmpty();
    const size = hasGeo ? box.getSize(new THREE.Vector3()) : new THREE.Vector3(1, 1, 1);
    const center = hasGeo ? box.getCenter(new THREE.Vector3()) : new THREE.Vector3(0, 0.5, 0);
    const maxDim = Math.max(size.x, size.y, size.z, 0.05);

    const keySpan = Math.max(maxDim * 1.4, 3);
    key.position.set(center.x + keySpan * 0.9, center.y + keySpan * 1.4, center.z + keySpan * 1.0);
    key.target.position.copy(center);
    scene.add(key.target);
    const shadowCam = key.shadow.camera;
    shadowCam.left = -keySpan;
    shadowCam.right = keySpan;
    shadowCam.top = keySpan;
    shadowCam.bottom = -keySpan;
    shadowCam.near = 0.05;
    shadowCam.far = keySpan * 6;
    shadowCam.updateProjectionMatrix();

    const gridExtent = Math.max(8, Math.ceil(Math.max(maxDim * 2.5, 4) / 2) * 2);
    const grid = new THREE.GridHelper(gridExtent, gridExtent, 0x7e8a9c, 0x454d59);
    disposables.push(grid);
    grid.position.set(Math.round(center.x), 0, Math.round(center.z));
    scene.add(grid);

    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(gridExtent * 2, gridExtent * 2),
      new THREE.ShadowMaterial({ opacity: 0.38 }),
    );
    disposables.push(ground);
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(Math.round(center.x), 0.001, Math.round(center.z));
    ground.receiveShadow = true;
    scene.add(ground);

    const fineGrid = maxDim < 0.4 ? new THREE.GridHelper(2, 20, 0x627084, 0x3b424d) : null;
    if (fineGrid) {
      disposables.push(fineGrid);
      fineGrid.position.set(center.x, 0.002, center.z);
      scene.add(fineGrid);
    }

    const camera = new THREE.PerspectiveCamera(36, 1, 0.01, 200);
    const activeRenderer = renderer;
    lit = new THREE.RenderTarget(TILE, TILE, { samples: 4, type: THREE.HalfFloatType });
    tone.fragmentNode = renderOutput(
      textureNode(lit.texture),
      THREE.ACESFilmicToneMapping,
      THREE.SRGBColorSpace,
    );
    const show = new THREE.QuadMesh(tone);
    const capture = async (label: string) => {
      activeRenderer.beginFrame(0);
      activeRenderer.setRenderTarget(lit);
      activeRenderer.render(scene, camera);
      activeRenderer.setRenderTarget(null);
      activeRenderer.picture.pass(show);
      return { label, jpegBase64: await encode(activeRenderer.picture, "image/jpeg", 0.9) };
    };

    const viewBox = hasGeo
      ? box
      : new THREE.Box3(new THREE.Vector3(-0.5, 0, -0.5), new THREE.Vector3(0.5, 1, 0.5));
    const specs: [string, number, number][] = [
      ["FRONT", 0, 12],
      ["RIGHT", 90, 12],
      ["BACK", 180, 12],
      ["LEFT", 270, 12],
      ["TOP 3/4", 38, 42],
    ];
    const views: RenderResult["views"] = [];
    for (const [label, az, el] of specs) {
      frameBox(camera, viewBox, az, el);
      views.push(await capture(label));
    }

    if (fineGrid) fineGrid.visible = false;
    const human = makeHumanRef();
    disposables.push(human);
    const gap = Math.max(0.35, Math.min(1.0, maxDim * 0.14));
    human.position.set(viewBox.min.x - gap - 0.25, 0, center.z);
    scene.add(human);
    human.updateMatrixWorld(true);
    const scaleBox = viewBox.clone().union(new THREE.Box3().setFromObject(human, true));
    const scaleSpan = Math.max(scaleBox.getSize(new THREE.Vector3()).length(), 2.5);
    const scaleExtent = Math.max(gridExtent, Math.ceil((scaleSpan * 2) / 2) * 2);
    if (scaleExtent > gridExtent) {
      scene.remove(grid);
      const bigGrid = new THREE.GridHelper(scaleExtent, scaleExtent, 0x7e8a9c, 0x454d59);
      disposables.push(bigGrid);
      bigGrid.position.set(
        Math.round(scaleBox.getCenter(new THREE.Vector3()).x),
        0,
        Math.round(center.z),
      );
      scene.add(bigGrid);
    }
    frameBox(camera, scaleBox, 18, 12, 1.2);
    views.push(await capture("SCALE vs 1.8m"));

    const mapEdge = options.mapEdge ?? 1024;
    const maps = /\.fbx(?:$|\?)/i.test(url) ? await modelColourMaps(renderer, model, mapEdge) : [];
    if (options.ktx2Urls?.length) {
      const loader = new KTX2Loader().setTranscoderPath("/__basis/").detectSupport(renderer);
      for (const source of options.ktx2Urls) {
        const texture = await loader.loadAsync(source).catch(() => null);
        const drawn = texture
          ? await drawMap(renderer, texture, mapEdge)
          : { width: 0, height: 0, pngBase64: null };
        maps.push({ source, materials: [], ...drawn });
        texture?.dispose();
      }
      loader.dispose();
    }

    await renderer.settled();
    return {
      maps,
      views,
      runtimeSize: hasGeo ? [r3(size.x), r3(size.y), r3(size.z)] : null,
      runtimeMin: hasGeo ? [r3(box.min.x), r3(box.min.y), r3(box.min.z)] : null,
      runtimeMax: hasGeo ? [r3(box.max.x), r3(box.max.y), r3(box.max.z)] : null,
      runtimeErrors,
    };
  } finally {
    window.removeEventListener("error", onErr);
    console.error = origError;
    releaseKtx2?.();
    disposeObjectTree(disposables);
    key?.dispose();
    fill?.dispose();
    pmrem?.dispose();
    envTarget?.dispose();
    lit?.dispose();
    tone.dispose();
    await renderer?.dispose();
  }
}

if (typeof window !== "undefined") {
  Object.assign(window, { renderCheckViews });
}
