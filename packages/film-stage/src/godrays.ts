import { cubeTexture, texture, uniform, vec3 } from "three/tsl";
import * as THREE from "three/webgpu";

import type { GodraysState } from "./lights-meta";
import {
  type Inputs,
  type ScreenFrame,
  ScreenPass,
  type ScreenShader,
  screenShader,
  type ScreenStep,
  type ScreenView,
  textureSlot,
} from "./screen-effect";

export type GodraysLight = THREE.DirectionalLight | THREE.PointLight;

export interface GodraysOptions {
  resolutionScale?: number;
}

const isPoint = (light: THREE.Light) => (light as THREE.PointLight).isPointLight === true;

export const canCastGodrays = (light: THREE.Light | null | undefined): light is GodraysLight =>
  Boolean(
    light &&
    ((light as THREE.DirectionalLight).isDirectionalLight ||
      (light as THREE.PointLight).isPointLight) &&
    (light as GodraysLight).shadow,
  );

const smooth = screenShader(
  "godraysSmooth",
  `
  let size = vec2i(textureDimensions(source));
  let cell = vec2i(vec2f(uv.x, 1.0 - uv.y) * vec2f(size));
  let centre = textureLoad(source, cell, 0);
  let reach = i32(uReach);
  if (reach == 0) { return centre; }
  var sum = 0.0;
  var total = 0.0;
  for (var x = -reach; x <= reach; x++) {
    for (var y = -reach; y <= reach; y++) {
      let there = textureLoad(source, clamp(cell + vec2i(x, y), vec2i(0), size - 1), 0).r;
      let apart = (there - centre.r) / uVariance;
      let weight = exp(-0.5 * apart * apart - f32(x * x + y * y) / uSpread);
      sum += there * weight;
      total += weight;
    }
  }
  return vec4f(sum / total, centre.g, 0.0, 1.0);
`,
);

const blend = screenShader(
  "godraysBlend",
  `
  let depth = viewDistance(depthAt(uDepth, uv), uNear, uFar, 0.0);
  let size = vec2f(textureDimensions(uRays));
  let at = vec2f(uv.x, 1.0 - uv.y) * size - 0.5;
  let base = floor(at);
  var sum = 0.0;
  var total = 0.0;
  for (var y = 0; y <= 1; y++) {
    for (var x = 0; x <= 1; x++) {
      let cell = base + vec2f(f32(x), f32(y));
      let there = textureLoad(uRays, vec2i(clamp(cell, vec2f(0.0), size - 1.0)), 0);
      let away = cell - at;
      let apart = (viewDistance(there.g, uNear, uFar, 0.0) - depth) / max(depth, 0.001);
      let weight = exp(-2.0 * dot(away, away) - 1250.0 * apart * apart);
      sum += there.r * weight;
      total += weight;
    }
  }
  let amount = select(0.0, sum / total, total > 0.0);
  return vec4f(mix(color.rgb, uTint, amount), color.a);
`,
);

const reachOf = (edgeRadius: number) => {
  const step = [0.75, 1.5, 2.5, 4].findIndex((most) => edgeRadius <= most);
  return step < 0 ? 5 : step + 1;
};

const march = (point: boolean) =>
  screenShader(
    point ? "godraysMarchPoint" : "godraysMarchSun",
    `
  let depth = depthAt(uDepth, uv);
  let seen = uCameraWorld * vec4f(viewPosition(uv, depth, uInverseProjection), 1.0);
  let sight = seen.xyz - uCameraPosition;
  let boxStart = (uToBox * vec4f(uCameraPosition, 1.0)).xyz;
  let boxSight = (uToBox * vec4f(sight, 0.0)).xyz;
  let safe = select(boxSight, vec3f(1e-9), abs(boxSight) < vec3f(1e-9));
  let low = (vec3f(-1.0, -1.0, ${point ? "-1.0" : "0.0"}) - boxStart) / safe;
  let high = (vec3f(1.0) - boxStart) / safe;
  let near = min(low, high);
  let far = max(low, high);
  let enter = max(0.0, max(near.x, max(near.y, near.z)));
  let leave = min(1.0, min(far.x, min(far.y, far.z)));
  if (enter >= leave) { return vec4f(0.0, depth, 0.0, 1.0); }
  let begin = uCameraPosition + sight * enter;
  let ray = sight * (leave - enter);
  let steps = round(uSteps + (uSteps / 8.0 + 2.0) * fract(52.9829189 * fract(dot(pixel, vec2f(0.06711056, 0.00583715)))));
  var light = 0.0;
  for (var i = 0.0; i < steps; i += 1.0) {
    let at = begin + ray * (i / steps);
${
  point
    ? `    let away = at - uLightPosition;
    let reach = max(abs(away.x), max(abs(away.y), abs(away.z)));
    let expected = uLightFar * (reach - uLightNear) / (reach * (uLightFar - uLightNear));
    let shadow = textureSampleLevel(uShadow, uShadowSampler, vec3f(-away.x, away.yz), 0);
    let distance = length(away);`
    : `    let place = (uToBox * vec4f(at, 1.0)).xyz;
    let size = vec2f(textureDimensions(uShadow));
    let cell = vec2i(clamp(floor(vec2f(place.x, -place.y) * 0.5 * size + 0.5 * size), vec2f(0.0), size - 1.0));
    let expected = place.z;
    let shadow = textureLoad(uShadow, cell, 0);
    let distance = mix(uLightNear, uLightFar, place.z);`
}
    if (expected <= shadow) { light += pow(max(0.0, 1.0 - distance / uLightFar), uAttenuation); }
  }
  let amount = min(1.0 - exp(-light / steps * length(ray) * uDensity), uMost);
  return vec4f(amount, depth, 0.0, 1.0);
`,
  );

const marchFromPoint = march(true);
const marchFromSun = march(false);

const clamp = THREE.MathUtils.clamp;

export class Godrays implements ScreenStep {
  readonly name = "god rays";
  enabled = false;
  readonly #lightPosition = uniform(new THREE.Vector3());
  readonly #lightNear = uniform(0.1);
  readonly #lightFar = uniform(100);
  readonly #toBox = uniform(new THREE.Matrix4());
  readonly #density = uniform(0);
  readonly #most = uniform(0);
  readonly #attenuation = uniform(0);
  readonly #steps = uniform(60);
  readonly #reach = uniform(0);
  readonly #spread = uniform(200);
  readonly #variance = uniform(0.1);
  readonly #tint = uniform(new THREE.Vector3(1, 1, 1));
  readonly #rays = textureSlot();
  readonly #smooth: ScreenPass;
  readonly #blend: ScreenPass;
  readonly #resolutionScale: number;
  #march: { pass: ScreenPass; shadow: THREE.DepthTexture } | null = null;

  constructor(
    readonly view: ScreenView,
    readonly light: GodraysLight,
    { resolutionScale = 0.5 }: GodraysOptions = {},
  ) {
    this.#resolutionScale = resolutionScale;
    this.#smooth = this.#pass("smooth", smooth, {
      uReach: this.#reach,
      uSpread: this.#spread,
      uVariance: this.#variance,
    });
    this.#blend = this.#pass("blend", blend, {
      uRays: this.#rays,
      uDepth: view.depth,
      uNear: view.near,
      uFar: view.far,
      uTint: this.#tint,
    });
  }

  get active(): boolean {
    const { light } = this;
    return (
      this.enabled &&
      this.view.orthographic.value === 0 &&
      light.visible &&
      light.castShadow &&
      light.intensity > 0 &&
      light.shadow.intensity > 0
    );
  }

  update(state: GodraysState, fallbackColor: THREE.ColorRepresentation = "#ffffff"): void {
    const weight = Math.max(0, state.weight);
    this.enabled = state.enabled && weight > 0 && state.density > 0;
    this.#density.value = Math.max(0, state.density * weight);
    this.#most.value = clamp(state.maxDensity * weight, 0, 0.999);
    this.#attenuation.value = Math.max(0, state.edgeStrength);
    this.#steps.value = clamp(Math.round(state.raymarchSteps), 4, 240);
    this.#reach.value = state.blur ? reachOf(state.edgeRadius) : 0;
    this.#spread.value = this.#reach.value === 1 ? 2 : 200;
    this.#variance.value = clamp(state.edgeRadius * 0.05, 0.02, 0.5);
    const tint = new THREE.Color(state.color ?? fallbackColor);
    this.#tint.value.set(tint.r, tint.g, tint.b);
  }

  draw(frame: ScreenFrame, source: THREE.Texture, target: THREE.RenderTarget): void {
    const { renderer } = frame;
    const width = Math.round(frame.width * this.#resolutionScale);
    const height = Math.round(frame.height * this.#resolutionScale);
    const small = {
      type: THREE.FloatType,
      format: THREE.RGFormat,
      filter: THREE.NearestFilter,
    } as const;
    const { shadow } = this.light;
    const { near, far } = shadow.camera as THREE.PerspectiveCamera;
    this.#lightNear.value = near;
    this.#lightFar.value = far;
    this.#lightPosition.value.setFromMatrixPosition(this.light.matrixWorld);
    if (isPoint(this.light)) {
      const { x, y, z } = this.#lightPosition.value;
      this.#toBox.value.makeScale(1 / far, 1 / far, 1 / far);
      this.#toBox.value.multiply(new THREE.Matrix4().makeTranslation(-x, -y, -z));
    } else {
      const { projectionMatrix, matrixWorldInverse } = shadow.camera;
      this.#toBox.value.multiplyMatrices(projectionMatrix, matrixWorldInverse);
    }
    const depth = shadow.map?.depthTexture;
    if (!depth)
      throw new Error(
        `God rays march through the shadow map of "${this.light.name || this.light.type}", which was never drawn: add the light to the scene and keep renderer.shadowMap.enabled on`,
      );
    const rays = frame.take(width, height, small);
    const smoothed = frame.take(width, height, small);
    this.#marchThrough(depth).draw(renderer, source, rays);
    this.#smooth.draw(renderer, rays.texture, smoothed);
    this.#rays.value = smoothed.texture;
    this.#blend.draw(renderer, source, target);
  }

  #pass(name: string, shader: ScreenShader, inputs: Inputs): ScreenPass {
    return new ScreenPass(`god rays: ${name}`, this.view, (pixel) => shader(pixel, inputs));
  }

  #marchThrough(shadow: THREE.DepthTexture): ScreenPass {
    if (this.#march?.shadow === shadow) return this.#march.pass;
    this.#march?.pass.dispose();
    const { view } = this;
    const point = isPoint(this.light);
    const pass = this.#pass("march", point ? marchFromPoint : marchFromSun, {
      uShadow: point
        ? cubeTexture(shadow as unknown as THREE.CubeTexture, vec3(0, 0, 1))
        : texture(shadow),
      uDepth: view.depth,
      uCameraWorld: view.cameraWorld,
      uCameraPosition: view.cameraPosition,
      uInverseProjection: view.inverseProjection,
      uLightPosition: this.#lightPosition,
      uLightNear: this.#lightNear,
      uLightFar: this.#lightFar,
      uToBox: this.#toBox,
      uDensity: this.#density,
      uMost: this.#most,
      uAttenuation: this.#attenuation,
      uSteps: this.#steps,
    });
    this.#march = { pass, shadow };
    return pass;
  }

  dispose(): void {
    this.#march?.pass.dispose();
    this.#march = null;
    this.#smooth.dispose();
    this.#blend.dispose();
  }
}
