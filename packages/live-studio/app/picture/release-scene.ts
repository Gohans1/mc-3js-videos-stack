import type { Draw } from "film/scene";

type DisposableLike = { dispose?: () => void };

type TextureLike = DisposableLike & {
  isTexture?: boolean;
  isRenderTargetTexture?: boolean;
  userData?: Record<string, unknown>;
};

type ShadowTargetLike = DisposableLike & { depthTexture?: DisposableLike | null };

type LightShadowLike = {
  map?: ShadowTargetLike | null;
  mapPass?: ShadowTargetLike | null;
};

type SceneObjectLike = {
  isInstancedMesh?: boolean;
  geometry?: DisposableLike;
  material?: Record<string, unknown> | Record<string, unknown>[];
  skeleton?: DisposableLike | null;
  shadow?: LightShadowLike;
  dispose?: () => void;
};

type SceneLike = {
  traverse?: (cb: (obj: SceneObjectLike) => void) => void;
  environment?: TextureLike | null;
  background?: TextureLike | null;
};

type DisposableSceneDraw = Draw & {
  dispose?: () => void;
  disposeOpenFilm?: () => void;
  disposeTransitions?: () => void;
  tools?: Draw["tools"] & {
    scene?: SceneLike;
    lookdev?: { dispose?: () => void };
    composer?: { dispose?: () => void };
    post?: { dispose?: () => void };
  };
};

const isProtectedTexture = (tex: TextureLike): boolean => {
  const ud = tex.userData;
  return Boolean(ud && (ud.shared === true || ud.cached === true || ud.isPersistent === true));
};

const disposeSceneResources = (scene: SceneLike | undefined) => {
  if (!scene) return;
  const instancedMeshes = new Set<DisposableLike>();
  const skeletons = new Set<DisposableLike>();
  const shadowTargets = new Set<ShadowTargetLike>();
  const geometries = new Set<DisposableLike>();
  const materials = new Set<DisposableLike>();
  const textures = new Set<TextureLike>();
  const collectTexture = (value: unknown) => {
    if (
      value &&
      typeof value === "object" &&
      (value as TextureLike).isTexture === true &&
      !(value as TextureLike).isRenderTargetTexture &&
      !isProtectedTexture(value as TextureLike) &&
      typeof (value as TextureLike).dispose === "function"
    ) {
      textures.add(value as TextureLike);
    }
  };
  const collectUniformValue = (value: unknown) => {
    if (Array.isArray(value)) {
      for (const item of value) collectTexture(item);
    } else {
      collectTexture(value);
    }
  };
  try {
    scene.traverse?.((obj) => {
      if (obj.isInstancedMesh === true && typeof obj.dispose === "function") {
        instancedMeshes.add(obj);
      }
      if (obj.skeleton && typeof obj.skeleton.dispose === "function") {
        skeletons.add(obj.skeleton);
      }
      if (obj.geometry && typeof obj.geometry.dispose === "function") {
        geometries.add(obj.geometry);
      }
      if (obj.material) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const mat of mats) {
          if (!mat || typeof mat !== "object") continue;
          if (typeof (mat as DisposableLike).dispose === "function") {
            materials.add(mat as DisposableLike);
          }
          for (const value of Object.values(mat)) collectTexture(value);
          const uniforms = (mat as { uniforms?: unknown }).uniforms;
          if (uniforms && typeof uniforms === "object") {
            for (const entry of Object.values(uniforms as Record<string, unknown>)) {
              if (entry && typeof entry === "object" && "value" in entry) {
                collectUniformValue((entry as { value?: unknown }).value);
              }
            }
          }
        }
      }
      if (obj.shadow?.map) shadowTargets.add(obj.shadow.map);
      if (obj.shadow?.mapPass) shadowTargets.add(obj.shadow.mapPass);
    });
  } catch {}
  collectTexture(scene.environment);
  collectTexture(scene.background);
  for (const mesh of instancedMeshes) {
    try {
      mesh.dispose?.();
    } catch {}
  }
  for (const skeleton of skeletons) {
    try {
      skeleton.dispose?.();
    } catch {}
  }
  for (const target of shadowTargets) {
    try {
      target.depthTexture?.dispose?.();
    } catch {}
    try {
      target.dispose?.();
    } catch {}
  }
  for (const geo of geometries) {
    try {
      geo.dispose?.();
    } catch {}
  }
  for (const mat of materials) {
    try {
      mat.dispose?.();
    } catch {}
  }
  for (const tex of textures) {
    try {
      tex.dispose?.();
    } catch {}
  }
};

const disposingCanvases = new WeakSet<HTMLCanvasElement>();

export const markCanvasDisposing = (canvas: HTMLCanvasElement | null | undefined) => {
  if (canvas) disposingCanvases.add(canvas);
};

export const isCanvasDisposing = (canvas: HTMLCanvasElement | null | undefined) =>
  Boolean(canvas && disposingCanvases.has(canvas));

export type ContextLossMode = "sync" | "defer" | "never";

export type ReleaseSceneOptions = {
  loseContext?: ContextLossMode;
};

const runDeferred = (fn: () => void) => {
  const idle = (globalThis as { requestIdleCallback?: (cb: () => void) => unknown })
    .requestIdleCallback;
  if (typeof idle === "function") idle(fn);
  else setTimeout(fn, 0);
};

export const loseCanvasWebGLContext = (
  canvas: HTMLCanvasElement | null | undefined,
  options: { defer?: boolean } = {},
) => {
  if (!canvas) return;
  markCanvasDisposing(canvas);
  if (typeof canvas.getContext !== "function") return;
  const triggerLoss = () => {
    try {
      const gl =
        (canvas.getContext("webgl2") as WebGL2RenderingContext | null) ??
        (canvas.getContext("webgl") as WebGLRenderingContext | null);
      if (gl && !gl.isContextLost?.()) {
        gl.getExtension("WEBGL_lose_context")?.loseContext();
      }
    } catch {}
  };
  if (options.defer) runDeferred(triggerLoss);
  else triggerLoss();
};

export const releaseSceneDraw = (
  draw: Draw,
  canvas?: HTMLCanvasElement | null,
  options: ReleaseSceneOptions = {},
) => {
  const disposable = draw as DisposableSceneDraw;
  const renderer = disposable.tools?.renderer as
    | {
        domElement?: HTMLCanvasElement;
        dispose?: () => void;
        forceContextLoss?: () => void;
        getContext?: () => { isContextLost?: () => boolean } | null | undefined;
        renderLists?: { dispose?: () => void };
      }
    | undefined;
  markCanvasDisposing(canvas);
  markCanvasDisposing(renderer?.domElement);
  try {
    disposable.disposeOpenFilm?.();
  } catch {}
  try {
    disposable.disposeTransitions?.();
  } catch {}
  try {
    disposable.dispose?.();
  } catch {}
  try {
    disposable.tools?.lookdev?.dispose?.();
  } catch {}
  try {
    disposable.tools?.composer?.dispose?.();
  } catch {}
  try {
    disposable.tools?.post?.dispose?.();
  } catch {}
  disposeSceneResources(disposable.tools?.scene);
  try {
    renderer?.renderLists?.dispose?.();
  } catch {}
  try {
    renderer?.dispose?.();
  } catch {}
  const loseMode = options.loseContext ?? "sync";
  if (loseMode !== "never" && typeof renderer?.forceContextLoss === "function") {
    const forceLoss = () => {
      try {
        const gl = typeof renderer.getContext === "function" ? renderer.getContext() : null;
        if (gl?.isContextLost?.()) return;
        renderer.forceContextLoss?.();
      } catch {}
    };
    if (loseMode === "defer") runDeferred(forceLoss);
    else forceLoss();
  }
  if (canvas) {
    canvas.width = 1;
    canvas.height = 1;
  }
};
