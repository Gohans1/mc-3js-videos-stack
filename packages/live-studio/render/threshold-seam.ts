import {
  analyzeThresholdSeamPair,
  buildThresholdSeamCameraPairs,
  type RgbaBuffer,
  THRESHOLD_SEAM_EPSILON_M,
  type ThresholdPortalSpec,
  type ThresholdSeamCameraPair,
  type ThresholdSeamCameraPose,
  type ThresholdSeamPairOptions,
  type ThresholdSeamPairResult,
} from "../checks/threshold-seam.ts";
import { canvas as labCanvas, post as labPost } from "./lab";

export interface ThresholdFreeCamera {
  on: boolean;
  p: { x: number; y: number; z: number; set: (x: number, y: number, z: number) => unknown };
  l: { x: number; y: number; z: number; set: (x: number, y: number, z: number) => unknown };
  fov: number;
  roll?: number;
  [key: string]: unknown;
}

export interface ThresholdSeamTools {
  free?: ThresholdFreeCamera;
  scene?: { userData?: Record<string, unknown> };
  post?: {
    opticalFinish?: {
      grain?: number;
      gateWeave?: number;
    } | null;
  };
  portals?: ThresholdPortalSpec[];
  thresholdPortals?: ThresholdPortalSpec[];
}

export type ThresholdSeamRenderLike = ((t: number) => void | Promise<void>) & {
  renderFrame?: (t: number) => void | Promise<void>;
  tools?: ThresholdSeamTools;
};

export interface ThresholdSeamConfig {
  W: number;
  H: number;
  portals?: ThresholdPortalSpec[];
  thresholdPortals?: ThresholdPortalSpec[];
}

export interface ThresholdSeamRunOptions extends ThresholdSeamPairOptions {
  from?: number;
  to?: number;
  t?: number;
  epsilonM?: number;
  lookDistance?: number;
  portals?: ThresholdPortalSpec[];
  pairs?: ThresholdSeamCameraPair[];
  checkHealth?: () => void;
  captureRgba?: () => RgbaBuffer | Promise<RgbaBuffer>;
  capturePose?: (pose: ThresholdSeamCameraPose, t: number) => RgbaBuffer | Promise<RgbaBuffer>;
  post?: (url: string, body: string) => Promise<unknown>;
  emitDiffStill?: boolean;
}

export interface ThresholdSeamPairReport {
  portalName: string;
  direction: "forward" | "reverse";
  t: number;
  epsilonM: number;
  metrics: ThresholdSeamPairResult;
}

export type ThresholdSeamOutputItem = string | { still: string; canvas: HTMLCanvasElement };

function resolvePortals(
  render: ThresholdSeamRenderLike,
  cfg: ThresholdSeamConfig,
  opts: ThresholdSeamRunOptions,
): ThresholdPortalSpec[] {
  if (Array.isArray(opts.portals)) return opts.portals;
  if (Array.isArray(render.tools?.portals)) return render.tools.portals;
  if (Array.isArray(render.tools?.thresholdPortals)) return render.tools.thresholdPortals;
  const userData = render.tools?.scene?.userData;
  if (Array.isArray(userData?.portals)) return userData.portals as ThresholdPortalSpec[];
  if (Array.isArray(userData?.thresholdPortals)) {
    return userData.thresholdPortals as ThresholdPortalSpec[];
  }
  if (Array.isArray(cfg.portals)) return cfg.portals;
  if (Array.isArray(cfg.thresholdPortals)) return cfg.thresholdPortals;
  return [];
}

function applyPoseToFreeCamera(
  free: ThresholdFreeCamera,
  pose: ThresholdSeamCameraPose,
  savedScalars: Record<string, unknown>,
): void {
  if (pose.roll === undefined && !("roll" in savedScalars)) {
    delete free.roll;
  }
  free.on = true;
  if (pose.fov !== undefined) {
    free.fov = pose.fov;
  } else if (typeof savedScalars.fov === "number") {
    free.fov = savedScalars.fov;
  }
  if (pose.roll !== undefined) {
    free.roll = pose.roll;
  } else if ("roll" in savedScalars) {
    free.roll = savedScalars.roll as number | undefined;
  }
  free.p.set(pose.p[0], pose.p[1], pose.p[2]);
  free.l.set(pose.l[0], pose.l[1], pose.l[2]);
}

function createCanvasCapturer(W: number, H: number): () => RgbaBuffer {
  const scratch = document.createElement("canvas");
  scratch.width = W;
  scratch.height = H;
  const ctx = scratch.getContext("2d", { willReadFrequently: true });
  if (!ctx) {
    throw new Error("threshold-seam: unable to acquire 2D readback context");
  }
  const src = (labCanvas as () => HTMLCanvasElement | null)();
  if (!src) {
    throw new Error("threshold-seam: canvas() unavailable");
  }
  return () => {
    ctx.globalCompositeOperation = "copy";
    ctx.drawImage(src, 0, 0, W, H);
    return ctx.getImageData(0, 0, W, H).data;
  };
}

function createDiffCanvas(
  rgbaA: RgbaBuffer,
  rgbaB: RgbaBuffer,
  W: number,
  H: number,
): HTMLCanvasElement | null {
  if (typeof document === "undefined") return null;
  const pic = document.createElement("canvas");
  pic.width = W;
  pic.height = H;
  const ctx = pic.getContext("2d");
  if (!ctx) return null;
  const out = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < out.length; i += 4) {
    out[i] = Math.min(255, Math.abs(rgbaA[i]! - rgbaB[i]!) * 8);
    out[i + 1] = Math.min(255, Math.abs(rgbaA[i + 1]! - rgbaB[i + 1]!) * 8);
    out[i + 2] = Math.min(255, Math.abs(rgbaA[i + 2]! - rgbaB[i + 2]!) * 8);
    out[i + 3] = 255;
  }
  ctx.putImageData(new ImageData(out, W, H), 0, 0);
  return pic;
}

function resolveSampleTime(pair: ThresholdSeamCameraPair, opts: ThresholdSeamRunOptions): number {
  if (typeof pair.t === "number" && Number.isFinite(pair.t)) return pair.t;
  if (typeof opts.t === "number" && Number.isFinite(opts.t)) return opts.t;
  const from = typeof opts.from === "number" && Number.isFinite(opts.from) ? opts.from : 0;
  const to = opts.to;
  if (typeof to === "number" && Number.isFinite(to) && to > from && to < 1e8) {
    return +((from + to) / 2).toFixed(3);
  }
  return from;
}

export async function runThresholdSeamCheck(
  render: ThresholdSeamRenderLike,
  cfg: ThresholdSeamConfig,
  opts: ThresholdSeamRunOptions = {},
): Promise<ThresholdSeamOutputItem[]> {
  const postFn =
    opts.post ?? ((url: string, body: string) => (labPost as (u: string, b: string) => Promise<unknown>)(url, body));
  const checkHealth = opts.checkHealth ?? (() => {});
  const free = render.tools?.free ?? null;

  const pairs: ThresholdSeamCameraPair[] = Array.isArray(opts.pairs)
    ? opts.pairs
    : resolvePortals(render, cfg, opts).flatMap((portal) =>
        buildThresholdSeamCameraPairs(portal, {
          epsilonM: opts.epsilonM,
          lookDistance: opts.lookDistance,
          defaultFov: free?.fov,
        }),
      );

  if (!pairs.length) {
    await postFn(
      "/still/threshold-seam.json",
      JSON.stringify({ status: "skip", epsilonM: opts.epsilonM ?? THRESHOLD_SEAM_EPSILON_M, pairs: [] }, null, 2),
    );
    return [
      "threshold-seam: no room portals declared (set draw.tools.portals or scene.userData.portals)",
    ];
  }

  if (!opts.capturePose && !free) {
    return ["ERROR --check threshold-seam requires draw.tools.free on the film"];
  }

  const draw = render.renderFrame?.bind(render) ?? render;
  const captureRgba = opts.captureRgba ?? (!opts.capturePose ? createCanvasCapturer(cfg.W, cfg.H) : null);

  const savedFree = free
    ? {
        scalars: Object.fromEntries(Object.entries(free).filter(([k]) => k !== "p" && k !== "l")),
        p: [free.p.x, free.p.y, free.p.z] as const,
        l: [free.l.x, free.l.y, free.l.z] as const,
      }
    : null;

  const opticalFinish = render.tools?.post?.opticalFinish ?? null;
  const prevGrain = typeof opticalFinish?.grain === "number" ? opticalFinish.grain : null;
  const prevGateWeave =
    typeof opticalFinish?.gateWeave === "number" && opticalFinish.gateWeave > 0
      ? opticalFinish.gateWeave
      : null;

  const reports: ThresholdSeamPairReport[] = [];
  const diffStills: Array<{ still: string; canvas: HTMLCanvasElement }> = [];
  let maxMean = 0;
  let maxP99 = 0;
  let maxBlock = 0;
  let failedCount = 0;
  let lastHeartbeat = performance.now();

  try {
    if (opticalFinish && prevGrain !== null) opticalFinish.grain = 0;
    if (opticalFinish && prevGateWeave !== null) opticalFinish.gateWeave = 0;

    for (let idx = 0; idx < pairs.length; idx++) {
      const pair = pairs[idx]!;
      const t = resolveSampleTime(pair, opts);

      const grab = async (pose: ThresholdSeamCameraPose): Promise<RgbaBuffer> => {
        if (opts.capturePose) return await opts.capturePose(pose, t);
        applyPoseToFreeCamera(free!, pose, savedFree!.scalars);
        checkHealth();
        await draw(t);
        checkHealth();
        return await captureRgba!();
      };

      const rgbaA = await grab(pair.camA);
      const rgbaB = await grab(pair.camB);

      if (performance.now() - lastHeartbeat >= 2000) {
        lastHeartbeat = performance.now();
        await postFn("/alive", "").catch(() => {});
      }

      const metrics = analyzeThresholdSeamPair(rgbaA, rgbaB, cfg.W, cfg.H, {
        maxMeanLumaDelta: pair.maxMeanLumaDelta ?? opts.maxMeanLumaDelta,
        maxP99Delta: pair.maxP99Delta ?? opts.maxP99Delta,
        maxBlockDelta: pair.maxBlockDelta ?? opts.maxBlockDelta,
        blockSize: opts.blockSize,
      });

      reports.push({
        portalName: pair.portalName,
        direction: pair.direction,
        t,
        epsilonM: pair.epsilonM,
        metrics,
      });

      if (metrics.meanAbsLumaDelta > maxMean) maxMean = metrics.meanAbsLumaDelta;
      if (metrics.p99AbsPixelDelta > maxP99) maxP99 = metrics.p99AbsPixelDelta;
      if (metrics.maxBlockDelta > maxBlock) maxBlock = metrics.maxBlockDelta;

      if (!metrics.pass) {
        failedCount++;
        if (opts.emitDiffStill !== false) {
          const diffCanvas = createDiffCanvas(rgbaA, rgbaB, cfg.W, cfg.H);
          if (diffCanvas) {
            diffStills.push({
              still: `threshold_seam_${idx}_${pair.direction}.png`,
              canvas: diffCanvas,
            });
          }
        }
      }
    }
  } finally {
    if (opticalFinish && prevGrain !== null) opticalFinish.grain = prevGrain;
    if (opticalFinish && prevGateWeave !== null) opticalFinish.gateWeave = prevGateWeave;
    if (free && savedFree) {
      for (const k of Object.keys(free)) {
        if (k !== "p" && k !== "l" && !(k in savedFree.scalars)) delete free[k];
      }
      Object.assign(free, savedFree.scalars);
      free.p.set(savedFree.p[0], savedFree.p[1], savedFree.p[2]);
      free.l.set(savedFree.l[0], savedFree.l[1], savedFree.l[2]);
    }
  }

  const status = failedCount > 0 ? "fail" : "pass";
  const reportedEpsilonM = opts.epsilonM ?? reports[0]?.epsilonM ?? THRESHOLD_SEAM_EPSILON_M;
  await postFn(
    "/still/threshold-seam.json",
    JSON.stringify(
      {
        status,
        epsilonM: reportedEpsilonM,
        totalPairs: reports.length,
        failedCount,
        maxMeanAbsLumaDelta: maxMean,
        maxP99AbsPixelDelta: maxP99,
        maxBlockDelta: maxBlock,
        pairs: reports,
      },
      null,
      2,
    ),
  );

  const out: ThresholdSeamOutputItem[] = [
    `threshold-seam (${reports.length} pairs, ±${(reportedEpsilonM * 1e6).toFixed(0)} µm): ${status.toUpperCase()} — maxMean=${maxMean.toFixed(4)}, maxP99=${maxP99.toFixed(4)}, maxBlock=${maxBlock.toFixed(4)}`,
  ];

  for (const r of reports) {
    if (!r.metrics.pass) {
      out.push(
        `  [FAIL] ${r.portalName} (${r.direction} @ ${r.t.toFixed(2)}s): ${r.metrics.reasons.join(", ")}`,
      );
    }
  }
  for (const pic of diffStills) out.push(pic);

  if (failedCount > 0) {
    out.push(
      `ERROR threshold-seam: ${failedCount}/${reports.length} portal pairs exceeded seam tolerance (renders/threshold-seam.json)`,
    );
  }
  return out;
}

export const thresholdSeamCheck =
  (render: ThresholdSeamRenderLike, cfg: ThresholdSeamConfig, checkHealth: () => void = () => {}) =>
  async (_target = "", from = 0, to = Infinity): Promise<ThresholdSeamOutputItem[]> =>
    runThresholdSeamCheck(render, cfg, { from, to, checkHealth });
