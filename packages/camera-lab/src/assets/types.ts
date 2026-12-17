import type * as THREE from "three";

import type {
  AssetAnglePreset,
  AssetCategoryId,
  AssetScale,
  AssetTelemetry,
  AssetsStageControllerApi,
  StageDomainContext,
} from "../domains/types";

export type {
  AssetAnglePreset,
  AssetCategoryId,
  AssetScale,
  AssetTelemetry,
  AssetsStageControllerApi,
  StageDomainContext,
};

export type SetSubpath = `sets/${string}`;

export type PropSubpath =
  | "office"
  | "home"
  | "food"
  | "electronics"
  | "street"
  | "documents"
  | "hardware"
  | "cloth"
  | "outdoor-kit"
  | "coastal-kit"
  | "swamp"
  | "lab-glassware"
  | "urban"
  | "construction"
  | "farm"
  | "swarm";

export type AssetSubpath = SetSubpath | PropSubpath;

export interface AssetCategoryMeta {
  readonly id: AssetCategoryId;
  readonly label: string;
  readonly shortLabel: string;
  readonly order: number;
  readonly scale: AssetScale;
}

export interface AssetMeta {
  readonly id: string;
  readonly label: string;
  readonly scale: AssetScale;
  readonly category: AssetCategoryId;
  readonly subpath: AssetSubpath;
  readonly factory: string;
  readonly argsLiteral: string;
  readonly hasAnimation: boolean;
  readonly supportsCutaway?: boolean;
  readonly hideStudioFloor?: boolean;
  readonly includedItemIds?: readonly string[];
  readonly tags?: readonly string[];
}

export interface LoadedAsset {
  readonly meta: AssetMeta;
  readonly root: THREE.Object3D;
  readonly update?: (tSec: number) => void;
  readonly setCutaway?: (on: boolean) => void;
  readonly framingBounds?: THREE.Box3;
  readonly dynamicRoots?: readonly THREE.Object3D[];
  readonly dispose: () => void;
}

export interface AssetManifestEntry extends AssetMeta {
  readonly importSnippet: string;
}

export interface AssetsManifest {
  readonly version: number;
  readonly count: number;
  readonly setsCount: number;
  readonly propsCount: number;
  readonly categories: readonly AssetCategoryMeta[];
  readonly assets: readonly AssetManifestEntry[];
}
