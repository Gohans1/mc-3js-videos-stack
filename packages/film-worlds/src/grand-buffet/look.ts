import type { LightsDoc } from "film-stage/lights";

import lights from "./lights.json";
import { type SetupLookdevOptions, setupLookdev } from "./lookdev";

export const LIGHTS = lights as unknown as LightsDoc;
export const SET_TARGET: [number, number, number] = [0, 1, 3];
export const CAMERA = { near: 0.08, far: 900 };
export const LIGHTING = { target: SET_TARGET, distance: 140, shadowExtent: 17, shadowMapSize: 4096 };
export const POST = { ao: { intensity: 2.4, aoRadius: 0.4 }, contactShadow: false };
export const LOOK = { toneMapping: "agx", agxLook: "punchy", saturation: -0.12 } as const;
export const LIGHT_SECONDS = { street: 0, hall: 13, kitchen: 22 };

export const setupGrandBuffetLookdev = (opts: SetupLookdevOptions) =>
  setupLookdev({
    ...opts,
    lighting: LIGHTING,
    profile: "photoreal",
    post: { ...opts.post, ...POST },
    toneMapping: opts.toneMapping ?? LOOK.toneMapping,
    agxLook: opts.agxLook ?? LOOK.agxLook,
    saturation: opts.saturation ?? LOOK.saturation,
  });
