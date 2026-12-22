import type { EASES } from "./camera-meta";

export const TRANSITION_CATEGORIES = [
  "Basic",
  "Wipe & Split",
  "Mask & Iris",
  "Light & Focus",
  "Speed & Glitch",
] as const;
export type TransitionCategory = (typeof TRANSITION_CATEGORIES)[number];

export const TRANSITION_EASES = [
  {
    id: "auto",
    title: "Natural",
    tip: "The transition's own pacing: its film-defined curve, else its shader's timing",
  },
  { id: "linear", title: "Linear", tip: "Constant rate across the cut window" },
  { id: "smooth", title: "Smooth S", tip: "Cinetic stdInOut symmetric acceleration and settle" },
  { id: "snap", title: "Snap Out", tip: "Front-loaded fast snap with a long optical settle" },
  { id: "glide", title: "Glide Out", tip: "Cinetic house arrive glide into the incoming shot" },
] as const;
export type TransitionEasePreset = (typeof TRANSITION_EASES)[number]["id"];
export type TransitionEase =
  TransitionEasePreset | keyof typeof EASES | readonly [number, number, number, number];

export type TransitionDef = {
  uniforms?: Record<string, number | boolean | number[]>;
  id: string;
  title: string;
  tip: string;
  category: string;
  glsl: string;
  len?: number;
  ease?: TransitionEase;
  feather?: boolean;
  flip?: boolean;
};

export const THROUGH_THE_EYE = {
  id: "throughTheEye" as const,
  title: "Through the eye",
  tip: "The next shot is the reflection in the pupil the camera dives into",
  category: "Mask & Iris",
  uniforms: {
    uSpot: [0.5, 0.5] as [number, number],
    uSize: [0.01, 0.6] as [number, number],
    uSlopes: [0.03, 0.6] as [number, number],
  },
  glsl: `
    uniform vec2 uSpot, uSize, uSlopes;
    vec4 transition(vec2 uv) {
      float u = min(progress * 2.0, 1.0);
      float leaves = smoothstep(0.5, 0.63, progress);
      if (leaves >= 1.0) { return getToColor(uv); }
      float v = u * u, w = v * u;
      float dive = 3.0 * v - 2.0 * w + uSlopes.x * (w - 2.0 * v + u) + uSlopes.y * (w - v);
      float size = pow(uSize.x / uSize.y, 1.0 - dive);
      vec2 spot = mix(uSpot, vec2(0.5), smoothstep(0.0, 0.7, u));
      vec2 at = (uv - spot) / size;
      float rim = length(at * 2.0) / (1.0 + 2.4 * leaves);
      float seen = (1.0 - smoothstep(0.5, 1.0, rim)) * smoothstep(0.08, 0.35, u);
      return mix(getFromColor(uv), getToColor(0.5 + at), seen);
    }`,
} satisfies TransitionDef;

export const TRANSITIONS = [
  {
    id: "dissolve",
    title: "Dissolve",
    tip: "Blend the two camera views smoothly across the cut",
    category: "Basic",
    glsl: `vec4 transition(vec2 uv) {
      float p = smoothstep(0.0, 1.0, progress);
      return mix(getFromColor(uv), getToColor(uv), p);
    }`,
  },
  {
    id: "dissolveByCut",
    title: "Dissolve, done by the cut",
    tip: "The incoming shot is fully in at the cut: over a moving camera, the outgoing shot is never seen standing still",
    category: "Basic",
    glsl: `vec4 transition(vec2 uv) {
      return mix(getFromColor(uv), getToColor(uv), smoothstep(0.0, 0.5, progress));
    }`,
  },
  {
    id: "black",
    title: "Black Fade",
    tip: "Fade out, cut in pure black, then emerge cleanly",
    category: "Basic",
    glsl: `vec4 transition(vec2 uv) {
      vec4 black = vec4(0.0, 0.0, 0.0, 1.0);
      float hold = mix(0.04, 0.22, uFeather);
      if (progress < 0.5 - hold * 0.5) {
        return mix(getFromColor(uv), black, smoothstep(0.0, 0.5 - hold * 0.5, progress));
      }
      if (progress > 0.5 + hold * 0.5) {
        return mix(black, getToColor(uv), smoothstep(0.5 + hold * 0.5, 1.0, progress));
      }
      return black;
    }`,
  },
  {
    id: "white",
    title: "White Flash",
    tip: "Flash through bright white across the cut",
    category: "Basic",
    glsl: `vec4 transition(vec2 uv) {
      vec4 white = vec4(1.0, 1.0, 1.0, 1.0);
      float peak = 1.0 - abs(progress * 2.0 - 1.0);
      peak = pow(clamp(peak, 0.0, 1.0), mix(1.8, 0.75, uFeather));
      vec4 base = progress < 0.5 ? getFromColor(uv) : getToColor(uv);
      return mix(base, white, peak);
    }`,
  },
  {
    id: "dipGrey",
    title: "Neutral Grey Bridge",
    tip: "Cinetic neutral mid-grey bridge preventing muddy hue clashes",
    category: "Basic",
    glsl: `vec4 transition(vec2 uv) {
      vec4 grey = vec4(0.18, 0.185, 0.195, 1.0);
      float bridge = sin(progress * 3.14159265);
      bridge = pow(clamp(bridge, 0.0, 1.0), mix(1.6, 0.8, uFeather));
      vec4 base = mix(getFromColor(uv), getToColor(uv), smoothstep(0.28, 0.72, progress));
      return mix(base, grey, bridge * 0.88);
    }`,
  },

  {
    id: "topDip",
    title: "Dip from Top",
    tip: "Dark falls from the top edge, holds black, then the next shot fades up",
    category: "Basic",
    glsl: `vec4 transition(vec2 uv) {
      float y = uFlip > 0.5 ? uv.y : 1.0 - uv.y;
      float a = clamp(progress / 0.55, 0.0, 1.0);
      float lead = mix(0.25, 0.9, uFeather);
      float dark = smoothstep(0.0, 1.0, a * (1.0 + lead) - y * lead);
      vec4 dipped = vec4(mix(getFromColor(uv).rgb, vec3(0.0), dark), 1.0);
      return mix(dipped, getToColor(uv), smoothstep(0.55, 1.0, progress));
    }`,
  },
  {
    id: "snapMorph",
    title: "Snap Morph Flash",
    tip: "Half blend on the middle frames under a short white-blue +30% luma flash",
    category: "Basic",
    glsl: `vec4 transition(vec2 uv) {
      float w = mix(0.05, 0.14, uFeather);
      float flash = 1.0 - smoothstep(0.0, w, abs(progress - 0.5));
      vec4 base = mix(getFromColor(uv), getToColor(uv), smoothstep(0.5 - w, 0.5 + w, progress));
      float l = dot(base.rgb, vec3(0.2126, 0.7152, 0.0722));
      vec3 lifted = base.rgb + (vec3(0.82, 0.9, 1.0) * 0.3 + l * 0.3) * flash;
      return vec4(clamp(lifted, 0.0, 1.0), 1.0);
    }`,
  },
  {
    id: "wipe",
    title: "Wipe Right",
    tip: "Reveal the next view from left to right",
    category: "Wipe & Split",
    glsl: `vec4 transition(vec2 uv) {
      float x = uFlip > 0.5 ? 1.0 - uv.x : uv.x;
      float soft = mix(0.002, 0.18, uFeather);
      float p = progress * (1.0 + soft * 2.0) - soft;
      float m = 1.0 - smoothstep(p - soft, p + soft, x);
      return mix(getFromColor(uv), getToColor(uv), m);
    }`,
  },
  {
    id: "wipeLeft",
    title: "Wipe Left",
    tip: "Reveal the next view from right to left",
    category: "Wipe & Split",
    glsl: `vec4 transition(vec2 uv) {
      float x = uFlip > 0.5 ? uv.x : 1.0 - uv.x;
      float soft = mix(0.002, 0.18, uFeather);
      float p = progress * (1.0 + soft * 2.0) - soft;
      float m = 1.0 - smoothstep(p - soft, p + soft, x);
      return mix(getFromColor(uv), getToColor(uv), m);
    }`,
  },
  {
    id: "wipeUp",
    title: "Wipe Up",
    tip: "Reveal the next view from bottom to top",
    category: "Wipe & Split",
    glsl: `vec4 transition(vec2 uv) {
      float y = uFlip > 0.5 ? 1.0 - uv.y : uv.y;
      float soft = mix(0.002, 0.18, uFeather);
      float p = progress * (1.0 + soft * 2.0) - soft;
      float m = 1.0 - smoothstep(p - soft, p + soft, y);
      return mix(getFromColor(uv), getToColor(uv), m);
    }`,
  },
  {
    id: "wipeDown",
    title: "Wipe Down",
    tip: "Reveal the next view from top to bottom",
    category: "Wipe & Split",
    glsl: `vec4 transition(vec2 uv) {
      float y = uFlip > 0.5 ? uv.y : 1.0 - uv.y;
      float soft = mix(0.002, 0.18, uFeather);
      float p = progress * (1.0 + soft * 2.0) - soft;
      float m = 1.0 - smoothstep(p - soft, p + soft, y);
      return mix(getFromColor(uv), getToColor(uv), m);
    }`,
  },
  {
    id: "softWipe",
    title: "Soft Feathered Wipe",
    tip: "Cinetic decelerating wipe with a wide optical feather",
    category: "Wipe & Split",
    glsl: `vec4 transition(vec2 uv) {
      float x = uFlip > 0.5 ? 1.0 - uv.x : uv.x;
      float ep = 1.0 - pow(1.0 - progress, 3.0);
      float soft = mix(0.08, 0.36, uFeather);
      float p = ep * (1.0 + soft * 2.0) - soft;
      float m = 1.0 - smoothstep(p - soft, p + soft, x);
      return mix(getFromColor(uv), getToColor(uv), m);
    }`,
  },
  {
    id: "diagonalWipe",
    title: "Diagonal Wipe",
    tip: "Angled architectural wipe sweeping corner to corner",
    category: "Wipe & Split",
    glsl: `vec4 transition(vec2 uv) {
      float axis = uFlip > 0.5 ? ((1.0 - uv.x) * 0.65 + uv.y * 0.35) : (uv.x * 0.65 + (1.0 - uv.y) * 0.35);
      float soft = mix(0.004, 0.2, uFeather);
      float p = progress * (1.0 + soft * 2.0) - soft;
      float m = 1.0 - smoothstep(p - soft, p + soft, axis);
      return mix(getFromColor(uv), getToColor(uv), m);
    }`,
  },
  {
    id: "pushSlide",
    title: "Parallax Push",
    tip: "Incoming shot slides in while pushing outgoing shot at 0.62x parallax",
    category: "Wipe & Split",
    glsl: `vec4 transition(vec2 uv) {
      float dir = uFlip > 0.5 ? -1.0 : 1.0;
      float ep = 1.0 - pow(1.0 - progress, 3.2);
      float soft = mix(0.001, 0.06, uFeather);
      float p = ep * (1.0 + soft * 2.0) - soft;
      vec2 inUv = uv + vec2((1.0 - ep) * dir, 0.0);
      vec2 outUv = uv - vec2(ep * 0.62 * dir, 0.0);
      float mask = dir > 0.0
        ? 1.0 - smoothstep(p - soft, p + soft, uv.x)
        : smoothstep(1.0 - p - soft, 1.0 - p + soft, uv.x);
      return mix(getFromColor(outUv), getToColor(inUv), mask);
    }`,
  },
  {
    id: "pushUp",
    title: "Vertical Push",
    tip: "Incoming shot pushes up from the bottom (or down when flipped) with optional vertical shutter blur",
    category: "Wipe & Split",
    glsl: `vec4 transition(vec2 uv) {
      float dir = uFlip > 0.5 ? -1.0 : 1.0;
      float speed = sin(progress * 3.14159265);
      float smear = speed * mix(0.0, 0.09, uFeather);
      float ep = smoothstep(0.0, 1.0, progress);
      float p = mix(-0.002, 1.002, ep);
      vec2 outUv = uv - vec2(0.0, dir * ep);
      vec2 inUv = uv + vec2(0.0, dir * (1.0 - ep));
      vec4 acc = vec4(0.0);
      for (int i = -3; i <= 3; i++) {
        vec2 off = vec2(0.0, float(i) / 3.0 * smear * dir);
        float useIn = dir > 0.0 ? 1.0 - step(p, uv.y + off.y) : step(1.0 - p, uv.y + off.y);
        acc += mix(getFromColor(outUv + off), getToColor(inUv + off), useIn);
      }
      return acc / 7.0;
    }`,
  },
  {
    id: "cardFlip",
    title: "3D Card Flip",
    tip: "Frame flips 180 degrees around the vertical Y axis in perspective over black to reveal the incoming shot",
    category: "Wipe & Split",
    glsl: `vec4 transition(vec2 uv) {
      float ep = smoothstep(0.0, 1.0, progress);
      float dir = uFlip > 0.5 ? -1.0 : 1.0;
      float ang = ep * 3.14159265 * dir;
      float c = cos(ang);
      float s = sin(ang);
      if (abs(c) < 0.004) { return vec4(0.0, 0.0, 0.0, 1.0); }
      float dist = mix(3.2, 1.9, uFeather);
      float pull = 1.0 + mix(0.14, 0.28, uFeather) * sin(ep * 3.14159265);
      vec2 p = (uv - 0.5) * pull;
      float denom = c * dist - p.x * s;
      if (denom * c <= 0.0001) { return vec4(0.0, 0.0, 0.0, 1.0); }
      float u = (p.x * dist) / denom;
      float v = (p.y * c * dist) / denom;
      if (max(abs(u), abs(v)) > 0.5) { return vec4(0.0, 0.0, 0.0, 1.0); }
      float tx = ep < 0.5 ? u + 0.5 : 0.5 - u;
      vec2 tuv = vec2(tx, v + 0.5);
      vec4 col = ep < 0.5 ? getFromColor(tuv) : getToColor(tuv);
      float shade = mix(0.55, 1.0, abs(c));
      return vec4(col.rgb * shade, 1.0);
    }`,
  },
  {
    id: "doorSplit",
    title: "Parting Doors",
    tip: "Outgoing shot parts outward from the centre line revealing the next shot",
    category: "Wipe & Split",
    glsl: `vec4 transition(vec2 uv) {
      float ep = smoothstep(0.0, 1.0, progress);
      float axis = uFlip > 0.5 ? uv.y : uv.x;
      float dist = abs(axis - 0.5);
      float soft = mix(0.002, 0.05, uFeather);
      float halfOpen = mix(-soft, 0.5 + soft, ep);
      float inside = 1.0 - smoothstep(halfOpen - soft, halfOpen + soft, dist);
      float shift = sign(axis - 0.5) * ep * 0.5;
      vec2 outUv = uFlip > 0.5 ? vec2(uv.x, uv.y - shift) : vec2(uv.x - shift, uv.y);
      vec2 inUv = (uv - 0.5) * mix(1.08, 1.0, ep) + 0.5;
      return mix(getFromColor(outUv), getToColor(inUv), inside);
    }`,
  },
  {
    id: "bandWipe",
    title: "Staggered Slice Bands",
    tip: "Horizontal slice bands sweep across with staggered timing",
    category: "Wipe & Split",
    glsl: `vec4 transition(vec2 uv) {
      float bands = 7.0;
      float row = floor(uv.y * bands);
      float lag = fract((row + 1.0) * 0.61803399 + fract(row * 0.38196601) * 0.43) * 0.28;
      float localP = clamp((progress * 1.28 - lag), 0.0, 1.0);
      localP = 1.0 - pow(max(1.0 - localP, 0.0), 2.6);
      float x = uFlip > 0.5 ? 1.0 - uv.x : uv.x;
      float soft = mix(0.002, 0.08, uFeather);
      float p = localP * (1.0 + soft * 2.0) - soft;
      float m = 1.0 - smoothstep(p - soft, p + soft, x);
      return mix(getFromColor(uv), getToColor(uv), m);
    }`,
  },

  {
    id: "tornPaper",
    title: "Torn Paper Steps",
    tip: "A jagged paper edge with a white fibre fringe tears across in four held steps",
    category: "Wipe & Split",
    glsl: `vec4 transition(vec2 uv) {
      float x = uFlip > 0.5 ? 1.0 - uv.x : uv.x;
      float idx = min(floor(progress * 5.0), 4.0);
      float amp = mix(0.012, 0.045, uFeather);
      float fr = 0.0035;
      float sh = 0.002;
      float pad = amp + fr + sh + 0.01;
      float pos = mix(-pad, 1.0 + pad, idx / 4.0);
      float seed = idx * 12.9898;
      float jag = amp * (0.55 * sin(uv.y * 41.0 + seed) + 0.3 * sin(uv.y * 97.0 + seed * 1.7) + 0.15 * sin(uv.y * 211.0 + seed * 2.3));
      float edge = pos + jag;
      if (x < edge) { return getToColor(uv); }
      if (x < edge + fr) { return vec4(0.96, 0.95, 0.92, 1.0); }
      vec4 src = getFromColor(uv);
      if (x < edge + fr + sh) { return vec4(src.rgb * 0.62, 1.0); }
      return src;
    }`,
  },
  {
    id: "paperBurn",
    title: "Paper Burn & Cinder",
    tip: "Organic broad-front combustion with scorched paper ahead, flaky dark crust behind the lip, and glowing ember ramp",
    category: "Wipe & Split",
    glsl: `vec4 transition(vec2 uv) {
      if (progress <= 0.0001) { return getFromColor(uv); }
      if (progress >= 0.9999) { return getToColor(uv); }
      float hx = uFlip > 0.5 ? 1.0 - uv.x : uv.x;
      float pxH = 1080.0;
      float front = -0.22 + 1.44 * progress;
      float halfBand = mix(0.08, 0.18, uFeather);
      float py = uv.y - 0.5;
      float broad = 0.055 * sin(uv.y * 7.22 + 0.7) + 0.032 * sin(uv.y * 17.28 - 1.3 + uv.x * 1.4) + 0.014 * cos(uv.y * 33.3 + 2.1);
      float fine = 0.011 * sin(uv.y * 106.8 + uv.x * 9.0 + progress * 4.5) + 0.005 * cos(uv.y * 232.4 - uv.x * 19.0 - progress * 7.2);
      float fieldS = hx + broad + py * 0.04;
      float field = fieldS + fine;
      float T = front + halfBand * 0.5;
      float grad = 1.0 / max(uRatio, 0.5);
      float xc = (field - T) / grad * pxH;
      float xBpx = (fieldS - T) / grad * pxH;
      float aa = 1.5;
      float reveal = clamp(0.5 - xc / aa, 0.0, 1.0);
      float shimmerEnv = exp(-abs(xc) / 18.0);
      vec2 shimmerOff = vec2(sin(uv.y * 75.0 + progress * 14.0), cos(uv.x * 58.0 - progress * 11.0)) * shimmerEnv * 0.0016;
      vec2 ruv = clamp(uv + shimmerOff, vec2(0.0005), vec2(0.9995));
      vec3 baseSrgb = mix(getFromColor(ruv).rgb, getToColor(ruv).rgb, reveal);
      vec3 col = pow(clamp(baseSrgb, vec3(0.0), vec3(1.0)), vec3(2.2));
      float sNoise = 0.5 + 0.5 * sin(uv.y * 47.0 + uv.x * 23.0) * cos(uv.y * 89.0 - uv.x * 41.0);
      float tw = 22.0 + 18.0 * (0.5 + 0.5 * sin(uv.y * 21.0 + 1.5));
      float tk = clamp(1.0 - xc / (tw * (0.65 + 0.70 * sNoise)), 0.0, 1.0);
      float scA = tk * tk * (0.70 + 0.30 * sNoise) * step(0.0, xc);
      float edgeMask = smoothstep(0.0, 0.04, progress) * (1.0 - smoothstep(0.96, 1.0, progress));
      col = mix(col, col * mix(vec3(0.80, 0.62, 0.42), vec3(0.20, 0.10, 0.045), tk), scA * edgeMask);
      float kbEdgeNLine = 0.60 * (0.5 + 0.5 * sin(uv.y * 29.0 + 3.1)) + 0.40 * (1.0 - abs(sin(uv.y * 79.0 + 7.3)));
      float zoneW = mix(22.0, 42.0, 0.5 + 0.5 * sin(uv.y * 13.0 + progress * 3.0));
      float bedW = mix(18.0, 32.0, uFeather);
      float farEdge = zoneW + 12.0 + bedW * (0.35 + 1.10 * kbEdgeNLine) + 6.0 * sin(uv.y * 53.0 + uv.x * 31.0);
      float behindPx = clamp(0.5 - xc / aa, 0.0, 1.0);
      float bed = behindPx * max(clamp(0.5 + (farEdge + min(xBpx, 0.0)) / aa, 0.0, 1.0), clamp(0.5 + (zoneW * 1.12 + 3.0 + xc) / aa, 0.0, 1.0));
      float poreField = 0.5 + 0.25 * sin(uv.y * 130.0 + uv.x * 95.0) + 0.25 * cos(uv.y * 290.0 - uv.x * 210.0);
      float poreAge = clamp((-xc - 1.05 * zoneW) / 40.0, 0.0, 1.0);
      float pores = clamp(0.5 + (poreField - (-0.12 + 0.95 * poreAge)) / 0.12, 0.0, 1.0);
      float fiber = 0.5 + 0.5 * sin(uv.y * 340.0 + uv.x * 110.0);
      vec3 charCol = vec3(0.0085, 0.0062, 0.0048) * (0.60 + 0.80 * fiber);
      col = mix(col, charCol, bed * pores * edgeMask);
      float distBehind = max(-xc, 0.0);
      float lipD = zoneW * (0.78 + 0.24 * (0.5 + 0.5 * sin(uv.y * 37.0 + 6.0)));
      float cw = 3.0 + 3.0 * (0.5 + 0.5 * sin(uv.y * 120.0 + 1.7));
      float crustCov = clamp(0.5 + (distBehind - lipD) / aa, 0.0, 1.0) * clamp(0.5 + (lipD + cw - distBehind) / aa, 0.0, 1.0);
      float flake = clamp(0.5 + ((0.5 + 0.5 * sin(uv.y * 260.0 + uv.x * 190.0)) - 0.52) / (0.30 * aa), 0.0, 1.0);
      col = mix(col, mix(vec3(0.0030, 0.0022, 0.0016), vec3(0.022, 0.016, 0.011), flake), crustCov * edgeMask);
      float heat = clamp(0.45 + 0.45 * sin(uv.y * 19.0 - progress * 8.0), 0.0, 1.0);
      float bead = 0.50 + 1.00 * (0.5 + 0.5 * sin(uv.y * 91.0 - progress * 6.0));
      float wc = max(0.7, (0.9 + 2.6 * heat) * bead);
      float core = behindPx * exp(-distBehind / wc) + (1.0 - behindPx) * exp(-max(xc, 0.0) / 0.35) * 0.35;
      float glow = exp(-abs(xc + 0.5 * wc) / (2.0 + 2.8 * heat)) * heat;
      float k = distBehind / max(zoneW, 1.0);
      float lit = clamp(0.5 + ((0.5 + 0.5 * sin(uv.y * 140.0 + uv.x * 60.0)) - (0.10 + 0.40 * k * k)) / (0.45 * aa), 0.0, 1.0) * behindPx * clamp(0.5 + (lipD - distBehind) / aa, 0.0, 1.0);
      float tau = clamp(1.0 - k * (1.05 - 0.40 * heat) + 0.20 * sin(uv.y * 43.0 + progress * 7.0), 0.0, 1.0);
      vec3 ember = mix(vec3(0.34, 0.022, 0.003), vec3(0.86, 0.20, 0.024), smoothstep(0.05, 0.42, tau));
      ember = mix(ember, vec3(1.02, 0.38, 0.055), smoothstep(0.42, 0.76, tau));
      ember = mix(ember, vec3(1.10, 0.64, 0.17), smoothstep(0.86, 1.0, tau) * (0.30 + 0.70 * heat));
      vec3 coreC = mix(vec3(1.40, 0.56, 0.09), vec3(1.85, 1.02, 0.30), heat);
      float band = lit * (0.20 + 0.82 * tau * tau);
      vec3 flameHdr = (coreC * core + ember * band + vec3(0.95, 0.20, 0.022) * glow * 0.60) * edgeMask;
      col += flameHdr;
      vec3 hdrTone = clamp((col * (2.51 * col + 0.03)) / (col * (2.43 * col + 0.59) + 0.14), vec3(0.0), vec3(1.0));
      float flameMix = clamp(length(flameHdr), 0.0, 1.0);
      col = mix(col, hdrTone, flameMix);
      vec3 srgbOut = pow(clamp(col, vec3(0.0), vec3(1.0)), vec3(0.454545));
      return vec4(srgbOut, 1.0);
    }`,
  },
  {
    id: "irisOpen",
    title: "Iris Open",
    tip: "Circular aperture opens from centre to frame corners",
    category: "Mask & Iris",
    glsl: `vec4 transition(vec2 uv) {
      vec2 d = (uv - 0.5) * vec2(uRatio, 1.0);
      float maxR = length(vec2(0.5 * uRatio, 0.5));
      float soft = mix(0.004, 0.16, uFeather) * maxR;
      float dist = uFlip > 0.5 ? maxR - length(d) : length(d);
      float r = progress * (maxR + soft * 2.0) - soft;
      float m = 1.0 - smoothstep(r - soft, r + soft, dist);
      return mix(getFromColor(uv), getToColor(uv), m);
    }`,
  },
  {
    id: "irisClose",
    title: "Iris Close",
    tip: "Outgoing shot closes down into a circular aperture",
    category: "Mask & Iris",
    glsl: `vec4 transition(vec2 uv) {
      vec2 d = (uv - 0.5) * vec2(uRatio, 1.0);
      float maxR = length(vec2(0.5 * uRatio, 0.5));
      float soft = mix(0.004, 0.16, uFeather) * maxR;
      float dist = uFlip > 0.5 ? maxR - length(d) : length(d);
      float r = (1.0 - progress) * (maxR + soft * 2.0) - soft;
      float keepOut = 1.0 - smoothstep(r - soft, r + soft, dist);
      float m = 1.0 - keepOut;
      return mix(getFromColor(uv), getToColor(uv), m);
    }`,
  },
  {
    id: "lightIris",
    title: "Luminous Ring Iris",
    tip: "Expanding circular iris rimmed with a bright specular ring",
    category: "Mask & Iris",
    glsl: `vec4 transition(vec2 uv) {
      vec2 d = (uv - 0.5) * vec2(uRatio, 1.0);
      float maxR = length(vec2(0.5 * uRatio, 0.5));
      float width = mix(0.025, 0.11, uFeather) * maxR;
      float r = progress * (maxR + width * 2.0) - width;
      float dist = uFlip > 0.5 ? maxR - length(d) : length(d);
      float m = 1.0 - smoothstep(r - width, r + width, dist);
      float ring = exp(-pow((dist - r) / max(width * 0.65, 0.004), 2.0)) * sin(progress * 3.14159265);
      vec4 col = mix(getFromColor(uv), getToColor(uv), m);
      return vec4(clamp(col.rgb + vec3(1.0, 0.98, 0.94) * ring * 0.55, 0.0, 1.0), 1.0);
    }`,
  },
  {
    id: "blobRing",
    title: "Organic Multi-Lobe Iris",
    tip: "Cinetic soft multi-lobe organic aperture swirling open",
    category: "Mask & Iris",
    glsl: `vec4 transition(vec2 uv) {
      vec2 d = (uv - 0.5) * vec2(uRatio, 1.0);
      float ang = atan(d.y, d.x) + (uFlip > 0.5 ? -1.0 : 1.0) * progress * 1.4;
      float wobble = 1.0 + 0.11 * sin(ang * 5.0) + 0.06 * cos(ang * 3.0 - progress * 2.5);
      float maxR = length(vec2(0.5 * uRatio, 0.5)) * 1.2;
      float soft = mix(0.01, 0.18, uFeather) * maxR;
      float r = progress * (maxR + soft * 2.0) - soft;
      float m = 1.0 - smoothstep(r - soft, r + soft, length(d) * wobble);
      return mix(getFromColor(uv), getToColor(uv), m);
    }`,
  },
  {
    id: "windowExpand",
    title: "Window Expand",
    tip: "Rounded portal expands from centre while the outgoing shot steps back",
    category: "Mask & Iris",
    glsl: `vec4 transition(vec2 uv) {
      float ep = 1.0 - pow(1.0 - progress, 3.0);
      float soft = mix(0.002, 0.05, uFeather);
      vec2 openHalf = mix(vec2(-soft * 1.5), vec2(0.5 + soft * 1.5), ep);
      vec2 closeHalf = mix(vec2(0.5 + soft * 1.5), vec2(-soft * 1.5), ep);
      vec2 halfSize = uFlip > 0.5 ? closeHalf : openHalf;
      float corner = uFlip > 0.5 ? mix(0.0, 0.08, ep) : mix(0.08, 0.0, ep);
      vec2 q = abs(uv - 0.5) - halfSize + corner;
      float sdf = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - corner;
      float inside = 1.0 - smoothstep(-soft, soft, sdf);
      float m = uFlip > 0.5 ? 1.0 - inside : inside;
      vec2 outUv = (uv - 0.5) / mix(1.0, 0.88, ep) + 0.5;
      vec2 inUv = (uv - 0.5) * mix(uFlip > 0.5 ? 0.92 : 1.14, 1.0, ep) + 0.5;
      return mix(getFromColor(outUv), getToColor(inUv), m);
    }`,
  },
  {
    id: "mosaicCut",
    title: "Log Mosaic Beat",
    tip: "Cinetic log-scale pixelation steps up into the cut and resolves crisp",
    category: "Mask & Iris",
    glsl: `vec4 transition(vec2 uv) {
      float pulse = sin(progress * 3.14159265);
      float cells = mix(240.0, mix(14.0, 6.0, uFeather), pow(pulse, 0.85));
      vec2 grid = vec2(cells * uRatio, cells);
      vec2 pUv = pulse < 0.02 ? uv : (floor(uv * grid) + 0.5) / grid;
      return progress < 0.5 ? getFromColor(pUv) : getToColor(pUv);
    }`,
  },
  {
    id: "mosaicIris",
    title: "Cellular Mosaic Ring",
    tip: "Pixelated cellular ring expands across the frame into the next shot",
    category: "Mask & Iris",
    glsl: `vec4 transition(vec2 uv) {
      float cells = mix(36.0, 18.0, uFeather);
      vec2 grid = vec2(cells * uRatio, cells);
      vec2 cellCenter = (floor(uv * grid) + 0.5) / grid;
      vec2 d = (cellCenter - 0.5) * vec2(uRatio, 1.0);
      float maxR = length(vec2(0.5 * uRatio, 0.5));
      float dist = uFlip > 0.5 ? maxR - length(d) : length(d);
      float r = progress * (maxR + 0.18) - 0.09;
      float band = exp(-pow((dist - r) / 0.11, 2.0)) * sin(progress * 3.14159265);
      vec2 sampleUv = mix(uv, cellCenter, clamp(band * 1.2, 0.0, 1.0));
      float m = 1.0 - smoothstep(r - 0.04, r + 0.04, dist);
      return mix(getFromColor(sampleUv), getToColor(sampleUv), m);
    }`,
  },

  {
    id: "frameCollapse",
    title: "Frame Collapse",
    tip: "The frame closes sideways first, then shrinks to a point; its picture shrinks slower than the frame",
    category: "Mask & Iris",
    glsl: `vec4 transition(vec2 uv) {
      float q = uFlip > 0.5 ? 1.0 - progress : progress;
      float soft = mix(0.001, 0.02, uFeather);
      float shut = smoothstep(0.4, 1.0, q);
      float hx = mix(0.5 + soft * 2.0, -soft * 2.0, mix(smoothstep(0.0, 0.35, q) * 0.72, 1.0, shut));
      float hy = mix(0.5 + soft * 2.0, -soft * 2.0, mix(smoothstep(0.12, 0.45, q) * 0.6, 1.0, shut));
      vec2 d = abs(uv - 0.5);
      float m = (1.0 - smoothstep(hx - soft, hx + soft, d.x)) * (1.0 - smoothstep(hy - soft, hy + soft, d.y));
      float cs = mix(1.0, 0.6, smoothstep(0.0, 1.0, q));
      vec2 cuv = (uv - 0.5) / cs + 0.5;
      if (uFlip > 0.5) { return mix(getFromColor(uv), getToColor(cuv), m); }
      return mix(getToColor(uv), getFromColor(cuv), m);
    }`,
  },
  {
    id: "blurDissolve",
    title: "Defocus Melt",
    tip: "Both shots melt through a soft optical blur pulse across the seam",
    category: "Light & Focus",
    glsl: `vec4 transition(vec2 uv) {
      float pulse = sin(progress * 3.14159265);
      float rad = pulse * mix(0.008, 0.032, uFeather);
      vec4 accA = vec4(0.0);
      vec4 accB = vec4(0.0);
      for (int i = 0; i < 8; i++) {
        float a0 = float(i) * 0.78539816;
        vec2 off = vec2(cos(a0) / uRatio, sin(a0)) * rad;
        accA += getFromColor(uv + off);
        accB += getToColor(uv + off);
      }
      vec4 blurA = (accA + getFromColor(uv) * 2.0) / 10.0;
      vec4 blurB = (accB + getToColor(uv) * 2.0) / 10.0;
      return mix(blurA, blurB, smoothstep(0.18, 0.82, progress));
    }`,
  },
  {
    id: "exposureBloom",
    title: "Exposure Bloom",
    tip: "Highlights lift and bloom warmly across the cut then settle",
    category: "Light & Focus",
    glsl: `vec4 transition(vec2 uv) {
      float pulse = pow(sin(progress * 3.14159265), mix(1.8, 0.9, uFeather));
      vec4 col = mix(getFromColor(uv), getToColor(uv), smoothstep(0.32, 0.68, progress));
      float gain = exp2(pulse * 1.45);
      vec3 lifted = col.rgb * gain + vec3(1.0, 0.985, 0.95) * pulse * 0.28;
      return vec4(clamp(lifted, 0.0, 1.0), 1.0);
    }`,
  },
  {
    id: "lightSweep",
    title: "Specular Light Band",
    tip: "Angled specular light band sweeps across and reveals the incoming shot",
    category: "Light & Focus",
    glsl: `vec4 transition(vec2 uv) {
      float axis = uFlip > 0.5 ? (1.0 - uv.x) * 0.85 + uv.y * 0.15 : uv.x * 0.85 + (1.0 - uv.y) * 0.15;
      float width = mix(0.06, 0.24, uFeather);
      float pos = progress * (1.0 + width * 3.0) - width * 1.5;
      float m = 1.0 - smoothstep(pos - width, pos + width, axis);
      float band = exp(-pow((axis - pos) / max(width * 0.65, 0.01), 2.0)) * sin(progress * 3.14159265);
      vec4 col = mix(getFromColor(uv), getToColor(uv), m);
      return vec4(clamp(col.rgb + vec3(1.0, 0.97, 0.91) * band * 0.65, 0.0, 1.0), 1.0);
    }`,
  },
  {
    id: "hueSweep",
    title: "Chromatic Front Sweep",
    tip: "Cinetic spectral colour front sweeps across and cools into the next shot",
    category: "Light & Focus",
    glsl: `vec4 transition(vec2 uv) {
      float x = uFlip > 0.5 ? 1.0 - uv.x : uv.x;
      float width = mix(0.08, 0.26, uFeather);
      float pos = progress * (1.0 + width * 3.0) - width * 1.5;
      float m = 1.0 - smoothstep(pos - width, pos + width, x);
      float lead = exp(-pow((x - (pos + width * 0.35)) / max(width * 0.5, 0.01), 2.0));
      float trail = exp(-pow((x - (pos - width * 0.35)) / max(width * 0.5, 0.01), 2.0));
      float env = sin(progress * 3.14159265);
      vec4 col = mix(getFromColor(uv), getToColor(uv), m);
      vec3 tint = vec3(0.28, 0.62, 1.0) * lead + vec3(0.95, 0.55, 0.85) * trail;
      return vec4(clamp(col.rgb + tint * env * 0.45, 0.0, 1.0), 1.0);
    }`,
  },
  {
    id: "lumaMelt",
    title: "Luminance Melt",
    tip: "Brightest regions of the incoming shot break through first",
    category: "Light & Focus",
    glsl: `vec4 transition(vec2 uv) {
      vec4 aCol = getFromColor(uv);
      vec4 bCol = getToColor(uv);
      float luma = dot(bCol.rgb, vec3(0.2126, 0.7152, 0.0722));
      float key = uFlip > 0.5 ? luma : 1.0 - luma;
      float soft = mix(0.04, 0.32, uFeather);
      float p = progress * (1.0 + soft * 2.0) - soft;
      float m = 1.0 - smoothstep(p - soft, p + soft, key);
      return mix(aCol, bCol, m);
    }`,
  },

  {
    id: "crossOver",
    title: "Evaporate Cross-over",
    tip: "The shot evaporates behind a soft front while shrinking; the next enters huge and blurred from the side",
    category: "Light & Focus",
    glsl: `vec4 transition(vec2 uv) {
      float x = uFlip > 0.5 ? 1.0 - uv.x : uv.x;
      float dir = uFlip > 0.5 ? -1.0 : 1.0;
      float soft = mix(0.03, 0.2, uFeather);
      float front = mix(-soft * 2.0, 1.0 + soft * 2.0, smoothstep(0.0, 0.7, progress));
      float keep = smoothstep(front - soft, front + soft, x);
      float so = 1.0 - 0.12 * progress;
      vec4 outgoing = getFromColor((uv - 0.5) / so + 0.5);
      float k = 1.0 - pow(1.0 - progress, 3.0);
      float s = mix(2.2, 1.0, k);
      vec2 c = (uv - 0.5 + vec2(dir * mix(0.32, 0.0, k), 0.0)) / s + 0.5;
      float r = mix(0.004, 0.016, uFeather) * (1.0 - k);
      vec4 incoming = (getToColor(c + vec2(r, r)) + getToColor(c - vec2(r, r)) + getToColor(c + vec2(r, -r)) + getToColor(c - vec2(r, -r))) * 0.25;
      float ain = clamp(progress * 4.0, 0.0, 1.0) * min(1.0, 0.4 + k);
      return mix(incoming, outgoing, keep * (1.0 - ain * 0.6));
    }`,
  },
  {
    id: "heatBleach",
    title: "Heat Bleach",
    tip: "Highlights lead the shot through olive, gold and peach to white, then the next shot develops",
    category: "Light & Focus",
    glsl: `vec4 transition(vec2 uv) {
      vec4 src = getFromColor(uv);
      float l = dot(src.rgb, vec3(0.2126, 0.7152, 0.0722));
      float h = smoothstep(0.0, 0.5, progress);
      float lead = mix(0.15, 0.6, uFeather);
      float w = clamp(h * (1.0 + lead) - (1.0 - l) * lead, 0.0, 1.0);
      vec3 heat = mix(vec3(0.27, 0.26, 0.1), vec3(0.83, 0.66, 0.38), smoothstep(0.15, 0.5, w));
      heat = mix(heat, vec3(1.0, 0.82, 0.7), smoothstep(0.45, 0.8, w));
      heat = mix(heat, vec3(1.0), smoothstep(0.75, 1.0, w));
      vec3 bleached = mix(src.rgb, heat, w);
      return vec4(mix(bleached, getToColor(uv).rgb, smoothstep(0.5, 1.0, progress)), 1.0);
    }`,
  },
  {
    id: "whipStreak",
    title: "Shutter Whip Streak",
    tip: "Directional horizontal shutter-smeared whip across the cut",
    category: "Speed & Glitch",
    glsl: `vec4 transition(vec2 uv) {
      float dir = uFlip > 0.5 ? -1.0 : 1.0;
      float speed = sin(progress * 3.14159265);
      float smear = speed * mix(0.03, 0.11, uFeather);
      float ep = smoothstep(0.0, 1.0, progress);
      float p = mix(-0.002, 1.002, ep);
      vec2 outUv = uv - vec2(dir * ep, 0.0);
      vec2 inUv = uv + vec2(dir * (1.0 - ep), 0.0);
      vec4 acc = vec4(0.0);
      for (int i = -3; i <= 3; i++) {
        vec2 off = vec2(float(i) / 3.0 * smear * dir, 0.0);
        float useIn = dir > 0.0 ? 1.0 - step(p, uv.x + off.x) : step(1.0 - p, uv.x + off.x);
        acc += mix(getFromColor(outUv + off), getToColor(inUv + off), useIn);
      }
      return acc / 7.0;
    }`,
  },
  {
    id: "zoomCross",
    title: "Log Zoom-Through",
    tip: "Exponential 2x zoom-through carrying scale across the cut",
    category: "Speed & Glitch",
    glsl: `vec4 transition(vec2 uv) {
      float dir = uFlip > 0.5 ? -1.0 : 1.0;
      float ep = smoothstep(0.0, 1.0, progress);
      float scaleOut = exp2(dir * ep * 0.85);
      float scaleIn = exp2(-dir * (1.0 - ep) * 0.85);
      vec2 outUv = (uv - 0.5) / scaleOut + 0.5;
      vec2 inUv = (uv - 0.5) / scaleIn + 0.5;
      float streak = sin(progress * 3.14159265) * mix(0.01, 0.05, uFeather);
      vec2 rad = (uv - 0.5) * streak;
      vec4 aCol = 0.5 * (getFromColor(abs(fract((outUv - rad) * 0.5 + 0.5) * 2.0 - 1.0)) + getFromColor(abs(fract((outUv + rad) * 0.5 + 0.5) * 2.0 - 1.0)));
      vec4 bCol = 0.5 * (getToColor(abs(fract((inUv - rad) * 0.5 + 0.5) * 2.0 - 1.0)) + getToColor(abs(fract((inUv + rad) * 0.5 + 0.5) * 2.0 - 1.0)));
      return mix(aCol, bCol, ep);
    }`,
  },
  {
    id: "invertFlash",
    title: "Polarity Flash Band",
    tip: "Cinetic InvertBand crisp inverted-luminance band snapping across the cut",
    category: "Speed & Glitch",
    glsl: `vec4 transition(vec2 uv) {
      float x = uFlip > 0.5 ? 1.0 - uv.x : uv.x;
      float w = mix(0.08, 0.22, uFeather);
      float pos = progress * (1.0 + w * 2.4) - w * 1.2;
      float m = 1.0 - smoothstep(pos - 0.008, pos + 0.008, x);
      float inBand = (1.0 - smoothstep(pos + w * 0.5 - 0.008, pos + w * 0.5 + 0.008, x))
                   * smoothstep(pos - w * 0.5 - 0.008, pos - w * 0.5 + 0.008, x);
      vec4 base = mix(getFromColor(uv), getToColor(uv), m);
      vec3 inv = vec3(1.0) - base.rgb;
      return vec4(mix(base.rgb, inv, inBand * sin(progress * 3.14159265)), 1.0);
    }`,
  },
  {
    id: "rgbSplitCut",
    title: "Chromatic Fringe Cut",
    tip: "Radial red/cyan chromatic aberration pulse bridging a high-energy cut",
    category: "Speed & Glitch",
    glsl: `vec4 transition(vec2 uv) {
      float pulse = sin(progress * 3.14159265);
      float amt = pulse * mix(0.012, 0.042, uFeather) * (uFlip > 0.5 ? -1.0 : 1.0);
      vec2 dir = (uv - 0.5) * amt + vec2(amt * 0.45, 0.0);
      float m = smoothstep(0.35, 0.65, progress);
      float r = mix(getFromColor(uv + dir).r, getToColor(uv + dir).r, m);
      float g = mix(getFromColor(uv).g, getToColor(uv).g, m);
      float bCh = mix(getFromColor(uv - dir).b, getToColor(uv - dir).b, m);
      return vec4(r, g, bCh, 1.0);
    }`,
  },
  {
    id: "glitchBreak",
    title: "Glitch Break",
    tip: "Four designed full-frame states hard-cut in turn: RGB ghost, blue mosaic, cyan-green, white",
    category: "Speed & Glitch",
    glsl: `vec4 transition(vec2 uv) {
      float s = floor(progress * 6.0);
      float amt = mix(0.004, 0.012, uFeather);
      if (s < 1.0) { return getFromColor(uv); }
      if (s > 4.0) { return getToColor(uv); }
      if (s < 2.0) {
        vec4 src = getFromColor(uv);
        float r = getFromColor(uv + vec2(amt, 0.0)).r;
        float bl = getFromColor(uv - vec2(amt, 0.0)).b;
        float ghost = dot(getFromColor(uv + vec2(0.0, amt * 3.0)).rgb, vec3(0.333));
        return vec4(mix(vec3(r, src.g, bl), vec3(1.0), ghost * 0.35), 1.0);
      }
      if (s < 3.0) {
        vec2 grid = vec2(6.0 * uRatio, 6.0);
        vec2 q = (floor(uv * grid) + 0.5) / grid;
        float l = dot(mix(getFromColor(q).rgb, getToColor(q).rgb, 0.5), vec3(0.299, 0.587, 0.114));
        return vec4(mix(vec3(0.02, 0.05, 0.25), vec3(0.45, 0.7, 1.0), l), 1.0);
      }
      if (s < 4.0) {
        float l = dot(getToColor(uv).rgb, vec3(0.299, 0.587, 0.114));
        return vec4(mix(vec3(0.0, 0.12, 0.1), vec3(0.4, 1.0, 0.8), l), 1.0);
      }
      return vec4(mix(getToColor(uv).rgb, vec3(1.0), 0.85), 1.0);
    }`,
  },
  {
    id: "filmDissolve",
    title: "Film Optical Dissolve",
    tip: "Photochemical optical-printer dissolve with linear-light S-curve shoulder blend",
    category: "Basic",
    glsl: `vec4 transition(vec2 uv) {
      vec4 fromC = getFromColor(uv);
      vec4 toC = getToColor(uv);
      float p = smoothstep(0.0, 1.0, progress);
      float g = mix(1.6, 2.2, uFeather);
      vec3 linA = pow(max(fromC.rgb, vec3(0.0)), vec3(g));
      vec3 linB = pow(max(toC.rgb, vec3(0.0)), vec3(g));
      float shoulder = sin(p * 3.14159265) * mix(0.04, 0.16, uFeather);
      vec3 blended = mix(linA, linB, p) + (linA * linB) * shoulder;
      return vec4(clamp(pow(max(blended, vec3(0.0)), vec3(1.0 / g)), 0.0, 1.0), 1.0);
    }`,
  },
  {
    id: "bokehDissolve",
    title: "Bokeh Dissolve",
    tip: "Highlight-weighted circular bokeh defocus melt bridging the two shots",
    category: "Light & Focus",
    glsl: `vec4 transition(vec2 uv) {
      float pulse = sin(progress * 3.14159265);
      float rad = pulse * mix(0.01, 0.036, uFeather);
      if (rad < 0.0002) {
        return progress < 0.5 ? getFromColor(uv) : getToColor(uv);
      }
      vec3 accA = vec3(0.0);
      vec3 accB = vec3(0.0);
      float wA = 0.0;
      float wB = 0.0;
      for (int i = 0; i < 12; i++) {
        float ang = float(i) * 0.52359878;
        float ring = i < 6 ? 0.55 : 1.0;
        vec2 off = vec2(cos(ang) / uRatio, sin(ang)) * rad * ring;
        vec3 ca = getFromColor(uv + off).rgb;
        vec3 cb = getToColor(uv + off).rgb;
        float la = 1.0 + pow(max(dot(ca, vec3(0.2126, 0.7152, 0.0722)), 0.0), 3.0) * 2.5 * pulse;
        float lb = 1.0 + pow(max(dot(cb, vec3(0.2126, 0.7152, 0.0722)), 0.0), 3.0) * 2.5 * pulse;
        accA += ca * la;
        accB += cb * lb;
        wA += la;
        wB += lb;
      }
      vec3 colA = accA / max(wA, 0.0001);
      vec3 colB = accB / max(wB, 0.0001);
      return vec4(mix(colA, colB, smoothstep(0.18, 0.82, progress)), 1.0);
    }`,
  },
  {
    id: "whipPan",
    title: "Cinema Whip Pan",
    tip: "High-velocity horizontal camera whip pan with multi-tap directional shutter blur",
    category: "Speed & Glitch",
    glsl: `vec4 transition(vec2 uv) {
      float dir = uFlip > 0.5 ? -1.0 : 1.0;
      float ep = progress < 0.5
        ? 4.0 * progress * progress * progress
        : 1.0 - pow(max(-2.0 * progress + 2.0, 0.0), 3.0) * 0.5;
      float vel = sin(progress * 3.14159265);
      float smear = vel * mix(0.04, 0.14, uFeather);
      vec2 outUv = uv - vec2(dir * ep, 0.0);
      vec2 inUv = uv + vec2(dir * (1.0 - ep), 0.0);
      vec4 acc = vec4(0.0);
      for (int i = -4; i <= 4; i++) {
        float fi = float(i) * 0.25;
        vec2 off = vec2(fi * smear * dir, 0.0);
        float sx = uv.x + off.x;
        float useIn = dir > 0.0 ? 1.0 - step(ep, sx) : step(1.0 - ep, sx);
        acc += mix(getFromColor(outUv + off), getToColor(inUv + off), useIn);
      }
      return acc / 9.0;
    }`,
  },
  {
    id: "whipTilt",
    title: "Cinema Whip Tilt",
    tip: "High-velocity vertical camera whip tilt with multi-tap directional shutter blur",
    category: "Speed & Glitch",
    glsl: `vec4 transition(vec2 uv) {
      float dir = uFlip > 0.5 ? -1.0 : 1.0;
      float ep = progress < 0.5
        ? 4.0 * progress * progress * progress
        : 1.0 - pow(max(-2.0 * progress + 2.0, 0.0), 3.0) * 0.5;
      float vel = sin(progress * 3.14159265);
      float smear = vel * mix(0.04, 0.14, uFeather);
      vec2 outUv = uv - vec2(0.0, dir * ep);
      vec2 inUv = uv + vec2(0.0, dir * (1.0 - ep));
      vec4 acc = vec4(0.0);
      for (int i = -4; i <= 4; i++) {
        float fi = float(i) * 0.25;
        vec2 off = vec2(0.0, fi * smear * dir);
        float sy = uv.y + off.y;
        float useIn = dir > 0.0 ? 1.0 - step(ep, sy) : step(1.0 - ep, sy);
        acc += mix(getFromColor(outUv + off), getToColor(inUv + off), useIn);
      }
      return acc / 9.0;
    }`,
  },
  {
    id: "splitDiopter",
    title: "Split Diopter Slide",
    tip: "Optical split-diopter focal plane boundary slides across with soft glass refraction",
    category: "Light & Focus",
    glsl: `vec4 transition(vec2 uv) {
      float axis = uFlip > 0.5 ? 1.0 - uv.x : uv.x;
      float band = mix(0.03, 0.12, uFeather);
      float pos = progress * (1.0 + band * 2.4) - band * 1.2;
      float dist = abs(axis - pos);
      float seam = exp(-pow(max(dist / max(band * 0.65, 0.005), 0.0), 2.0)) * sin(progress * 3.14159265);
      float rad = seam * mix(0.006, 0.022, uFeather);
      vec2 refr = vec2((axis - pos) * seam * 0.18, 0.0);
      vec4 aCol = (getFromColor(uv + refr + vec2(rad, 0.0)) + getFromColor(uv + refr - vec2(rad, 0.0)) + getFromColor(uv + refr)) / 3.0;
      vec4 bCol = (getToColor(uv - refr + vec2(rad, 0.0)) + getToColor(uv - refr - vec2(rad, 0.0)) + getToColor(uv - refr)) / 3.0;
      float m = 1.0 - smoothstep(pos - band, pos + band, axis);
      return mix(aCol, bCol, m);
    }`,
  },
  {
    id: "bloomDissolve",
    title: "Bloom Dissolve",
    tip: "Highlights expand into a soft overexposed bloom glow across the transition",
    category: "Light & Focus",
    glsl: `vec4 transition(vec2 uv) {
      float pulse = sin(progress * 3.14159265);
      float rad = pulse * mix(0.008, 0.028, uFeather);
      vec4 baseA = getFromColor(uv);
      vec4 baseB = getToColor(uv);
      if (pulse < 0.001) {
        return progress < 0.5 ? baseA : baseB;
      }
      vec3 glow = vec3(0.0);
      for (int i = 0; i < 8; i++) {
        float ang = float(i) * 0.78539816;
        vec2 off = vec2(cos(ang) / uRatio, sin(ang)) * rad;
        vec3 s = mix(getFromColor(uv + off).rgb, getToColor(uv + off).rgb, progress);
        float hi = smoothstep(0.35, 0.95, dot(s, vec3(0.2126, 0.7152, 0.0722)));
        glow += s * hi;
      }
      glow = (glow / 8.0) * pulse * mix(0.85, 1.85, uFeather);
      vec3 merged = mix(baseA.rgb, baseB.rgb, smoothstep(0.15, 0.85, progress));
      return vec4(clamp(merged + glow, 0.0, 1.0), 1.0);
    }`,
  },
  {
    id: "lensFlareCut",
    title: "Anamorphic Flare Cut",
    tip: "Sweeping anamorphic lens flare streak and warm bloom flash bridging the cut",
    category: "Light & Focus",
    glsl: `vec4 transition(vec2 uv) {
      float dir = uFlip > 0.5 ? -1.0 : 1.0;
      float env = sin(progress * 3.14159265);
      float fx = dir > 0.0 ? mix(-0.2, 1.2, progress) : mix(1.2, -0.2, progress);
      vec2 d = (uv - vec2(fx, 0.5)) * vec2(uRatio, 1.0);
      float core = exp(-dot(d, d) * mix(18.0, 7.0, uFeather));
      float streak = exp(-abs(uv.y - 0.5) * mix(32.0, 14.0, uFeather)) * exp(-abs(uv.x - fx) * 2.2);
      float ghost = exp(-length((uv - vec2(1.0 - fx, 0.5)) * vec2(uRatio, 1.0)) * 5.5);
      vec3 flare = (vec3(1.0, 0.92, 0.78) * core + vec3(0.42, 0.74, 1.0) * streak * 0.85 + vec3(1.0, 0.68, 0.35) * ghost * 0.45) * env;
      float m = smoothstep(0.28, 0.72, progress);
      vec3 col = mix(getFromColor(uv).rgb, getToColor(uv).rgb, m);
      return vec4(clamp(col + flare * mix(0.65, 1.35, uFeather), 0.0, 1.0), 1.0);
    }`,
  },
  {
    id: "lightStreaks",
    title: "Light Leak Streaks",
    tip: "Organic diagonal cinema film light-leak streaks wash across the cut",
    category: "Light & Focus",
    glsl: `vec4 transition(vec2 uv) {
      float x = uFlip > 0.5 ? 1.0 - uv.x : uv.x;
      float env = sin(progress * 3.14159265);
      float axis = x * 0.78 + uv.y * 0.22;
      float w = mix(0.1, 0.28, uFeather);
      float pos = progress * (1.0 + w * 2.6) - w * 1.3;
      float d1 = (axis - pos) / max(w * 0.55, 0.01);
      float d2 = (axis - (pos - w * 0.5)) / max(w * 0.35, 0.01);
      float d3 = (axis - (pos + w * 0.45)) / max(w * 0.4, 0.01);
      float s1 = exp(-(d1 * d1));
      float s2 = exp(-(d2 * d2));
      float s3 = exp(-(d3 * d3));
      vec3 leak = (vec3(1.0, 0.48, 0.14) * s1 + vec3(1.0, 0.82, 0.36) * s2 * 0.7 + vec3(0.95, 0.22, 0.32) * s3 * 0.55) * env;
      float m = 1.0 - smoothstep(pos - w, pos + w, axis);
      vec3 base = mix(getFromColor(uv).rgb, getToColor(uv).rgb, m);
      return vec4(clamp(base + leak * 0.85, 0.0, 1.0), 1.0);
    }`,
  },
  {
    id: "cameraShakeCut",
    title: "Impact Camera Shake",
    tip: "Handheld kinetic camera-shake impulse peaking across a crisp impact cut",
    category: "Speed & Glitch",
    glsl: `vec4 transition(vec2 uv) {
      float dir = uFlip > 0.5 ? -1.0 : 1.0;
      float env = pow(max(sin(progress * 3.14159265), 0.0), 1.5);
      float amp = env * mix(0.012, 0.045, uFeather);
      float phase = progress * 34.0;
      float jx = (sin(phase) * 0.65 + cos(phase * 1.73) * 0.35) * amp * dir;
      float jy = (cos(phase * 1.31) * 0.6 + sin(phase * 2.17) * 0.4) * amp;
      float zoom = 1.0 + env * mix(0.03, 0.12, uFeather);
      vec2 suv = (uv - 0.5) / zoom + 0.5 + vec2(jx, jy);
      float m = smoothstep(0.42, 0.58, progress);
      vec4 cA = 0.5 * (getFromColor(suv) + getFromColor(suv - vec2(jx, jy) * 0.5));
      vec4 cB = 0.5 * (getToColor(suv) + getToColor(suv - vec2(jx, jy) * 0.5));
      return mix(cA, cB, m);
    }`,
  },
  {
    id: "parallaxPush",
    title: "Multi-Plane Parallax Push",
    tip: "Layered depth parallax bands slide the incoming shot over the outgoing frame",
    category: "Wipe & Split",
    glsl: `vec4 transition(vec2 uv) {
      float dir = uFlip > 0.5 ? -1.0 : 1.0;
      float ep = 1.0 - pow(max(1.0 - progress, 0.0), 2.8);
      float bandLag = (1.0 - uv.y) * 0.22;
      float localP = clamp(ep * 1.22 - bandLag, 0.0, 1.0);
      float soft = mix(0.002, 0.06, uFeather);
      float p = localP * (1.0 + soft * 2.0) - soft;
      vec2 inUv = uv + vec2((1.0 - ep) * dir * 0.85, 0.0);
      vec2 outUv = uv - vec2(ep * dir * 0.45, 0.0);
      float m = dir > 0.0
        ? 1.0 - smoothstep(p - soft, p + soft, uv.x)
        : smoothstep(1.0 - p - soft, 1.0 - p + soft, uv.x);
      return mix(getFromColor(outUv), getToColor(inUv), m);
    }`,
  },
  {
    id: "eyeBlink",
    title: "Cinematic Eye Blink",
    tip: "Curved upper and lower eyelids close to dark and reopen on the incoming shot",
    category: "Mask & Iris",
    glsl: `vec4 transition(vec2 uv) {
      float blink = 1.0 - abs(progress * 2.0 - 1.0);
      float shut = pow(max(blink, 0.0), mix(1.4, 0.75, uFeather));
      float dx = (uv.x - 0.5) * 2.0;
      float arch = 0.14 * (1.0 - dx * dx);
      float openHalf = mix(0.58 + arch, -0.02, shut);
      float soft = mix(0.015, 0.08, uFeather) * (1.0 - 0.5 * shut);
      float dist = abs(uv.y - 0.5);
      float visible = 1.0 - smoothstep(openHalf - soft, openHalf + soft, dist);
      vec4 shot = progress < 0.5 ? getFromColor(uv) : getToColor(uv);
      return vec4(shot.rgb * visible, 1.0);
    }`,
  },
  THROUGH_THE_EYE,
  {
    id: "shutterWipe",
    title: "Rotary Shutter Wipe",
    tip: "Mechanical cinema shutter blades sweep across the frame to reveal the next shot",
    category: "Wipe & Split",
    glsl: `vec4 transition(vec2 uv) {
      float slats = 5.0;
      float x = uFlip > 0.5 ? 1.0 - uv.x : uv.x;
      float cell = fract(x * slats);
      float idx = floor(x * slats) / slats;
      float soft = mix(0.004, 0.08, uFeather);
      float localP = clamp(progress * 1.35 - idx * 0.35, 0.0, 1.0);
      float p = localP * (1.0 + soft * 2.0) - soft;
      float m = 1.0 - smoothstep(p - soft, p + soft, cell);
      return mix(getFromColor(uv), getToColor(uv), m);
    }`,
  },
  {
    id: "smokeDissolve",
    title: "Smoke Wisps Dissolve",
    tip: "Organic swirling smoke noise front dissolves smoothly into the next shot",
    category: "Light & Focus",
    glsl: `vec4 transition(vec2 uv) {
      float x = uFlip > 0.5 ? 1.0 - uv.x : uv.x;
      vec2 p = vec2(x * 5.0 * uRatio, uv.y * 5.0);
      vec2 i0 = floor(p);
      vec2 f0 = fract(p);
      vec2 u0 = f0 * f0 * (3.0 - 2.0 * f0);
      float a0 = fract(dot(i0, vec2(0.1031, 0.11369)) * 47.17);
      float b0 = fract(dot(i0 + vec2(1.0, 0.0), vec2(0.1031, 0.11369)) * 47.17);
      float c0 = fract(dot(i0 + vec2(0.0, 1.0), vec2(0.1031, 0.11369)) * 47.17);
      float d0 = fract(dot(i0 + vec2(1.0, 1.0), vec2(0.1031, 0.11369)) * 47.17);
      float n1 = mix(mix(a0, b0, u0.x), mix(c0, d0, u0.x), u0.y);
      float swirl = 0.5 + 0.5 * sin(p.x * 1.3 + n1 * 4.2 + p.y * 0.9);
      float field = clamp(n1 * 0.6 + swirl * 0.4, 0.0, 1.0);
      float soft = mix(0.06, 0.28, uFeather);
      float thr = progress * (1.0 + soft * 2.0) - soft;
      float m = 1.0 - smoothstep(thr - soft, thr + soft, field);
      float dEdge = (field - thr) / max(soft, 0.02);
      float edge = sin(progress * 3.14159265) * exp(-(dEdge * dEdge));
      vec2 disp = vec2(n1 - 0.5, swirl - 0.5) * edge * 0.02;
      vec4 col = mix(getFromColor(uv + disp), getToColor(uv - disp), m);
      return vec4(clamp(col.rgb + vec3(0.18, 0.19, 0.21) * edge * 0.35, 0.0, 1.0), 1.0);
    }`,
  },
  {
    id: "heatHazeCut",
    title: "Thermal Heat Haze Cut",
    tip: "Rising thermal shimmer waves distort the seam before resolving into the next shot",
    category: "Light & Focus",
    glsl: `vec4 transition(vec2 uv) {
      float env = sin(progress * 3.14159265);
      float dir = uFlip > 0.5 ? -1.0 : 1.0;
      float amp = env * mix(0.008, 0.032, uFeather);
      float w1 = sin(uv.y * 38.0 - progress * 18.0 * dir + uv.x * 9.0);
      float w2 = cos(uv.y * 71.0 - progress * 26.0 * dir - uv.x * 14.0);
      vec2 disp = vec2((w1 * 0.65 + w2 * 0.35) * amp, (w2 - w1) * amp * 0.35);
      float m = smoothstep(0.22, 0.78, progress);
      vec4 cA = getFromColor(uv + disp);
      vec4 cB = getToColor(uv - disp);
      vec3 col = mix(cA.rgb, cB.rgb, m) + vec3(0.24, 0.11, 0.03) * env * mix(0.12, 0.35, uFeather);
      return vec4(clamp(col, 0.0, 1.0), 1.0);
    }`,
  },
  {
    id: "reededGlass",
    title: "Reeded Glass Sweep",
    tip: "Architectural fluted glass bars refract and wipe across to reveal the next shot",
    category: "Wipe & Split",
    glsl: `vec4 transition(vec2 uv) {
      float x = uFlip > 0.5 ? 1.0 - uv.x : uv.x;
      float flutes = mix(18.0, 34.0, uFeather);
      float cell = fract(uv.x * flutes) - 0.5;
      float soft = mix(0.06, 0.24, uFeather);
      float pos = progress * (1.0 + soft * 2.4) - soft * 1.2;
      float dBand = (x - pos) / max(soft, 0.02);
      float band = exp(-(dBand * dBand)) * sin(progress * 3.14159265);
      vec2 refr = vec2(cell * band * 0.06, 0.0);
      float m = 1.0 - smoothstep(pos - soft, pos + soft, x);
      vec4 col = mix(getFromColor(uv + refr), getToColor(uv - refr), m);
      float spec = pow(max(1.0 - abs(cell) * 2.0, 0.0), 4.0) * band * 0.18;
      return vec4(clamp(col.rgb + vec3(spec), 0.0, 1.0), 1.0);
    }`,
  },
  {
    id: "vhsTracking",
    title: "VHS Tracking Glitch",
    tip: "Analog VHS tracking roll band with horizontal sync tear and chroma offset",
    category: "Speed & Glitch",
    glsl: `vec4 transition(vec2 uv) {
      float env = sin(progress * 3.14159265);
      float y = uFlip > 0.5 ? 1.0 - uv.y : uv.y;
      float bandPos = progress;
      float bandDist = abs(y - bandPos);
      float band = (1.0 - smoothstep(0.0, mix(0.06, 0.22, uFeather), bandDist)) * env;
      float lineId = floor(uv.y * 160.0);
      float stepId = floor(progress * 24.0);
      float h = fract(dot(vec2(lineId, stepId), vec2(0.1031, 0.11369)) * 73.13) - 0.5;
      float tear = h * band * mix(0.03, 0.1, uFeather);
      float ca = band * 0.016;
      vec2 suv = vec2(uv.x + tear, uv.y);
      float p = progress * 1.08 - 0.04;
      float m = 1.0 - smoothstep(p - 0.04, p + 0.04, y);
      float r = mix(getFromColor(suv + vec2(ca, 0.0)).r, getToColor(suv + vec2(ca, 0.0)).r, m);
      float g = mix(getFromColor(suv).g, getToColor(suv).g, m);
      float bCh = mix(getFromColor(suv - vec2(ca, 0.0)).b, getToColor(suv - vec2(ca, 0.0)).b, m);
      vec3 col = clamp(vec3(r, g, bCh) + vec3(band * 0.14), 0.0, 1.0);
      return vec4(col, 1.0);
    }`,
  },
  {
    id: "slitScan",
    title: "Optical Slit Scan",
    tip: "Slit-scan temporal streak pulls pixels horizontally across the reveal line",
    category: "Speed & Glitch",
    glsl: `vec4 transition(vec2 uv) {
      float x = uFlip > 0.5 ? 1.0 - uv.x : uv.x;
      float band = mix(0.04, 0.22, uFeather);
      float pos = progress * (1.0 + band * 2.0) - band;
      float inSlit = (1.0 - smoothstep(pos + band, pos + band + 0.01, x)) * smoothstep(pos - band - 0.01, pos - band, x);
      float slitX = uFlip > 0.5 ? 1.0 - clamp(pos, 0.0, 1.0) : clamp(pos, 0.0, 1.0);
      vec2 stretchedUv = mix(uv, vec2(slitX, uv.y), inSlit * sin(progress * 3.14159265));
      float m = 1.0 - smoothstep(pos - band * 0.35, pos + band * 0.35, x);
      return mix(getFromColor(stretchedUv), getToColor(stretchedUv), m);
    }`,
  },
  {
    id: "pixelScan",
    title: "Pixel Column Scan",
    tip: "Horizontal pixel-stretch scanline sweeps across and locks in the incoming shot",
    category: "Speed & Glitch",
    glsl: `vec4 transition(vec2 uv) {
      float x = uFlip > 0.5 ? 1.0 - uv.x : uv.x;
      float p = progress;
      float env = sin(progress * 3.14159265);
      float rows = mix(90.0, 28.0, uFeather);
      float rowY = (floor(uv.y * rows) + 0.5) / rows;
      float seamX = uFlip > 0.5 ? 1.0 - p : p;
      float dist = abs(x - p);
      float streakMask = (1.0 - smoothstep(0.0, mix(0.06, 0.24, uFeather), dist)) * env;
      vec2 qUv = mix(uv, vec2(seamX, rowY), streakMask);
      float cutP = progress * 1.03 - 0.015;
      float m = 1.0 - smoothstep(cutP - 0.015, cutP + 0.015, x);
      return mix(getFromColor(qUv), getToColor(qUv), m);
    }`,
  },
  {
    id: "zoomBlur",
    title: "Cinema Zoom Blur",
    tip: "Multi-tap radial optical zoom blur punching cleanly into the incoming shot",
    category: "Speed & Glitch",
    glsl: `vec4 transition(vec2 uv) {
      float dir = uFlip > 0.5 ? -1.0 : 1.0;
      float env = sin(progress * 3.14159265);
      float strength = env * mix(0.08, 0.28, uFeather);
      vec2 toCenter = uv - 0.5;
      float scaleOut = exp2(dir * progress * 0.45);
      float scaleIn = exp2(-dir * (1.0 - progress) * 0.45);
      vec2 outBase = toCenter / scaleOut + 0.5;
      vec2 inBase = toCenter / scaleIn + 0.5;
      vec4 accA = vec4(0.0);
      vec4 accB = vec4(0.0);
      for (int i = 0; i < 8; i++) {
        float t = (float(i) / 7.0 - 0.5) * strength;
        accA += getFromColor(abs(fract((outBase - toCenter * t) * 0.5 + 0.5) * 2.0 - 1.0));
        accB += getToColor(abs(fract((inBase - toCenter * t) * 0.5 + 0.5) * 2.0 - 1.0));
      }
      float m = smoothstep(0.25, 0.75, progress);
      return mix(accA / 8.0, accB / 8.0, m);
    }`,
  },
] as const satisfies readonly TransitionDef[];

export type BuiltinTransitionId = (typeof TRANSITIONS)[number]["id"];

export type ShotTransition = {
  params?: Record<string, number | boolean | number[]>;
  fx: string;
  len: number;
  ease?: TransitionEase;
  feather?: number;
  flip?: boolean;
  props?: { vars?: Record<string, string>; text?: Record<string, string> };
};
