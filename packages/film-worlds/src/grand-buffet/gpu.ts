import { setModelTextureLoader } from "film-stage/assets";
import { setPersonTextureLoader } from "real-actor/person";
import type * as THREE from "three";
import { KTX2Loader } from "three/addons/loaders/KTX2Loader.js";

import packed from "./gpu-models.json";

const ready = new Set<string>(packed);
export const gpuUrl = (url: string) => (ready.has(url) ? `gpu/${url.replace(/\.gltf$/, ".glb")}` : url);

let ktx2: KTX2Loader | undefined;
export function readGpuPictures(renderer: THREE.WebGLRenderer) {
  ktx2 ??= new KTX2Loader().setTranscoderPath("/__basis/");
  ktx2.detectSupport(renderer);
  setModelTextureLoader(ktx2);
  setPersonTextureLoader(ktx2);
}
