import type { Grade } from "./grade";
import { type CurveKey, type CurvePoint, HUES, NEUTRAL_CURVE } from "./grade-secondary";
import { WHEEL_KEYS, type WheelKey } from "./grade-wheels";

export type LookSpec = {
  title: string;
  tip: string;
  grade: Grade;
};

export const SPECTRAL_FILM_LOOK_IDS = [
  "kodak2383",
  "kodakVision3_500t",
  "kodakVision3_250d",
  "fuji3513",
  "kodakEktachrome",
  "kodakDoubleX",
] as const;

export type SpectralFilmLookId = (typeof SPECTRAL_FILM_LOOK_IDS)[number];

export const SPECTRAL_FILM_LUT_PATHS: Readonly<Record<SpectralFilmLookId, string>> = {
  kodak2383: "vault/luts/spectral-film/kodak_2383_print.cube",
  kodakVision3_500t: "vault/luts/spectral-film/kodak_vision3_500t.cube",
  kodakVision3_250d: "vault/luts/spectral-film/kodak_vision3_250d.cube",
  fuji3513: "vault/luts/spectral-film/fuji_3513_print.cube",
  kodakEktachrome: "vault/luts/spectral-film/kodak_ektachrome_100d.cube",
  kodakDoubleX: "vault/luts/spectral-film/kodak_doublex_5222_bw.cube",
};

export const LOOK_IDS = [
  "docu-clean",
  "teal-amber",
  "noir-slate",
  "warm-film",
  "horror-cold",
  "neon-pop",
  "bleach-grit",
  ...SPECTRAL_FILM_LOOK_IDS,
] as const;

export type LookId = (typeof LOOK_IDS)[number];

export const LOOKS: Record<string, LookSpec> = {
  "docu-clean": {
    title: "Docu Clean",
    tip: "Crisp neutral clarity for explainers and factual storytelling",
    grade: {
      basic: { contrast: 8, clarity: 12, sharpen: 10, dither: 25, particles: 6 },
    },
  },
  "teal-amber": {
    title: "Teal & Amber",
    tip: "Cool shadow separation against warm key highlights for cinematic 3D drama",
    grade: {
      basic: { temp: -6, saturation: 8, dither: 25, particles: 8 },
      curves: {
        luma: [
          [0, 0],
          [0.25, 0.21],
          [0.75, 0.81],
          [1, 1],
        ],
      },
      wheels: {
        mode: "log",
        shadows: { rgb: [-0.24, 0.04, 0.34] },
        highlights: { rgb: [0.18, 0.05, -0.14] },
      },
    },
  },
  "noir-slate": {
    title: "Noir Slate",
    tip: "Hard monochrome-leaning slate with deep blacks and stylized corner falloff",
    grade: {
      basic: {
        temp: -8,
        contrast: 12,
        saturation: -55,
        blacks: -6,
        vignette: 22,
        dither: 30,
        particles: 12,
      },
      wheels: {
        mode: "log",
        shadows: { rgb: [-0.08, -0.02, 0.1] },
      },
    },
  },
  "warm-film": {
    title: "Warm Film",
    tip: "Golden 35mm warmth with subtle halation and soft organic edge roll-off",
    grade: {
      basic: { temp: 14, shadow: 6, halation: 18, soften: 10, dither: 25, particles: 14 },
      curves: {
        luma: [
          [0, 0],
          [0.25, 0.23],
          [0.75, 0.78],
          [1, 1],
        ],
      },
      wheels: {
        mode: "log",
        midtones: { rgb: [0.06, 0.02, -0.04] },
        highlights: { rgb: [0.1, 0.04, -0.08] },
      },
    },
  },
  "horror-cold": {
    title: "Horror Cold",
    tip: "Desaturated steel shadows and crushed low-end tension",
    grade: {
      basic: { temp: -18, tint: -6, saturation: -28, shadow: -8, dither: 30, particles: 16 },
      curves: {
        luma: [
          [0, 0],
          [0.28, 0.2],
          [0.75, 0.79],
          [1, 1],
        ],
      },
      wheels: {
        mode: "log",
        shadows: { rgb: [-0.12, 0.04, 0.14] },
      },
    },
  },
  "neon-pop": {
    title: "Neon Pop",
    tip: "Punchy saturated contrast tuned for neon signs, glowing screens, and night scenes",
    grade: {
      basic: { saturation: 22, brilliance: 8, halation: 14, dither: 20 },
      curves: {
        luma: [
          [0, 0],
          [0.22, 0.18],
          [0.75, 0.83],
          [1, 1],
        ],
      },
      wheels: {
        mode: "log",
        shadows: { rgb: [-0.08, -0.04, 0.16] },
        highlights: { rgb: [0.08, -0.02, 0.06] },
      },
    },
  },
  "bleach-grit": {
    title: "Bleach Grit",
    tip: "High-contrast silver-retention grit with crisp micro-texture for action beats",
    grade: {
      basic: {
        contrast: 14,
        saturation: -42,
        highlight: 10,
        blacks: -8,
        clarity: 28,
        sharpen: 16,
        dither: 25,
        particles: 18,
      },
    },
  },
  kodak2383: {
    title: "Kodak 2383 Print",
    tip: "Classic 35mm theatrical print stock with rich teal shadows, warm skin roll-off, and dense toe",
    grade: {
      basic: { contrast: 10, saturation: 6, blacks: -4, halation: 14, dither: 25, particles: 10 },
      curves: {
        luma: [
          [0, 0.015],
          [0.24, 0.2],
          [0.76, 0.81],
          [1, 0.985],
        ],
      },
      wheels: {
        mode: "log",
        shadows: { rgb: [-0.14, 0.02, 0.16] },
        midtones: { rgb: [0.04, 0.01, -0.02] },
        highlights: { rgb: [0.1, 0.04, -0.08] },
      },
    },
  },
  kodakVision3_500t: {
    title: "Kodak Vision3 500T",
    tip: "Tungsten-balanced high-speed cinema negative with cool shadows, smooth halation, and fine grain",
    grade: {
      basic: { temp: -10, contrast: 6, shadow: 4, halation: 20, dither: 25, particles: 14 },
      curves: {
        luma: [
          [0, 0.02],
          [0.25, 0.23],
          [0.75, 0.78],
          [1, 0.97],
        ],
      },
      wheels: {
        mode: "log",
        shadows: { rgb: [-0.12, 0.03, 0.14] },
        highlights: { rgb: [0.08, 0.02, -0.05] },
      },
    },
  },
  kodakVision3_250d: {
    title: "Kodak Vision3 250D",
    tip: "Daylight-balanced 35mm cinema negative with natural foliage greens and warm golden highlights",
    grade: {
      basic: { temp: 6, contrast: 5, saturation: 4, halation: 12, dither: 25, particles: 10 },
      curves: {
        luma: [
          [0, 0.01],
          [0.25, 0.24],
          [0.75, 0.79],
          [1, 0.98],
        ],
      },
      wheels: {
        mode: "log",
        midtones: { rgb: [0.03, 0.02, -0.03] },
        highlights: { rgb: [0.09, 0.05, -0.06] },
      },
    },
  },
  fuji3513: {
    title: "Fuji 3513 Print",
    tip: "Fujifilm Eterna-CP 3513DI print stock with emerald-cyan shadows and delicate pastel highlights",
    grade: {
      basic: { temp: -4, tint: -6, contrast: 8, saturation: 4, halation: 10, dither: 25, particles: 9 },
      curves: {
        luma: [
          [0, 0.015],
          [0.25, 0.21],
          [0.75, 0.8],
          [1, 0.98],
        ],
      },
      wheels: {
        mode: "log",
        shadows: { rgb: [-0.14, 0.08, 0.1] },
        highlights: { rgb: [0.06, 0.03, -0.04] },
      },
    },
  },
  kodakEktachrome: {
    title: "Kodak Ektachrome 100D",
    tip: "Color reversal slide stock with crisp contrast, vivid blues/reds, and clean specular punch",
    grade: {
      basic: { contrast: 14, saturation: 18, blacks: -6, brilliance: 4, dither: 25, particles: 8 },
      curves: {
        luma: [
          [0, 0],
          [0.24, 0.18],
          [0.76, 0.84],
          [1, 1],
        ],
      },
      wheels: {
        mode: "log",
        shadows: { rgb: [-0.08, -0.02, 0.14] },
        highlights: { rgb: [0.05, 0.02, 0.04] },
      },
    },
  },
  kodakDoubleX: {
    title: "Kodak Double-X 5222",
    tip: "Classic 35mm black-and-white cinema negative with luminous silver midtones and rich charcoal blacks",
    grade: {
      basic: { contrast: 16, saturation: -100, blacks: -8, highlight: 6, clarity: 14, dither: 30, particles: 16 },
      curves: {
        luma: [
          [0, 0.01],
          [0.26, 0.2],
          [0.74, 0.82],
          [1, 0.99],
        ],
      },
    },
  },
};

export function spectralFilmLookWithLut(
  id: SpectralFilmLookId,
  lutUrl = `/${SPECTRAL_FILM_LUT_PATHS[id]}`,
  amount = 85,
): Grade {
  const spec = LOOKS[id];
  return {
    look: id,
    lut: {
      url: lutUrl,
      name: spec?.title ?? id,
      amount,
      enabled: true,
    },
  };
}

export function resolveGrade(grade?: Grade): Grade {
  if (!grade) return {};
  const preset = grade.look ? LOOKS[grade.look]?.grade : undefined;
  if (!preset) return grade;
  return {
    ...preset,
    ...grade,
    ...(preset.basic || grade.basic ? { basic: { ...preset.basic, ...grade.basic } } : {}),
    ...(preset.hsl || grade.hsl ? { hsl: { ...preset.hsl, ...grade.hsl } } : {}),
    ...(preset.curves || grade.curves ? { curves: { ...preset.curves, ...grade.curves } } : {}),
    ...(preset.wheels || grade.wheels ? { wheels: { ...preset.wheels, ...grade.wheels } } : {}),
  };
}

const lookPreset = (grade: Grade) => (grade.look ? LOOKS[grade.look]?.grade : undefined);
const flatCurve = (): CurvePoint[] => NEUTRAL_CURVE.map(([x, y]) => [x, y]);
const CURVE_KEYS: readonly CurveKey[] = ["luma", "red", "green", "blue"];

export function resetLookHsl(grade: Grade) {
  const preset = lookPreset(grade)?.hsl;
  const masked = preset ? HUES.filter(({ id }) => preset[id]) : [];
  if (!masked.length) {
    delete grade.hsl;
    return;
  }
  const next: NonNullable<Grade["hsl"]> = {};
  for (const { id } of masked) next[id] = { hue: 0, saturation: 0, brightness: 0 };
  grade.hsl = next;
}

export function resetLookCurveChannel(grade: Grade, id: CurveKey) {
  const preset = lookPreset(grade)?.curves;
  if (preset?.[id]) grade.curves = { ...grade.curves, [id]: flatCurve() };
  else if (grade.curves) delete grade.curves[id];
}

export function resetLookCurves(grade: Grade) {
  const preset = lookPreset(grade)?.curves;
  const masked = preset ? CURVE_KEYS.filter((k) => preset[k]) : [];
  if (!masked.length) {
    delete grade.curves;
    return;
  }
  const next: NonNullable<Grade["curves"]> = {};
  for (const k of masked) next[k] = flatCurve();
  grade.curves = next;
}

export function resetLookWheel(grade: Grade, id: WheelKey) {
  const preset = lookPreset(grade)?.wheels;
  if (preset?.[id]) grade.wheels = { ...grade.wheels, [id]: { rgb: [0, 0, 0], saturation: 100 } };
  else if (grade.wheels) delete grade.wheels[id];
}

export function resetLookWheels(grade: Grade) {
  const preset = lookPreset(grade)?.wheels;
  const masked = preset ? WHEEL_KEYS.filter((k) => preset[k]) : [];
  if (!masked.length && !preset?.mode) {
    delete grade.wheels;
    return;
  }
  const next: NonNullable<Grade["wheels"]> = { mode: "primary", amount: 100 };
  for (const k of masked) next[k] = { rgb: [0, 0, 0], saturation: 100 };
  grade.wheels = next;
}
