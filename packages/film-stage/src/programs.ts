import * as THREE from "three";
import * as csm from "three/addons/csm/CSMShader.js";

const UNROLLED_AREA_LIGHT_LOOP =
  /#pragma unroll_loop_start\s+(for \( int i = 0; i < NUM_RECT_AREA_LIGHTS; i \+\+ \) \{\s*rectAreaLight = rectAreaLights\[ i \];\s*RE_Direct_RectArea\( [^;]+;\s*\})\s+#pragma unroll_loop_end/;

function loopAreaLights(owner: { lights_fragment_begin: string }): void {
  const chunk = owner.lights_fragment_begin;
  const looped = chunk.replace(UNROLLED_AREA_LIGHT_LOOP, "$1");
  const done = /(?<!unroll_loop_start\s*)for \( int i = 0; i < NUM_RECT_AREA_LIGHTS;/;
  if (!done.test(looped))
    throw new Error(
      "film-stage/programs: three.js changed its area light loop in lights_fragment_begin: update UNROLLED_AREA_LIGHT_LOOP, or delete loopAreaLights if three.js no longer unrolls it",
    );
  owner.lights_fragment_begin = looped;
}

loopAreaLights(THREE.ShaderChunk);
loopAreaLights((csm as unknown as { CSMShader: { lights_fragment_begin: string } }).CSMShader);
