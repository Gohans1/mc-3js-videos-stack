import { type LookdevHandle, setupLookdev as setupStage, type SetupLookdevOptions } from "film-stage/lookdev";

export * from "film-stage/lookdev";

/** AgX alone leaves sunlit white paint at mid grey. This lifts it to paper white with a camera's contrast; every area's exposure is set under it. */
export const AIRPORT_CDL = { slope: [1.2, 1.2, 1.2], power: [1.28, 1.28, 1.28], saturation: 1.1 } as const;

export function setupLookdev(opts: SetupLookdevOptions): LookdevHandle {
  const look = setupStage({ ...opts, toneMapping: "agx" });
  look.post.agxToneMapping!.setCdl(AIRPORT_CDL as unknown as { slope: [number, number, number]; power: [number, number, number]; saturation: number });
  return look;
}
