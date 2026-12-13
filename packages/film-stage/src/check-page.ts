import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { FBXLoader } from "three/addons/loaders/FBXLoader.js";

import { loadModel } from "./assets";

const TILE = 512;

export interface RenderResult {
  views: { label: string; jpegBase64: string }[];
  runtimeSize: [number, number, number] | null;
  runtimeMin: [number, number, number] | null;
  runtimeMax: [number, number, number] | null;
  runtimeErrors: string[];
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

async function renderCheckViews(url: string): Promise<RenderResult> {
  const runtimeErrors: string[] = [];
  const origError = console.error;
  console.error = (...args: unknown[]) => {
    runtimeErrors.push(args.map(String).join(" "));
    origError(...args);
  };
  const onErr = (ev: ErrorEvent) => runtimeErrors.push(ev.message);
  window.addEventListener("error", onErr);

  const renderer = new THREE.WebGLRenderer({
    preserveDrawingBuffer: true,
    antialias: true,
  });
  renderer.setPixelRatio(1);
  renderer.setSize(TILE, TILE, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x2a2f38);

  const pmrem = new THREE.PMREMGenerator(renderer);
  const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environment = envTex;
  scene.environmentIntensity = 0.85;

  const key = new THREE.DirectionalLight(0xfffaf0, 1.9);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.bias = -0.0005;
  scene.add(key);

  const fill = new THREE.DirectionalLight(0xd8e6ff, 0.45);
  fill.position.set(-4, 2, -5);
  scene.add(fill);

  let model: THREE.Object3D;
  try {
    if (/\.fbx(?:$|\?)/i.test(url)) {
      model = await new FBXLoader().loadAsync(url);
      model.traverse((o: THREE.Object3D) => {
        if (o instanceof THREE.Mesh) {
          if (o instanceof THREE.SkinnedMesh) o.frustumCulled = false;
          o.castShadow = o.receiveShadow = true;
        }
      });
    } else {
      model = await loadModel(url);
    }
  } catch (err) {
    runtimeErrors.push(err instanceof Error ? err.message : String(err));
    window.removeEventListener("error", onErr);
    console.error = origError;
    pmrem.dispose();
    envTex.dispose();
    renderer.dispose();
    return {
      views: [],
      runtimeSize: null,
      runtimeMin: null,
      runtimeMax: null,
      runtimeErrors,
    };
  }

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
  grid.position.set(Math.round(center.x), 0, Math.round(center.z));
  scene.add(grid);

  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(gridExtent * 2, gridExtent * 2),
    new THREE.ShadowMaterial({ opacity: 0.38 }),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.set(Math.round(center.x), 0.001, Math.round(center.z));
  ground.receiveShadow = true;
  scene.add(ground);

  const fineGrid = maxDim < 0.4 ? new THREE.GridHelper(2, 20, 0x627084, 0x3b424d) : null;
  if (fineGrid) {
    fineGrid.position.set(center.x, 0.002, center.z);
    scene.add(fineGrid);
  }

  const camera = new THREE.PerspectiveCamera(36, 1, 0.01, 200);
  const capture = (label: string) => {
    renderer.render(scene, camera);
    const dataUrl = renderer.domElement.toDataURL("image/jpeg", 0.9);
    return { label, jpegBase64: dataUrl.slice(dataUrl.indexOf(",") + 1) };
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
  const views = specs.map(([label, az, el]) => {
    frameBox(camera, viewBox, az, el);
    return capture(label);
  });

  if (fineGrid) fineGrid.visible = false;
  const human = makeHumanRef();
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
    bigGrid.position.set(
      Math.round(scaleBox.getCenter(new THREE.Vector3()).x),
      0,
      Math.round(center.z),
    );
    scene.add(bigGrid);
  }
  frameBox(camera, scaleBox, 18, 12, 1.2);
  views.push(capture("SCALE vs 1.8m"));

  window.removeEventListener("error", onErr);
  console.error = origError;
  pmrem.dispose();
  envTex.dispose();
  renderer.dispose();

  return {
    views,
    runtimeSize: hasGeo ? [r3(size.x), r3(size.y), r3(size.z)] : null,
    runtimeMin: hasGeo ? [r3(box.min.x), r3(box.min.y), r3(box.min.z)] : null,
    runtimeMax: hasGeo ? [r3(box.max.x), r3(box.max.y), r3(box.max.z)] : null,
    runtimeErrors,
  };
}

Object.assign(window, { renderCheckViews });
