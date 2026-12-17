import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, test } from "bun:test";

import { ASSET_BY_ID, buildAssetImportSnippet } from "../assets/catalog";
import {
  CATEGORY_SUBTOPICS,
  PRESET_SUBTOPIC,
  filterPresets,
  groupPresetsByCategory,
} from "../catalogMeta";
import { PRESET_BY_ID, PRESETS, resolveParams } from "../presets";
import {
  type CameraLabState,
  DEFAULT_ASSET_ANGLE,
  DEFAULT_ASSET_ID,
  DEFAULT_DANCE_ANGLE,
  DEFAULT_PRESET_ID,
  DEFAULT_SKY_PRESET,
  DEFAULT_VIEW_MODE,
  SKY_PRESETS,
} from "../types";
import { applyParsedHashState, parseUrlHash, serializeUrlHash } from "../urlState";
import { MOBILE_DRAWER_MODAL_ABOVE, MOBILE_DRAWER_SNAP_POINTS } from "./ParamControls";
import { formatAssetAiCopy, formatDanceAiCopy } from "./aiCopy";
import { createTestEngine } from "./testEngine";
import {
  type LabKeyEventLike,
  createWindowBridge,
  handleLabKeyDown,
  resolveCompareTarget,
} from "./useLabHotkeys";

describe("Camera Lab Navigation, URL State, Snippets & Hotkeys", () => {
  test("maps all 50 presets to valid sub-topics, formats AI snippets, and matches llms.txt bridge", () => {
    for (const preset of PRESETS) {
      const subtopic = PRESET_SUBTOPIC[preset.id];
      expect(subtopic).toBeTruthy();
      expect(CATEGORY_SUBTOPICS[preset.category].map((s) => s.id)).toContain(subtopic);
    }

    expect(filterPresets({ tier: "all", category: "all", subtopic: "all" }).length).toBe(50);
    expect(filterPresets({ tier: "basic", category: "all", subtopic: "all" }).length).toBe(24);
    expect(filterPresets({ tier: "advanced", category: "all", subtopic: "all" }).length).toBe(26);
    expect(groupPresetsByCategory(PRESETS).map((g) => g.order)).toEqual([1, 2, 3, 4, 5, 6]);

    const setMeta = ASSET_BY_ID["set-executive-office"]!;
    const snippet = formatAssetAiCopy(
      setMeta,
      buildAssetImportSnippet(setMeta),
      [8.6, 2.8, 6.6],
    );
    expect(snippet).toContain("Use `createExecutiveOfficeSet` from `film-props/sets/executive-office`");
    expect(snippet).toContain("`packages/film-props/src/sets/executive-office.ts`, 8.60x2.80x6.60 m");

    const danceSnippet = formatDanceAiCopy({
      id: "floss",
      title: "The Floss",
      durationSec: 1.6,
      bpm: 150,
    });
    expect(danceSnippet).toContain("Use Fortnite dance `floss` (The Floss, 1.6s, 150 BPM)");
    expect(danceSnippet).toContain('import { buildFortniteDanceClip, getFortniteDance } from "real-actor/fortnite-dances";');
    expect(danceSnippet).toContain('const clip = buildFortniteDanceClip(rig, getFortniteDance("floss"));');

    const outroSnippet = formatDanceAiCopy({
      id: "dance-outro",
      kind: "dance-outro",
      title: "Dance Outro",
      durationSec: 8.5,
    });
    expect(outroSnippet).toContain("from `real-actor/dance-outro`");
    expect(outroSnippet).toContain("danceOutroCues(outro)");
    expect(outroSnippet).not.toContain("fortnite");

    const llmsText = readFileSync(resolve(import.meta.dir, "../../public/llms.txt"), "utf8");
    const bridgeMatch = /window\.__cameraLab`:\s*`\{([^}]+)\}`/.exec(llmsText);
    expect(bridgeMatch).toBeTruthy();
    const bridge = createWindowBridge(createTestEngine(), {});
    const documentedKeys = bridgeMatch![1]!
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    for (const key of documentedKeys) {
      expect(Object.prototype.hasOwnProperty.call(bridge, key)).toBe(true);
    }
  });

  test("round-trips 3-domain URL hash state with legacy camera and shortcut parsing", () => {
    const preset = PRESET_BY_ID[DEFAULT_PRESET_ID];
    const camState: CameraLabState = {
      domain: "camera",
      presetId: preset.id,
      compareEnabled: true,
      compareId: "dolly-in",
      playing: true,
      loop: false,
      playbackRate: 1,
      t: 0.45,
      viewMode: DEFAULT_VIEW_MODE,
      guides: ["center"],
      theme: "light",
      params: { ...resolveParams(preset), fov: 50, distance: 4.5 },
      danceId: "default",
      danceAngle: DEFAULT_DANCE_ANGLE,
      danceLoading: false,
      assetId: DEFAULT_ASSET_ID,
      assetAngle: DEFAULT_ASSET_ANGLE,
      assetCutaway: true,
      assetLoading: false,
      flySpeed: 10.89,
      moveMode: "creative",
      skyPreset: DEFAULT_SKY_PRESET,
      sunAzimuth: SKY_PRESETS[DEFAULT_SKY_PRESET].sunAzimuth,
      sunElevation: SKY_PRESETS[DEFAULT_SKY_PRESET].sunElevation,
      exposure: SKY_PRESETS[DEFAULT_SKY_PRESET].exposure,
    };

    const camHash = serializeUrlHash(camState);
    expect(camHash).not.toContain("domain=camera");
    expect(camHash).not.toContain("view=split");
    expect(camHash).not.toContain("sky=");
    expect(camHash).toContain("loop=0");
    const parsedCam = parseUrlHash(camHash);
    expect(parsedCam.presetId).toBe(DEFAULT_PRESET_ID);
    expect(parsedCam.compareId).toBe("dolly-in");
    expect(parsedCam.loop).toBe(false);
    expect(parsedCam.params?.fov).toBe(50);

    const skyCamHash = serializeUrlHash({
      ...camState,
      skyPreset: "sunset",
      sunAzimuth: 185,
      sunElevation: 8,
      exposure: 1.35,
    });
    expect(skyCamHash).toContain("sky=sunset");
    expect(skyCamHash).toContain("az=185");
    expect(skyCamHash).toContain("el=8");
    expect(skyCamHash).toContain("exp=1.35");
    const parsedSkyCam = parseUrlHash(skyCamHash);
    expect(parsedSkyCam.skyPreset).toBe("sunset");
    expect(parsedSkyCam.sunAzimuth).toBe(185);
    expect(parsedSkyCam.sunElevation).toBe(8);
    expect(parsedSkyCam.exposure).toBe(1.35);

    const emptyNumericHash = parseUrlHash("#sky=sunset&az=&el=&exp=");
    expect(emptyNumericHash.skyPreset).toBe("sunset");
    expect(emptyNumericHash.sunAzimuth).toBeUndefined();
    expect(emptyNumericHash.sunElevation).toBeUndefined();
    expect(emptyNumericHash.exposure).toBeUndefined();

    const danceHash = serializeUrlHash({
      ...camState,
      domain: "dances",
      danceId: "floss",
      danceAngle: "side",
      playbackRate: 0.5,
      t: 0.4,
      skyPreset: "night",
      sunAzimuth: SKY_PRESETS.night.sunAzimuth,
      sunElevation: SKY_PRESETS.night.sunElevation,
      exposure: SKY_PRESETS.night.exposure,
    });
    const parsedDance = parseUrlHash(danceHash);
    expect(parsedDance.domain).toBe("dances");
    expect(parsedDance.danceId).toBe("floss");
    expect(parsedDance.danceAngle).toBe("side");
    expect(parsedDance.playbackRate).toBe(0.5);
    expect(parsedDance.skyPreset).toBe("night");
    expect(danceHash).not.toContain("az=");
    expect(parseUrlHash("#dance=take-the-l&angle=3q").domain).toBe("dances");
    expect(parseUrlHash("#dance=take-the-l&angle=3q").danceAngle).toBe("three-quarter");

    const assetHash = serializeUrlHash({
      ...camState,
      domain: "assets",
      assetId: "set-apartment-room",
      assetAngle: "top",
      assetCutaway: false,
      skyPreset: "golden",
      sunAzimuth: 120,
      sunElevation: SKY_PRESETS.golden.sunElevation,
      exposure: SKY_PRESETS.golden.exposure,
    });
    const parsedAsset = parseUrlHash(assetHash);
    expect(parsedAsset.domain).toBe("assets");
    expect(parsedAsset.assetId).toBe("set-apartment-room");
    expect(parsedAsset.assetAngle).toBe("top");
    expect(parsedAsset.assetCutaway).toBe(false);
    expect(parsedAsset.skyPreset).toBe("golden");
    expect(parsedAsset.sunAzimuth).toBe(120);
    expect(parseUrlHash("#asset=food-cup-noodle").domain).toBe("assets");
  });

  test("hotkeys handle guards, domain angles, resetStageView, and compare pairing", async () => {
    const engine = createTestEngine();
    engine.setCompare(true, "dolly-in");
    const opts = {
      getEngine: () => engine,
      activePreset: PRESET_BY_ID[DEFAULT_PRESET_ID],
      visiblePresets: PRESETS,
      visibleDanceIds: ["default", "floss"],
      visibleAssetIds: ["set-executive-office", "food-cup-noodle"],
      tier: "all" as const,
      onSetTier: () => {},
      onSetCategory: () => {},
      onSetSubtopic: () => {},
      onCopyPrompt: () => {},
      onToggleTheme: () => {},
    };
    const makeEvt = (over: Partial<LabKeyEventLike>): LabKeyEventLike => ({
      key: "c",
      code: "KeyC",
      timeStamp: 0,
      shiftKey: false,
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      defaultPrevented: false,
      target: null,
      preventDefault: () => {},
      ...over,
    });

    expect(handleLabKeyDown(makeEvt({ ctrlKey: true, key: "c" }), opts)).toBe(false);
    expect(
      handleLabKeyDown(
        makeEvt({ key: " ", code: "Space", target: { tagName: "BUTTON", closest: () => true } }),
        opts,
      ),
    ).toBe(false);

    expect(handleLabKeyDown(makeEvt({ key: "v", code: "KeyV" }), opts)).toBe(true);
    expect(engine.getState().compareEnabled).toBe(false);

    expect(handleLabKeyDown(makeEvt({ key: "w", code: "KeyW" }), opts)).toBe(false);
    expect(engine.isFlying()).toBe(false);

    await engine.setDomain("dances");
    const playingBefore = engine.getState().playing;
    expect(handleLabKeyDown(makeEvt({ key: " ", code: "Space" }), opts)).toBe(true);
    expect(engine.getState().playing).toBe(playingBefore);
    expect(handleLabKeyDown(makeEvt({ key: "d", code: "KeyD" }), opts)).toBe(true);
    expect(engine.getState().theme).toBe("dark");
    expect(engine.isFlying()).toBe(true);
    engine.flightClear();
    expect(engine.isFlying()).toBe(false);
    expect(handleLabKeyDown(makeEvt({ key: "3", code: "Digit3" }), opts)).toBe(true);
    expect(engine.getState().danceAngle).toBe("side");
    expect(handleLabKeyDown(makeEvt({ key: "r", code: "KeyR" }), opts)).toBe(true);
    expect(engine.getResetCount()).toBe(1);

    await engine.setDomain("assets");
    expect(handleLabKeyDown(makeEvt({ key: "4", code: "Digit4" }), opts)).toBe(true);
    expect(engine.getState().assetAngle).toBe("top");

    expect(
      (MOBILE_DRAWER_SNAP_POINTS as readonly number[]).includes(MOBILE_DRAWER_MODAL_ABOVE),
    ).toBe(true);
    for (const preset of PRESETS) {
      expect(resolveCompareTarget(preset, preset.id)).not.toBe(preset.id);
    }
  });

  test("resets omitted optional hash flags losslessly during Back/Forward navigation", async () => {
    const engine = createTestEngine();
    await applyParsedHashState(
      engine,
      "#shot=eye-level&ab=low-angle&view=cam&loop=0&rate=0.5&theme=light",
    );
    expect(engine.getState().compareEnabled).toBe(true);
    expect(engine.getState().viewMode).toBe("cam");
    expect(engine.getState().loop).toBe(false);
    expect(engine.getState().playbackRate).toBe(0.5);
    expect(engine.getState().theme).toBe("dark");

    await applyParsedHashState(engine, "#shot=rack-focus");
    const reset = engine.getState();
    expect(reset.domain).toBe("camera");
    expect(reset.presetId).toBe("rack-focus");
    expect(reset.compareEnabled).toBe(false);
    expect(reset.viewMode).toBe(DEFAULT_VIEW_MODE);
    expect(reset.loop).toBe(true);
    expect(reset.playbackRate).toBe(1);
    expect(reset.theme).toBe("dark");

    const callOrder: string[] = [];
    const origSetSkyState = engine.setSkyState;
    const origSelectAsset = engine.selectAsset;
    engine.setSkyState = (patch) => {
      callOrder.push(`sky:${patch.skyPreset ?? "keep"}`);
      origSetSkyState(patch);
    };
    engine.selectAsset = async (id) => {
      callOrder.push(`asset:${id}`);
      await origSelectAsset(id);
    };

    await applyParsedHashState(
      engine,
      "#domain=assets&asset=set-apartment-room&angle=top&cutaway=0&sky=sunset&az=145&el=6&exp=1.40",
    );
    expect(callOrder).toEqual(["sky:sunset", "asset:set-apartment-room"]);
    expect(engine.getState().assetCutaway).toBe(false);
    expect(engine.getState().assetAngle).toBe("top");
    expect(engine.getState().skyPreset).toBe("sunset");
    expect(engine.getState().sunAzimuth).toBe(145);
    expect(engine.getState().sunElevation).toBe(6);
    expect(engine.getState().exposure).toBe(1.4);

    await applyParsedHashState(engine, "#domain=assets&asset=set-executive-office");
    expect(engine.getState().assetCutaway).toBe(true);
    expect(engine.getState().assetAngle).toBe(DEFAULT_ASSET_ANGLE);
    expect(engine.getState().skyPreset).toBe(DEFAULT_SKY_PRESET);
    expect(engine.getState().sunAzimuth).toBe(SKY_PRESETS[DEFAULT_SKY_PRESET].sunAzimuth);
  });
});
