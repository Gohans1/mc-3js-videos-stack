import { afterEach, describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { connectCameraLabAgent } from "../agent";
import { PRESET_BY_ID, PRESETS, resolveParams } from "../presets";
import {
  type CameraLabState,
  DEFAULT_PRESET_ID,
  DEFAULT_SKY_PRESET,
  SKY_PRESETS,
} from "../types";
import { AssetsPanel } from "./AssetsPanel";
import { CatalogPanel } from "./CatalogPanel";
import { DancesPanel } from "./DancesPanel";
import { MobileParamDrawer } from "./MobileParamDrawer";
import { DesktopAdjustPanel, ParamSlidersBody } from "./ParamControls";
import { ScrubBar } from "./ScrubBar";
import { TopBar } from "./TopBar";
import { createTestEngine } from "./testEngine";

const collectMarkupLabels = async (html: string) => {
  const ariaLabels: string[] = [];
  const slots = new Set<string>();
  const rewriter = new HTMLRewriter()
    .on("[aria-label]", {
      element(el) {
        const val = el.getAttribute("aria-label");
        if (val !== null) ariaLabels.push(val);
      },
    })
    .on("[data-slot]", {
      element(el) {
        const slot = el.getAttribute("data-slot");
        if (slot) slots.add(slot);
      },
    });
  await rewriter.transform(new Response(html)).text();
  return { ariaLabels, slots };
};

describe("Camera Lab 3-Domain UI Labels & WebMCP Bridge", () => {
  const globalAny = globalThis as unknown as { document?: unknown };
  const originalDocument = globalAny.document;

  afterEach(() => {
    if (originalDocument === undefined) {
      delete globalAny.document;
    } else {
      globalAny.document = originalDocument;
    }
  });

  test("renders Camera, Dances, and Assets views with unique non-empty ui-sdk labels", async () => {
    const engine = createTestEngine();
    const preset = PRESET_BY_ID[DEFAULT_PRESET_ID];
    const params = resolveParams(preset);
    const defaultSky = SKY_PRESETS[DEFAULT_SKY_PRESET];
    const noop = () => {};
    const sharedTopBar = {
      sidebarCollapsed: false,
      viewMode: "split" as const,
      compareEnabled: false,
      compareId: null,
      guides: preset.guides,
      loop: true,
      flySpeed: 10.89,
      copiedPrompt: false,
      assetCutaway: true,
      assetSupportsCutaway: false,
      skyPreset: DEFAULT_SKY_PRESET,
      sunAzimuth: defaultSky.sunAzimuth,
      sunElevation: defaultSky.sunElevation,
      exposure: defaultSky.exposure,
      onExpandSidebar: noop,
      onViewModeChange: noop,
      onCompareToggle: noop,
      onCompareTargetChange: noop,
      onGuidesChange: noop,
      onLoopToggle: noop,
      onFlySpeedChange: noop,
      onAssetCutawayToggle: noop,
      onResetStageView: noop,
      onSkyPresetChange: noop,
      onSunAzimuthChange: noop,
      onSunElevationChange: noop,
      onExposureChange: noop,
      onResetSky: noop,
      onCopyPrompt: noop,
      onCopyActiveId: noop,
      onCopySnippet: noop,
      onCopyJson: noop,
    };

    const camHtml = renderToStaticMarkup(
      createElement(
        "div",
        null,
        createElement(TopBar, {
          ...sharedTopBar,
          domain: "camera",
          activeItemLabel: preset.label,
          compareEnabled: true,
          compareId: "dolly-in",
        }),
        createElement(ScrubBar, {
          domain: "camera",
          engine,
          preset,
          params,
          durationSec: preset.durationSec,
          playing: true,
          playbackRate: 1,
          onTogglePlay: noop,
          onCycleRate: noop,
        }),
        createElement(CatalogPanel, {
          activeId: preset.id,
          compareEnabled: true,
          compareId: "dolly-in",
          tier: "all",
          category: "all",
          subtopic: "all",
          onTierChange: noop,
          onCategoryChange: noop,
          onSubtopicChange: noop,
          onSelectPreset: noop,
        }),
        createElement(DesktopAdjustPanel, { preset, params, onChangeParam: noop, onReset: noop }),
        createElement(ParamSlidersBody, { preset, params, onChangeParam: noop, onReset: noop }),
        createElement(MobileParamDrawer, { preset, params, onChangeParam: noop, onReset: noop }),
      ),
    );
    const camRes = await collectMarkupLabels(camHtml);
    expect(camRes.slots.has("slider")).toBe(true);
    expect(camRes.slots.has("segmented-control")).toBe(true);
    expect(camRes.slots.has("tabs")).toBe(true);
    expect(new Set(camRes.ariaLabels).size).toBe(camRes.ariaLabels.length);
    expect(camRes.ariaLabels).toContain("Sky and Lighting");
    expect(camRes.ariaLabels).toContain("Search Camera Shots");
    expect(camHtml).toContain("/thumbs/camera/dolly-zoom.webp");
    for (const p of PRESETS) expect(camRes.ariaLabels).toContain(p.label);

    const dancesHtml = renderToStaticMarkup(
      createElement(
        "div",
        null,
        createElement(TopBar, {
          ...sharedTopBar,
          sidebarCollapsed: true,
          domain: "dances",
          activeItemLabel: "Default Dance",
        }),
        createElement(DancesPanel, {
          activeId: "default",
          danceLoading: false,
          onSelectDance: noop,
          onPrefetchDance: noop,
        }),
      ),
    );
    const danceRes = await collectMarkupLabels(dancesHtml);
    expect(new Set(danceRes.ariaLabels).size).toBe(danceRes.ariaLabels.length);
    expect(danceRes.ariaLabels).toContain("Default Dance");
    expect(danceRes.ariaLabels).toContain("Sky and Lighting");
    expect(danceRes.ariaLabels).toContain("Expand Sidebar");
    expect(danceRes.ariaLabels).not.toContain("Dance Angle");
    expect(dancesHtml).toContain("/thumbs/dances/default.webp");

    const assetsHtml = renderToStaticMarkup(
      createElement(
        "div",
        null,
        createElement(TopBar, {
          ...sharedTopBar,
          domain: "assets",
          activeItemLabel: "Executive Office",
          assetSupportsCutaway: true,
        }),
        createElement(AssetsPanel, {
          activeId: "set-executive-office",
          assetLoading: false,
          assetTelemetry: null,
          copiedSnippet: false,
          onSelectAsset: noop,
          onPrefetchAsset: noop,
          onCopySnippet: noop,
        }),
        createElement(ScrubBar, {
          domain: "assets",
          engine,
          preset,
          params,
          durationSec: 4,
          playing: true,
          playbackRate: 1,
          hasAssetAnimation: true,
          onTogglePlay: noop,
          onCycleRate: noop,
        }),
      ),
    );
    const assetRes = await collectMarkupLabels(assetsHtml);
    expect(new Set(assetRes.ariaLabels).size).toBe(assetRes.ariaLabels.length);
    expect(assetRes.ariaLabels).toContain("Executive Office");
    expect(assetRes.ariaLabels).toContain("Cutaway Roof");
    expect(assetRes.ariaLabels).toContain("Sky and Lighting");
    expect(assetRes.ariaLabels).not.toContain("Asset Angle");
    expect(assetRes.slots.has("slider")).toBe(false);
    expect(assetsHtml).toContain("Live loop");
    expect(assetsHtml).toContain("/thumbs/assets/set-executive-office.webp");
  });

  test("registers WebMCP showcase domain, dances, assets, and capture tools", async () => {
    globalAny.document = {};
    const engine = createTestEngine();
    let exposedAgent: unknown = null;
    const disconnectNoMcp = connectCameraLabAgent(() => engine, (a) => {
      exposedAgent = a;
    });
    expect(exposedAgent).toBeTruthy();
    disconnectNoMcp();

    const tools = new Map<string, { execute: (input: Record<string, unknown>) => Promise<unknown> }>();
    let waitedReady: Promise<unknown> | null = null;
    globalAny.document = {
      modelContext: {
        registerTool: async (tool: {
          name: string;
          execute: (input: Record<string, unknown>) => Promise<unknown>;
        }) => {
          tools.set(tool.name, tool);
        },
        waitForToolsUntil: (p: Promise<unknown>) => {
          waitedReady = p;
        },
      },
    };

    const disconnect = connectCameraLabAgent(() => engine);
    if (waitedReady) await waitedReady;

    for (const name of [
      "set_showcase_domain",
      "list_camera_presets",
      "set_camera_shot",
      "list_dances",
      "set_dance",
      "list_assets",
      "set_asset",
      "list_sky_presets",
      "set_sky",
      "get_camera_state",
      "capture_camera_frame",
    ]) {
      expect(tools.has(name)).toBe(true);
    }

    const skyList = (await tools.get("list_sky_presets")!.execute({})) as {
      defaultPreset: string;
      presets: { id: string }[];
    };
    expect(skyList.defaultPreset).toBe("morning");
    expect(skyList.presets.length).toBe(8);

    let skyBatchCalls = 0;
    const origSetSkyState = engine.setSkyState;
    engine.setSkyState = (patch) => {
      skyBatchCalls += 1;
      origSetSkyState(patch);
    };

    const setSkyRes = (await tools.get("set_sky")!.execute({
      skyPreset: "golden",
      sunAzimuth: 210,
      sunElevation: 15,
      exposure: 1.2,
    })) as { ok: boolean; state: CameraLabState; hash: string };
    expect(skyBatchCalls).toBe(1);
    expect(setSkyRes.ok).toBe(true);
    expect(setSkyRes.state.skyPreset).toBe("golden");
    expect(setSkyRes.state.sunAzimuth).toBe(210);
    expect(setSkyRes.state.sunElevation).toBe(15);
    expect(setSkyRes.state.exposure).toBe(1.2);
    expect(setSkyRes.hash).toContain("sky=golden");

    const dancesRes = (await tools.get("list_dances")!.execute({})) as { count: number };
    expect(dancesRes.count).toBe(17);

    const setDanceRes = (await tools.get("set_dance")!.execute({
      danceId: "floss",
      angle: "front",
      t: 0.5,
    })) as { ok: boolean; state: CameraLabState };
    expect(setDanceRes.ok).toBe(true);
    expect(setDanceRes.state.domain).toBe("dances");
    expect(setDanceRes.state.danceId).toBe("floss");

    const assetsRes = (await tools.get("list_assets")!.execute({})) as { count: number };
    expect(assetsRes.count).toBe(111);

    const setAssetRes = (await tools.get("set_asset")!.execute({
      assetId: "set-park",
      angle: "top",
      cutaway: false,
    })) as { ok: boolean; state: CameraLabState };
    expect(setAssetRes.ok).toBe(true);
    expect(setAssetRes.state.domain).toBe("assets");
    expect(setAssetRes.state.assetId).toBe("set-park");

    const frame = (await tools.get("capture_camera_frame")!.execute({ width: 640, height: 360 })) as {
      width: number;
      height: number;
      dataUrl: string;
    };
    expect(frame.width).toBe(640);
    expect(frame.dataUrl.startsWith("data:image/png")).toBe(true);

    disconnect();
  });
});
