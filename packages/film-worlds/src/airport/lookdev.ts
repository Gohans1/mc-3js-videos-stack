import { type LookdevHandle, setupLookdev as setupStage, type SetupLookdevOptions } from "film-stage/lookdev";

export * from "film-stage/lookdev";

export const AIRPORT_CDL = { slope: [1.2, 1.2, 1.2], power: [1.28, 1.28, 1.28], saturation: 1.1 } as const;

export function setupLookdev(opts: SetupLookdevOptions): LookdevHandle {
  const look = setupStage({ ...opts, toneMapping: "agx" });
  look.post.agxToneMapping!.setCdl(AIRPORT_CDL as unknown as { slope: [number, number, number]; power: [number, number, number]; saturation: number });
  const { physicalHalation } = look.post;
  if (physicalHalation) physicalHalation.intensity *= 0.3;
  return look;
}
