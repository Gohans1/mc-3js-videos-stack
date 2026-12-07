export const ZOOM_DECAY = 20.0;
export const MAX_DT = 0.05;
export const ZOOMING_REL_EPS = 0.001;
export const PPS_SNAP_REL_EPS = 0.0005;
export const SCROLL_SNAP_PX = 0.05;

export interface ZoomAnchor {
  anchorT: number;
  anchorNormX: number;
}

export interface ZoomBounds {
  width: number;
  duration: number;
  minSpan: number;
}

export interface ZoomState {
  active: boolean;
  pps: number;
  targetPps: number;
  scroll: number;
  targetScroll: number;
  width: number;
  anchor: ZoomAnchor | null;
}

export interface ZoomStepResult {
  active: boolean;
  settled: boolean;
  zooming: boolean;
  span: number;
  scroll: number;
  pps: number;
  targetSpan: number;
  targetScroll: number;
}

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

export const createZoomState = (): ZoomState => ({
  active: false,
  pps: 0,
  targetPps: 0,
  scroll: 0,
  targetScroll: 0,
  width: 0,
  anchor: null,
});

export const wheelZoomFactor = (deltaY: number, deltaMode: number): number => {
  const scale = deltaMode === 1 ? 33 : deltaMode === 2 ? 300 : 1;
  const deltaPx = deltaY * scale;
  if (!Number.isFinite(deltaPx) || deltaPx === 0) return 1;
  const coeff = Math.abs(deltaPx) < 40 ? 0.01 : 0.0024;
  return clamp(Math.exp(-deltaPx * coeff), 0.5, 2.0);
};

const ppsLimits = (bounds: ZoomBounds) => {
  const safeWidth = bounds.width > 0 && Number.isFinite(bounds.width) ? bounds.width : 1000;
  const minSpan = bounds.minSpan > 0 && Number.isFinite(bounds.minSpan) ? bounds.minSpan : 0.04;
  const duration =
    bounds.duration > 0 && Number.isFinite(bounds.duration) ? bounds.duration : minSpan;
  const maxSpan = Math.max(minSpan, duration);
  return {
    safeWidth,
    minSpan,
    duration,
    maxSpan,
    minPps: safeWidth / maxSpan,
    maxPps: safeWidth / minSpan,
  };
};

const maxScrollFor = (duration: number, span: number) => Math.max(0, duration - span);

const syncWidth = (state: ZoomState, safeWidth: number, minPps: number, maxPps: number) => {
  if (state.width > 0 && state.width !== safeWidth) {
    const ratio = safeWidth / state.width;
    state.pps *= ratio;
    state.targetPps *= ratio;
  }
  state.width = safeWidth;
  state.pps = clamp(state.pps, minPps, maxPps);
  state.targetPps = clamp(state.targetPps, minPps, maxPps);
};

const ensureInitialized = (
  state: ZoomState,
  currentSpan: number,
  currentScroll: number,
  limits: ReturnType<typeof ppsLimits>,
) => {
  if (!state.active || state.pps <= 0 || state.width <= 0) {
    const span = clamp(
      currentSpan > 0 && Number.isFinite(currentSpan) ? currentSpan : limits.maxSpan,
      limits.minSpan,
      limits.maxSpan,
    );
    const pps = clamp(limits.safeWidth / span, limits.minPps, limits.maxPps);
    const scroll = clamp(currentScroll, 0, maxScrollFor(limits.duration, limits.safeWidth / pps));
    state.pps = pps;
    state.targetPps = pps;
    state.scroll = scroll;
    state.targetScroll = scroll;
    state.width = limits.safeWidth;
    return;
  }
  syncWidth(state, limits.safeWidth, limits.minPps, limits.maxPps);
};

const settleIfClose = (state: ZoomState, limits: ReturnType<typeof ppsLimits>) => {
  const ppsDone = Math.abs(state.pps - state.targetPps) / state.targetPps < PPS_SNAP_REL_EPS;
  if (ppsDone) {
    state.pps = state.targetPps;
    if (state.anchor !== null) {
      const span = limits.safeWidth / state.pps;
      state.scroll = clamp(
        state.anchor.anchorT - state.anchor.anchorNormX * span,
        0,
        maxScrollFor(limits.duration, span),
      );
      state.targetScroll = state.scroll;
    }
  }
  const scrollDone = Math.abs(state.scroll - state.targetScroll) * state.pps < SCROLL_SNAP_PX;
  if (scrollDone) state.scroll = state.targetScroll;
  if (ppsDone && scrollDone) {
    state.active = false;
    state.anchor = null;
  }
};

const toResult = (
  state: ZoomState,
  limits: ReturnType<typeof ppsLimits>,
  zooming: boolean,
): ZoomStepResult => ({
  active: state.active,
  settled: !state.active,
  zooming,
  span: limits.safeWidth / state.pps,
  scroll: state.scroll,
  pps: state.pps,
  targetSpan: limits.safeWidth / state.targetPps,
  targetScroll: state.targetScroll,
});

export const zoomAtCursor = (
  state: ZoomState,
  opts: {
    ppsFactor: number;
    anchorNormX: number;
    currentSpan: number;
    currentScroll: number;
    bounds: ZoomBounds;
    reducedMotion?: boolean;
  },
): ZoomStepResult => {
  const limits = ppsLimits(opts.bounds);
  ensureInitialized(state, opts.currentSpan, opts.currentScroll, limits);
  const normX = clamp(opts.anchorNormX, 0, 1);
  const visibleSpan = limits.safeWidth / state.pps;
  const anchorT = clamp(state.scroll + normX * visibleSpan, 0, limits.duration);
  const nextTargetPps = clamp(state.targetPps * opts.ppsFactor, limits.minPps, limits.maxPps);
  const targetSpan = limits.safeWidth / nextTargetPps;
  const targetScroll = clamp(
    anchorT - normX * targetSpan,
    0,
    maxScrollFor(limits.duration, targetSpan),
  );
  state.targetPps = nextTargetPps;
  state.targetScroll = targetScroll;
  state.anchor = { anchorT, anchorNormX: normX };
  state.active = true;
  if (opts.reducedMotion) {
    state.pps = state.targetPps;
    state.scroll = state.targetScroll;
    state.anchor = null;
    state.active = false;
    return toResult(state, limits, false);
  }
  settleIfClose(state, limits);
  const zooming = Math.abs(state.pps - state.targetPps) / state.targetPps > ZOOMING_REL_EPS;
  return toResult(state, limits, zooming);
};

export const zoomAboutPlayhead = (
  state: ZoomState,
  opts: {
    ppsFactor?: number;
    targetSpan?: number;
    targetScroll?: number;
    playheadT: number;
    currentSpan: number;
    currentScroll: number;
    bounds: ZoomBounds;
    reducedMotion?: boolean;
  },
): ZoomStepResult => {
  const limits = ppsLimits(opts.bounds);
  ensureInitialized(state, opts.currentSpan, opts.currentScroll, limits);
  const oldTargetPps = state.targetPps;
  const oldTargetSpan = limits.safeWidth / oldTargetPps;
  const oldTargetScroll = state.targetScroll;
  const nextTargetPps =
    opts.ppsFactor !== undefined
      ? clamp(oldTargetPps * opts.ppsFactor, limits.minPps, limits.maxPps)
      : clamp(
          limits.safeWidth / clamp(opts.targetSpan ?? oldTargetSpan, limits.minSpan, limits.maxSpan),
          limits.minPps,
          limits.maxPps,
        );
  const targetSpan = limits.safeWidth / nextTargetPps;
  let targetScroll: number;
  if (opts.targetScroll !== undefined) {
    targetScroll = clamp(opts.targetScroll, 0, maxScrollFor(limits.duration, targetSpan));
  } else {
    const visible =
      opts.playheadT >= oldTargetScroll - 1e-9 &&
      opts.playheadT <= oldTargetScroll + oldTargetSpan + 1e-9;
    const xNorm =
      visible && oldTargetSpan > 0
        ? clamp((opts.playheadT - oldTargetScroll) / oldTargetSpan, 0, 1)
        : 0.5;
    targetScroll = clamp(
      opts.playheadT - xNorm * targetSpan,
      0,
      maxScrollFor(limits.duration, targetSpan),
    );
  }
  state.targetPps = nextTargetPps;
  state.targetScroll = targetScroll;
  state.anchor = null;
  state.active = true;
  if (opts.reducedMotion) {
    state.pps = state.targetPps;
    state.scroll = state.targetScroll;
    state.active = false;
    return toResult(state, limits, false);
  }
  settleIfClose(state, limits);
  const zooming = Math.abs(state.pps - state.targetPps) / state.targetPps > ZOOMING_REL_EPS;
  return toResult(state, limits, zooming);
};

export const zoomImmediate = (
  state: ZoomState,
  opts: {
    targetSpan: number;
    targetScroll: number;
    bounds: ZoomBounds;
  },
): ZoomStepResult => {
  const limits = ppsLimits(opts.bounds);
  const span = clamp(opts.targetSpan, limits.minSpan, limits.maxSpan);
  const pps = clamp(limits.safeWidth / span, limits.minPps, limits.maxPps);
  const resolvedSpan = limits.safeWidth / pps;
  const scroll = clamp(opts.targetScroll, 0, maxScrollFor(limits.duration, resolvedSpan));
  state.active = false;
  state.anchor = null;
  state.width = limits.safeWidth;
  state.pps = pps;
  state.targetPps = pps;
  state.scroll = scroll;
  state.targetScroll = scroll;
  return toResult(state, limits, false);
};

export const cancelZoom = (state: ZoomState) => {
  state.active = false;
  state.anchor = null;
  state.targetPps = state.pps;
  state.targetScroll = state.scroll;
};

export const stepZoom = (
  state: ZoomState,
  dt: number,
  bounds: ZoomBounds,
  reducedMotion = false,
): ZoomStepResult => {
  const limits = ppsLimits(bounds);
  syncWidth(state, limits.safeWidth, limits.minPps, limits.maxPps);
  if (!state.active) return toResult(state, limits, false);
  const clampedDt = Math.max(0, Math.min(Number.isFinite(dt) ? dt : 0, MAX_DT));
  const k = reducedMotion ? 1.0 : 1.0 - Math.exp(-clampedDt * ZOOM_DECAY);
  const zooming = Math.abs(state.pps - state.targetPps) / state.targetPps > ZOOMING_REL_EPS;
  state.pps = clamp(state.pps + (state.targetPps - state.pps) * k, limits.minPps, limits.maxPps);
  const span = limits.safeWidth / state.pps;
  const targetSpan = limits.safeWidth / state.targetPps;
  if (state.anchor !== null) {
    state.scroll = clamp(
      state.anchor.anchorT - state.anchor.anchorNormX * span,
      0,
      maxScrollFor(limits.duration, span),
    );
    state.targetScroll = clamp(
      state.anchor.anchorT - state.anchor.anchorNormX * targetSpan,
      0,
      maxScrollFor(limits.duration, targetSpan),
    );
  } else {
    state.scroll = clamp(
      state.scroll + (state.targetScroll - state.scroll) * k,
      0,
      maxScrollFor(limits.duration, span),
    );
    state.targetScroll = clamp(state.targetScroll, 0, maxScrollFor(limits.duration, targetSpan));
  }
  settleIfClose(state, limits);
  return toResult(state, limits, zooming);
};
