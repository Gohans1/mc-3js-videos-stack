import { acesFilmicToneMapping, neutralToneMapping, uniform, vec4 } from "three/tsl";
import * as THREE from "three/webgpu";

import type { AgxLook } from "./post-meta";
import {
  clampNumber,
  type Color,
  ScreenEffect,
  type ScreenFrame,
  type ScreenPixel,
  screenShader,
} from "./screen-effect";
import { wgslLibrary } from "./wgsl-library";

export const TONE_MAPS = ["agx", "neutral", "aces"] as const;
export type ToneMap = (typeof TONE_MAPS)[number];

export const toneMapName = (name: unknown): ToneMap => {
  if (name === undefined) return "agx";
  if (TONE_MAPS.includes(name as ToneMap)) return name as ToneMap;
  throw new Error(
    `src/edit.json look.toneMapping ${JSON.stringify(name)}: one of ${TONE_MAPS.join(", ")}`,
  );
};

export class ToneMappingEffect extends ScreenEffect {
  readonly #exposure = uniform(1);
  #fixed: number | null = null;

  constructor(readonly map: ToneMap) {
    super(`tone mapping ${map}`);
    this.inputs.uExposure = this.#exposure;
  }

  get exposure(): number {
    return this.#exposure.value;
  }

  set exposure(value: number | null) {
    this.#fixed = value === null ? null : clampNumber(value, 0, 64, 1);
    if (this.#fixed !== null) this.#exposure.value = this.#fixed;
  }

  override prepare({ renderer }: ScreenFrame): void {
    this.#exposure.value =
      this.#fixed ?? clampNumber(renderer.toneMappingExposure, 0, Number.MAX_VALUE, 1);
  }

  color({ color }: ScreenPixel): Color {
    const curve = this.map === "aces" ? acesFilmicToneMapping : neutralToneMapping;
    const mapped = curve(color.rgb.max(0), this.#exposure) as THREE.Node<"vec3">;
    return vec4(mapped, color.a) as Color;
  }
}

export interface AgxCdlParams {
  slope: readonly [number, number, number];
  offset: readonly [number, number, number];
  power: readonly [number, number, number];
  saturation: number;
}

export const AGX_LOOK_PRESETS: Readonly<Record<AgxLook, AgxCdlParams>> = {
  base: { slope: [1, 1, 1], offset: [0, 0, 0], power: [1, 1, 1], saturation: 1 },
  punchy: { slope: [1, 1, 1], offset: [0, 0, 0], power: [1.35, 1.35, 1.35], saturation: 1.4 },
  golden: { slope: [1, 0.9, 0.5], offset: [0, 0, 0], power: [0.8, 0.8, 0.8], saturation: 0.8 },
  needle: {
    slope: [1.04, 1.02, 1],
    offset: [-0.008, -0.008, -0.006],
    power: [1.18, 1.18, 1.2],
    saturation: 1.12,
  },
};

const agxFunctions = wgslLibrary(`
fn agxCdlContrastApprox(x: vec3f) -> vec3f {
  let x2 = x * x;
  let x4 = x2 * x2;
  return 15.5 * x4 * x2
    - 40.14 * x4 * x
    + 31.96 * x4
    - 6.868 * x2 * x
    + 0.4298 * x2
    + 0.1191 * x
    - 0.00232;
}
`);

const agx = screenShader(
  "agxCdl",
  `
  const LINEAR_SRGB_TO_REC2020 = mat3x3f(
    vec3f(0.6274, 0.0691, 0.0164),
    vec3f(0.3293, 0.9195, 0.0880),
    vec3f(0.0433, 0.0113, 0.8956)
  );
  const LINEAR_REC2020_TO_SRGB = mat3x3f(
    vec3f(1.6605, -0.1246, -0.0182),
    vec3f(-0.5876, 1.1329, -0.1006),
    vec3f(-0.0728, -0.0083, 1.1187)
  );
  const AGX_INSET = mat3x3f(
    vec3f(0.856627153315983, 0.137318972929847, 0.11189821299995),
    vec3f(0.0951212405381588, 0.761241990602591, 0.0767994186031903),
    vec3f(0.0482516061458583, 0.101439036467562, 0.811302368396859)
  );
  const AGX_OUTSET = mat3x3f(
    vec3f(1.1271005818144368, -0.1413297634984383, -0.14132976349843826),
    vec3f(-0.11060664309660323, 1.157823702216272, -0.11060664309660294),
    vec3f(-0.016493938717834573, -0.016493938717834257, 1.2519364065950405)
  );
  const AGX_MIN_EV = -12.47393;
  const AGX_MAX_EV = 4.026069;

  var c = max(color.rgb, vec3f(0.0)) * max(uExposure, 0.0);
  c = LINEAR_SRGB_TO_REC2020 * c;
  c = AGX_INSET * c;
  c = max(c, vec3f(1e-10));
  c = (log2(c) - AGX_MIN_EV) / (AGX_MAX_EV - AGX_MIN_EV);
  c = saturate(c);
  c = agxCdlContrastApprox(c);

  let cdl = pow(max(c * uSlope + uOffset, vec3f(0.0)), max(uPower, vec3f(0.001)));
  let luma = dot(cdl, vec3f(0.2126, 0.7152, 0.0722));
  c = max(vec3f(luma) + uSaturation * (cdl - vec3f(luma)), vec3f(0.0));

  c = AGX_OUTSET * c;
  c = pow(max(c, vec3f(0.0)), vec3f(2.2));
  c = LINEAR_REC2020_TO_SRGB * c;
  return vec4f(saturate(c), color.a);
`,
  agxFunctions,
);

export interface AgxCdlToneMappingOptions extends Partial<AgxCdlParams> {
  look?: AgxLook;
  exposure?: number;
}

export class AgxCdlToneMappingEffect extends ToneMappingEffect {
  declare saturation: number;
  readonly slope = new THREE.Vector3(1, 1, 1);
  readonly offset = new THREE.Vector3();
  readonly power = new THREE.Vector3(1, 1, 1);
  #look: AgxLook = "base";

  constructor(options: AgxCdlToneMappingOptions = {}) {
    super("agx");
    this.knobs({ saturation: [1, 1, 0, 4] });
    this.inputs.uSlope = uniform(this.slope);
    this.inputs.uOffset = uniform(this.offset);
    this.inputs.uPower = uniform(this.power);
    this.look = options.look ?? "base";
    this.setCdl(options);
    if (options.exposure !== undefined) this.exposure = options.exposure;
  }

  get look(): AgxLook {
    return this.#look;
  }

  set look(look: AgxLook) {
    const preset = AGX_LOOK_PRESETS[look];
    if (!preset) return;
    this.#look = look;
    this.setCdl(preset);
  }

  setCdl({ slope, offset, power, saturation }: Partial<AgxCdlParams>): void {
    const set = (
      to: THREE.Vector3,
      from: readonly number[] | undefined,
      low: number,
      high: number,
      fallback: number,
    ) => {
      if (from) to.fromArray(from.map((v) => clampNumber(v, low, high, fallback)));
    };
    set(this.slope, slope, 0, 8, 1);
    set(this.offset, offset, -2, 2, 0);
    set(this.power, power, 0.05, 8, 1);
    if (saturation !== undefined) this.saturation = saturation;
  }

  override color(pixel: ScreenPixel): Color {
    return agx(pixel, this.inputs);
  }
}

const saturate = screenShader(
  "saturationTrim",
  `
  let average = dot(color.rgb, vec3f(1.0 / 3.0));
  let away = vec3f(average) - color.rgb;
  let amount = select(-uSaturation, 1.0 - 1.0 / (1.001 - uSaturation), uSaturation > 0.0);
  return vec4f(min(color.rgb + away * amount, vec3f(1.0)), color.a);
`,
);

export class SaturationEffect extends ScreenEffect {
  declare saturation: number;

  constructor(saturation = 0) {
    super("saturation");
    this.knobs({ saturation: [saturation, 0, -1, 1] });
  }

  color(pixel: ScreenPixel): Color {
    return saturate(pixel, this.inputs);
  }
}
