import { createAgent, registerTools } from "@ui-sdk/react/agent";

import { defaultSkyStateForPreset, serializeSkyManifest } from "./engine/skyRig";
import { serializePresetsManifest } from "./presets";
import {
  type ActiveDomainId,
  type AssetAnglePreset,
  type CameraLabEngineApi,
  type DanceAnglePreset,
  EXPOSURE_RANGE,
  type ParamKey,
  SKY_PRESET_IDS,
  type SkyPresetId,
  type SkyState,
  SUN_AZIMUTH_RANGE,
  SUN_ELEVATION_RANGE,
  type ViewMode,
} from "./types";
import { serializeUrlHash } from "./urlState";

interface ModelContextTool<T = unknown> {
  name: string;
  description: string;
  inputSchema: object;
  annotations: { readOnlyHint: boolean; untrustedContentHint: boolean };
  execute: (input: T) => Promise<unknown>;
}

interface ModelContext {
  registerTool<T>(tool: ModelContextTool<T>, options: { signal: AbortSignal }): void | Promise<void>;
  waitForToolsUntil?: (ready: Promise<unknown>) => void;
}

interface SetDomainInput {
  domain: ActiveDomainId;
}

interface SetShotInput {
  presetId?: string;
  t?: number;
  playing?: boolean;
  loop?: boolean;
  viewMode?: ViewMode;
  compareEnabled?: boolean;
  compareId?: string | null;
  params?: Partial<Record<ParamKey, number>>;
}

interface SetDanceInput {
  danceId?: string;
  angle?: DanceAnglePreset;
  t?: number;
  playing?: boolean;
  loop?: boolean;
}

interface SetAssetInput {
  assetId?: string;
  angle?: AssetAnglePreset;
  cutaway?: boolean;
  playing?: boolean;
}

interface CaptureFrameInput {
  t?: number;
  width?: number;
  height?: number;
  mime?: string;
}

interface SetSkyInput {
  skyPreset?: SkyPresetId;
  sunAzimuth?: number;
  sunElevation?: number;
  exposure?: number;
  reset?: boolean;
}

export function connectCameraLabAgent(
  getEngine: () => CameraLabEngineApi | null,
  onAgentReady?: (agent: ReturnType<typeof createAgent>) => void,
) {
  const agent = createAgent();
  onAgentReady?.(agent);

  const context = (document as Document & { modelContext?: ModelContext }).modelContext;
  const controller = new AbortController();
  let unregisterUiSdk: (() => void) | null = null;

  if (context?.registerTool) {
    unregisterUiSdk = registerTools(agent, { allow: () => true });

    const requireEngine = (): CameraLabEngineApi => {
      const api = getEngine();
      if (!api) throw new Error("Camera Lab engine is not mounted yet.");
      return api;
    };

    const options = { signal: controller.signal };
    const registerAll = async () => {
      await context.registerTool<SetDomainInput>(
        {
          name: "set_showcase_domain",
          description: "Switch the active showcase domain between camera, dances, assets, and worlds.",
          inputSchema: {
            type: "object",
            properties: {
              domain: { type: "string", enum: ["camera", "dances", "assets", "worlds"] },
            },
            required: ["domain"],
            additionalProperties: false,
          },
          annotations: { readOnlyHint: false, untrustedContentHint: false },
          execute: async (input) => {
            const api = requireEngine();
            await api.setDomain(input.domain);
            const state = api.getState();
            return {
              ok: true,
              state,
              telemetry: api.getTelemetry(),
              hash: serializeUrlHash(state),
            };
          },
        },
        options,
      );

      await context.registerTool(
        {
          name: "list_camera_presets",
          description:
            "List all 50 cinematography presets, 6 categories, parameter ranges, and 5-zone stage coordinates.",
          inputSchema: { type: "object", properties: {}, additionalProperties: false },
          annotations: { readOnlyHint: true, untrustedContentHint: false },
          execute: async () => serializePresetsManifest(),
        },
        options,
      );

      await context.registerTool<SetShotInput>(
        {
          name: "set_camera_shot",
          description:
            "Select a camera preset, scrub time t (0..1), toggle loop, switch Cam/Split/3D view mode, toggle A/B compare, or adjust lens/framing parameters.",
          inputSchema: {
            type: "object",
            properties: {
              presetId: { type: "string" },
              t: { type: "number", minimum: 0, maximum: 1 },
              playing: { type: "boolean" },
              loop: { type: "boolean" },
              viewMode: { type: "string", enum: ["cam", "split", "director"] },
              compareEnabled: { type: "boolean" },
              compareId: { type: "string" },
              params: { type: "object", additionalProperties: { type: "number" } },
            },
            additionalProperties: false,
          },
          annotations: { readOnlyHint: false, untrustedContentHint: false },
          execute: async (input) => {
            const api = requireEngine();
            if (api.getState().domain !== "camera") {
              await api.setDomain("camera");
            }
            if (input.presetId) api.selectPreset(input.presetId);
            if (typeof input.loop === "boolean") api.setLoop(input.loop);
            if (typeof input.playing === "boolean") api.setPlaying(input.playing);
            if (typeof input.t === "number") api.seek(input.t);
            if (input.viewMode) api.setViewMode(input.viewMode);
            if (typeof input.compareEnabled === "boolean" || input.compareId !== undefined) {
              const cur = api.getState();
              api.setCompare(
                input.compareEnabled ?? cur.compareEnabled,
                input.compareId === undefined ? cur.compareId : input.compareId,
              );
            }
            if (input.params) {
              for (const [k, v] of Object.entries(input.params)) {
                if (typeof v === "number") api.setParam(k as ParamKey, v);
              }
            }
            return {
              ok: true,
              state: api.getState(),
              prompt: api.getDirectorPrompt(),
              spec: api.getStructuredSpec(),
            };
          },
        },
        options,
      );

      await context.registerTool(
        {
          name: "list_dances",
          description: "List all 17 pre-baked dance animations (16 Fortnite emotes plus the real-actor dance outro) with tier, BPM, duration, and credits.",
          inputSchema: { type: "object", properties: {}, additionalProperties: false },
          annotations: { readOnlyHint: true, untrustedContentHint: false },
          execute: async () => {
            const mod = await import("./dances/catalog.generated");
            return {
              version: 1,
              defaultDanceId: mod.DEFAULT_DANCE_ID,
              count: mod.DANCE_CATALOG.length,
              dances: mod.DANCE_CATALOG,
            };
          },
        },
        options,
      );

      await context.registerTool<SetDanceInput>(
        {
          name: "set_dance",
          description:
            "Switch to the Dances domain, load a dance clip by ID (awaiting binary decode), set camera angle, scrub t, or toggle play/loop.",
          inputSchema: {
            type: "object",
            properties: {
              danceId: { type: "string" },
              angle: { type: "string", enum: ["front", "three-quarter", "side", "full"] },
              t: { type: "number", minimum: 0, maximum: 1 },
              playing: { type: "boolean" },
              loop: { type: "boolean" },
            },
            additionalProperties: false,
          },
          annotations: { readOnlyHint: false, untrustedContentHint: false },
          execute: async (input) => {
            const api = requireEngine();
            if (input.danceId) {
              await api.selectDance(input.danceId);
            } else if (api.getState().domain !== "dances") {
              await api.setDomain("dances");
            }
            if (input.angle) api.setDanceAngle(input.angle);
            if (typeof input.loop === "boolean") api.setLoop(input.loop);
            if (typeof input.playing === "boolean") api.setPlaying(input.playing);
            if (typeof input.t === "number") api.seek(input.t);
            const state = api.getState();
            return {
              ok: true,
              state,
              telemetry: api.getTelemetry(),
              hash: serializeUrlHash(state),
            };
          },
        },
        options,
      );

      await context.registerTool(
        {
          name: "list_assets",
          description:
            "List all sets (whole places) and individual props from film-props with categories and import snippets.",
          inputSchema: { type: "object", properties: {}, additionalProperties: false },
          annotations: { readOnlyHint: true, untrustedContentHint: false },
          execute: async () => {
            const mod = await import("./assets/catalog");
            return mod.serializeAssetsManifest();
          },
        },
        options,
      );

      await context.registerTool<SetAssetInput>(
        {
          name: "set_asset",
          description:
            "Switch to the Assets domain, load a set (whole place) or prop (awaiting build), set camera angle, cutaway roof, or animation playback.",
          inputSchema: {
            type: "object",
            properties: {
              assetId: { type: "string" },
              angle: { type: "string", enum: ["three-quarter", "front", "side", "top"] },
              cutaway: { type: "boolean" },
              playing: { type: "boolean" },
            },
            additionalProperties: false,
          },
          annotations: { readOnlyHint: false, untrustedContentHint: false },
          execute: async (input) => {
            const api = requireEngine();
            if (input.assetId) {
              await api.selectAsset(input.assetId);
            } else if (api.getState().domain !== "assets") {
              await api.setDomain("assets");
            }
            if (input.angle) api.setAssetAngle(input.angle);
            if (typeof input.cutaway === "boolean") api.setAssetCutaway(input.cutaway);
            if (typeof input.playing === "boolean") api.setPlaying(input.playing);
            const state = api.getState();
            return {
              ok: true,
              state,
              telemetry: api.getTelemetry(),
              hash: serializeUrlHash(state),
            };
          },
        },
        options,
      );

      await context.registerTool(
        {
          name: "list_sky_presets",
          description:
            "List all 8 sky & time-of-day lighting presets (morning, dawn, noon, golden, sunset, twilight, night, studio) with default sun angles and exposure ranges.",
          inputSchema: { type: "object", properties: {}, additionalProperties: false },
          annotations: { readOnlyHint: true, untrustedContentHint: false },
          execute: async () => serializeSkyManifest(),
        },
        options,
      );

      await context.registerTool<SetSkyInput>(
        {
          name: "set_sky",
          description:
            "Configure the physical sky & time-of-day lighting across Camera, Dances, and Assets (preset, sun azimuth 0..360, sun elevation -10..88, exposure 0.5..2.0, or reset).",
          inputSchema: {
            type: "object",
            properties: {
              skyPreset: { type: "string", enum: [...SKY_PRESET_IDS] },
              sunAzimuth: {
                type: "number",
                minimum: SUN_AZIMUTH_RANGE.min,
                maximum: SUN_AZIMUTH_RANGE.max,
              },
              sunElevation: {
                type: "number",
                minimum: SUN_ELEVATION_RANGE.min,
                maximum: SUN_ELEVATION_RANGE.max,
              },
              exposure: {
                type: "number",
                minimum: EXPOSURE_RANGE.min,
                maximum: EXPOSURE_RANGE.max,
              },
              reset: { type: "boolean" },
            },
            additionalProperties: false,
          },
          annotations: { readOnlyHint: false, untrustedContentHint: false },
          execute: async (input) => {
            const api = requireEngine();
            const patch: Partial<SkyState> = input.reset ? defaultSkyStateForPreset() : {};
            if (input.skyPreset) patch.skyPreset = input.skyPreset;
            if (typeof input.sunAzimuth === "number") patch.sunAzimuth = input.sunAzimuth;
            if (typeof input.sunElevation === "number") patch.sunElevation = input.sunElevation;
            if (typeof input.exposure === "number") patch.exposure = input.exposure;
            if (Object.keys(patch).length > 0) {
              api.setSkyState(patch);
            }
            const state = api.getState();
            return {
              ok: true,
              state,
              telemetry: api.getTelemetry(),
              hash: serializeUrlHash(state),
            };
          },
        },
        options,
      );

      await context.registerTool(
        {
          name: "get_camera_state",
          description:
            "Read current Studio Hub state across camera/dances/assets, live telemetry, URL hash, director prompt, and structured shot spec.",
          inputSchema: { type: "object", properties: {}, additionalProperties: false },
          annotations: { readOnlyHint: true, untrustedContentHint: false },
          execute: async () => {
            const api = requireEngine();
            const state = api.getState();
            return {
              state,
              telemetry: api.getTelemetry(),
              prompt: api.getDirectorPrompt(),
              spec: api.getStructuredSpec(),
              hash: serializeUrlHash(state),
            };
          },
        },
        options,
      );

      await context.registerTool<CaptureFrameInput>(
        {
          name: "capture_camera_frame",
          description:
            "Capture the active WebGL stage frame as a PNG/WebP data URL along with its actual width, height, and domain telemetry.",
          inputSchema: {
            type: "object",
            properties: {
              t: { type: "number", minimum: 0, maximum: 1 },
              width: { type: "number" },
              height: { type: "number" },
              mime: { type: "string" },
            },
            additionalProperties: false,
          },
          annotations: { readOnlyHint: true, untrustedContentHint: false },
          execute: async (input) => {
            const api = requireEngine();
            if (typeof input?.t === "number") api.seek(input.t);
            const shot = api.captureFrame({
              mime: input?.mime ?? "image/png",
              quality: 0.92,
              width: input?.width,
              height: input?.height,
            });
            return {
              width: shot.width,
              height: shot.height,
              telemetry: api.getTelemetry(),
              dataUrl: shot.dataUrl,
            };
          },
        },
        options,
      );
    };

    const readyPromise = registerAll().catch((error: unknown) => {
      if (!controller.signal.aborted) {
        console.warn("Camera Lab could not register WebMCP tools.", error);
      }
    });
    context.waitForToolsUntil?.(readyPromise);
  }

  return () => {
    controller.abort();
    unregisterUiSdk?.();
  };
}
