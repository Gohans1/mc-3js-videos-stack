import type { SheepSpot } from "film-props/farm";
import { preloadPropTextures } from "film-props/materials";
import * as THREE from "three";

import { area, checker, each, eachTime, mesh, onBall, plain, v, yard } from "../kit";
import { display, shelf } from "../shelf";
import type { Scene } from "../stage";
import { standInFor, stick } from "../stand-in";

const cloth = shelf("film-props/cloth", () => import("film-props/cloth"), preloadPropTextures);
const coast = shelf("film-props/coastal-kit", () => import("film-props/coastal-kit"), preloadPropTextures);
const site = shelf("film-props/construction", () => import("film-props/construction"), preloadPropTextures);
const paper = shelf("film-props/documents", () => import("film-props/documents"), preloadPropTextures);
const device = shelf("film-props/electronics", () => import("film-props/electronics"), preloadPropTextures);
const farm = shelf("film-props/farm", () => import("film-props/farm"), preloadPropTextures);
const food = shelf("film-props/food", () => import("film-props/food"), preloadPropTextures);
const hardware = shelf("film-props/hardware", () => import("film-props/hardware"), preloadPropTextures);
const home = shelf("film-props/home", () => import("film-props/home"), preloadPropTextures);
const glass = shelf("film-props/lab-glassware", () => import("film-props/lab-glassware"), preloadPropTextures);
const office = shelf("film-props/office", () => import("film-props/office"), preloadPropTextures);
const outdoor = shelf("film-props/outdoor-kit", () => import("film-props/outdoor-kit"), preloadPropTextures);
const street = shelf("film-props/street", () => import("film-props/street"), preloadPropTextures);
const swamp = shelf("film-props/swamp", () => import("film-props/swamp"), preloadPropTextures);
const swarm = shelf("film-props/swarm", () => import("film-props/swarm"), preloadPropTextures);
const urban = shelf("film-props/urban", () => import("film-props/urban"), preloadPropTextures);
const wildlife = shelf("film-props/wildlife", () => import("film-props/wildlife"), preloadPropTextures);
const material = area("film-props", "materials");
const shared = area("film-props", "shared");

const block = (size: [number, number, number], color: number, y: number) => mesh(new THREE.BoxGeometry(...size), plain(color), [0, y, 0]);
const car = (color: number) => new THREE.Group().add(block([1.8, 0.7, 4.3], color, 0.65), block([1.55, 0.55, 2.1], 0x20242a, 1.27));
const CORD = [v(-0.3, 0.01, 0.1), v(-0.12, 0.01, -0.08), v(0.02, 0.06, 0.04), v(0.14, 0.01, 0.1), v(0.3, 0.01, -0.06)];
const FLOCK: SheepSpot[] = Array.from({ length: 9 }, (_, i) => ({ x: (i % 3) * 1.5 + (i % 2) * 0.4, z: Math.floor(i / 3) * 1.6, yaw: i * 1.3, pose: (["graze", "browse", "alert"] as const)[i % 3]! }));
const FIELD: [number, number][] = [[-8, -5], [8, -5], [8, 5], [-8, 5]];
const PBR = ["Wood", "Metal", "PaintedMetal", "Fabric", "Plastic", "Concrete", "Cardboard", "Rubber", "Leather", "Paper", "Ceramic", "Plaster"] as const;
const KAGE = ["createKageWoodTextures", "createKageStoneTextures", "createKageLacquerTextures", "createKageShojiTexture"] as const;

/** Tracks, cab and arm as loose blocks: the rig sorts meshes by where they stand. */
const excavator = () =>
  new THREE.Group().add(
    mesh(new THREE.BoxGeometry(0.4, 0.5, 2.2), plain(0x2b2d30), [-0.7, 0.25, 0]),
    mesh(new THREE.BoxGeometry(0.4, 0.5, 2.2), plain(0x2b2d30), [0.7, 0.25, 0]),
    mesh(new THREE.BoxGeometry(1.5, 1.5, 1.4), plain(0xe0902a), [0, 1.45, -0.2]),
    mesh(new THREE.BoxGeometry(0.25, 0.3, 2.2), plain(0xe0902a), [0.2, 1.8, 2]),
    mesh(new THREE.BoxGeometry(0.6, 0.5, 0.5), plain(0x55585c), [0.2, 1.4, 3.2]),
  );

/** Trunk and fronds, with the material names of the real palm: the loader picks their colours by name. */
function palm() {
  const named = (name: string, color: number) => Object.assign(plain(color, 0.8), { name, side: THREE.DoubleSide });
  const leaf = named("Tree_2Mat", 0x6f9440);
  const fronds = Array.from({ length: 11 }, (_, i) => mesh(
    new THREE.PlaneGeometry(0.5, 2.6, 2, 10).rotateX(-Math.PI / 2).translate(0, 0, 1.3),
    leaf,
    [0.5, 5.6, 0],
  ));
  fronds.forEach((frond, i) => frond.rotation.set(0.15 + (i % 3) * 0.28, i * 2.4, 0, "YXZ"));
  return new THREE.Group().add(mesh(stick([0, 0, 0], [0.5, 5.6, 0], 0.17, 0.09), named("Tree_0Mat", 0x937c60)), ...fronds);
}

const dressed = (set: { map: THREE.Texture; normal: THREE.Texture; rough?: THREE.Texture }) =>
  new THREE.MeshStandardMaterial({ map: set.map, normalMap: set.normal, roughnessMap: set.rough ?? null });

export const scenes: Scene[] = [
  ...each(PBR, (kind) =>
    material(kind, [`pbr${kind}`, "preloadPropTextures", "getBundledTexture", "getBundledTextureUrl"], onBall(async () => {
      const materials = await import("film-props/materials");
      await materials.preloadPropTextures();
      return materials[`pbr${kind}`]();
    })),
  ),
  ...each(KAGE, (name) => material(name, [name], onBall(async () => dressed((await import("film-props/materials"))[name]())))),
  material("borrowed-detail", ["borrowPbrDetailMaps"], onBall(async () => {
    const { borrowPbrDetailMaps, pbrLeather } = await import("film-props/materials");
    await preloadPropTextures();
    const borrower = plain(0x7a2f22, 0.6);
    borrowPbrDetailMaps(borrower, pbrLeather());
    return borrower;
  })),
  shared("plainMaterial", ["plainMaterial"], onBall(async () => (await import("film-props/shared")).plainMaterial(0x3f7f6a, 0.35, 0.2))),

  cloth("createQuilt"),
  cloth("createQuilt", { as: "folded", act: (quilt) => quilt.draw({ fold: 0.6, restlessness: 0.5, t: 1 }) }),
  cloth("createPleatedTableclothMeshes"),
  cloth("createDrapedTablecloth", { act: (made, t) => made.setLift(t), times: [0, 0.8] }),
  cloth("createCurtains", { args: () => [2.4, 2.2], act: (made, t) => made.draw(t, t / 2), times: [0, 1] }),
  cloth("createFlagCloth", { args: () => [1.5, 1], act: (made, t) => made.wave(t), times: [0.5, 1.4], from: [0.2, 0.1, 1] }),
  cloth("createWallFlag", { args: () => [v(0, 2, 0), v(0, 0, 1)], act: (made, t) => made.wave(t), times: [0.5, 1.4] }),
  cloth("createMastFlag", { args: () => [v(0, 6, 0)], act: (made, t) => made.wave(t), times: [0.5, 1.4], ground: false }),
  cloth("createVerticalBanner", { act: (made, t) => made.wave(t), times: [0.5, 1.4], from: [0.3, 0.1, 1] }),
  cloth("createConformalTape", { args: () => [0.4, 0.05], from: [0.3, 0.3, 1] }),
  cloth("createWovenDrape", { act: (made, t) => made.update(t), times: [0, 1.2] }),

  area("film-props", "coastal-kit")("loadCoconutPalmSpecies", ["loadCoconutPalmSpecies"], async (stage) => {
    await standInFor("golden-palm/models/coconut-palm.glb", palm());
    const { loadCoconutPalmSpecies } = await import("film-props/coastal-kit");
    const { plantSpecies } = await import("film-stage/nature");
    const { species, materials } = await loadCoconutPalmSpecies("golden-palm");
    const trees = [-2.4, 0.4, 2.8].map((x, i) => ({ x, y: 0, z: i * -1.5, turn: i * 2, size: 1 - i * 0.12, lod: 0 }));
    await display(stage, plantSpecies(species, trees, "palms"), { from: [0.2, 0.1, 1], room: 0.8 });
    return eachTime(stage, (t) => materials.forEach((material) => material.update(t, 1)));
  }, [0, 1.4]),
  coast("createProceduralPalmSpecies", { args: () => [[]] }),
  coast("createProceduralMangroveSpecies", { args: () => [[]] }),
  coast("createShoreFinds"),
  coast("createWrackLine"),
  coast("createVoyageIslet", { also: ["voyageIsletHeightAt", "makeCoastalProceduralLayerTextures"] }),
  coast("createFlotsamPatch"),
  ...(["islet", "wreck", "raft"] as const).map((stage) => coast("createVoyageSetpieces", { as: stage, args: () => [{ initialStage: stage }] })),

  coast("createVoyageSetpieces", { as: "fading", args: () => [{ initialStage: "islet" }], act: (voyage, t) => voyage.setVoyageTime(t), times: [2, 1.575] }),

  site("createSiteOffice"),
  site("createRebarBundle"),
  ...(["plywood", "timber"] as const).map((kind) => site("createMaterialStack", { as: kind, args: () => [{ kind }] })),
  site("createWoodenPallet"),
  site("createCementBag"),
  site("createCementBagStack"),
  site("createWorkLamp"),
  site("createSiteSignBoard"),
  site("createTimberFramingBay"),
  site("rigExcavator", { args: async () => [excavator()], act: (made, t) => (made.setSwing(t * 0.6), made.setBoom(t * 0.3)), times: [0, 1] }),

  paper("createDocumentSheet", { from: [0.2, 1, 0.5] }),
  paper("turnLeaf", { args: () => [new THREE.PlaneGeometry(0.21, 0.297, 24, 32), 0.4], from: [0.5, 0.7, 0.7] }),
  paper("createOpenBook", { act: (book, t) => (book.setHighlight(t), book.setWrite(t), book.setTurn(t)), times: [0, 0.5], from: [0.2, 0.9, 0.7] }),
  paper("createPoster", { from: [0.2, 0.1, 1] }),
  ...(["hazard", "voltage", "skull", "stop"] as const).map((symbol) => paper("createWarningSign", { as: symbol, args: () => [{ symbol }], from: [0.2, 0.1, 1] })),
  paper("createMoneyStack"),
  paper("createMemoStack", { from: [0.2, 1, 0.5] }),
  paper("createReportPage", { from: [0.2, 1, 0.5] }),
  paper("createBanknote", { from: [0.2, 1, 0.5] }),
  paper("createCashBrick"),
  paper("createPoleBill", { from: [0.2, 0.1, 1] }),
  paper("createSilverGelatinPrint", { act: (print, t) => print.setReveal({ zoom: t, sweep: t }), times: [0, 0.6], from: [0.2, 0.1, 1] }),
  paper("createWaxSeal", { act: (seal, t) => seal.setPose(t), times: [0, 1.5], from: [0.2, 0.2, 1] }),

  device("createSmartphone", { act: (phone, t) => phone.setGlint(t), times: [0, 0.6], from: [0.2, 0.2, 1] }),
  device("createDeskPhone"),
  device("createMonitor", { from: [0.4, 0.2, 1] }),
  ...(["ansi", "jis"] as const).map((layout) => device("createKeyboardMouse", { as: layout, args: () => [{ layout }], from: [0.1, 1, 0.8] })),
  device("createWallTV", { from: [0.4, 0.1, 1] }),
  device("createFlashlight", { act: (torch, t) => torch.setBeam(t), times: [0, 1] }),
  device("createExternalSSD"),
  device("createCrtTv", { from: [0.4, 0.2, 1] }),

  farm("createRibbedSheet", { args: () => [new THREE.Vector2(1.2, 0.2), new THREE.Vector2(-1.2, 1.2), -1.5, 1.5] }),
  farm("createBarnDoor", { args: () => [{ width: 3, height: 3, open: 0.25 }, plain(0x8e2f28), plain(0xece7dc)], act: (door, t) => door.setOpen(t), times: [0, 0.7] }),
  farm("createGambrelBarn", { also: ["paintedWood", "roofMetal", "concrete", "applyGroundGrime"] }),
  farm("createMaizePlantGeometry"),
  farm("createCropRows", { args: () => [{ x0: -3, x1: 3, z0: -2, z1: 2 }], act: (rows, t) => rows.update(t), times: [0, 1.5] }),
  farm("createHayScatter"),
  farm("createHayFeeder", { also: ["hayMaterial", "rawTimber"] }),
  farm("createWaterBucket"),
  farm("createPaddockFence", { args: () => [{ path: [[-4, -3], [4, -3], [4, 3], [-4, 3]], closed: true, gates: [{ at: [0, 3], width: 2 }] }] }),
  farm("createSheepFlock", { args: () => [{ spots: FLOCK }], act: (flock, t) => flock.update(t), times: [0, 1.5] }),
  farm("createSheepFlock", { as: "scattered", args: async () => [{ spots: (await import("film-props/farm")).scatterFlock({ area: FIELD, count: 14, seed: 3 }) }], also: ["scatterFlock"], act: (flock, t) => flock.update(t), times: [0, 1.5] }),
  farm("createTreeBelt", {
    also: ["growTreeVariants", "treeSpotsIn"],
    args: async () => {
      const { growTreeVariants, treeSpotsIn } = await import("film-props/farm");
      return [{ variants: await growTreeVariants(["Oak Medium", "Ash Medium"]), spots: treeSpotsIn({ area: FIELD, spacing: 3.2, seed: 5 }) }];
    },
    act: (belt, t) => belt.update(t),
    times: [0, 1.5],
  }),
  area("film-props", "farm")("grimy-pasture", ["applyPastureMottle", "applyGroundGrime"], onBall(async () => {
    const { applyGroundGrime, applyPastureMottle } = await import("film-props/farm");
    return applyGroundGrime(applyPastureMottle(plain(0x6f7d43, 0.9)), { height: 1, strength: 0.8 });
  })),

  food("createMorselCatalog"),
  food("createFoodMound"),
  food("createBuffetPan", { act: (pan, t) => pan.fill(t), times: [1, 0.3] }),
  food("createPlatedHelping"),
  food("createEatenBowl"),
  food("createCrockeryStack"),
  food("createChocolateFountain"),
  food("createEggSandwich"),
  food("createEatenSandwich", { act: (sandwich, t) => sandwich.eaten(t), times: [0, 2] }),
  food("createSandwichPack"),
  food("createConvenienceBag"),
  food("createCupNoodle"),
  ...(["pouch", "box"] as const).map((kind) => food("createPackagedSnack", { as: kind, args: () => [{ kind }] })),
  food("createTumbler"),
  food("createCarafe"),
  food("createPartyCup"),
  food("createBanquetDrinks", { args: () => [["#c81f3a", "#e2b417", "#f4efe2", "#b7552a", "#5a9a2c", "#7a2fc4"].map((color, i) => ({ position: [(i % 3) * 0.14, 0, Math.floor(i / 3) * 0.14] as const, color }))] }),
  food("createTablewareSpread"),

  hardware("createBraidedCord", { args: () => [CORD], from: [0.3, 0.9, 0.6] }),
  hardware("createPowerCord", { args: () => [CORD], from: [0.3, 0.9, 0.6] }),
  hardware("createShovel"),
  hardware("createThreadedFasteners"),
  area("film-props", "hardware")("createMetalHeapEnv", ["createMetalHeapEnv"], async (stage) => {
    const { createMetalHeapEnv } = await import("film-props/hardware");
    const surroundings = createMetalHeapEnv(stage.renderer as never);
    stage.scene.background = new THREE.Color(0x23262b);
    const ball = new THREE.Mesh(new THREE.SphereGeometry(1, 96, 64), new THREE.MeshStandardMaterial({ metalness: 1, roughness: 0.12, envMap: surroundings.texture }));
    stage.scene.add(ball);
    stage.camera.position.set(0, 0.4, 4);
    stage.camera.lookAt(0, 0, 0);
  }),
  hardware("createDialTimer"),
  hardware("createCookware"),

  home("createWallClock", { act: (clock, t) => clock.setTime(10, 8 + t, 30), times: [0, 25], from: [0.2, 0.1, 1] }),
  home("createPictureFrame", { args: () => [checker(), 0.6, 0.45], from: [0.3, 0.1, 1] }),
  home("mountOnWall", { args: () => [new THREE.Group().add(mesh(new THREE.BoxGeometry(0.6, 0.4, 0.05), plain(0xb0562f))), [0, 1.5, 0], [1, 0, 0], 0.03] }),
  home("createCardboardBox", { act: (box, t) => box.setFlaps(t), times: [0, 1.8] }),
  home("createStringLights", { args: () => [[[v(-2, 2.4, 0), v(0, 2.6, 0.4)], [v(0, 2.6, 0.4), v(2, 2.4, 0)]]], from: [0.2, 0.1, 1], ground: false }),
  home("createBunting", { args: () => [[v(-1.6, 2, 0), v(0, 2.1, 0), v(1.6, 2, 0)]], from: [0.2, 0.1, 1], ground: false }),
  home("createTrashPile"),
  home("createGlassCup"),
  home("createNotebookPen", { from: [0.2, 0.9, 0.7] }),
  home("createKotatsu", { act: (table, t) => table.hang(t), times: [0, 1] }),
  home("createKamidana", { from: [0.3, 0.2, 1] }),
  home("createFuton"),
  home("createDiamondRug", { from: [0.2, 1, 0.6] }),
  home("createLampShade"),
  home("createCoffeeTable"),
  home("createDiningBooth"),
  home("createPendantLamp", { from: [0.6, 0.05, 0.75], ground: false }),
  home("createCeilingLightFixture", { from: [0.5, -0.5, 0.75], ground: false }),
  ...(["fusuma", "wood"] as const).map((style) => home("createSlidingDoor", { as: style, args: () => [{ style }], act: (door, t) => door.setOpen(t), times: [0, 0.6], from: [0.3, 0.1, 1] })),
  home("createDoNotDisturbSign", { from: [0.2, 0.1, 1] }),
  home("createWasteBin"),
  home("createFloorCushion"),
  home("createHingedDoor", { act: (door, t) => door.setOpen(t), times: [0, 1], from: [0.4, 0.15, 1] }),
  ...(["ficus", "monstera", "compact"] as const).map((style) => home("createPottedPlant", { as: style, args: () => [{ style }] })),
  home("createFireExtinguisher"),
  home("createWallCalendar", { from: [0.2, 0.1, 1] }),
  home("createStudyDesk"),
  home("createRoundTable"),
  home("createTableLamp"),
  home("createFloorLamp"),
  home("createTerracottaJar"),
  home("createRollerBlinds", { act: (blinds, t) => blinds.setOpen(0, t), times: [0, 0.7], from: [0.3, 0.1, 1] }),
  home("createFramedPainting", { from: [0.3, 0.1, 1] }),
  home("createFramedPhoto", { from: [0.3, 0.2, 1] }),
  home("createWindowBookcase"),
  home("createFloatingHearts", { act: (hearts, t) => hearts.update(t, [0, 1, 0]), times: [1, 1.8], from: [0.1, 0.1, 1], ground: false }),
  home("createHouseExterior", { box: new THREE.Box3(v(-7, -0.4, -7), v(6, 6, 8)), from: [-1, 0.3, 0.45], room: 1, also: ["exteriorLawnHeight"] }),
  area("film-props", "home")("applyTealVelvet", ["applyTealVelvet"], onBall(async () => {
    const { applyTealVelvet } = await import("film-props/home");
    const [velvet] = applyTealVelvet(new THREE.Group().add(block([1, 1, 1], 0x3a6a70, 0)));
    if (!velvet) throw new Error("applyTealVelvet changed no material");
    return velvet;
  })),

  glass("createBenchGlassware", { args: () => [new THREE.Mesh(new THREE.BoxGeometry(8, 0.05, 10).translate(0, 1, 0), plain(0xd9dcdf)), { bays: 1 }] }),
  glass("createLabGlasswareCluster"),

  office("createVenetianBlinds", { args: () => [1.4, 1.6], from: [0.3, 0.15, 1] }),
  office("createTiledCeiling", { args: () => [4, 3], from: [0.4, -0.8, 0.6], ground: false }),
  office("createCeilingCassette", { from: [0.4, -0.8, 0.6], ground: false }),
  office("createSmokeDetector", { from: [0.4, -0.6, 0.6], ground: false }),
  office("createSprinkler", { from: [0.4, -0.3, 0.8], ground: false }),
  office("createDomeCamera", { from: [0.4, -0.5, 0.7], ground: false }),
  office("createCeilingSpeaker", { from: [0.4, -0.8, 0.6], ground: false }),
  office("createExitSign", { from: [0.3, 0.05, 1] }),
  office("createWhiteboard", { args: () => [1.8, 1.1], from: [0.3, 0.1, 1] }),
  office("createCorkBoard", { args: () => [1.4, 0.9], from: [0.3, 0.1, 1] }),
  office("createNameplate", { args: () => ["Room 204"], from: [0.3, 0.2, 1] }),
  office("createAcousticCeiling", { from: [0.4, -0.8, 0.6], ground: false }),
  office("createServiceBell", { act: (bell, t) => bell.ring(t), times: [0, 0.05] }),
  ...(["l-stand", "tent"] as const).map((style) => office("createTableSign", { as: style, args: () => [{ style }], from: [0.4, 0.3, 1] })),
  ...(
    [
      "createBinderCabinet", "createBookcase", "createOfficeSafe", "createFloorLamp", "createPaperStack", "createPenStand", "createLetterTray", "createMug",
      "createTissueBox", "createWaterCooler", "createShredder", "createBattenWall", "createClosedDoor", "createSkirtingBoard", "createOpenCarton", "createBookRow",
      "createShelfSprigs", "fillBookShelf", "createPressDesk", "createTrophy", "createHangingSign", "createReceptionCounter", "createAedCabinet",
      "createUmbrellaStand", "createDoorMat", "createHandSanitizer", "createDeskMic", "createPenCup", "createFolderStack", "createBinderRow",
      "createWritingDesk", "createTicketMachine", "createGuideStand", "createAreaMap", "createLeafletRack", "createExecutiveDesk", "createLoungeArmchair",
      "createBeamSeats", "createDeskLamp", "createFilingCabinet", "createFormTray", "createExecutiveChair", "createLoungeSofa",
    ] as const
  ).map((name) => office(name)),

  outdoor("createChainFence", { act: (fence, t) => fence.swing(t), times: [0, 0.9] }),
  outdoor("createCampfire", { act: (fire, t) => fire.update(t), times: [0.4, 1.7] }),
  outdoor("createClothTable"),
  outdoor("createFlickeringCandles", { act: (candles, t) => candles.update(t), times: [0.4, 1.7] }),
  outdoor("createCampTent"),
  outdoor("createWoodenPier"),
  outdoor("createWaterJet", { act: (jet, t) => jet.update(t), times: [0.6, 1.4], from: [1, 0.35, 0.25], box: new THREE.Box3(v(-0.4, 0, 0), v(0.4, 1.8, 6)), ground: false }),
  outdoor("createGardenHose", { act: (hose, t) => hose.set([[0, 0.02, 0], [0.6, 0.02, 0.4 - t], [1.2, 0.02, t - 0.2], [1.8, 0.5, 0], [2, 1, 0]], [3, 1.2, t]), times: [0, 0.6] }),
  outdoor("createHideHut"),
  outdoor("createWebbingMaterial"),
  outdoor("createWebbing", { from: [0.3, 0.6, 0.8] }),
  outdoor("createRopeMaterial"),
  outdoor("createRope", { from: [0.3, 0.6, 0.8] }),
  outdoor("createCaptureNet", { act: (net, t) => net.pose({ open: t, hang: 1 - t }), times: [0.2, 1] }),
  outdoor("createTrackerTag"),
  outdoor("createDryingRack"),
  outdoor("createFelledLog"),
  outdoor("createKickedDust", { args: () => [{ kicks: [{ at: [-0.3, 0, 0], born: 0, way: [1, 0.4, 0] }, { at: [0.3, 0, 0.2], born: 0.1, way: [-0.6, 0.5, 0.3] }], life: 1.4, seed: 2 }], act: (dust, t) => dust.update(t), times: [0.35, 0.8] }),
  outdoor("createRawSteak"),
  outdoor("createEnclosureBin"),
  outdoor("createFlyingSaucer", { act: (saucer, t) => saucer.fly(t, [0, 3, 0], [2, 5, -3], t * 2), times: [0.3, 0.5], from: [0.5, 0.1, 0.9], room: 2.4, ground: false }),
  area("film-props", "outdoor-kit")("computeDoorFall", ["computeDoorFall"], async (stage) => {
    const { computeDoorFall } = await import("film-props/outdoor-kit");
    const { box, ball } = yard(stage);
    stage.scene.remove(box, ball);
    const hinge = new THREE.Group().add(mesh(new THREE.BoxGeometry(0.9, 2, 0.05), plain(0x8a5a34), [0, 1, 0]));
    stage.scene.add(hinge);
    return eachTime(stage, (t) => void (hinge.rotation.x = computeDoorFall({ t, doorHeight: 2 }).angle));
  }, [0, 0.5, 2]),

  ...(["horizontal", "vertical"] as const).map((orientation) => street("createTrafficSignal", { as: orientation, args: () => [{ orientation }], from: [0.3, 0.1, 1] })),
  ...(["createUtilityPole", "createStreetLamp", "createCurveMirror", "createTrafficCone", "createBarricade", "createScaffoldingBay", "createSlattedParkBench", "createAFrameSign", "createUrbanRoad", "createNoticeBoard", "createBicycleRack"] as const).map((name) => street(name)),
  street("createGuardRail", { args: () => [4] }),
  street("createNeonSign", { args: () => ["OPEN"], from: [0.2, 0.05, 1] }),
  ...(["hump", "table", "cushion"] as const).map((kind) => street("createSpeedHump", { as: kind, args: () => [{ kind }] })),
  street("createCatenaryWire", { args: () => [v(-3, 3, 0), v(3, 3, 0), { sag: 0.5, radius: 0.03 }], from: [0.1, 0.1, 1], ground: false }),
  street("createRazorWireCoil", { args: () => [2.4] }),
  ...(["stone-pillar", "tenant-monolith"] as const).map((style) => street("createMonumentSign", { as: style, args: () => [{ style }] })),
  ...(["tree-grate", "manhole"] as const).map((style) => street("createTreeGrate", { as: style, args: () => [{ style }], from: [0.2, 0.9, 0.7] })),

  swamp("createSwampBankLitterProp"),
  swamp("createSwampDriftLogProp", { act: (log, t) => log.update(t), times: [0, 2] }),

  swarm("createInsectSwarm", { act: (bees, t) => bees.update(t), times: [0.3, 1], ground: false }),
  swarm("createTrafficFlow", {
    args: () => [
      [{ x: -1.8, dirZ: 1, zMin: -16, zMax: 16, speed: 8, count: 3 }, { x: 1.8, dirZ: -1, zMin: -16, zMax: 16, speed: 8, count: 3 }],
      [0xb8322c, 0xdfe3e6, 0x2f5f9e].map(car),
    ],
    act: (flow, t) => flow.update(t),
    times: [0, 0.8],
  }),
  swarm("createFishSchool", { act: (fish, t) => fish.update(t), times: [0.5, 1.5], ground: false }),

  ...(["createStreetSign", "createRoofKit", "createModularBuilding", "createTownBlock", "createShopfront", "createStreetFrontage", "createGarbagePoint", "createColonialBarracks", "createRooftopPergola", "createPhotoFacadeBuilding", "createCitySkylineStrip"] as const).map((name) => urban(name)),
  urban("createNightSkyline", { act: (city, t) => city.update(t), times: [0, 2] }),
  ...(["wood", "brick", "stucco"] as const).map((style) => urban("createSuburbanHouse", { as: style, args: () => [{ style }] })),

  wildlife("createProceduralBird", { act: (bird, t) => bird.pose(t, t > 0 ? 1 : 0), times: [0, 0.6] }),
];
