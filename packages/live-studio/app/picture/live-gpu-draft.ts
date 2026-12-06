export interface DraftEffectLike {
  name?: string;
  uniforms?: Map<string, { value: unknown }>;
  update?: (...args: unknown[]) => unknown;
}

export interface DraftPassLike {
  name?: string;
  enabled?: boolean;
  renderToScreen?: boolean;
  configuration?: Record<string, unknown> | null;
  illumPass?: unknown;
  compositorPass?: unknown;
  effects?: ReadonlyArray<DraftEffectLike | null | undefined>;
}

export interface DraftComposerLike {
  passes?: ReadonlyArray<DraftPassLike>;
}

export interface DraftShadowLike {
  autoUpdate: boolean;
  needsUpdate: boolean;
  intensity?: number;
  map?: unknown;
}

export interface DraftLightLike {
  isDirectionalLight?: boolean;
  isSpotLight?: boolean;
  isPointLight?: boolean;
  visible?: boolean;
  castShadow?: boolean;
  intensity?: number;
  shadow?: DraftShadowLike | null;
}

export interface DraftSceneLike {
  visible?: boolean;
  children?: ReadonlyArray<unknown>;
  traverseVisible?: (callback: (object: unknown) => void) => void;
}

export interface LiveGpuDraftOptions {
  active: boolean;
  shot: number;
  scrubbing?: boolean;
  practicals?: Iterable<{ light: DraftLightLike }>;
}

interface DraftState {
  frame: number;
  lastShot: number;
}

interface CachedLightEntry {
  light: DraftLightLike & { shadow: DraftShadowLike };
  isPractical: boolean;
  ancestors: DraftNodeLike[];
}

interface CachedSceneLights {
  shot: number;
  childrenLen: number;
  age: number;
  entries: CachedLightEntry[];
}

export interface DraftMatrixNodeLike {
  visible?: boolean;
  isCamera?: boolean;
  isSkinnedMesh?: boolean;
  isLight?: boolean;
  matrixAutoUpdate?: boolean;
  matrixWorldAutoUpdate?: boolean;
  matrixWorldNeedsUpdate?: boolean;
  parent?: DraftMatrixNodeLike | null;
  matrix?: unknown;
  matrixWorld?: {
    copy: (m: unknown) => void;
    multiplyMatrices: (a: unknown, b: unknown) => void;
  };
  updateMatrix?: () => void;
  updateMatrixWorld?: (force?: boolean) => void;
  children?: ReadonlyArray<DraftMatrixNodeLike>;
}

const guardedMatrixScenes = new WeakSet<object>();

const applyNodeWorldAndChildren = (
  node: DraftMatrixNodeLike,
  force: boolean,
  baseUpdateFn: (force?: boolean) => void,
) => {
  if (node.matrixAutoUpdate) node.updateMatrix?.();
  let nextForce = force;
  if (node.matrixWorldNeedsUpdate || nextForce) {
    if (node.matrixWorldAutoUpdate === true && node.matrixWorld && node.matrix !== undefined) {
      if (!node.parent) node.matrixWorld.copy(node.matrix);
      else if (node.parent.matrixWorld)
        node.matrixWorld.multiplyMatrices(node.parent.matrixWorld, node.matrix);
    }
    node.matrixWorldNeedsUpdate = false;
    nextForce = true;
  }
  const children = node.children;
  if (!children) return;
  for (let i = 0; i < children.length; i++) {
    const child = children[i];
    if (child.visible || child.isCamera) {
      updateVisibleMatrixTree(child, nextForce, baseUpdateFn);
    } else if (nextForce) {
      child.matrixWorldNeedsUpdate = true;
    }
  }
};

const updateVisibleMatrixTree = (
  node: DraftMatrixNodeLike,
  force: boolean,
  baseUpdateFn: (force?: boolean) => void,
) => {
  if (
    node.isSkinnedMesh ||
    node.isCamera ||
    node.isLight ||
    node.updateMatrixWorld !== baseUpdateFn
  ) {
    node.updateMatrixWorld?.(force);
    return;
  }
  applyNodeWorldAndChildren(node, force, baseUpdateFn);
};

export const installVisibleSceneMatrixGuard = (scene: unknown) => {
  if (
    !scene ||
    typeof scene !== "object" ||
    guardedMatrixScenes.has(scene) ||
    Object.hasOwn(scene, "updateMatrixWorld")
  )
    return;
  const node = scene as DraftMatrixNodeLike;
  const origUpdate = node.updateMatrixWorld;
  if (typeof origUpdate !== "function" || !Array.isArray(node.children)) return;
  const childWithBase = node.children.find(
    (c) => c && !c.isSkinnedMesh && !c.isCamera && typeof c.updateMatrixWorld === "function",
  );
  const baseUpdateFn = childWithBase?.updateMatrixWorld ?? origUpdate;
  guardedMatrixScenes.add(scene);
  node.updateMatrixWorld = function (this: DraftMatrixNodeLike, force = false) {
    if (!this.children) {
      origUpdate.call(this, force);
      return;
    }
    applyNodeWorldAndChildren(this, Boolean(force), baseUpdateFn);
  };
};
const LIGHT_CACHE_TTL_FRAMES = 30;
const draftStates = new WeakMap<object, DraftState>();
const sceneLightCache = new WeakMap<object, CachedSceneLights>();

const _practicalList: Array<DraftLightLike & { shadow: DraftShadowLike }> = [];
const _directionalList: Array<DraftLightLike & { shadow: DraftShadowLike }> = [];
const _seenPracticals = new Set<DraftLightLike>();
const _seenDirectionals = new Set<DraftLightLike>();

interface FrameScratch {
  disabledPasses: Array<{ pass: DraftPassLike; enabled: boolean }>;
  disabledBlooms: Array<{
    effect: DraftEffectLike;
    intensityEntry: { value: unknown } | null;
    intensity: unknown;
    hasOwnUpdate: boolean;
    update: ((...args: unknown[]) => unknown) | undefined;
  }>;
  throttledShadows: Array<{
    shadow: DraftShadowLike;
    autoUpdate: boolean;
    needsUpdate: boolean;
  }>;
}

const noopBloomUpdate = () => {};
const _scratchPool: FrameScratch[] = [];
const acquireScratch = (): FrameScratch =>
  _scratchPool.pop() ?? { disabledPasses: [], disabledBlooms: [], throttledShadows: [] };
const releaseScratch = (scratch: FrameScratch) => {
  scratch.disabledPasses.length = 0;
  scratch.disabledBlooms.length = 0;
  scratch.throttledShadows.length = 0;
  if (_scratchPool.length < 4) _scratchPool.push(scratch);
};

const isHeavyDraftPass = (pass: DraftPassLike): boolean => {
  if (
    pass.name === "N8AOPostPass" ||
    pass.name === "N8AOPass" ||
    Boolean(
      pass.configuration &&
        typeof pass.configuration === "object" &&
        "aoRadius" in pass.configuration,
    )
  ) {
    return true;
  }
  if (pass.name === "GodraysPass" || ("illumPass" in pass && "compositorPass" in pass)) {
    return true;
  }
  if (Array.isArray(pass.effects) && pass.effects.length === 1) {
    const effectName = pass.effects[0]?.name;
    if (effectName === "DepthOfFieldEffect" || effectName === "SMAAEffect") {
      return true;
    }
  }
  return false;
};

const isActiveShadowPractical = (
  value: unknown,
): value is DraftLightLike & { shadow: DraftShadowLike } => {
  if (!value || typeof value !== "object") return false;
  const light = value as DraftLightLike;
  return Boolean(
    (light.isSpotLight || light.isPointLight) &&
      light.visible !== false &&
      light.castShadow &&
      (light.intensity ?? 0) > 1e-4 &&
      light.shadow &&
      light.shadow.autoUpdate !== false &&
      (light.shadow.intensity ?? 1) > 0,
  );
};

const isActiveShadowDirectional = (
  value: unknown,
): value is DraftLightLike & { shadow: DraftShadowLike } => {
  if (!value || typeof value !== "object") return false;
  const light = value as DraftLightLike;
  return Boolean(
    light.isDirectionalLight &&
      light.visible !== false &&
      light.castShadow &&
      (light.intensity ?? 0) > 1e-4 &&
      light.shadow &&
      light.shadow.autoUpdate !== false &&
      (light.shadow.intensity ?? 1) > 0,
  );
};

interface DraftNodeLike {
  visible?: boolean;
  children?: ReadonlyArray<unknown>;
}

const isCandidateShadowLight = (
  value: unknown,
): value is DraftLightLike & { shadow: DraftShadowLike } => {
  if (!value || typeof value !== "object") return false;
  const light = value as DraftLightLike;
  return Boolean(
    (light.isSpotLight || light.isPointLight || light.isDirectionalLight) &&
      light.castShadow &&
      light.shadow,
  );
};

const scanSceneShadowLights = (scene: DraftSceneLike): CachedLightEntry[] => {
  const entries: CachedLightEntry[] = [];
  const stack: DraftNodeLike[] = [];
  const walk = (node: unknown) => {
    if (!node || typeof node !== "object") return;
    const item = node as DraftNodeLike;
    if (isCandidateShadowLight(item)) {
      entries.push({
        light: item,
        isPractical: Boolean(item.isSpotLight || item.isPointLight),
        ancestors: stack.slice(),
      });
    }
    const nodeItem = node as DraftNodeLike;
    const children = nodeItem.children;
    if (children && children.length > 0) {
      stack.push(nodeItem);
      for (let i = 0; i < children.length; i++) walk(children[i]);
      stack.pop();
    }
  };
  walk(scene);
  return entries;
};

const isAncestryVisible = (ancestors: DraftNodeLike[]): boolean => {
  for (let i = 0; i < ancestors.length; i++) {
    if (ancestors[i].visible === false) return false;
  }
  return true;
};

const collectShadowLights = (
  scene: DraftSceneLike | null | undefined,
  practicals: Iterable<{ light: DraftLightLike }> | undefined,
  shot: number,
  shotChanged: boolean,
): {
  practicals: Array<DraftLightLike & { shadow: DraftShadowLike }>;
  directionals: Array<DraftLightLike & { shadow: DraftShadowLike }>;
} => {
  _practicalList.length = 0;
  _directionalList.length = 0;
  _seenPracticals.clear();
  _seenDirectionals.clear();

  if (practicals !== undefined) {
    for (const handle of practicals) {
      const light = handle?.light;
      if (isActiveShadowPractical(light) && !_seenPracticals.has(light)) {
        _seenPracticals.add(light);
        _practicalList.push(light);
      }
    }
  }

  if (scene) {
    const childrenLen = scene.children?.length ?? 0;
    let cached = sceneLightCache.get(scene);
    if (
      !cached ||
      shotChanged ||
      cached.shot !== shot ||
      cached.childrenLen !== childrenLen ||
      cached.age >= LIGHT_CACHE_TTL_FRAMES
    ) {
      cached = {
        shot,
        childrenLen,
        age: 0,
        entries: scanSceneShadowLights(scene),
      };
      sceneLightCache.set(scene, cached);
    } else {
      cached.age++;
    }

    const { entries } = cached;
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      if (!isAncestryVisible(entry.ancestors)) continue;
      if (entry.isPractical) {
        if (isActiveShadowPractical(entry.light) && !_seenPracticals.has(entry.light)) {
          _seenPracticals.add(entry.light);
          _practicalList.push(entry.light);
        }
      } else if (isActiveShadowDirectional(entry.light) && !_seenDirectionals.has(entry.light)) {
        _seenDirectionals.add(entry.light);
        _directionalList.push(entry.light);
      }
    }
  }

  return { practicals: _practicalList, directionals: _directionalList };
};

export const withLiveGpuDraft = <T>(
  composer: DraftComposerLike | null | undefined,
  scene: DraftSceneLike | null | undefined,
  opts: LiveGpuDraftOptions,
  run: () => T,
): T => {
  const stateKey = composer ?? scene;
  if (!opts.active) {
    if (stateKey) {
      const existing = draftStates.get(stateKey);
      if (existing) existing.lastShot = -1;
    }
    if (scene) sceneLightCache.delete(scene);
    return run();
  }

  const scratch = acquireScratch();
  const { disabledPasses, disabledBlooms, throttledShadows } = scratch;
  const passes = composer?.passes;
  const scrubbing = Boolean(opts.scrubbing);
  if (passes) {
    for (let i = 0; i < passes.length; i++) {
      const pass = passes[i];
      if (!pass || !pass.enabled) continue;
      if (!pass.renderToScreen && isHeavyDraftPass(pass)) {
        disabledPasses.push({ pass, enabled: pass.enabled });
        pass.enabled = false;
      } else if (Array.isArray(pass.effects)) {
        for (let j = 0; j < pass.effects.length; j++) {
          const eff = pass.effects[j];
          if (eff?.name === "BloomEffect") {
            const intensityEntry = eff.uniforms?.get("intensity") ?? null;
            disabledBlooms.push({
              effect: eff,
              intensityEntry,
              intensity: intensityEntry?.value,
              hasOwnUpdate: Object.prototype.hasOwnProperty.call(eff, "update"),
              update: eff.update,
            });
            if (intensityEntry) intensityEntry.value = 0;
            if (typeof eff.update === "function") eff.update = noopBloomUpdate;
          }
        }
      }
    }
  }

  if (stateKey) {
    let state = draftStates.get(stateKey);
    if (!state) {
      state = { frame: 0, lastShot: -1 };
      draftStates.set(stateKey, state);
    }
    const shotChanged = opts.shot !== state.lastShot;
    const { practicals: shadowPracticals, directionals: shadowDirectionals } = collectShadowLights(
      scene,
      opts.practicals,
      opts.shot,
      shotChanged,
    );
    if (shotChanged && !scrubbing) {
      state.frame = 1;
    } else {
      if (shadowPracticals.length > 1 || (scrubbing && shadowPracticals.length > 0)) {
        const stride = scrubbing ? Math.max(8, shadowPracticals.length) : Math.min(6, shadowPracticals.length);
        for (let idx = 0; idx < shadowPracticals.length; idx++) {
          const light = shadowPracticals[idx];
          const shouldUpdate = !light.shadow.map || (idx + state.frame) % stride === 0;
          if (!shouldUpdate) {
            throttledShadows.push({
              shadow: light.shadow,
              autoUpdate: light.shadow.autoUpdate,
              needsUpdate: light.shadow.needsUpdate,
            });
            light.shadow.autoUpdate = false;
            light.shadow.needsUpdate = false;
          }
        }
      }
      const directionalStride = scrubbing ? 8 : 2;
      for (let idx = 0; idx < shadowDirectionals.length; idx++) {
        const light = shadowDirectionals[idx];
        const shouldUpdate = !light.shadow.map || state.frame % directionalStride === 0;
        if (!shouldUpdate) {
          throttledShadows.push({
            shadow: light.shadow,
            autoUpdate: light.shadow.autoUpdate,
            needsUpdate: light.shadow.needsUpdate,
          });
          light.shadow.autoUpdate = false;
          light.shadow.needsUpdate = false;
        }
      }
      if (shadowPracticals.length > 1 || shadowDirectionals.length > 0) {
        state.frame++;
      }
    }
    state.lastShot = opts.shot;
  }

  try {
    return run();
  } finally {
    for (let i = 0; i < disabledPasses.length; i++) {
      const entry = disabledPasses[i];
      entry.pass.enabled = entry.enabled;
    }
    for (let i = 0; i < disabledBlooms.length; i++) {
      const entry = disabledBlooms[i];
      if (entry.intensityEntry) entry.intensityEntry.value = entry.intensity;
      if (entry.hasOwnUpdate) entry.effect.update = entry.update;
      else delete entry.effect.update;
    }
    for (let i = 0; i < throttledShadows.length; i++) {
      const entry = throttledShadows[i];
      entry.shadow.autoUpdate = entry.autoUpdate;
      entry.shadow.needsUpdate = entry.needsUpdate;
    }
    releaseScratch(scratch);
  }
};
