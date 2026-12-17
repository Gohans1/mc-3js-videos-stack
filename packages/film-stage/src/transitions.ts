import BezierEasing from "bezier-easing";
import * as THREE from "three";
import { FullScreenQuad } from "three/addons/postprocessing/Pass.js";

import { EASES } from "./camera-meta";
import {
  extendedTransitions,
  transitionExtension,
  type TransitionRenderer,
} from "./transition-extension";
import {
  type ShotTransition,
  type TransitionDef,
  type TransitionEase,
  TRANSITIONS,
} from "./transitions-meta";
export * from "./transitions-meta";

type Shot = { t: number; transition?: ShotTransition };

const bezierCache = new Map<string, (x: number) => number>();
function evalTuple(tuple: readonly [number, number, number, number], x: number) {
  const key = tuple.join(",");
  let fn = bezierCache.get(key);
  if (!fn) {
    fn = BezierEasing(tuple[0], tuple[1], tuple[2], tuple[3]);
    bezierCache.set(key, fn);
  }
  return fn(x);
}

export function transitionProgress(rawProgress: number, ease?: TransitionEase) {
  const u = Math.max(0, Math.min(1, rawProgress));
  if (!ease || ease === "auto" || ease === "linear") return u;
  if (typeof ease !== "string") {
    return ease.length === 4 ? evalTuple([ease[0], ease[1], ease[2], ease[3]], u) : u;
  }
  if (ease === "smooth") return EASES.stdInOut(u);
  if (ease === "snap") return EASES.snapOut(u);
  if (ease === "glide") return EASES.glideOut(u);
  if (ease in EASES) return EASES[ease as keyof typeof EASES](u);
  return u;
}

const normalizeFeather = (feather?: number) =>
  typeof feather === "number" && Number.isFinite(feather) ? Math.max(0, Math.min(1, feather)) : 0.5;

const TRANSITION_ALIASES: Readonly<Record<string, string>> = {
  burnPaper: "paperBurn",
};

function findTransition(fx: string, extra?: readonly TransitionDef[]): TransitionDef | null {
  const resolved = TRANSITION_ALIASES[fx] ?? fx;
  return (
    extra?.find((x) => x.id === fx || x.id === resolved) ??
    TRANSITIONS.find((x) => x.id === fx || x.id === resolved) ??
    transitionExtension(fx)?.definition ??
    transitionExtension(resolved)?.definition ??
    null
  );
}

export function transitionLength(
  shots: Shot[],
  end: number,
  i: number,
  extra?: readonly TransitionDef[],
) {
  const tr = shots[i]?.transition;
  if (!i || !tr || !Number.isFinite(tr.len) || tr.len <= 0 || !findTransition(tr.fx, extra)) {
    return 0;
  }
  return Math.max(
    0,
    Math.min(tr.len, shots[i].t - shots[i - 1].t, (shots[i + 1]?.t ?? end) - shots[i].t),
  );
}

export function transitionAt(
  shots: Shot[],
  end: number,
  t: number,
  extra?: readonly TransitionDef[],
) {
  for (let i = 1; i < shots.length; i++) {
    const len = transitionLength(shots, end, i, extra);
    const start = shots[i].t - len / 2;
    if (len > 0 && t >= start && t < start + len) {
      const spec = shots[i].transition!;
      const rawProgress = Math.max(0, Math.min(1, (t - shots[i].t) / len + 0.5));
      const ease =
        !spec.ease || spec.ease === "auto" ? findTransition(spec.fx, extra)?.ease : spec.ease;
      return {
        shot: i,
        rawProgress,
        progress: transitionProgress(rawProgress, ease),
        fx: spec.fx,
        feather: normalizeFeather(spec.feather),
        flip: Boolean(spec.flip),
      };
    }
  }
  return null;
}

export const viewTime = (shots: Shot[], end: number, i: number, t: number) =>
  Math.max(shots[i].t, Math.min(t, (shots[i + 1]?.t ?? end) - 1e-6));

export function transitionViewTimes(shots: Shot[], end: number, i: number, t: number) {
  return {
    time: t,
    segmentAt: viewTime(shots, end, i, t),
  };
}

export function makeTransitions(
  renderer: THREE.WebGLRenderer,
  frame: (t: number, shot?: number) => void,
  shots: () => Shot[],
  end: () => number,
  free: { on: boolean; previewEffects?: boolean },
  finish?: (t: number) => void,
  enabled?: (cut: number) => boolean,
  extra?: readonly TransitionDef[],
) {
  const size = new THREE.Vector2(1, 1);
  let a: THREE.FramebufferTexture | null = null;
  let b: THREE.FramebufferTexture | null = null;
  const ensureBuffers = () => {
    renderer.getDrawingBufferSize(size);
    const w = Math.max(1, Math.floor(size.x));
    const h = Math.max(1, Math.floor(size.y));
    if (!a) {
      a = new THREE.FramebufferTexture(w, h);
      a.wrapS = a.wrapT = THREE.ClampToEdgeWrapping;
    } else if (a.image.width !== w || a.image.height !== h) {
      a.dispose();
      a.image.width = w;
      a.image.height = h;
      a.needsUpdate = true;
    }
    if (!b) {
      b = new THREE.FramebufferTexture(w, h);
      b.wrapS = b.wrapT = THREE.ClampToEdgeWrapping;
    } else if (b.image.width !== w || b.image.height !== h) {
      b.dispose();
      b.image.width = w;
      b.image.height = h;
      b.needsUpdate = true;
    }
    return { a, b };
  };
  const releaseBuffers = () => {
    if (!a && !b) return;
    a?.dispose();
    b?.dispose();
    a = null;
    b = null;
    materials.forEach((m) => {
      m.uniforms.a.value = null;
      m.uniforms.b.value = null;
    });
  };

  const additions = [...extendedTransitions(), ...(extra ?? [])];
  const catalogue: readonly TransitionDef[] = [
    ...TRANSITIONS.filter((b0) => !additions.some((x) => x.id === b0.id)),
    ...additions,
  ];
  const external = new Map<string, TransitionRenderer>();
  const prepared = new Map<string, number>();
  let disposed = false;
  const extensionFor = (id: string) => {
    if (disposed) return null;
    const extension = transitionExtension(id);
    if (!extension?.create) return null;
    if (!external.has(id)) external.set(id, extension.create(renderer));
    return external.get(id)!;
  };

  const materials = new Map<string, THREE.ShaderMaterial>();
  const materialFor = (def: TransitionDef) => {
    let mat = materials.get(def.id);
    if (!mat) {
      mat = new THREE.ShaderMaterial({
        depthTest: false,
        depthWrite: false,
        toneMapped: false,
        uniforms: {
          a: { value: null },
          b: { value: null },
          progress: { value: 0 },
          uRawProgress: { value: 0 },
          uFeather: { value: 0.5 },
          uFlip: { value: 0 },
          uRatio: { value: size.y > 0 ? size.x / size.y : 16 / 9 },
        },
        vertexShader:
          "varying vec2 uvOut; void main() { uvOut = uv; gl_Position = vec4(position.xy, 0., 1.); }",
        fragmentShader: `
          uniform sampler2D a, b;
          uniform float progress, uRawProgress, uFeather, uFlip, uRatio;
          varying vec2 uvOut;
          vec4 getFromColor(vec2 uv) { return texture2D(a, clamp(uv, vec2(0.0005), vec2(0.9995))); }
          vec4 getToColor(vec2 uv) { return texture2D(b, clamp(uv, vec2(0.0005), vec2(0.9995))); }
          ${def.glsl}
          void main() { gl_FragColor = transition(uvOut); }`,
      });
      for (const [name, value] of Object.entries(def.uniforms ?? {})) {
        if (!Object.hasOwn(mat.uniforms, name)) mat.uniforms[name] = { value };
      }
      materials.set(def.id, mat);
    }
    return mat;
  };

  const quad = new FullScreenQuad();
  const active = (t: number) =>
    free.on && !free.previewEffects ? null : transitionAt(shots(), end(), t, catalogue);
  const draw = (t: number) => {
    if (disposed) return;
    const tr = active(t);
    const def = tr ? findTransition(tr.fx, catalogue) : null;
    if (!tr || !def || enabled?.(shots()[tr.shot].t) === false) {
      releaseBuffers();
      frame(t);
      finish?.(t);
      return;
    }
    const extension = extensionFor(tr.fx);
    if (extension) {
      releaseBuffers();
      if (prepared.get(tr.fx) === t) extension.draw();
      else frame(t, t < shots()[tr.shot].t ? tr.shot - 1 : tr.shot);
      finish?.(t);
      return;
    }
    const { a: texA, b: texB } = ensureBuffers();
    const capture = (shot: number, texture: THREE.FramebufferTexture) => {
      frame(t, shot);
      renderer.setRenderTarget(null);
      renderer.copyFramebufferToTexture(texture);
    };
    if (t < shots()[tr.shot].t) {
      capture(tr.shot, texB);
      capture(tr.shot - 1, texA);
    } else {
      capture(tr.shot - 1, texA);
      capture(tr.shot, texB);
    }
    const material = materialFor(def);
    material.uniforms.a.value = texA;
    material.uniforms.b.value = texB;
    material.uniforms.progress.value = tr.progress;
    material.uniforms.uRawProgress.value = tr.rawProgress;
    material.uniforms.uFeather.value = tr.feather;
    material.uniforms.uFlip.value = tr.flip ? 1 : 0;
    material.uniforms.uRatio.value = size.y > 0 ? size.x / size.y : 16 / 9;
    for (const [name, value] of Object.entries(def.uniforms ?? {})) {
      if (!["a", "b", "progress", "uRawProgress", "uFeather", "uFlip", "uRatio"].includes(name))
        material.uniforms[name].value = shots()[tr.shot].transition?.params?.[name] ?? value;
    }
    quad.material = material;
    const auto = renderer.autoClear;
    renderer.autoClear = false;
    try {
      quad.render(renderer);
    } finally {
      renderer.autoClear = auto;
    }
    finish?.(t);
  };
  draw.transitions = catalogue;
  draw.needsPreparation = (t: number) => {
    const tr = active(t);
    return !!tr && !!transitionExtension(tr.fx)?.create;
  };
  draw.prepareFrame = async (t: number) => {
    if (disposed) return;
    const tr = active(t);
    if (!tr || enabled?.(shots()[tr.shot].t) === false) return;
    const extension = extensionFor(tr.fx);
    if (!extension) return;
    try {
      await extension.prepare(
        tr.progress,
        (incoming) => {
          if (disposed) return renderer.domElement;
          frame(t, tr.shot - (incoming ? 0 : 1));
          return renderer.domElement;
        },
        shots()[tr.shot].transition?.props,
      );
      if (disposed) {
        if (external.get(tr.fx) === extension) {
          external.delete(tr.fx);
          extension.dispose();
        }
        prepared.delete(tr.fx);
        return;
      }
      prepared.set(tr.fx, t);
    } catch (error) {
      prepared.delete(tr.fx);
      if (external.get(tr.fx) === extension) {
        external.delete(tr.fx);
        extension.dispose();
      }
      if (disposed) return;
      throw error;
    }
  };
  draw.release = releaseBuffers;
  draw.disposeTransitions = () => {
    if (disposed) return;
    disposed = true;
    releaseBuffers();
    materials.forEach((m) => m.dispose());
    materials.clear();
    external.forEach((value) => value.dispose());
    external.clear();
    prepared.clear();
    quad.dispose();
  };
  return draw;
}
