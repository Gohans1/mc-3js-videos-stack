import * as THREE from "three";

import {
  applyIblDiffuseScale,
  attachBakedLightmap,
  loadBakedLightmap,
} from "../../src/lookdev";

const W = 128;
const H = 128;

function readRgb(renderer: THREE.WebGLRenderer, w: number, h: number): string {
  const gl = renderer.getContext();
  const rgba = new Uint8Array(w * h * 4);
  const rgb = new Uint8Array(w * h * 3);
  gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const from = ((h - 1 - y) * w + x) * 4;
      rgb.set(rgba.subarray(from, from + 3), (y * w + x) * 3);
    }
  }
  let s = "";
  for (let i = 0; i < rgb.length; i += 0x8000) {
    s += String.fromCharCode(...rgb.subarray(i, i + 0x8000));
  }
  return btoa(s);
}

function drainGlErrors(renderer: THREE.WebGLRenderer): number[] {
  const gl = renderer.getContext();
  const errs: number[] = [];
  let e = gl.getError();
  while (e !== gl.NO_ERROR && errs.length < 16) {
    errs.push(e);
    e = gl.getError();
  }
  return errs;
}

function buildGltfTopOriginQuad(): THREE.BufferGeometry {
  const geom = new THREE.PlaneGeometry(2, 2, 1, 1);
  const uv = new Float32Array([
    0, 0,
    1, 0,
    0, 1,
    1, 1,
  ]);
  geom.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  return geom;
}

function makeRenderer(): THREE.WebGLRenderer {
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false });
  renderer.setSize(W, H, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping;
  return renderer;
}

async function renderLightmapQuad(
  url: string,
  opts: {
    dataType?: typeof THREE.HalfFloatType | typeof THREE.FloatType;
    generateMipmaps?: boolean;
    useRenderer?: boolean;
    iblDiffuseScale?: number;
  } = {},
) {
  const renderer = makeRenderer();
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x000000);
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
  camera.position.z = 2;

  const geom = buildGltfTopOriginQuad();
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 1,
    metalness: 0,
  });
  const mesh = new THREE.Mesh(geom, mat);
  scene.add(mesh);

  const handle = await loadBakedLightmap(url, {
    dataType: opts.dataType,
    generateMipmaps: opts.generateMipmaps,
    renderer: opts.useRenderer ? renderer : undefined,
  });

  const binding = attachBakedLightmap(scene, handle, {
    intensity: Math.PI,
    iblDiffuseScale: opts.iblDiffuseScale,
  });

  drainGlErrors(renderer);
  renderer.render(scene, camera);
  const glErrors = drainGlErrors(renderer);
  const rgb = readRgb(renderer, W, H);

  const texInfo = {
    format: handle.format,
    flipY: handle.texture.flipY,
    type: handle.texture.type,
    generateMipmaps: handle.texture.generateMipmaps,
    minFilter: handle.texture.minFilter,
    uv1Synthesized: binding.uv1Synthesized,
    isLinearFilter: handle.texture.minFilter === THREE.LinearFilter,
    isFloatType: handle.texture.type === THREE.FloatType,
    isHalfFloatType: handle.texture.type === THREE.HalfFloatType,
    iblUniformValue:
      opts.iblDiffuseScale !== undefined ? applyIblDiffuseScale(mat).value : null,
  };

  binding.dispose();
  handle.dispose();
  geom.dispose();
  mat.dispose();
  renderer.dispose();

  return { w: W, h: H, rgb, glErrors, texInfo };
}

Object.assign(globalThis, { renderLightmapQuad });
