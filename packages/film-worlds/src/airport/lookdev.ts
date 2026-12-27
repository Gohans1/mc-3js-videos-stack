import { enablePCSS, type LookdevHandle, setupLookdev as setupStage, type SetupLookdevOptions } from "film-stage/lookdev";

export * from "film-stage/lookdev";

export const AIRPORT_CDL = { slope: [1.17, 1.17, 1.17], offset: [0.04, 0.04, 0.04], power: [1.36, 1.36, 1.36], saturation: 1.1 } as const;

/** Size of a shadow's light at shadow.radius 1; light.ts sets each radius from the true size of its lamp or of the sun. */
export const PCSS_LIGHT = 0.02;

export function setupLookdev(opts: SetupLookdevOptions): LookdevHandle {
  const look = setupStage({ ...opts, toneMapping: "agx", post: { ...opts.post, physicalHalation: opts.post?.physicalHalation ?? false } });
  look.post.agxToneMapping!.setCdl(AIRPORT_CDL as unknown as { slope: [number, number, number]; offset: [number, number, number]; power: [number, number, number]; saturation: number });
  enablePCSS({ renderer: look.renderer, lightSize: PCSS_LIGHT, searchScale: 0.12, blockerSamples: 16, pcfSamples: 24, minPenumbra: 0.0001 });
  return look;
}
