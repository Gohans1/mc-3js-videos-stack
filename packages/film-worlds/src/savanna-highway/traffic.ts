import { MeshoptSimplifier } from "meshoptimizer";
import * as THREE from "three";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";

import { asset } from "./assets";
import { LANES, ROAD_Z, laneX, lerp } from "./layout";

interface CarSpec {
  url: string;
  length: number;
  yaw: number;
  paint: RegExp | null;
  drop?: RegExp;
  head: [number, number, number];
  share: number;
}

export const MODELS: CarSpec[] = [
  { url: asset("vehicles/sedan.glb"), length: 4.85, yaw: 0, paint: /^Car_Paint/, head: [0.37, 1.12, -0.05], share: 0.3 },
  { url: asset("vehicles/suv.glb"), length: 4.3, yaw: 0, paint: /^body$/, head: [0.36, 1.25, -0.05], share: 0.28 },
  { url: asset("vehicles/civic_yellow.glb"), length: 4.07, yaw: 0, paint: /^Car_Paint$/, head: [0.35, 1.08, -0.1], share: 0.17 },
  { url: asset("vehicles/mustang.glb"), length: 4.78, yaw: 0, paint: /^Body(_D|_G)?$/, head: [0.36, 1.05, -0.25], share: 0.1 },
  { url: asset("vehicles/wagon.glb"), length: 4.9, yaw: Math.PI, paint: null, head: [0.38, 1.15, 0.05], share: 0.15 },
  { url: asset("vehicles/pickup.glb"), length: 5.3, yaw: 0, paint: null, head: [0.4, 1.3, 0.2], share: 0 },
];

const PAINTS: [string, number][] = [
  ["#e9e9e6", 0.25], ["#0d0e10", 0.2], ["#5d6166", 0.17], ["#a7abae", 0.14], ["#7a1010", 0.08], ["#1c2f57", 0.08], ["#2f3a2c", 0.03], ["#8a6b45", 0.03], ["#bf5a14", 0.02],
];

const NEAR = 150;
const NEAR_MAX = 140;

export interface Car {
  model: number;
  lane: number;
  side: 1 | -1;
  start: number;
  speed: number;
  paint: THREE.Color;
  wobble: number;
  drive?: (t: number, at: THREE.Vector3, turn: THREE.Euler) => void;
}

const gltf = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);

function random(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const luma = (c: THREE.Color) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;

function paintLevel(map: THREE.Texture | null, color: THREE.Color) {
  if (!map?.image) return luma(color) || 1;
  const image = map.image as ImageBitmap;
  const w = Math.min(256, image.width), h = Math.min(256, image.height);
  const ctx = new OffscreenCanvas(w, h).getContext("2d")!;
  ctx.drawImage(image, 0, 0, w, h);
  const px = ctx.getImageData(0, 0, w, h).data;
  const values: number[] = [];
  const c = new THREE.Color();
  for (let i = 0; i < px.length; i += 16) {
    c.setRGB(px[i]! / 255, px[i + 1]! / 255, px[i + 2]! / 255, THREE.SRGBColorSpace);
    values.push(luma(c));
  }
  values.sort((a, b) => a - b);
  return Math.max(0.02, values[Math.floor(values.length * 0.75)]!) * (luma(color) || 1);
}

function averageColor(material: THREE.MeshStandardMaterial) {
  const out = material.color.clone();
  const map = material.map;
  if (map?.image) {
    const image = map.image as ImageBitmap;
    const ctx = new OffscreenCanvas(8, 8).getContext("2d")!;
    ctx.drawImage(image, 0, 0, 8, 8);
    const px = ctx.getImageData(0, 0, 8, 8).data;
    const sum = new THREE.Color(0, 0, 0);
    const c = new THREE.Color();
    for (let i = 0; i < px.length; i += 4) {
      c.setRGB(px[i]! / 255, px[i + 1]! / 255, px[i + 2]! / 255, THREE.SRGBColorSpace);
      sum.add(c);
    }
    out.multiply(sum.multiplyScalar(1 / 64));
  }
  if (material.transparent) out.multiplyScalar(0.35);
  return out;
}

const isGlass = (m: THREE.MeshStandardMaterial) => m.transparent && luma(m.color) < 0.45 && m.opacity < 0.98;

function repaint(material: THREE.MeshStandardMaterial, level: number) {
  const coat = new THREE.MeshPhysicalMaterial({
    name: `${material.name} paint`,
    map: material.map,
    normalMap: material.normalMap,
    color: "#ffffff",
    metalness: 0.45,
    roughness: 0.32,
    clearcoat: 1,
    clearcoatRoughness: 0.045,
  });
  const gain = { value: 1 / level };
  coat.onBeforeCompile = (shader) => {
    shader.uniforms.uPaintGain = gain;
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform float uPaintGain;")
      .replace("#include <color_fragment>", "diffuseColor.rgb = vec3(min(1.15, dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722)) * uPaintGain));\n#include <color_fragment>");
  };
  coat.customProgramCacheKey = () => "car-paint";
  return coat;
}

export const GLASS = new THREE.MeshPhysicalMaterial({ name: "Car glass", color: "#0a0d10", metalness: 0, roughness: 0.04, clearcoat: 1, clearcoatRoughness: 0.02, transparent: true, opacity: 0.82, depthWrite: false });

interface Model {
  spec: CarSpec;
  near: { geometry: THREE.BufferGeometry; material: THREE.Material; paint: boolean }[];
  far: THREE.BufferGeometry;
}

export async function loadModel(spec: CarSpec): Promise<Model> {
  const { scene } = await gltf.loadAsync(spec.url);
  if (spec.drop) {
    const gone: THREE.Object3D[] = [];
    scene.traverse((o) => spec.drop!.test(o.name) && gone.push(o));
    for (const o of gone) o.removeFromParent();
  }
  const holder = new THREE.Group().add(scene);
  holder.rotation.y = spec.yaw;
  holder.updateMatrixWorld(true);
  const meshes: THREE.Mesh[] = [];
  scene.traverse((o) => o instanceof THREE.Mesh && o.visible && meshes.push(o));
  const box = new THREE.Box3();
  for (const m of meshes) box.expandByObject(m);
  const s = spec.length / (box.max.z - box.min.z);
  const centre = box.getCenter(new THREE.Vector3());
  const toCar = new THREE.Matrix4().makeScale(s, s, s).multiply(new THREE.Matrix4().makeTranslation(-centre.x, -box.min.y, -centre.z));
  const byMaterial = new Map<THREE.Material, THREE.BufferGeometry[]>();
  for (const m of meshes) {
    const src = m.geometry;
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", src.getAttribute("position").clone());
    g.setAttribute("normal", src.getAttribute("normal")?.clone() ?? new THREE.Float32BufferAttribute(new Float32Array(src.getAttribute("position").count * 3), 3));
    const uv = src.getAttribute("uv");
    g.setAttribute("uv", uv ? uv.clone() : new THREE.Float32BufferAttribute(new Float32Array(src.getAttribute("position").count * 2), 2));
    if (src.index) g.setIndex(src.index.clone());
    const matrix = toCar.clone().multiply(m.matrixWorld);
    g.applyMatrix4(matrix);
    if (matrix.determinant() < 0 && g.index) {
      const idx = g.index;
      for (let i = 0; i < idx.count; i += 3) {
        const a = idx.getX(i + 1);
        idx.setX(i + 1, idx.getX(i + 2));
        idx.setX(i + 2, a);
      }
    }
    const material = m.material as THREE.MeshStandardMaterial;
    (byMaterial.get(material) ?? byMaterial.set(material, []).get(material)!).push(g.index ? g : g.setIndex([...Array(g.getAttribute("position").count).keys()]));
  }
  const near: Model["near"] = [];
  const farParts: THREE.BufferGeometry[] = [];
  for (const [material, parts] of byMaterial) {
    const geometry = mergeIndexed(parts);
    const m = material as THREE.MeshStandardMaterial;
    const paint = !!spec.paint?.test(m.name);
    const glass = isGlass(m);
    const look = paint ? repaint(m, paintLevel(m.map, m.color)) : glass ? GLASS : m;
    near.push({ geometry, material: look, paint });
    const flat = new THREE.BufferGeometry();
    flat.setAttribute("position", geometry.getAttribute("position").clone());
    flat.setIndex(geometry.index!.clone());
    const count = flat.getAttribute("position").count;
    const base = paint ? new THREE.Color(1, 1, 1) : averageColor(m);
    const colours = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) colours.set([base.r, base.g, base.b, paint ? 1 : 0], i * 4);
    flat.setAttribute("aBase", new THREE.BufferAttribute(colours, 4));
    farParts.push(flat);
  }
  scene.traverse((o) => {
    if (o instanceof THREE.Mesh) o.geometry.dispose();
  });
  const far = simplified(mergeIndexed(farParts, ["aBase"]));
  return { spec, near, far };
}

function mergeIndexed(parts: THREE.BufferGeometry[], extra: string[] = []) {
  const names = ["position", ...(parts[0]!.getAttribute("normal") ? ["normal"] : []), ...(parts[0]!.getAttribute("uv") ? ["uv"] : []), ...extra];
  let verts = 0, indices = 0;
  for (const p of parts) {
    verts += p.getAttribute("position").count;
    indices += p.index!.count;
  }
  const out = new THREE.BufferGeometry();
  for (const name of names) {
    const size = parts[0]!.getAttribute(name).itemSize;
    const arr = new Float32Array(verts * size);
    let v = 0;
    for (const p of parts) {
      const a = p.getAttribute(name);
      for (let i = 0; i < a.count; i++) for (let k = 0; k < size; k++) arr[(v + i) * size + k] = a.getComponent(i, k);
      v += a.count;
    }
    out.setAttribute(name, new THREE.BufferAttribute(arr, size));
  }
  const index = new Uint32Array(indices);
  let v = 0, k = 0;
  for (const p of parts) {
    for (let i = 0; i < p.index!.count; i++) index[k++] = p.index!.getX(i) + v;
    v += p.getAttribute("position").count;
    p.dispose();
  }
  out.setIndex(new THREE.BufferAttribute(index, 1));
  return out;
}

function simplified(g: THREE.BufferGeometry) {
  const welded = mergeVertices(g, 1e-3);
  g.dispose();
  const positions = welded.getAttribute("position").array as Float32Array;
  const index = new Uint32Array(welded.index!.array);
  const [kept] = MeshoptSimplifier.simplify(index, positions, 3, Math.min(index.length, 4500), 0.03, ["Prune"]);
  welded.setIndex(new THREE.BufferAttribute(kept, 1));
  welded.computeVertexNormals();
  return welded;
}

export function farMaterial() {
  const m = new THREE.MeshStandardMaterial({ name: "Distant car", color: "#ffffff", roughness: 0.38, metalness: 0.35 });
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nattribute vec4 aBase;\nvarying vec4 vBase;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvBase = aBase;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying vec4 vBase;")
      .replace("#include <color_fragment>", "#include <color_fragment>\ndiffuseColor.rgb = mix(vBase.rgb, diffuseColor.rgb, vBase.a);");
  };
  m.customProgramCacheKey = () => "distant-car";
  return m;
}

export function contactMaterial() {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d")!;
  const grad = g.createRadialGradient(32, 32, 4, 32, 32, 32);
  grad.addColorStop(0, "rgba(0,0,0,0.82)");
  grad.addColorStop(0.55, "rgba(0,0,0,0.5)");
  grad.addColorStop(1, "rgba(0,0,0,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  const map = new THREE.CanvasTexture(c);
  return new THREE.MeshBasicMaterial({ name: "Car contact shadow", map, transparent: true, depthWrite: false, color: "#000000", alphaMap: map, polygonOffset: true, polygonOffsetFactor: -2 });
}

export function driverKit() {
  const geometry = mergeIndexed([
    new THREE.SphereGeometry(0.11, 12, 8).translate(0, 0, 0),
    new THREE.CapsuleGeometry(0.19, 0.3, 4, 10).scale(1, 1, 0.7).translate(0, -0.42, 0.04),
  ]);
  return { geometry, material: new THREE.MeshStandardMaterial({ name: "Driver", color: "#3a3330", roughness: 0.8 }) };
}

export function lampKit() {
  const lampGeo = mergeIndexed([-1, 1].map((s) => new THREE.SphereGeometry(0.085, 10, 6).scale(1.7, 1, 0.45).translate(s * 0.62, 0.72, 0)));
  const lampMat = new THREE.MeshBasicMaterial({ name: "Headlamps", color: "#fff3e0" });
  const tailGeo = mergeIndexed([-1, 1].map((s) => new THREE.BoxGeometry(0.26, 0.08, 0.04).translate(s * 0.64, 0.82, 0)));
  const tailMat = new THREE.MeshBasicMaterial({ name: "Tail lamps", color: "#ff1a0d" });
  const glow = lightTexture((u, v) => Math.exp(-((u - 0.5) ** 2 * 14 + (v - 0.5) ** 2 * 40)) + 0.5 * Math.exp(-((u - 0.5) ** 2 * 2.2 + (v - 0.5) ** 2 * 90)));
  const glareGeo = new THREE.PlaneGeometry(3.4, 1.1).translate(0, 0.72, 0.08);
  const glareMat = new THREE.MeshBasicMaterial({ name: "Headlamp glare", map: glow, color: "#fff1dc", blending: THREE.AdditiveBlending, transparent: true, depthWrite: false });
  glareMat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying float vFacing;")
      .replace(
        "#include <project_vertex>",
        "#include <project_vertex>\nvec4 glareWorld = modelMatrix * instanceMatrix * vec4(transformed, 1.0);\nvec3 glareAxis = normalize(mat3(modelMatrix * instanceMatrix) * vec3(0.0, 0.0, 1.0));\nvFacing = dot(normalize(cameraPosition - glareWorld.xyz), glareAxis);",
      );
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying float vFacing;")
      .replace("#include <map_fragment>", "#include <map_fragment>\ndiffuseColor.rgb *= smoothstep(0.75, 0.95, vFacing);");
  };
  glareMat.customProgramCacheKey = () => "headlamp-glare";
  const throwTex = lightTexture((u, v) => Math.exp(-((u - 0.5) ** 2) * (10 / (0.25 + v))) * Math.min(1, v * 8) * (1 - v) ** 1.6);
  const poolGeo = new THREE.PlaneGeometry(5.5, 18).rotateX(-Math.PI / 2).rotateY(Math.PI).translate(0, 0.05, 9.4);
  const poolMat = new THREE.MeshBasicMaterial({ name: "Headlamp pools", map: throwTex, color: "#ffe9c8", blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
  return { lampGeo, lampMat, tailGeo, tailMat, glow, glareGeo, glareMat, throwTex, poolGeo, poolMat };
}

export async function buildTraffic() {
  await MeshoptSimplifier.ready;
  const models = await Promise.all(MODELS.map(loadModel));
  const next = random(2027);
  const cars: Car[] = [];
  const span = ROAD_Z[1] - ROAD_Z[0];
  const pickModel = () => {
    let r = next();
    for (let i = 0; i < MODELS.length; i++) if ((r -= MODELS[i]!.share) <= 0) return i;
    return 0;
  };
  const pickPaint = () => {
    let r = next();
    for (const [hex, share] of PAINTS) if ((r -= share) <= 0) return new THREE.Color(hex);
    return new THREE.Color(PAINTS[0]![0]);
  };
  for (const side of [1, -1] as const) {
    for (let lane = 0; lane < LANES; lane++) {
      const speed = 24 + (LANES - 1 - lane) * 1.6 + next() * 1.5;
      let z = 0;
      while (z < span) {
        const model = pickModel();
        cars.push({ model, lane, side, start: z, speed, paint: pickPaint(), wobble: next() * 100 });
        z += MODELS[model]!.length + speed * (0.75 + next() * 1.5);
      }
    }
  }

  const group = new THREE.Group();
  group.name = "Traffic";
  const nearMeshes = models.map((m) =>
    m.near.map((part) => {
      const mesh = new THREE.InstancedMesh(part.geometry, part.material, NEAR_MAX);
      if (part.paint) mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(NEAR_MAX * 3), 3);
      mesh.castShadow = !(part.material === GLASS);
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      mesh.count = 0;
      mesh.name = `${m.spec.url.split("/").pop()} near`;
      group.add(mesh);
      return mesh;
    }),
  );
  const distant = farMaterial();
  const farMeshes = models.map((m) => {
    const mesh = new THREE.InstancedMesh(m.far, distant, cars.length);
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cars.length * 3), 3);
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    mesh.count = 0;
    mesh.name = `${m.spec.url.split("/").pop()} far`;
    group.add(mesh);
    return mesh;
  });
  const pad = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), contactMaterial(), cars.length);
  pad.name = "Car contact shadows";
  pad.frustumCulled = false;
  pad.renderOrder = 1;
  group.add(pad);
  const { geometry: driverGeo, material: driverMat } = driverKit();
  const drivers = new THREE.InstancedMesh(driverGeo, driverMat, NEAR_MAX);
  drivers.name = "Drivers";
  drivers.frustumCulled = false;
  group.add(drivers);
  const { lampGeo, lampMat, tailGeo, tailMat, glow, glareGeo, glareMat, throwTex, poolGeo, poolMat } = lampKit();
  const lampColor = lampMat.color.clone();
  const lamps = new THREE.InstancedMesh(lampGeo, lampMat, cars.length);
  lamps.name = "Headlamps";
  lamps.frustumCulled = false;
  lamps.visible = false;
  group.add(lamps);
  const tailColor = tailMat.color.clone();
  const tails = new THREE.InstancedMesh(tailGeo, tailMat, cars.length);
  tails.name = "Tail lamps";
  const glareColor = glareMat.color.clone();
  const glare = new THREE.InstancedMesh(glareGeo, glareMat, cars.length);
  glare.name = "Headlamp glare";
  const poolColor = poolMat.color.clone();
  const pools = new THREE.InstancedMesh(poolGeo, poolMat, cars.length);
  pools.name = "Headlamp pools";
  for (const mesh of [tails, glare, pools]) {
    mesh.frustumCulled = false;
    mesh.visible = false;
    group.add(mesh);
  }

  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const pos = new THREE.Vector3();
  const one = new THREE.Vector3(1, 1, 1);
  const padScale = new THREE.Vector3();
  const head = new THREE.Vector3();
  const counts = { near: models.map(() => 0), far: models.map(() => 0) };
  const turn = new THREE.Euler(0, 0, 0, "YXZ");
  const taken = new Set<Car>();
  const place = (c: Car, t: number, out: THREE.Vector3) => {
    const along = THREE.MathUtils.euclideanModulo(c.start + c.speed * t, span);
    const z = c.side > 0 ? ROAD_Z[1] - along : ROAD_Z[0] + along;
    return out.set(laneX(c.lane, c.side) + 0.12 * Math.sin(t * 0.21 + c.wobble), 0, z);
  };
  const m4b = new THREE.Matrix4();
  const padAt = new THREE.Vector3();
  const nose = new THREE.Vector3();
  return {
    group,
    cars,
    place,
    carLength: (model: number) => MODELS[model]!.length,
    setLamps(k: number, dark = 0) {
      lamps.visible = tails.visible = glare.visible = k > 0;
      pools.visible = k * dark > 0;
      lampMat.color.copy(lampColor).multiplyScalar(14 * k);
      tailMat.color.copy(tailColor).multiplyScalar(5 * k);
      glareMat.color.copy(glareColor).multiplyScalar(1.6 * k * lerp(0.15, 1, dark));
      poolMat.color.copy(poolColor).multiplyScalar(0.55 * k * dark);
    },
    hero(o: { lane: number; side: 1 | -1; t: number; z: number; paint: THREE.ColorRepresentation; model: number }) {
      let best: Car | undefined;
      let off = Infinity;
      for (const c of cars) {
        if (c.lane !== o.lane || c.side !== o.side || taken.has(c)) continue;
        const d = place(c, o.t, pos).z - o.z;
        if (Math.abs(d) < Math.abs(off)) [best, off] = [c, d];
      }
      if (!best) throw new Error(`hero: no free car in lane ${o.lane} side ${o.side}`);
      best.start += o.side > 0 ? off : -off;
      best.paint = new THREE.Color(o.paint);
      best.model = o.model;
      taken.add(best);
      return best;
    },
    update(t: number, camera: THREE.Camera) {
      counts.near.fill(0);
      counts.far.fill(0);
      let drivers_ = 0;
      const cam = camera.position;
      for (let i = 0; i < cars.length; i++) {
        const c = cars[i]!;
        place(c, t, pos);
        turn.set(0, 0, 0);
        c.drive?.(t, pos, turn);
        q.setFromEuler(turn.set(turn.x, turn.y + (c.side > 0 ? Math.PI : 0), turn.z));
        m4.compose(pos, q, one);
        const len = MODELS[c.model]!.length;
        padScale.set(2.1, 1, len * 1.05);
        pad.setMatrixAt(i, m4b.compose(padAt.copy(pos).setY(0.03), q, padScale));
        m4b.compose(nose.copy(pos).setZ(pos.z - c.side * (len / 2 - 0.15)), q, one);
        lamps.setMatrixAt(i, m4b);
        glare.setMatrixAt(i, m4b);
        pools.setMatrixAt(i, m4b);
        tails.setMatrixAt(i, m4b.compose(nose.copy(pos).setZ(pos.z + c.side * (len / 2 - 0.08)), q, one));
        const d = pos.distanceTo(cam);
        const k = c.model;
        if (d < NEAR && counts.near[k]! < NEAR_MAX) {
          const slot = counts.near[k]!++;
          for (const mesh of nearMeshes[k]!) {
            mesh.setMatrixAt(slot, m4);
            if (mesh.instanceColor) mesh.setColorAt(slot, c.paint);
          }
          if (drivers_ < NEAR_MAX) {
            head.fromArray(MODELS[k]!.head).applyMatrix4(m4);
            drivers.setMatrixAt(drivers_++, m4b.compose(head, q, one));
          }
        } else {
          const slot = counts.far[k]!++;
          farMeshes[k]!.setMatrixAt(slot, m4);
          farMeshes[k]!.setColorAt(slot, c.paint);
        }
      }
      models.forEach((_, k) => {
        for (const mesh of nearMeshes[k]!) {
          mesh.count = counts.near[k]!;
          mesh.instanceMatrix.needsUpdate = true;
          if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
        }
        const far = farMeshes[k]!;
        far.count = counts.far[k]!;
        far.instanceMatrix.needsUpdate = true;
        far.instanceColor!.needsUpdate = true;
      });
      pad.instanceMatrix.needsUpdate = true;
      lamps.instanceMatrix.needsUpdate = tails.instanceMatrix.needsUpdate = glare.instanceMatrix.needsUpdate = pools.instanceMatrix.needsUpdate = true;
      drivers.count = drivers_;
      drivers.instanceMatrix.needsUpdate = true;
    },
    dispose() {
      group.traverse((o) => {
        if (o instanceof THREE.InstancedMesh) o.dispose();
      });
      for (const m of models) {
        for (const p of m.near) {
          p.geometry.dispose();
          p.material.dispose();
        }
        m.far.dispose();
      }
      distant.dispose();
      driverGeo.dispose();
      driverMat.dispose();
      for (const d of [lampGeo, lampMat, tailGeo, tailMat, glareGeo, glareMat, glow, poolGeo, poolMat, throwTex]) d.dispose();
      (pad.material as THREE.Material).dispose();
      pad.geometry.dispose();
    },
  };
}
export type Traffic = Awaited<ReturnType<typeof buildTraffic>>;

function lightTexture(f: (u: number, v: number) => number, size = 128) {
  const data = new Uint8Array(size * size * 4);
  for (let j = 0; j < size; j++)
    for (let i = 0; i < size; i++) {
      const o = (j * size + i) * 4;
      data[o] = data[o + 1] = data[o + 2] = 255;
      data[o + 3] = Math.round(255 * Math.max(0, Math.min(1, f((i + 0.5) / size, (j + 0.5) / size))));
    }
  const t = new THREE.DataTexture(data, size, size);
  t.needsUpdate = true;
  return t;
}
