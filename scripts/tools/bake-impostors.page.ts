import { bakeTreeImpostorAtlas, type ImpostorSubject } from "film-stage/forest";
import { createProceduralTree, type ForestTreePresetName } from "film-stage/grass";
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";

interface Job {
  cell: number;
  around: number;
  tilts: number[];
  trees: ({ file: string } | { preset: ForestTreePresetName; seed: number; leaf?: string })[];
}

function subject(name: string, root: THREE.Object3D): ImpostorSubject {
  root.updateMatrixWorld(true);
  const parts: ImpostorSubject["parts"][number][] = [];
  const box = new THREE.Box3();
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const geometry = o.geometry.clone() as THREE.BufferGeometry;
    for (const [key, a] of Object.entries(geometry.attributes)) {
      const plain = new Float32Array(a.count * a.itemSize);
      for (let i = 0; i < a.count; i++) for (let k = 0; k < a.itemSize; k++) plain[i * a.itemSize + k] = a.getComponent(i, k);
      geometry.setAttribute(key, new THREE.BufferAttribute(plain, a.itemSize));
    }
    geometry.applyMatrix4(o.matrixWorld);
    geometry.computeBoundingBox();
    box.union(geometry.boundingBox!);
    parts.push({ geometry, material: o.material as THREE.Material });
  });
  return { name, parts, height: box.max.y, width: 2 * Math.max(box.max.x, -box.min.x, box.max.z, -box.min.z) };
}

async function load(job: Job) {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const out: ImpostorSubject[] = [];
  for (const tree of job.trees) {
    if ("file" in tree) {
      const { scene } = await loader.loadAsync(tree.file);
      const variants = [...scene.children];
      for (const variant of variants) out.push(subject(variant.name.replace(/_LOD0$/, ""), variant));
    } else out.push(subject(`${tree.preset} ${tree.seed}`, await createProceduralTree({ preset: tree.preset, seed: tree.seed })));
  }
  return out;
}

async function run() {
  const job: Job = await (await fetch("/job")).json();
  const renderer = new THREE.WebGLRenderer({ antialias: false });
  const subjects = await load(job);
  const pages: { colour: THREE.Texture; normal: THREE.Texture; rows: number }[] = [];
  for (const s of subjects) pages.push(bakeTreeImpostorAtlas(renderer, [s], { cellSize: job.cell, around: job.around, tilts: job.tilts, clearColor: "#3c4a26" }));
  const [w, h] = [job.cell * job.around, job.cell * job.tilts.length];
  const target = new THREE.WebGLRenderTarget(w, h);
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const copy = new THREE.ShaderMaterial({ uniforms: { t: { value: null } }, vertexShader: "varying vec2 v; void main() { v = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }", fragmentShader: "varying vec2 v; uniform sampler2D t; void main() { gl_FragColor = textureLod(t, v, 0.0); }", blending: THREE.NoBlending });
  const scene = new THREE.Scene().add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), copy));
  const pixels = new Uint8Array(w * h * 4);
  for (const [i, page] of pages.entries())
    for (const kind of ["colour", "normal"] as const) {
      copy.uniforms.t!.value = page[kind];
      renderer.setRenderTarget(target);
      renderer.render(scene, camera);
      renderer.readRenderTargetPixels(target, 0, 0, w, h, pixels);
      await fetch(`/page/${kind}/${i}`, { method: "POST", body: pixels });
    }
  await fetch("/done", { method: "POST", body: JSON.stringify(subjects.map(({ name, height, width }) => ({ name, height, width }))) });
}

run().catch((e) => fetch("/fail", { method: "POST", body: String(e?.stack ?? e) }));
