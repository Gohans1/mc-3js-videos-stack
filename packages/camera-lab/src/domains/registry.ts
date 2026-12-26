import type { ActiveDomainId, DomainId, DomainMeta } from "./types";

export const DOMAINS: readonly DomainMeta[] = [
  {
    id: "camera",
    label: "Camera",
    shortLabel: "Camera",
    status: "active",
    description: "50 interactive cinematography presets, optical DoF, and 3D director rig",
  },
  {
    id: "dances",
    label: "Dances",
    shortLabel: "Dances",
    status: "active",
    description: "17 pre-baked 52-bone Mixamo dance clips on an articulated Flexoki mannequin",
  },
  {
    id: "assets",
    label: "Assets",
    shortLabel: "Assets",
    status: "active",
    description: "Sets (whole places) and individual props from film-props",
  },
  {
    id: "worlds",
    label: "Worlds",
    shortLabel: "Worlds",
    status: "active",
    description: "Film worlds that come apart into areas, corners and single objects",
  },
  {
    id: "lighting",
    label: "Lighting",
    shortLabel: "Light",
    status: "planned",
    description: "Key/fill/rim ratios, Kelvin color temperature, and mood rigs",
  },
  {
    id: "characters",
    label: "Characters",
    shortLabel: "Cast",
    status: "planned",
    description: "Procedural and cast humanoid rigs, wardrobe, and facial blendshapes",
  },
] as const;

export const ACTIVE_DOMAINS: readonly DomainMeta[] = DOMAINS.filter(
  (d) => d.status === "active",
);

export const ACTIVE_DOMAIN_IDS: readonly ActiveDomainId[] = ACTIVE_DOMAINS.map(
  (d) => d.id as ActiveDomainId,
);

export const DOMAIN_BY_ID: Readonly<Record<DomainId, DomainMeta>> = Object.fromEntries(
  DOMAINS.map((d) => [d.id, d]),
) as Record<DomainId, DomainMeta>;

export function isActiveDomainId(value: string): value is ActiveDomainId {
  return value === "camera" || value === "dances" || value === "assets" || value === "worlds";
}
