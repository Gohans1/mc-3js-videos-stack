import { buildGrandBuffet, type GrandBuffetOptions, SET_TARGET } from "film-worlds/grand-buffet";
import type * as THREE from "three";

export { SET_TARGET };

const PLACE: GrandBuffetOptions = {
  people: true,
  without: [],
  words: {},
  staging: {},
};

export const buildWorld = (renderer: THREE.WebGLRenderer) => buildGrandBuffet(renderer, PLACE);
