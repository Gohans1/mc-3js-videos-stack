import { describe, expect, test } from "bun:test";

import {
  cancelZoom,
  createZoomState,
  MAX_DT,
  PPS_SNAP_REL_EPS,
  SCROLL_SNAP_PX,
  stepZoom,
  wheelZoomFactor,
  ZOOM_DECAY,
  zoomAboutPlayhead,
  zoomAtCursor,
  zoomImmediate,
} from "../app/timeline/zoom";

const BOUNDS = { width: 1000, duration: 60, minSpan: 0.04 };

describe("wheelZoomFactor", () => {
  test("maps fine trackpad pinch deltas with exp(-deltaPx * 0.01) and exact symmetry", () => {
    const zoomIn = wheelZoomFactor(-12, 0);
    const zoomOut = wheelZoomFactor(12, 0);
    expect(zoomIn).toBeCloseTo(Math.exp(0.12), 10);
    expect(zoomOut).toBeCloseTo(Math.exp(-0.12), 10);
    expect(zoomIn * zoomOut).toBeCloseTo(1, 10);
  });

  test("maps discrete mouse wheel notches with exp(-deltaPx * 0.0024) and exact symmetry", () => {
    const zoomIn = wheelZoomFactor(-100, 0);
    const zoomOut = wheelZoomFactor(100, 0);
    expect(zoomIn).toBeCloseTo(Math.exp(0.24), 10);
    expect(zoomOut).toBeCloseTo(Math.exp(-0.24), 10);
    expect(zoomIn * zoomOut).toBeCloseTo(1, 10);
  });

  test("scales line and page deltaMode units before computing the factor", () => {
    expect(wheelZoomFactor(-3, 1)).toBeCloseTo(wheelZoomFactor(-99, 0), 10);
    expect(wheelZoomFactor(-1, 2)).toBeCloseTo(wheelZoomFactor(-300, 0), 10);
  });

  test("clamps extreme wheel deltas to [0.5, 2.0] and returns 1 for zero or non-finite input", () => {
    expect(wheelZoomFactor(-5000, 0)).toBe(2);
    expect(wheelZoomFactor(5000, 0)).toBe(0.5);
    expect(wheelZoomFactor(0, 0)).toBe(1);
    expect(wheelZoomFactor(Number.NaN, 0)).toBe(1);
  });
});

describe("stepZoom exponential damping", () => {
  test("damps pps linearly in pps space using 1 - exp(-min(dt, 0.05) * 20)", () => {
    const state = createZoomState();
    const initialSpan = 20;
    const initialPps = BOUNDS.width / initialSpan;
    zoomAtCursor(state, {
      ppsFactor: 2,
      anchorNormX: 0.5,
      currentSpan: initialSpan,
      currentScroll: 10,
      bounds: BOUNDS,
    });

    const dt = 1 / 60;
    const step = stepZoom(state, dt, BOUNDS);
    const expectedK = 1 - Math.exp(-dt * ZOOM_DECAY);
    const expectedPps = initialPps + (initialPps * 2 - initialPps) * expectedK;

    expect(step.active).toBe(true);
    expect(step.settled).toBe(false);
    expect(step.pps).toBeCloseTo(expectedPps, 10);
    expect(step.span).toBeCloseTo(BOUNDS.width / expectedPps, 10);
  });

  test("clamps large frame gaps to MAX_DT so tab switches do not teleport", () => {
    const state = createZoomState();
    zoomAtCursor(state, {
      ppsFactor: 2,
      anchorNormX: 0.5,
      currentSpan: 20,
      currentScroll: 10,
      bounds: BOUNDS,
    });

    const step = stepZoom(state, 2.0, BOUNDS);
    const expectedK = 1 - Math.exp(-MAX_DT * ZOOM_DECAY);
    const initialPps = BOUNDS.width / 20;
    const expectedPps = initialPps + initialPps * expectedK;

    expect(step.pps).toBeCloseTo(expectedPps, 10);
    expect(step.settled).toBe(false);
  });

  test("converges monotonically and snaps cleanly within threshold", () => {
    const state = createZoomState();
    zoomAtCursor(state, {
      ppsFactor: 2,
      anchorNormX: 0.5,
      currentSpan: 20,
      currentScroll: 10,
      bounds: BOUNDS,
    });

    let prevPps = state.pps;
    let settledFrame = -1;
    let last = stepZoom(state, 1 / 60, BOUNDS);
    for (let frame = 1; frame <= 60; frame++) {
      expect(last.pps).toBeGreaterThanOrEqual(prevPps);
      expect(last.pps).toBeLessThanOrEqual(state.targetPps + 1e-9);
      prevPps = last.pps;
      if (last.settled) {
        settledFrame = frame;
        break;
      }
      last = stepZoom(state, 1 / 60, BOUNDS);
    }

    expect(settledFrame).toBeGreaterThan(5);
    expect(settledFrame).toBeLessThan(35);
    expect(last.active).toBe(false);
    expect(last.span).toBeCloseTo(10, 10);
    expect(Math.abs(state.pps - state.targetPps) / state.targetPps).toBeLessThan(PPS_SNAP_REL_EPS);
    expect(Math.abs(state.scroll - state.targetScroll) * state.pps).toBeLessThan(SCROLL_SNAP_PX);
  });
});

describe("cursor-anchored zoom", () => {
  test("pins the cursor timestamp with zero horizontal drift on every frame", () => {
    const state = createZoomState();
    const anchorNormX = 0.28;
    const currentScroll = 12;
    const currentSpan = 20;
    const anchorT = currentScroll + anchorNormX * currentSpan;

    zoomAtCursor(state, {
      ppsFactor: 2.5,
      anchorNormX,
      currentSpan,
      currentScroll,
      bounds: BOUNDS,
    });

    for (let frame = 0; frame < 40; frame++) {
      const step = stepZoom(state, 1 / 60, BOUNDS);
      const timeUnderCursor = step.scroll + anchorNormX * step.span;
      expect(Math.abs(timeUnderCursor - anchorT)).toBeLessThan(1e-9);
      if (step.settled) break;
    }

    expect(state.active).toBe(false);
  });

  test("clamps scroll cleanly at timeline start and end when zooming out", () => {
    const state = createZoomState();
    zoomAtCursor(state, {
      ppsFactor: 0.25,
      anchorNormX: 0.9,
      currentSpan: 10,
      currentScroll: 0.5,
      bounds: BOUNDS,
    });

    let last = stepZoom(state, 1 / 60, BOUNDS);
    for (let frame = 0; frame < 40 && !last.settled; frame++) {
      expect(last.scroll).toBeGreaterThanOrEqual(0);
      expect(last.scroll + last.span).toBeLessThanOrEqual(BOUNDS.duration + 1e-9);
      last = stepZoom(state, 1 / 60, BOUNDS);
    }

    expect(last.scroll).toBe(0);
    expect(last.span).toBeCloseTo(40, 10);
  });

  test("accumulates rapid ticks on targetPps without restarting from lagged pps", () => {
    const state = createZoomState();
    const factor = wheelZoomFactor(-100, 0);
    zoomAtCursor(state, {
      ppsFactor: factor,
      anchorNormX: 0.4,
      currentSpan: 20,
      currentScroll: 10,
      bounds: BOUNDS,
    });
    stepZoom(state, 1 / 60, BOUNDS);
    zoomAtCursor(state, {
      ppsFactor: factor,
      anchorNormX: 0.4,
      currentSpan: BOUNDS.width / state.pps,
      currentScroll: state.scroll,
      bounds: BOUNDS,
    });
    stepZoom(state, 1 / 60, BOUNDS);
    zoomAtCursor(state, {
      ppsFactor: factor,
      anchorNormX: 0.4,
      currentSpan: BOUNDS.width / state.pps,
      currentScroll: state.scroll,
      bounds: BOUNDS,
    });

    const expectedTargetPps = (BOUNDS.width / 20) * factor * factor * factor;
    expect(state.targetPps).toBeCloseTo(expectedTargetPps, 8);
  });
});

describe("playhead-anchored zoom and fit", () => {
  test("preserves visible playhead screen fraction while easing pps and scroll", () => {
    const state = createZoomState();
    const playheadT = 18;
    const currentScroll = 10;
    const currentSpan = 20;
    const expectedFraction = (playheadT - currentScroll) / currentSpan;

    zoomAboutPlayhead(state, {
      ppsFactor: 2,
      playheadT,
      currentSpan,
      currentScroll,
      bounds: BOUNDS,
    });

    expect(state.anchor).toBeNull();
    let last = stepZoom(state, 1 / 60, BOUNDS);
    for (let frame = 0; frame < 50 && !last.settled; frame++) {
      last = stepZoom(state, 1 / 60, BOUNDS);
    }

    expect(last.settled).toBe(true);
    expect(last.span).toBeCloseTo(10, 10);
    expect((playheadT - last.scroll) / last.span).toBeCloseTo(expectedFraction, 6);
  });

  test("centers target viewport on playhead when playhead is off-screen", () => {
    const state = createZoomState();
    const playheadT = 40;

    zoomAboutPlayhead(state, {
      ppsFactor: 1.5,
      playheadT,
      currentSpan: 15,
      currentScroll: 0,
      bounds: BOUNDS,
    });

    let last = stepZoom(state, 1 / 60, BOUNDS);
    for (let frame = 0; frame < 60 && !last.settled; frame++) {
      last = stepZoom(state, 1 / 60, BOUNDS);
    }

    expect(last.settled).toBe(true);
    expect(last.span).toBeCloseTo(10, 10);
    expect(last.scroll).toBeCloseTo(playheadT - 5, 6);
  });

  test("eases smoothly to full film duration and scroll 0 for zoomToFit", () => {
    const state = createZoomState();

    zoomAboutPlayhead(state, {
      targetSpan: BOUNDS.duration,
      targetScroll: 0,
      playheadT: 30,
      currentSpan: 8,
      currentScroll: 24,
      bounds: BOUNDS,
    });

    const first = stepZoom(state, 1 / 60, BOUNDS);
    expect(first.active).toBe(true);
    expect(first.span).toBeGreaterThan(8);
    expect(first.span).toBeLessThan(BOUNDS.duration);
    expect(first.scroll).toBeLessThan(24);

    let last = first;
    for (let frame = 0; frame < 60 && !last.settled; frame++) {
      last = stepZoom(state, 1 / 60, BOUNDS);
    }

    expect(last.settled).toBe(true);
    expect(last.span).toBeCloseTo(BOUNDS.duration, 10);
    expect(last.scroll).toBe(0);
  });
});

describe("immediate tracking, cancellation, reduced motion, and resize", () => {
  test("zoomImmediate cancels active animation and snaps to target with zero lag", () => {
    const state = createZoomState();
    zoomAtCursor(state, {
      ppsFactor: 3,
      anchorNormX: 0.5,
      currentSpan: 30,
      currentScroll: 10,
      bounds: BOUNDS,
    });
    expect(state.active).toBe(true);

    const immediate = zoomImmediate(state, {
      targetSpan: 5,
      targetScroll: 20,
      bounds: BOUNDS,
    });

    expect(immediate.settled).toBe(true);
    expect(state.active).toBe(false);
    expect(state.anchor).toBeNull();
    expect(immediate.span).toBeCloseTo(5, 10);
    expect(immediate.scroll).toBeCloseTo(20, 10);
  });

  test("cancelZoom stops active animation in place without snapping back", () => {
    const state = createZoomState();
    zoomAtCursor(state, {
      ppsFactor: 2,
      anchorNormX: 0.5,
      currentSpan: 20,
      currentScroll: 10,
      bounds: BOUNDS,
    });
    const mid = stepZoom(state, 1 / 60, BOUNDS);

    cancelZoom(state);

    expect(state.active).toBe(false);
    expect(state.anchor).toBeNull();
    expect(state.pps).toBe(mid.pps);
    expect(state.targetPps).toBe(mid.pps);
    expect(state.scroll).toBe(mid.scroll);
  });

  test("snaps immediately when reducedMotion is enabled", () => {
    const state = createZoomState();
    const res = zoomAtCursor(state, {
      ppsFactor: 2,
      anchorNormX: 0.25,
      currentSpan: 20,
      currentScroll: 10,
      bounds: BOUNDS,
      reducedMotion: true,
    });

    expect(res.settled).toBe(true);
    expect(state.active).toBe(false);
    expect(res.span).toBeCloseTo(10, 10);
    expect(res.scroll + 0.25 * res.span).toBeCloseTo(15, 10);
  });

  test("preserves animated span when container width resizes mid-animation", () => {
    const state = createZoomState();
    zoomAtCursor(state, {
      ppsFactor: 2,
      anchorNormX: 0.5,
      currentSpan: 20,
      currentScroll: 10,
      bounds: BOUNDS,
    });
    const beforeResize = stepZoom(state, 1 / 60, BOUNDS);
    const resizedBounds = { ...BOUNDS, width: 1500 };
    const afterResize = stepZoom(state, 0, resizedBounds);

    expect(afterResize.span).toBeCloseTo(beforeResize.span, 10);
    expect(afterResize.targetSpan).toBeCloseTo(10, 10);
  });
});
