import * as THREE from "three/webgpu";

import { LitEffect } from "./post-glow";
import {
  type Color,
  emptyTexture,
  type ScreenFrame,
  type ScreenPass,
  type ScreenPixel,
  screenShader,
  textureSlot,
} from "./screen-effect";
import { SMAA_AREA, SMAA_SEARCH } from "./smaa-tables";
import { wgslLibrary } from "./wgsl-library";

const smaa = wgslLibrary(`
fn smaaWalk(edges: texture_2d<f32>, edgesSampler: sampler, search: texture_2d<f32>, searchSampler: sampler, start: vec2f, end: f32, px: f32, way: f32, vertical: bool) -> f32 {
  let axis = select(vec2f(1.0, 0.0), vec2f(0.0, 1.0), vertical);
  var at = start;
  var edge = vec2f(0.0, 1.0);
  for (var i = 0; i < 8; i++) {
    let found = textureSampleLevel(edges, edgesSampler, at, 0.0).rg;
    edge = select(found, found.gr, vertical);
    at += axis * way * 2.0 * px;
    if ((dot(at, axis) - end) * way >= 0.0 || edge.y <= 0.8281 || edge.x != 0.0) { break; }
  }
  let cell = vec2f(select(0.5, 0.0, way < 0.0) + edge.x * 0.5, edge.y);
  let extra = 255.0 * textureSampleLevel(search, searchSampler, cell, 0.0).r;
  return dot(at, axis) - way * px * (3.25 - extra);
}

fn smaaArea(area: texture_2d<f32>, areaSampler: sampler, away: vec2f, crossing: vec2f) -> vec2f {
  let cell = 16.0 * round(4.0 * crossing) + sqrt(away);
  return textureSampleLevel(area, areaSampler, (cell + 0.5) / vec2f(160.0, 560.0), 0.0).rg;
}

fn smaaContrast(a: vec3f, b: vec3f) -> f32 {
  let apart = abs(a - b);
  return max(apart.r, max(apart.g, apart.b));
}
`);

const findEdges = screenShader(
  "smaaEdges",
  `
  let left = smaaContrast(color.rgb, tap(source, sourceSampler, uv - vec2f(texel.x, 0.0)).rgb);
  let top = smaaContrast(color.rgb, tap(source, sourceSampler, uv + vec2f(0.0, texel.y)).rgb);
  let near = vec2f(left, top);
  let edges = step(vec2f(0.1), near);
  if (edges.x + edges.y == 0.0) { return vec4f(0.0); }
  let right = smaaContrast(color.rgb, tap(source, sourceSampler, uv + vec2f(texel.x, 0.0)).rgb);
  let bottom = smaaContrast(color.rgb, tap(source, sourceSampler, uv - vec2f(0.0, texel.y)).rgb);
  let left2 = smaaContrast(color.rgb, tap(source, sourceSampler, uv - vec2f(2.0 * texel.x, 0.0)).rgb);
  let top2 = smaaContrast(color.rgb, tap(source, sourceSampler, uv + vec2f(0.0, 2.0 * texel.y)).rgb);
  let most = max(max(max(left, top), max(right, bottom)), max(left2, top2));
  return vec4f(edges * step(vec2f(0.5 * most), near), 0.0, 0.0);
`,
  smaa,
);

const weigh = screenShader(
  "smaaWeights",
  `
  let at = vec2f(uv.x, 1.0 - uv.y);
  let edge = textureSampleLevel(source, sourceSampler, at, 0.0).rg;
  let across = at.xyxy + texel.xyxy * vec4f(-0.25, -0.125, 1.25, -0.125);
  let down = at.xyxy + texel.xyxy * vec4f(-0.125, -0.25, -0.125, 1.25);
  let ends = vec4f(across.xz, down.yw) + texel.xxyy * vec4f(-16.0, 16.0, -16.0, 16.0);
  var weights = vec4f(0.0);
  if (edge.g > 0.0) {
    let a = smaaWalk(source, sourceSampler, uSearch, uSearchSampler, across.xy, ends.x, texel.x, -1.0, false);
    let b = smaaWalk(source, sourceSampler, uSearch, uSearchSampler, across.zw, ends.y, texel.x, 1.0, false);
    let first = textureSampleLevel(source, sourceSampler, vec2f(a, down.y), 0.0).r;
    let last = textureSampleLevel(source, sourceSampler, vec2f(b + texel.x, down.y), 0.0).r;
    let far = smaaArea(uArea, uAreaSampler, abs(vec2f(a, b) - at.x) / texel.x, vec2f(first, last));
    weights = vec4f(far, weights.ba);
  }
  if (edge.r > 0.0) {
    let a = smaaWalk(source, sourceSampler, uSearch, uSearchSampler, down.xy, ends.z, texel.y, -1.0, true);
    let b = smaaWalk(source, sourceSampler, uSearch, uSearchSampler, down.zw, ends.w, texel.y, 1.0, true);
    let first = textureSampleLevel(source, sourceSampler, vec2f(across.x, a), 0.0).g;
    let last = textureSampleLevel(source, sourceSampler, vec2f(across.x, b + texel.y), 0.0).g;
    let far = smaaArea(uArea, uAreaSampler, abs(vec2f(a, b) - at.y) / texel.y, vec2f(first, last));
    weights = vec4f(weights.rg, far);
  }
  return weights;
`,
  smaa,
);

const blendEdges = screenShader(
  "smaaBlend",
  `
  let own = tap(uWeights, uWeightsSampler, uv);
  let left = own.b;
  let top = own.r;
  let right = tap(uWeights, uWeightsSampler, uv + vec2f(texel.x, 0.0)).a;
  let bottom = tap(uWeights, uWeightsSampler, uv - vec2f(0.0, texel.y)).g;
  if (left + top + right + bottom < 1e-5) { return color; }
  var toward = vec2f(select(-left, right, right > left), select(top, -bottom, bottom > top));
  if (abs(toward.x) > abs(toward.y)) { toward.y = 0.0; } else { toward.x = 0.0; }
  let other = tap(source, sourceSampler, uv + sign(toward) * texel);
  return mix(color, other, abs(toward.x) + abs(toward.y));
`,
);

async function table(name: string, source: string, filter: THREE.MagnificationTextureFilter) {
  const image = new Image();
  image.src = source;
  await image.decode();
  const made: THREE.Texture = new THREE.Texture(image);
  made.name = name;
  made.minFilter = made.magFilter = filter;
  made.generateMipmaps = false;
  made.flipY = false;
  made.needsUpdate = true;
  return made;
}

const EDGES = { type: THREE.UnsignedByteType };

export class SmaaEffect extends LitEffect {
  readonly #area = textureSlot();
  readonly #search = textureSlot();
  readonly #weights = textureSlot();
  #edges!: ScreenPass;
  #weigh!: ScreenPass;

  constructor() {
    super("SMAA", true);
  }

  async ready(): Promise<void> {
    const [area, search] = await Promise.all([
      table("SMAA area", SMAA_AREA, THREE.LinearFilter),
      table("SMAA search", SMAA_SEARCH, THREE.NearestFilter),
    ]);
    this.#area.value = area;
    this.#search.value = search;
  }

  protected build(): void {
    this.#edges = this.pass("edges", findEdges);
    this.#weigh = this.pass("weights", weigh, { uArea: this.#area, uSearch: this.#search });
  }

  protected light(frame: ScreenFrame, source: THREE.Texture): void {
    const { painter, width, height } = frame;
    const edges = frame.take(width, height, EDGES);
    const weights = frame.take(width, height);
    this.#edges.draw(painter, source, edges);
    this.#weigh.draw(painter, edges.texture, weights);
    this.#weights.value = weights.texture;
    frame.give(edges);
  }

  color(pixel: ScreenPixel): Color {
    return blendEdges(pixel, { uWeights: this.#weights });
  }

  override dispose(): void {
    super.dispose();
    for (const slot of [this.#area, this.#search]) {
      if (slot.value !== emptyTexture()) slot.value.dispose();
      slot.value = emptyTexture();
    }
    this.#weights.value = emptyTexture();
  }
}
