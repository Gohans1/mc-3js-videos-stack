import { addMaterialHook, hasMaterialHook } from "film-stage/material-hooks";
import * as THREE from "three";

export const AIR = {
  uAirSun: { value: new THREE.Vector3(0, 1, 0) },
  uAirSunGlow: { value: new THREE.Color(0, 0, 0) },
  uAirMist: { value: 0 },
  uAirMistTop: { value: 14 },
  uAirGridMin: { value: new THREE.Vector3() },
  uAirGridMax: { value: new THREE.Vector3() },
  uAirShadow: { value: new THREE.Vector4(0, 0, 1.9, 5.5) },
};

const ID = "korea-air";
const LUMA = "vec3(0.2126, 0.7152, 0.0722)";
const PARS = `
uniform vec3 uAirSun, uAirSunGlow, uAirGridMin, uAirGridMax;
uniform float uAirMist, uAirMistTop;
uniform vec4 uAirShadow;`;

const SHADOW = `#include <shadowmap_pars_fragment>
#if defined( USE_SHADOWMAP ) && defined( SHADOWMAP_TYPE_PCF ) && NUM_DIR_LIGHT_SHADOWS > 0
float airShadow( sampler2DShadow map, vec2 size, float intensity, float bias, float radius, vec4 coord ) {
  if ( abs( coord.w - 1.0 ) > 1e-3 ) return getShadow( map, size, intensity, bias, radius, coord );
  if ( coord.x < 0.0 || coord.x > 1.0 || coord.y < 0.0 || coord.y > 1.0 || coord.z > 1.0 ) return 1.0;
  #ifdef USE_REVERSED_DEPTH_BUFFER
    float here = coord.z - bias;
    float nearer = here + 5.0 * uAirShadow.y;
  #else
    float here = coord.z + bias;
    float nearer = here - 5.0 * uAirShadow.y;
  #endif
  // One disk for every pixel: with the map's own filtering 20 taps leave no steps, where a turned disk leaves a comb.
  float high = 0.0;
  for ( int i = 0; i < 8; i ++ ) high += 0.125 - 0.125 * texture( map, vec3( coord.xy + vogelDiskSample( i, 8, 0.0 ) * uAirShadow.w / size, nearer ) );
  vec2 wide = mix( uAirShadow.z, uAirShadow.w, high ) / size;
  float lit = 0.0;
  for ( int i = 0; i < 20; i ++ ) lit += 0.05 * texture( map, vec3( coord.xy + vogelDiskSample( i, 20, 0.0 ) * wide, here ) );
  return mix( 1.0, lit, intensity );
}
#define getShadow airShadow
#endif`;

const FOG = `
#ifdef USE_FOG
{
  vec3 airWay = ( vec4( - vViewPosition, 0.0 ) * viewMatrix ).xyz;
  float airFar = length( airWay );
  vec3 airTo = airWay / max( airFar, 1e-4 );
  float airY = cameraPosition.y / uAirMistTop;
  float airRise = airWay.y / uAirMistTop;
  float airLow = exp( - max( airY, -0.5 ) ) * ( abs( airRise ) < 1e-3 ? 1.0 : ( 1.0 - exp( - clamp( airRise, -airY - 0.5, 60.0 ) ) ) / airRise );
  float airHide = 1.0 - exp( - fogDensity * fogDensity * airFar * airFar - uAirMist * airFar * clamp( airLow, 0.0, 1.6 ) );
  float airMu = max( dot( airTo, uAirSun ), 0.0 );
  gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor + uAirSunGlow * ( 0.25 * airMu * airMu + pow( airMu, 12.0 ) ), airHide );
}
#endif`;

const MAPS = `#include <lights_fragment_maps>
#if defined( RE_IndirectDiffuse ) && defined( USE_ENVMAP ) && defined( ENVMAP_TYPE_PMREM )
{
  float airIn = 0.0;
  #ifdef USE_LIGHTMAP
    airIn = 1.0;
    irradiance = lightMapIrradiance;
  #elif NUM_LIGHT_PROBE_GRIDS > 0
    if ( probeGrid >= 0 ) {
      airIn = 1.0;
      if ( probeGrid == 0 ) {
      vec2 airEdge = min( probeWorldPos.xz - uAirGridMin.xz, uAirGridMax.xz - probeWorldPos.xz );
      airIn = min( smoothstep( 0.0, 8.0, min( airEdge.x, airEdge.y ) ), 1.0 - smoothstep( 0.6, 1.0, ( probeWorldPos.y - uAirGridMin.y ) / ( uAirGridMax.y - uAirGridMin.y ) ) );
      }
    }
  #endif
  float airOpen = min( pow( dot( irradiance, ${LUMA} ) / max( dot( iblIrradiance, ${LUMA} ), 1e-4 ), 0.8 ), 1.1 );
  #if defined( USE_ENVMAP ) && defined( RE_IndirectSpecular )
    radiance *= mix( 1.0, airOpen, airIn );
  #endif
  irradiance *= airIn;
  iblIrradiance *= 1.0 - airIn;
}
#endif`;

export function breatheAir(root: THREE.Object3D) {
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    for (const m of [o.material].flat()) {
      if (!(m instanceof THREE.MeshStandardMaterial) || hasMaterialHook(m, ID)) continue;
      addMaterialHook(m, {
        id: ID,
        key: ID,
        uniforms: AIR,
        onBeforeCompile(shader) {
          shader.fragmentShader = shader.fragmentShader
            .replace("#include <common>", `#include <common>${PARS}`)
            .replace("#include <shadowmap_pars_fragment>", SHADOW)
            .replace("#include <lights_fragment_maps>", MAPS)
            .replace("#include <fog_fragment>", FOG);
        },
      });
      m.needsUpdate = true;
    }
  });
}
