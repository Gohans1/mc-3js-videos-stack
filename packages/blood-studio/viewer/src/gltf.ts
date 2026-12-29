
import * as THREE from "three";
import { type GLTF, GLTFLoader, type GLTFLoaderPlugin, type GLTFParser } from "three/addons/loaders/GLTFLoader.js";

import { fileUrl } from "./files";
import { ViewerError } from "./session";

interface GltfHeader {
  extensionsUsed?: string[];
}

export function gltfHeader(data: ArrayBuffer): GltfHeader {
  try {
    const view = new DataView(data);
    const binary = data.byteLength > 20 && view.getUint32(0, true) === 0x46546c67;
    const bytes = binary ? new Uint8Array(data, 20, view.getUint32(12, true)) : new Uint8Array(data);
    return JSON.parse(new TextDecoder().decode(bytes)) as GltfHeader;
  } catch (error) {
    throw new ViewerError("This model could not be read: the file may be damaged.", { cause: error });
  }
}

const SPEC_GLOSS = "KHR_materials_pbrSpecularGlossiness";

interface SpecGloss {
  diffuseFactor?: [number, number, number, number];
  diffuseTexture?: { index: number };
  glossinessFactor?: number;
}

function specGlossAsMetalRough(parser: GLTFParser): GLTFLoaderPlugin {
  const of = (index: number) => parser.json.materials[index].extensions?.[SPEC_GLOSS] as SpecGloss | undefined;
  return {
    name: SPEC_GLOSS,
    getMaterialType: (index: number) => (of(index) ? THREE.MeshStandardMaterial : null),
    async extendMaterialParams(index: number, params: THREE.MeshStandardMaterialParameters) {
      const gloss = of(index);
      if (!gloss) return;
      const [r, g, b, a] = gloss.diffuseFactor ?? [1, 1, 1, 1];
      params.color = new THREE.Color().setRGB(r, g, b, THREE.LinearSRGBColorSpace);
      params.opacity = a;
      params.metalness = 0;
      params.roughness = 1 - (gloss.glossinessFactor ?? 1);
      if (gloss.diffuseTexture)
        await parser.assignTexture(params as never, "map", gloss.diffuseTexture, THREE.SRGBColorSpace);
    },
  };
}

export interface GltfSource {
  apiBase: string;
  uid: string;
  renderer: THREE.WebGLRenderer;
  warn(reason: string): void;
}

export const decoderPath = () => new URL("./", import.meta.url).href;

export async function parseGltf(data: ArrayBuffer, source: GltfSource): Promise<GLTF> {
  const used = gltfHeader(data).extensionsUsed ?? [];
  const manager = new THREE.LoadingManager();
  const missing = new Set<string>();
  manager.setURLModifier((url) =>
    /^(data|blob|https?):/.test(url) || url.startsWith(decoderPath())
      ? url
      : fileUrl(source.apiBase, source.uid, "model", decodeURIComponent(url)),
  );
  manager.onError = (url) => missing.add(new URL(url, location.href).searchParams.get("rel") ?? url);

  const loader = new GLTFLoader(manager);
  const finishers: (() => void)[] = [];
  if (used.includes("EXT_meshopt_compression"))
    loader.setMeshoptDecoder((await import("three/addons/libs/meshopt_decoder.module.js")).MeshoptDecoder);
  if (used.includes("KHR_texture_basisu")) {
    const { KTX2Loader } = await import("three/addons/loaders/KTX2Loader.js");
    const ktx2 = new KTX2Loader().setTranscoderPath(decoderPath()).detectSupport(source.renderer);
    loader.setKTX2Loader(ktx2);
    finishers.push(() => ktx2.dispose());
  }
  if (used.includes("KHR_draco_mesh_compression")) {
    const { DRACOLoader } = await import("three/addons/loaders/DRACOLoader.js");
    const draco = new DRACOLoader().setDecoderPath(decoderPath());
    loader.setDRACOLoader(draco);
    finishers.push(() => draco.dispose());
  }
  if (used.includes(SPEC_GLOSS)) {
    loader.register(specGlossAsMetalRough);
    source.warn("this model uses an old material type; its shine is approximated");
  }
  try {
    const gltf = await loader.parseAsync(data, "");
    if (missing.size > 0)
      source.warn(`${missing.size} file(s) of this model are missing: ${[...missing].slice(0, 3).join(", ")}`);
    return gltf;
  } catch (error) {
    if (missing.size > 0) throw new ViewerError("Some files of this model are not on this computer.", { cause: [...missing].join("\n") });
    throw new ViewerError("This model could not be read: the file may be damaged.", { cause: error });
  } finally {
    for (const finish of finishers) finish();
  }
}
