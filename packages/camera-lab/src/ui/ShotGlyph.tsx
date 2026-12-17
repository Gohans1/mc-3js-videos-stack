import { memo } from "react";

import type { GlyphId } from "../types";

const ANGLE_MAP: Partial<Record<GlyphId, { cy: number; tilt: number; mode?: "ots" | "pov" }>> = {
  "top-down": { cy: 4, tilt: 76 },
  "high-angle": { cy: 6, tilt: 32 },
  "eye-level": { cy: 14, tilt: 0 },
  "low-angle": { cy: 22, tilt: -26 },
  "ground-level": { cy: 25, tilt: -14 },
  ots: { cy: 13, tilt: 0, mode: "ots" },
  pov: { cy: 14, tilt: 0, mode: "pov" },
  dutch: { cy: 14, tilt: 18 },
};

const SIZE_MAP: Partial<Record<GlyphId, number>> = {
  ews: 2.8,
  ws: 4.5,
  fs: 6.5,
  ms: 9,
  mcu: 11.5,
  cu: 14.5,
  ecu: 18,
};

const LENS_FOV_MAP: Partial<Record<GlyphId, number>> = {
  "wide-fov": 11,
  "normal-fov": 6.5,
  "telephoto-fov": 3,
};

const MOTION_PATH_MAP: Partial<Record<GlyphId, string>> = {
  "dolly-in": "M9 14 H28 M24 10 L29 14 L24 18",
  truck: "M10 19 H34 M30 15 L34 19 L30 23",
  pedestal: "M14 23 V6 M10 10 L14 6 L18 10",
  crane: "M9 22 Q20 22 33 7",
  follow: "M8 16 C16 12, 26 12, 36 16",
  orbit: "M22 6 A12 8 0 1 1 12 18",
  "fly-through": "M7 14 H36 M24 6 V22",
  "one-take": "M7 20 C14 6, 28 24, 37 8",
  gimbal: "M8 14 H36",
  handheld: "M8 15 L14 11 L20 17 L27 11 L35 15",
};

const SPEED_CURVE_MAP: Partial<Record<GlyphId, string>> = {
  linear: "M7 22 L37 6",
  "slow-drift": "M7 19 L37 15",
  "ease-in-out": "M7 22 C18 22, 26 6, 37 6",
  "speed-ramp": "M7 22 C16 22, 19 6, 22 6 C25 6, 28 22, 37 22",
  "match-speed": "M7 12 H37 M7 18 H37",
  "hard-cut": "M7 14 H20 M22 5 V23 M24 14 H37",
  "whip-pan": "M7 14 H17 M19 11 H34 M22 17 H37",
  "match-cut": "M22 5 V23",
};

export const ShotGlyph = memo(function ShotGlyph({ glyph }: { glyph: GlyphId }) {
  const angle = ANGLE_MAP[glyph];
  if (angle) {
    if (angle.mode === "ots") {
      return (
        <svg viewBox="0 0 44 28" className="h-7 w-11 shrink-0" aria-hidden="true">
          <circle cx="10" cy="18" r="5" fill="currentColor" opacity="0.28" />
          <circle cx="29" cy="13" r="3.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
          <path d="M5 9 L29 13" stroke="currentColor" strokeWidth="1.2" strokeDasharray="2 2" className="glyph-anim" />
        </svg>
      );
    }
    if (angle.mode === "pov") {
      return (
        <svg viewBox="0 0 44 28" className="h-7 w-11 shrink-0" aria-hidden="true">
          <path d="M8 14 C14 7, 30 7, 36 14 C30 21, 14 21, 8 14 Z" fill="none" stroke="currentColor" strokeWidth="1.4" />
          <circle cx="22" cy="14" r="3" fill="currentColor" className="glyph-anim" />
        </svg>
      );
    }
    const rotate = glyph === "dutch" ? "rotate(18 22 14)" : undefined;
    return (
      <svg viewBox="0 0 44 28" className="h-7 w-11 shrink-0" aria-hidden="true">
        <g transform={rotate}>
          <line x1="6" y1="25" x2="38" y2="25" stroke="currentColor" strokeWidth="1" opacity="0.35" />
          <circle cx="32" cy="14" r="2.6" fill="currentColor" opacity="0.85" />
          <path d="M32 17 L32 24" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
          <g transform={`translate(10, ${angle.cy}) rotate(${angle.tilt})`} className="glyph-anim">
            <rect x="-4" y="-3" width="7" height="6" rx="1.2" fill="currentColor" />
            <polygon points="4,0 13,-4 13,4" fill="currentColor" opacity="0.32" />
          </g>
        </g>
      </svg>
    );
  }

  if (glyph === "two-shot") {
    return (
      <svg viewBox="0 0 44 28" className="h-7 w-11 shrink-0" aria-hidden="true">
        <rect x="6" y="4" width="32" height="20" rx="2" fill="none" stroke="currentColor" strokeWidth="1.2" opacity="0.45" />
        <circle cx="16" cy="13" r="3.2" fill="currentColor" className="glyph-anim" />
        <circle cx="28" cy="13" r="3.2" fill="currentColor" opacity="0.7" />
      </svg>
    );
  }

  const sizeR = SIZE_MAP[glyph];
  if (sizeR !== undefined) {
    return (
      <svg viewBox="0 0 44 28" className="h-7 w-11 shrink-0" aria-hidden="true">
        <rect x="6" y="4" width="32" height="20" rx="2" fill="none" stroke="currentColor" strokeWidth="1.2" opacity="0.45" />
        <circle cx="22" cy="13" r={Math.min(8.5, sizeR * 0.55)} fill="currentColor" opacity="0.28" />
        <circle cx="22" cy="13" r={Math.min(7, sizeR * 0.42)} fill="none" stroke="currentColor" strokeWidth="1.5" className="glyph-anim" />
      </svg>
    );
  }

  if (glyph === "locked-off" || glyph === "centered" || glyph === "rule-of-thirds") {
    const cx = glyph === "rule-of-thirds" ? 15 : 22;
    return (
      <svg viewBox="0 0 44 28" className="h-7 w-11 shrink-0" aria-hidden="true">
        <rect x="6" y="4" width="32" height="20" rx="2" fill="none" stroke="currentColor" strokeWidth="1.2" opacity="0.45" />
        {glyph === "rule-of-thirds" && (
          <path d="M16 4 V24 M28 4 V24 M6 11 H38 M6 17 H38" stroke="currentColor" strokeWidth="0.8" opacity="0.35" />
        )}
        {glyph === "centered" && (
          <path d="M22 4 V24 M6 14 H38" stroke="currentColor" strokeWidth="0.8" opacity="0.35" />
        )}
        <circle cx={cx} cy="14" r="3.2" fill="currentColor" className="glyph-anim" />
      </svg>
    );
  }

  if (glyph === "tilt" || glyph === "pan" || glyph === "lock-on" || glyph === "horizon-lock" || glyph === "roll-bank") {
    const d =
      glyph === "tilt"
        ? "M22 22 V6 M18 10 L22 6 L26 10"
        : glyph === "pan"
          ? "M8 14 H36 M31 10 L36 14 L31 18"
          : glyph === "lock-on"
            ? "M10 14 H34 M22 6 V22"
            : glyph === "horizon-lock"
              ? "M6 14 H38"
              : "M8 19 L36 9";
    return (
      <svg viewBox="0 0 44 28" className="h-7 w-11 shrink-0" aria-hidden="true">
        <path d={d} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx="22" cy="14" r="3" fill="currentColor" opacity="0.35" className="glyph-anim" />
      </svg>
    );
  }

  const motionPath = MOTION_PATH_MAP[glyph];
  if (motionPath) {
    return (
      <svg viewBox="0 0 44 28" className="h-7 w-11 shrink-0" aria-hidden="true">
        <circle cx="33" cy="14" r="2.5" fill="currentColor" opacity="0.3" />
        <path d={motionPath} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className="glyph-anim" />
      </svg>
    );
  }

  const speedCurve = SPEED_CURVE_MAP[glyph];
  if (speedCurve) {
    return (
      <svg viewBox="0 0 44 28" className="h-7 w-11 shrink-0" aria-hidden="true">
        {glyph === "match-cut" && (
          <>
            <circle cx="14" cy="14" r="5" fill="none" stroke="currentColor" strokeWidth="1.4" />
            <circle cx="30" cy="14" r="5" fill="none" stroke="currentColor" strokeWidth="1.4" className="glyph-anim" />
          </>
        )}
        <path d={speedCurve} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" className={glyph === "match-cut" ? undefined : "glyph-anim"} />
      </svg>
    );
  }

  const cone = LENS_FOV_MAP[glyph];
  if (cone !== undefined) {
    return (
      <svg viewBox="0 0 44 28" className="h-7 w-11 shrink-0" aria-hidden="true">
        <rect x="6" y="11" width="6" height="6" rx="1" fill="currentColor" />
        <polygon points={`13,14 36,${14 - cone} 36,${14 + cone}`} fill="currentColor" opacity="0.28" className="glyph-anim" />
        <line x1="13" y1="14" x2="36" y2={14 - cone} stroke="currentColor" strokeWidth="1.2" />
        <line x1="13" y1="14" x2="36" y2={14 + cone} stroke="currentColor" strokeWidth="1.2" />
      </svg>
    );
  }

  if (glyph === "optical-zoom" || glyph === "dolly-zoom") {
    return (
      <svg viewBox="0 0 44 28" className="h-7 w-11 shrink-0" aria-hidden="true">
        <polygon points="10,14 34,5 34,23" fill="none" stroke="currentColor" strokeWidth="1.3" opacity="0.45" />
        <polygon points="16,14 34,9 34,19" fill="currentColor" opacity="0.28" className="glyph-anim" />
        {glyph === "dolly-zoom" && (
          <path d="M6 14 H14 M10 11 L6 14 L10 17" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        )}
      </svg>
    );
  }

  return (
    <svg viewBox="0 0 44 28" className="h-7 w-11 shrink-0" aria-hidden="true">
      <circle cx="14" cy="14" r="3.5" fill="currentColor" opacity={glyph === "deep-focus" ? 0.9 : 0.3} />
      <circle cx="24" cy="14" r="4.5" fill="none" stroke="currentColor" strokeWidth="1.6" className="glyph-anim" />
      <circle cx="34" cy="14" r="3.5" fill="currentColor" opacity={glyph === "deep-focus" ? 0.9 : 0.25} />
    </svg>
  );
});
