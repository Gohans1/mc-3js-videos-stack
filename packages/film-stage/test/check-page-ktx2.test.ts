import { expect, test } from "bun:test";

import { getModelTextureLoader, setModelTextureLoader } from "../src/assets";
import { bindCheckModelKtx2Loader } from "../src/check-page";
import type { FilmRenderer } from "../src/renderer";

const renderer = {
  isWebGPURenderer: true,
  hasFeature: (name: string) => name === "texture-compression-bc",
} as unknown as FilmRenderer;

test("the check page reads KTX2 maps through /__basis/ and gives the loader back once", () => {
  const before = getModelTextureLoader();
  setModelTextureLoader(null);
  try {
    const release = bindCheckModelKtx2Loader(renderer);
    const active = getModelTextureLoader()!;
    expect((active as unknown as { transcoderPath: string }).transcoderPath).toBe("/__basis/");
    let freed = 0;
    const dispose = active.dispose.bind(active);
    active.dispose = () => {
      freed++;
      dispose();
    };
    release();
    expect(getModelTextureLoader()).toBeNull();
    release();
    expect(freed).toBe(1);
  } finally {
    setModelTextureLoader(before);
  }
});
