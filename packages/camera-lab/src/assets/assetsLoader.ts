import * as THREE from "three";

import { ASSET_BY_ID, DEFAULT_ASSET_ID } from "./catalog";
import type { AssetMeta, LoadedAsset } from "./types";

const loadExecutiveOffice = () => import("film-props/sets/executive-office");
const loadPoliceStation = () => import("film-props/sets/police-station");
const loadTenementCorridor = () => import("film-props/sets/tenement-corridor");
const loadApartmentRoom = () => import("film-props/sets/apartment-room");
const loadConstructionSite = () => import("film-props/sets/construction-site");
const loadPark = () => import("film-props/sets/park");
const loadFarmSet = () => import("film-props/sets/farm");
const loadSavannaEnclosure = () => import("film-props/sets/savanna-enclosure");
const loadSavannaPlains = () => import("film-props/sets/savanna-plains");
const loadLivingRoomHome = () => import("film-props/sets/living-room-home");
const loadForestClearing = () => import("film-props/sets/forest-clearing");
const loadTropicalBeach = () => import("film-props/sets/tropical-beach");
const loadMangroveRiver = () => import("film-props/sets/mangrove-river");
const loadScienceLab = () => import("film-props/sets/science-lab");

const loadConstruction = () => import("film-props/construction");
const loadOffice = () => import("film-props/office");
const loadHome = () => import("film-props/home");
const loadFood = () => import("film-props/food");
const loadElectronics = () => import("film-props/electronics");
const loadStreet = () => import("film-props/street");
const loadDocuments = () => import("film-props/documents");
const loadHardware = () => import("film-props/hardware");
const loadCloth = () => import("film-props/cloth");
const loadOutdoorKit = () => import("film-props/outdoor-kit");
const loadCoastalKit = () => import("film-props/coastal-kit");
const loadSwamp = () => import("film-props/swamp");
const loadLabGlassware = () => import("film-props/lab-glassware");
const loadUrban = () => import("film-props/urban");
const loadSwarm = () => import("film-props/swarm");
const loadFarm = () => import("film-props/farm");

const MODULE_LOADERS: Record<string, () => Promise<unknown>> = {
  "sets/executive-office": loadExecutiveOffice,
  "sets/police-station": loadPoliceStation,
  "sets/tenement-corridor": loadTenementCorridor,
  "sets/apartment-room": loadApartmentRoom,
  "sets/construction-site": loadConstructionSite,
  "sets/park": loadPark,
  "sets/farm": loadFarmSet,
  "sets/savanna-enclosure": loadSavannaEnclosure,
  "sets/savanna-plains": loadSavannaPlains,
  "sets/living-room-home": loadLivingRoomHome,
  "sets/forest-clearing": loadForestClearing,
  "sets/tropical-beach": loadTropicalBeach,
  "sets/mangrove-river": loadMangroveRiver,
  "sets/science-lab": loadScienceLab,
  construction: loadConstruction,
  office: loadOffice,
  home: loadHome,
  food: loadFood,
  electronics: loadElectronics,
  street: loadStreet,
  documents: loadDocuments,
  hardware: loadHardware,
  cloth: loadCloth,
  "outdoor-kit": loadOutdoorKit,
  "coastal-kit": loadCoastalKit,
  swamp: loadSwamp,
  "lab-glassware": loadLabGlassware,
  urban: loadUrban,
  swarm: loadSwarm,
  farm: loadFarm,
};

const prefetchedSubpaths = new Set<string>();

export const prefetchAssetModule = (id: string): void => {
  const meta = ASSET_BY_ID[id];
  if (!meta) return;
  if (prefetchedSubpaths.has(meta.subpath)) return;
  const loader = MODULE_LOADERS[meta.subpath];
  if (!loader) return;
  prefetchedSubpaths.add(meta.subpath);
  void loader().catch(() => {
    prefetchedSubpaths.delete(meta.subpath);
  });
};

const TEXTURE_SLOTS = [
  "map",
  "alphaMap",
  "aoMap",
  "bumpMap",
  "clearcoatMap",
  "clearcoatNormalMap",
  "clearcoatRoughnessMap",
  "displacementMap",
  "emissiveMap",
  "envMap",
  "iridescenceMap",
  "iridescenceThicknessMap",
  "lightMap",
  "metalnessMap",
  "normalMap",
  "roughnessMap",
  "sheenColorMap",
  "sheenRoughnessMap",
  "specularColorMap",
  "specularIntensityMap",
  "thicknessMap",
  "transmissionMap",
] as const;

const isMarkedShared = (resource: { userData?: Record<string, unknown> } | null | undefined): boolean => {
  const ud = resource?.userData;
  return Boolean(ud && (ud.shared === true || ud.cached === true || ud.isPersistent === true));
};

const disposeObject3DSafe = (root: THREE.Object3D): void => {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();
  const lights = new Set<THREE.Light>();
  const instancedMeshes = new Set<THREE.InstancedMesh>();

  const visit = (obj: THREE.Object3D, insideBorrowed: boolean): void => {
    const isBorrowed = insideBorrowed || obj.userData?.borrowedResources === true;

    if (obj instanceof THREE.InstancedMesh && !isBorrowed && !isMarkedShared(obj)) {
      instancedMeshes.add(obj);
    }

    if (obj instanceof THREE.Light && !isBorrowed && !isMarkedShared(obj)) {
      lights.add(obj);
    }

    if (!isBorrowed) {
      const attachedOwned = obj.userData?.ownedTextures;
      if (attachedOwned instanceof Set || Array.isArray(attachedOwned)) {
        for (const tex of attachedOwned) {
          if (tex instanceof THREE.Texture) textures.add(tex);
        }
      }
    }

    const withGeo = obj as THREE.Object3D & { geometry?: THREE.BufferGeometry };
    if (
      withGeo.geometry &&
      obj.userData?.borrowedGeometry !== true &&
      !isMarkedShared(withGeo.geometry) &&
      (!isBorrowed || obj.userData?.ownedGeometry === true)
    ) {
      geometries.add(withGeo.geometry);
    }

    const withMat = obj as THREE.Object3D & { material?: THREE.Material | THREE.Material[] };
    if (withMat.material && obj.userData?.borrowedMaterial !== true) {
      const mats = Array.isArray(withMat.material) ? withMat.material : [withMat.material];
      for (const mat of mats) {
        if (!mat || isMarkedShared(mat)) continue;
        const isClonedBorrowed = mat.userData?.clonedFromBorrowed === true;
        if (isBorrowed && !isClonedBorrowed) continue;
        materials.add(mat);
        if (isClonedBorrowed) continue;
        const rec = mat as unknown as Record<string, unknown>;
        for (const slot of TEXTURE_SLOTS) {
          const val = rec[slot];
          if (val instanceof THREE.Texture && val.userData?.owned === true && !isMarkedShared(val)) {
            textures.add(val);
          }
        }
      }
    }

    for (const child of obj.children) {
      visit(child, isBorrowed);
    }
  };

  visit(root, false);

  for (const im of instancedMeshes) im.dispose();
  for (const geo of geometries) geo.dispose();
  for (const mat of materials) mat.dispose();
  for (const light of lights) {
    const withShadow = light as THREE.Light & {
      shadow?: { map?: { depthTexture?: THREE.Texture; dispose: () => void } | null };
    };
    withShadow.shadow?.map?.depthTexture?.dispose();
    withShadow.shadow?.map?.dispose();
    light.dispose();
  }
  for (const tex of textures) {
    if (!tex.isRenderTargetTexture && !isMarkedShared(tex)) tex.dispose();
  }
};

export interface AssetProgressiveHooks {
  onStageReady?: (root: THREE.Group, stageLabel: string) => void;
  yieldFrame?: () => Promise<void>;
  signal?: AbortSignal;
}

export interface AssetLoadOptions {
  progressive?: AssetProgressiveHooks;
}

interface BuiltAsset {
  root: THREE.Object3D;
  update?: (tSec: number) => void;
  setCutaway?: (on: boolean) => void;
  framingBounds?: THREE.Box3;
  dynamicRoots?: readonly THREE.Object3D[];
  dispose?: () => void;
}

type AssetRunner = (opts?: AssetLoadOptions) => Promise<BuiltAsset>;

const wrapObject = (root: THREE.Object3D): BuiltAsset => ({
  root,
  dispose: () => disposeObject3DSafe(root),
});

const wrapHandle = (
  handle: { group: THREE.Object3D; dispose?: () => void; bounds?: THREE.Box3 },
  extra?: {
    update?: (tSec: number) => void;
    setCutaway?: (on: boolean) => void;
    framingBounds?: THREE.Box3;
    dynamicRoots?: readonly THREE.Object3D[];
  },
): BuiltAsset => ({
  root: handle.group,
  update: extra?.update,
  setCutaway: extra?.setCutaway,
  framingBounds: extra?.framingBounds ?? handle.bounds,
  dynamicRoots: extra?.dynamicRoots,
  dispose: handle.dispose ? () => handle.dispose!() : () => disposeObject3DSafe(handle.group),
});

const span = (min: [number, number, number], max: [number, number, number]) =>
  new THREE.Box3(new THREE.Vector3(...min), new THREE.Vector3(...max));

const ASSET_RUNNERS: Record<string, AssetRunner> = {
  "set-executive-office": async () => {
    const m = await loadExecutiveOffice();
    const h = m.createExecutiveOfficeSet({
      width: 8.6,
      depth: 6.6,
      height: 2.8,
      daylight: 0.45,
      hallStub: false,
    });
    return wrapHandle(h, {
      framingBounds: h.bounds,
      dynamicRoots: [h.parts.ceiling, h.parts.curtainWall],
      update: h.update ? (t) => h.update!(t) : undefined,
      setCutaway: (on) => {
        h.parts.ceiling.visible = !on;
        h.setFrontGlassOpacity(on ? 0.06 : 0.32);
      },
    });
  },
  "set-police-station": async () => {
    const m = await loadPoliceStation();
    const h = m.createPoliceStationSet({
      width: 12.0,
      depth: 10.5,
      height: 3.1,
      storeys: 1,
      deskRows: 2,
      deskCols: 3,
      exterior: true,
      daylight: 0.6,
    });
    return wrapHandle(h, {
      framingBounds: h.bounds,
      dynamicRoots: [h.parts.ceiling, h.parts.ceilingServices],
      update: h.update ? (t) => h.update!(t) : undefined,
      setCutaway: (on) => {
        h.parts.ceiling.visible = !on;
        h.parts.ceilingServices.visible = !on;
      },
    });
  },
  "set-tenement-corridor": async () => {
    const m = await loadTenementCorridor();
    const h = m.createTenementCorridorSet({
      roomsPerSide: 3,
      style: "tatami",
      doorwayStyle: "mixed",
    });
    return wrapHandle(h, {
      framingBounds: h.bounds,
      dynamicRoots: [h.parts.ceiling, h.parts.lights, h.parts.curtains],
      update: h.update ? (t) => h.update!(t) : undefined,
      setCutaway: (on) => {
        h.parts.ceiling.visible = !on;
        h.parts.lights.visible = !on;
      },
    });
  },
  "set-apartment-room": async () => {
    const m = await loadApartmentRoom();
    const h = m.createApartmentRoomSet({
      style: "tatami",
      width: 3.6,
      depth: 3.2,
      height: 2.45,
      studyDesk: true,
      hallStub: false,
      paperBurst: true,
    });
    return wrapHandle(h, {
      framingBounds: h.bounds,
      dynamicRoots: [
        h.parts.ceiling,
        h.parts.ceilingLight,
        h.parts.windowCurtains,
        h.parts.wallClock,
        ...h.papers,
      ],
      update: h.update ? (t) => h.update!(t) : undefined,
      setCutaway: (on) => {
        h.parts.ceiling.visible = !on;
        h.parts.ceilingLight.visible = !on;
      },
    });
  },
  "set-construction-site": async () => {
    const m = await loadConstructionSite();
    const h = m.createConstructionSiteSet({
      width: 16,
      depth: 16,
      scaffoldLifts: 3,
      includeShell: true,
      framingBay: true,
    });
    return wrapHandle(h, {
      framingBounds: h.bounds,
      dynamicRoots: [h.parts.excavator],
      update: h.update ? (t) => h.update!(t) : undefined,
    });
  },
  "set-farm": async (opts) => {
    const h = await (await loadFarmSet()).createFarmSet({
      sheepCount: 22,
      crops: true,
      seed: 11,
      progressive: opts?.progressive,
    });
    return wrapHandle(h, {
      update: (t) => h.update?.(t),
      framingBounds: h.bounds,
      dynamicRoots: [h.parts.flock],
    });
  },
  "set-park": async () => {
    const m = await loadPark();
    const h = m.createParkSet({
      width: 32,
      depth: 32,
      treeCount: 14,
      benchCount: 3,
      lampCount: 4,
      perimeterBuildings: true,
      grassField: false,
    });
    return wrapHandle(h, { framingBounds: h.bounds });
  },
  "set-savanna-enclosure": async (opts) => {
    const h = await (await loadSavannaEnclosure()).createSavannaEnclosureSet({
      progressive: opts?.progressive,
    });
    return wrapHandle(h, {
      framingBounds: h.bounds,
      dynamicRoots: [h.parts.waterJet],
      update: (t) => h.update(t),
    });
  },
  "set-savanna-plains": async (opts) => {
    const h = await (await loadSavannaPlains()).createSavannaPlainsSet({
      progressive: opts?.progressive,
    });
    return wrapHandle(h, {
      framingBounds: h.bounds,
      dynamicRoots: [h.parts.dust],
      update: (t) => h.update(t),
    });
  },
  "set-living-room-home": async (opts) => {
    const h = await (await loadLivingRoomHome()).createLivingRoomHomeSet({
      progressive: opts?.progressive,
    });
    return wrapHandle(h, {
      framingBounds: h.bounds,
      dynamicRoots: [h.parts.ceiling, h.parts.hearts, ...(h.exterior?.roof ? [h.exterior.roof] : [])],
      update: (t) => h.update(t),
      setCutaway: (on) => {
        h.parts.ceiling.visible = !on;
        if (h.exterior?.roof) h.exterior.roof.visible = !on;
      },
    });
  },
  "set-forest-clearing": async (opts) => {
    const h = await (await loadForestClearing()).createForestClearingSet({
      camp: true,
      progressive: opts?.progressive,
    });
    return wrapHandle(h, {
      framingBounds: h.bounds,
      dynamicRoots: [...(h.fire ? [h.fire.group] : []), ...(h.ufo ? [h.ufo.group] : [])],
      update: (t) => h.update(t),
    });
  },
  "set-tropical-beach": async (opts) => {
    const h = await (await loadTropicalBeach()).createTropicalBeachSet({
      voyage: true,
      voyageStage: "all",
      progressive: opts?.progressive,
    });
    return wrapHandle(h, {
      framingBounds: h.bounds,
      dynamicRoots: [h.parts.water, h.parts.voyage],
      update: (t) => h.update(t),
    });
  },
  "set-mangrove-river": async (opts) => {
    const h = await (await loadMangroveRiver()).createMangroveRiverSet({
      deadTrunk: true,
      progressive: opts?.progressive,
    });
    return wrapHandle(h, {
      framingBounds: h.bounds,
      dynamicRoots: [h.parts.water, h.parts.driftingLeaves, h.parts.birdFlock],
      update: (t) => h.update(t),
    });
  },
  "set-science-lab": async (opts) => {
    const h = await (await loadScienceLab()).createScienceLabSet({
      areaLights: false,
      progressive: opts?.progressive,
    });
    return wrapHandle(h, {
      framingBounds: h.bounds,
      dynamicRoots: [h.parts.ceiling, h.parts.hallway],
      update: (t) => h.update?.(t),
      setCutaway: (on) => h.setCutaway(on),
    });
  },

  "office-executive-desk": async () => wrapHandle((await loadOffice()).createExecutiveDesk()),
  "office-executive-chair": async () => wrapHandle((await loadOffice()).createExecutiveChair()),
  "office-lounge-sofa": async () =>
    wrapHandle((await loadOffice()).createLoungeSofa({ seats: 3, material: "leather" })),
  "office-bookcase": async () => wrapObject((await loadOffice()).createBookcase({ filled: true })),
  "office-filing-cabinet": async () =>
    wrapHandle((await loadOffice()).createFilingCabinet({ drawers: 3 })),
  "office-safe": async () => wrapObject((await loadOffice()).createOfficeSafe()),
  "office-desk-lamp": async () => wrapHandle((await loadOffice()).createDeskLamp({ on: true })),
  "office-service-bell": async () => {
    const h = (await loadOffice()).createServiceBell();
    return wrapHandle(h, {
      update: (t) => h.ring(t % 2.4),
    });
  },
  "office-trophy": async () =>
    wrapObject((await loadOffice()).createTrophy({ plaqueText: "AWARD 01" })),
  "office-whiteboard": async () =>
    wrapObject((await loadOffice()).createWhiteboard(1.4, 0.85, { title: "OPERATIONS BOARD" })),
  "office-reception-counter": async () =>
    wrapHandle(
      (await loadOffice()).createReceptionCounter({
        width: 3.6,
        bays: 2,
        bayLabels: ["RECEPTION", "INQUIRIES"],
        overheadSigns: false,
      }),
    ),
  "office-ticket-machine": async () => wrapObject((await loadOffice()).createTicketMachine()),
  "office-water-cooler": async () => wrapObject((await loadOffice()).createWaterCooler()),

  "home-kotatsu": async () => wrapHandle((await loadHome()).createKotatsu()),
  "home-futon": async () => wrapHandle((await loadHome()).createFuton()),
  "home-study-desk": async () => wrapHandle((await loadHome()).createStudyDesk({ lampOn: true })),
  "home-coffee-table": async () => wrapHandle((await loadHome()).createCoffeeTable({ books: true })),
  "home-dining-booth": async () => wrapHandle((await loadHome()).createDiningBooth()),
  "home-sliding-door": async () => {
    const h = (await loadHome()).createSlidingDoor({ style: "fusuma", open: 0.35 });
    return wrapHandle(h, {
      update: (t) => h.setOpen(0.5 + 0.45 * Math.sin(t * 0.9)),
    });
  },
  "home-wall-clock": async () => {
    const h = (await loadHome()).createWallClock({ radius: 0.2 });
    return wrapHandle(h, {
      update: (t) => {
        const totalSec = 10 * 3600 + 10 * 60 + t;
        const hr = Math.floor(totalSec / 3600) % 12;
        const min = Math.floor(totalSec / 60) % 60;
        const sec = totalSec % 60;
        h.setTime(hr, min, sec);
      },
    });
  },
  "home-potted-plant": async () =>
    wrapObject((await loadHome()).createPottedPlant({ height: 1.35, style: "ficus" })),
  "home-fire-extinguisher": async () => wrapObject((await loadHome()).createFireExtinguisher()),
  "home-kamidana": async () => wrapHandle((await loadHome()).createKamidana({ sakaki: true })),
  "home-round-table": async () => wrapHandle((await loadHome()).createRoundTable()),
  "home-table-lamp": async () => wrapHandle((await loadHome()).createTableLamp({ on: true })),
  "home-floor-lamp": async () => wrapHandle((await loadHome()).createFloorLamp({ on: true })),
  "home-terracotta-jar": async () => wrapHandle((await loadHome()).createTerracottaJar()),
  "home-roller-blinds": async () => wrapHandle((await loadHome()).createRollerBlinds()),
  "home-framed-painting": async () => wrapHandle((await loadHome()).createFramedPainting()),
  "home-framed-photo": async () => wrapHandle((await loadHome()).createFramedPhoto()),
  "home-window-bookcase": async () => wrapHandle((await loadHome()).createWindowBookcase()),
  "home-floating-hearts": async () => {
    const h = (await loadHome()).createFloatingHearts();
    return wrapHandle(h, {
      update: (t) => h.update(1 + (t % 1.8), [0, 0.15, 0], 0),
      framingBounds: span([-0.12, 0.15, -0.12], [0.12, 1.1, 0.12]),
    });
  },
  "home-house-exterior": async () =>
    wrapHandle(
      (await loadHome()).createHouseExterior({
        includeGround: false,
        includeGrass: false,
        includeTrees: false,
        includeNeighbour: false,
      }),
    ),

  "food-chocolate-fountain": async () => wrapHandle((await loadFood()).createChocolateFountain()),
  "food-cup-noodle": async () =>
    wrapHandle((await loadFood()).createCupNoodle({ lidOpen: true, sticks: true })),
  "food-buffet-pan": async () => wrapHandle((await loadFood()).createBuffetPan()),
  "food-tableware-spread": async () =>
    wrapHandle((await loadFood()).createTablewareSpread({ includeGlass: true })),
  "food-egg-sandwich": async () => wrapHandle((await loadFood()).createEggSandwich()),

  "tech-smartphone": async () => {
    const h = (await loadElectronics()).createSmartphone();
    return wrapHandle(h, {
      update: (t) => h.setGlint((t * 0.45) % 1),
    });
  },
  "tech-monitor": async () => wrapHandle((await loadElectronics()).createMonitor()),
  "tech-keyboard-mouse": async () => wrapHandle((await loadElectronics()).createKeyboardMouse()),
  "tech-desk-phone": async () => wrapHandle((await loadElectronics()).createDeskPhone()),
  "tech-wall-tv": async () =>
    wrapHandle(
      (await loadElectronics()).createWallTV({
        headline: "LIVE BROADCAST",
        ticker: "STUDIO FEED ACTIVE",
      }),
    ),
  "tech-crt-tv": async () => wrapHandle((await loadElectronics()).createCrtTv({ antenna: true })),
  "tech-flashlight": async () =>
    wrapHandle((await loadElectronics()).createFlashlight(), { framingBounds: span([-0.03, 0, -0.115], [0.03, 0.055, 0.112]) }),

  "street-traffic-signal": async () => {
    const h = (await loadStreet()).createTrafficSignal();
    return wrapHandle(h, {
      update: (t) => {
        const phaseTime = ((t % 6) + 6) % 6;
        h.setPhase(phaseTime < 2.6 ? "green" : phaseTime < 3.6 ? "yellow" : "red");
      },
    });
  },
  "street-park-bench": async () =>
    wrapHandle((await loadStreet()).createSlattedParkBench({ armrests: true })),
  "street-lamp": async () => wrapObject((await loadStreet()).createStreetLamp()),
  "street-scaffolding-bay": async () =>
    wrapObject(
      (await loadStreet()).createScaffoldingBay({
        width: 3.6,
        lifts: 2,
        bannerText: "SAFETY FIRST",
        hazardPanel: true,
      }),
    ),
  "street-neon-sign": async () =>
    wrapObject((await loadStreet()).createNeonSign("OPEN 24H", { color: "#ff5c44" })),
  "street-barricade": async () => wrapObject((await loadStreet()).createBarricade()),
  "street-traffic-cone": async () => wrapObject((await loadStreet()).createTrafficCone()),
  "street-notice-board": async () => wrapHandle((await loadStreet()).createNoticeBoard()),
  "street-monument-sign": async () =>
    wrapHandle(
      (await loadStreet()).createMonumentSign({
        style: "stone-pillar",
        title: "CIVIC PLAZA",
      }),
    ),
  "street-a-frame-sign": async () => wrapObject((await loadStreet()).createAFrameSign()),
  "construction-site-office": async () => wrapHandle((await loadConstruction()).createSiteOffice()),
  "construction-cement-stack": async () =>
    wrapHandle((await loadConstruction()).createCementBagStack({ layers: 3 })),
  "construction-work-lamp": async () =>
    wrapHandle((await loadConstruction()).createWorkLamp({ on: true, light: false })),

  "docs-open-book": async () => {
    const h = (await loadDocuments()).createOpenBook({ highlightPhrase: "evidence" });
    return wrapHandle(h, {
      update: (t) => h.setHighlight(0.5 - 0.5 * Math.cos(t * 1.4)),
    });
  },
  "docs-money-stack": async () =>
    wrapObject((await loadDocuments()).createMoneyStack({ count: 120 })),
  "docs-cash-brick": async () => wrapHandle((await loadDocuments()).createCashBrick()),
  "docs-document-sheet": async () =>
    wrapObject(
      (await loadDocuments()).createDocumentSheet({
        header: "CONFIDENTIAL",
        title: "CASE BRIEF 04",
      }),
    ),

  "hw-dial-timer": async () => {
    const h = (await loadHardware()).createDialTimer();
    return wrapHandle(h, {
      update: (t) => h.setHour((t * 1.5) % 24),
    });
  },
  "hw-cookware": async () =>
    wrapHandle((await loadHardware()).createCookware({ lid: true, valves: true })),
  "hw-shovel": async () => wrapHandle((await loadHardware()).createShovel()),
  "lab-glassware-cluster": async () => wrapHandle((await loadLabGlassware()).createLabGlasswareCluster()),

  "cloth-mast-flag": async () => {
    const h = (await loadCloth()).createMastFlag(new THREE.Vector3(0, 0, 0), { poleHeight: 4.5 });
    return wrapHandle(h, {
      update: (t) => h.wave(t),
    });
  },
  "cloth-curtains": async () => {
    const h = (await loadCloth()).createCurtains(1.8, 2.2, { pleats: 6 });
    return wrapHandle(h, {
      update: (t) => h.draw(t, 0.55),
    });
  },
  "cloth-draped-tablecloth": async () => {
    const h = (await loadCloth()).createDrapedTablecloth();
    return wrapObject(h.mesh);
  },

  "outdoor-campfire": async () => {
    const h = (await loadOutdoorKit()).createCampfire({ castShadow: false });
    return wrapHandle(h, {
      update: (t) => h.update(t),
    });
  },
  "outdoor-camp-tent": async () => wrapHandle((await loadOutdoorKit()).createCampTent()),
  "outdoor-wooden-pier": async () =>
    wrapHandle((await loadOutdoorKit()).createWoodenPier({ hasRoof: true })),
  "outdoor-hide-hut": async () => wrapHandle((await loadOutdoorKit()).createHideHut()),
  "outdoor-candles": async () => {
    const h = (await loadOutdoorKit()).createFlickeringCandles();
    return wrapHandle(h, {
      update: (t) => h.update(t),
    });
  },
  "outdoor-drying-rack": async () => wrapHandle((await loadOutdoorKit()).createDryingRack()),
  "outdoor-felled-log": async () => wrapHandle((await loadOutdoorKit()).createFelledLog()),
  "outdoor-kicked-dust": async () => {
    const h = (await loadOutdoorKit()).createKickedDust({
      kicks: [{ at: [0, 0, 0], born: 0, way: [0, 0, 1] }],
    });
    return wrapHandle(h, {
      update: (t) => h.update((t % 1.2) + 0.05),
      framingBounds: span([-0.4, 0, -0.2], [0.4, 0.45, 0.8]),
    });
  },
  "outdoor-raw-steak": async () => wrapHandle((await loadOutdoorKit()).createRawSteak()),
  "outdoor-enclosure-bin": async () => wrapHandle((await loadOutdoorKit()).createEnclosureBin()),
  "outdoor-flying-saucer": async () => {
    const h = (await loadOutdoorKit()).createFlyingSaucer({ visible: true });
    return wrapHandle(h, {
      update: (t) => h.fly(0.05 + 0.9 * (0.5 - 0.5 * Math.cos(t * 0.6)), [-0.8, 0.4, 0], [0.8, 0.4, 0], t),
    });
  },
  "outdoor-insect-swarm": async () => {
    const h = (await loadSwarm()).createInsectSwarm({ count: 90, radius: 0.5, bodyLength: 0.06, motionStreak: false });
    return wrapHandle(h, {
      update: (t) => h.update(t),
      framingBounds: span([-0.5, 0.8, -0.5], [0.5, 1.6, 0.5]),
    });
  },
  "outdoor-shore-finds": async () => wrapHandle((await loadCoastalKit()).createShoreFinds()),
  "outdoor-voyage-islet": async () => wrapHandle(await (await loadCoastalKit()).createVoyageIslet()),
  "outdoor-flotsam-patch": async () => wrapHandle(await (await loadCoastalKit()).createFlotsamPatch()),
  "outdoor-mangrove-litter": async () => wrapHandle((await loadSwamp()).createSwampBankLitterProp()),
  "outdoor-swamp-log": async () => {
    const h = (await loadSwamp()).createSwampDriftLogProp();
    return wrapHandle(h, {
      update: (t) => h.update(t),
    });
  },

  "farm-gambrel-barn": async () => wrapHandle((await loadFarm()).createGambrelBarn()),
  "farm-paddock-fence": async () =>
    wrapHandle(
      (await loadFarm()).createPaddockFence({
        path: [[-6, 0], [-2, -4], [4, -3], [6, 2], [1, 5]],
        closed: false,
        gates: [{ at: [6, 2] }],
      }),
    ),
  "farm-sheep-flock": async () => {
    const h = (await loadFarm()).createSheepFlock({
      spots: [
        { x: 0, z: 0, yaw: 0.4, pose: "graze" },
        { x: 1.6, z: 0.8, yaw: -0.6, pose: "alert" },
        { x: -1.5, z: 1, yaw: 2.2, pose: "browse" },
      ],
    });
    return wrapHandle(h, { update: (t) => h.update(t) });
  },
  "farm-hay-feeder": async () => wrapHandle((await loadFarm()).createHayFeeder()),
  "farm-water-bucket": async () => wrapObject((await loadFarm()).createWaterBucket({ fill: 0.6 })),
  "farm-crop-rows": async () => {
    const h = (await loadFarm()).createCropRows({ x0: -3, x1: 3, z0: -3, z1: 3 });
    return wrapHandle({ group: h.mesh, dispose: h.dispose }, { update: (t) => h.update(t) });
  },

  "urban-suburban-house": async () =>
    wrapHandle(
      (await loadUrban()).createSuburbanHouse({
        style: "wood",
        storeys: 2,
        porch: true,
        litWindows: true,
      }),
    ),
  "urban-photo-building": async () =>
    wrapHandle(
      (await loadUrban()).createPhotoFacadeBuilding({
        style: "concrete-condo",
        width: 12,
        depth: 8,
        floors: 4,
      }),
    ),
  "urban-modular-building": async () =>
    wrapHandle((await loadUrban()).createModularBuilding({ width: 9, depth: 7, floors: 3 })),
  "urban-shopfront": async () =>
    wrapHandle((await loadUrban()).createShopfront({ length: 6.0, locale: "en" })),
  "urban-rooftop-pergola": async () => wrapHandle((await loadUrban()).createRooftopPergola()),
};

export const ASSET_RUNNER_IDS: readonly string[] = Object.keys(ASSET_RUNNERS);

export type LoadAssetResult =
  | { readonly ok: true; readonly asset: LoadedAsset }
  | { readonly ok: false; readonly meta: AssetMeta; readonly error: string; readonly aborted?: boolean };

export const loadAssetById = async (id: string, opts?: AssetLoadOptions): Promise<LoadAssetResult> => {
  const meta = ASSET_BY_ID[id] ?? ASSET_BY_ID[DEFAULT_ASSET_ID]!;
  const runner = ASSET_RUNNERS[meta.id];
  if (!runner) {
    return {
      ok: false,
      meta,
      error: `No factory runner registered for asset "${meta.id}"`,
    };
  }
  try {
    const built = await runner(opts);
    return {
      ok: true,
      asset: {
        meta,
        root: built.root,
        update: built.update,
        setCutaway: built.setCutaway,
        framingBounds: built.framingBounds,
        dynamicRoots: built.dynamicRoots,
        dispose: built.dispose ?? (() => disposeObject3DSafe(built.root)),
      },
    };
  } catch (err: unknown) {
    if (err instanceof Error && err.name === "AbortError") {
      return {
        ok: false,
        meta,
        error: "Aborted",
        aborted: true,
      };
    }
    const message = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      meta,
      error: message || `Failed to instantiate ${meta.factory}`,
    };
  }
};

export const disposeLoadedAsset = (loaded: LoadedAsset | null | undefined): void => {
  if (!loaded) return;
  try {
    loaded.dispose();
  } catch {
    disposeObject3DSafe(loaded.root);
  }
};
