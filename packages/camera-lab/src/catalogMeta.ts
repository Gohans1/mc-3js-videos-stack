import { CATEGORIES, PRESETS } from "./presets";
import type { CategoryId, PresetId, ShotPreset } from "./types";

export type CategoryNavId = "all" | CategoryId;
export type TierId = "all" | "basic" | "advanced";

export interface SubtopicDef {
  id: string;
  label: string;
}

export interface CategoryGroup {
  category: CategoryId;
  order: number;
  label: string;
  tier: "basic" | "advanced";
  presets: readonly ShotPreset[];
}

export const TIER_ITEMS: readonly { id: TierId; label: string }[] = [
  { id: "all", label: "All" },
  { id: "basic", label: "Basic" },
  { id: "advanced", label: "Adv" },
] as const;

export const CATEGORY_TIER: Record<CategoryId, "basic" | "advanced"> = {
  angle: "basic",
  size: "basic",
  framing: "basic",
  motion: "advanced",
  speed: "advanced",
  lens: "advanced",
};

export const CATEGORY_SUBTOPICS: Record<CategoryId, readonly SubtopicDef[]> = {
  angle: [
    { id: "all", label: "All" },
    { id: "height", label: "Height" },
    { id: "special", label: "Special" },
  ],
  size: [
    { id: "all", label: "All" },
    { id: "wide", label: "Wide" },
    { id: "mid", label: "Mid" },
    { id: "close", label: "Close" },
  ],
  framing: [
    { id: "all", label: "All" },
    { id: "hold", label: "Hold" },
    { id: "aim", label: "Aim" },
    { id: "roll", label: "Roll" },
  ],
  motion: [
    { id: "all", label: "All" },
    { id: "linear", label: "Linear" },
    { id: "arc", label: "Arc" },
    { id: "feel", label: "Feel" },
  ],
  speed: [
    { id: "all", label: "All" },
    { id: "pace", label: "Pace" },
    { id: "cuts", label: "Cuts" },
  ],
  lens: [
    { id: "all", label: "All" },
    { id: "fov", label: "FOV" },
    { id: "focus", label: "Focus" },
  ],
};

export const PRESET_SUBTOPIC: Record<PresetId, string> = {
  "top-down": "height",
  "high-angle": "height",
  "eye-level": "height",
  "low-angle": "height",
  "ground-level": "height",
  ots: "special",
  pov: "special",
  dutch: "special",
  ews: "wide",
  ws: "wide",
  fs: "wide",
  ms: "mid",
  "two-shot": "mid",
  mcu: "close",
  cu: "close",
  ecu: "close",
  "locked-off": "hold",
  centered: "hold",
  "rule-of-thirds": "hold",
  tilt: "aim",
  pan: "aim",
  "lock-on": "aim",
  "horizon-lock": "roll",
  "roll-bank": "roll",
  "dolly-in": "linear",
  truck: "linear",
  pedestal: "linear",
  crane: "arc",
  follow: "arc",
  orbit: "arc",
  "fly-through": "arc",
  "one-take": "arc",
  gimbal: "feel",
  handheld: "feel",
  linear: "pace",
  "slow-drift": "pace",
  "ease-in-out": "pace",
  "speed-ramp": "pace",
  "match-speed": "pace",
  "hard-cut": "cuts",
  "whip-pan": "cuts",
  "match-cut": "cuts",
  "wide-fov": "fov",
  "normal-fov": "fov",
  "telephoto-fov": "fov",
  "optical-zoom": "fov",
  "dolly-zoom": "fov",
  "shallow-dof": "focus",
  "deep-focus": "focus",
  "rack-focus": "focus",
};

export interface CatalogFilterQuery {
  tier: TierId;
  category: CategoryNavId;
  subtopic: string;
}

export const filterPresets = (query: CatalogFilterQuery): ShotPreset[] =>
  PRESETS.filter((preset) => {
    if (query.tier !== "all" && CATEGORY_TIER[preset.category] !== query.tier) return false;
    if (query.category !== "all" && preset.category !== query.category) return false;
    if (
      query.category !== "all" &&
      query.subtopic !== "all" &&
      PRESET_SUBTOPIC[preset.id] !== query.subtopic
    ) {
      return false;
    }
    return true;
  });

export const groupPresetsByCategory = (presets: readonly ShotPreset[]): CategoryGroup[] => {
  const byCategory = new Map<CategoryId, ShotPreset[]>();
  for (const preset of presets) {
    const list = byCategory.get(preset.category);
    if (list) list.push(preset);
    else byCategory.set(preset.category, [preset]);
  }
  const groups: CategoryGroup[] = [];
  for (const meta of CATEGORIES) {
    const list = byCategory.get(meta.id);
    if (!list || list.length === 0) continue;
    groups.push({
      category: meta.id,
      order: meta.order + 1,
      label: meta.label,
      tier: CATEGORY_TIER[meta.id],
      presets: list,
    });
  }
  return groups;
};
