import type * as THREE from "three";

import { TRANSITIONS, type TransitionDef } from "./transitions-meta";

export interface TransitionRenderer {
  prepare(
    progress: number,
    capture: (incoming: boolean) => HTMLCanvasElement,
    props?: import("./openfilm-page").PageProps,
  ): Promise<void>;
  draw(): void;
  dispose(): void;
}
export interface TransitionExtension {
  definition: TransitionDef;
  create?(renderer: THREE.WebGLRenderer): TransitionRenderer;
}

export const CINEMA_TRANSITION_IDS = [
  "filmDissolve",
  "bokehDissolve",
  "whipPan",
  "whipTilt",
  "splitDiopter",
  "bloomDissolve",
  "lensFlareCut",
  "lightStreaks",
  "cameraShakeCut",
  "parallaxPush",
  "eyeBlink",
  "shutterWipe",
  "smokeDissolve",
  "heatHazeCut",
  "reededGlass",
  "vhsTracking",
  "slitScan",
  "pixelScan",
  "zoomBlur",
] as const;

export type CinemaTransitionId = (typeof CINEMA_TRANSITION_IDS)[number];

const extensions = new Map<string, TransitionExtension>();
export const registerTransitionExtension = (value: TransitionExtension) =>
  extensions.set(value.definition.id, value);
export const unregisterTransitionExtension = (id: string) => extensions.delete(id);
export const hasTransitionExtension = (id: string) => extensions.has(id);
export const transitionExtension = (id: string) => extensions.get(id);
export const extendedTransitions = () => [...extensions.values()].map((value) => value.definition);
export const cinemaTransitions = (): TransitionDef[] =>
  TRANSITIONS.filter((t) => (CINEMA_TRANSITION_IDS as readonly string[]).includes(t.id));
export const registerCinemaTransitions = (): void => {
  for (const definition of cinemaTransitions()) {
    if (!extensions.has(definition.id)) {
      extensions.set(definition.id, { definition });
    }
  }
};
