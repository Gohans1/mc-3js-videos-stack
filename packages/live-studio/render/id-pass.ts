// @ts-nocheck
import * as THREE from "three";

import { labelOf, pairOf } from "./target";

export const WIDE = 3,
  TARGET = 1,
  OTHER = 4095;

export const isUsableRenderer = (r) =>
  Boolean(
    r &&
      typeof r.render === "function" &&
      typeof r.setRenderTarget === "function" &&
      typeof r.readRenderTargetPixels === "function" &&
      typeof r.clear === "function" &&
      typeof r.setClearColor === "function",
  );

const faint = (material) => material.transparent && (material.opacity ?? 1) < 0.5;

export const idPass = (W2, H2, seeThrough = faint) => {
  let gl2, rt, buf;
  const idMats = new Map();
  let hide = null;
  const ensureHide = () => (hide ??= new THREE.MeshBasicMaterial({ visible: false }));
  const dispose = () => {
    rt?.dispose?.();
    rt = null;
    for (const mat of new Set(idMats.values())) {
      if (mat && mat !== hide) mat.dispose?.();
    }
    idMats.clear();
    hide?.dispose?.();
    hide = null;
    if (gl2) {
      gl2.dispose?.();
      gl2.forceContextLoss?.();
      gl2 = null;
    }
    buf = null;
  };
  const idMat = (src, id) => {
    const h = ensureHide();
    if (!src || src.visible === false) return h;
    const key = `${src.uuid}:${id}`;
    if (!idMats.has(key)) {
      const see = seeThrough(src, id);
      const m = new THREE.MeshBasicMaterial({
        color: new THREE.Color().setRGB(
          (id & 255) / 255,
          (id >> 8) / 255,
          0,
          THREE.LinearSRGBColorSpace,
        ),
        map: src.map ?? null,
        alphaMap: src.alphaMap ?? null,
        opacity: src.opacity ?? 1,
        alphaTest: src.alphaTest || (src.transparent ? 0.5 : 0),
        side: src.side ?? THREE.FrontSide,
        toneMapped: false,
        fog: false,
        clippingPlanes: src.clippingPlanes ?? null,
        clipIntersection: Boolean(src.clipIntersection),
      });
      m.onBeforeCompile = (s) => {
        s.fragmentShader = s.fragmentShader.replace(
          "#include <color_fragment>",
          "#include <color_fragment>\n\tdiffuseColor.rgb = diffuse;",
        );
      };
      m.customProgramCacheKey = () => "seen-id";
      idMats.set(key, see ? h : m);
    }
    return idMats.get(key);
  };

  const passes = (tools, isTarget, withAlone = true) => {
    const { scene, camera, objects } = tools;
    const shared = isUsableRenderer(tools.renderer) ? tools.renderer : null;
    const renderer = shared ?? (gl2 ??= new THREE.WebGLRenderer({ antialias: false }));
    if (!rt) {
      rt = new THREE.WebGLRenderTarget(W2, H2, { depthBuffer: true });
      buf = [new Uint8Array(W2 * H2 * 4), new Uint8Array(W2 * H2 * 4)];
    }
    const wide = new THREE.PerspectiveCamera().copy(camera, false);
    camera.matrixWorld.decompose(wide.position, wide.quaternion, wide.scale);
    wide.fov = Math.min(
      140,
      (2 * Math.atan(WIDE * Math.tan((camera.fov * Math.PI) / 360)) * 180) / Math.PI,
    );
    wide.updateProjectionMatrix();
    const ids = new Map((objects ?? []).map((entry, i) => [pairOf(entry)[1], i + 2])),
      names = new Map([...ids].map(([l, i]) => [i, l]));
    const meshes = [],
      off = [],
      keep = { bg: scene.background, fog: scene.fog, over: scene.overrideMaterial };
    const prevTarget = renderer.getRenderTarget?.() ?? null;
    const prevCubeFace = renderer.getActiveCubeFace?.();
    const prevMipLevel = renderer.getActiveMipmapLevel?.();
    const prevClearColor = new THREE.Color();
    const hasClearColor = typeof renderer.getClearColor === "function";
    if (hasClearColor) renderer.getClearColor(prevClearColor);
    const prevClearAlpha =
      typeof renderer.getClearAlpha === "function" ? renderer.getClearAlpha() : undefined;
    const prevAutoClear = renderer.autoClear;
    const prevShadowEnabled = renderer.shadowMap?.enabled;
    const prevToneMapping = renderer.toneMapping;
    const prevOutputColorSpace = renderer.outputColorSpace;
    const prevScissorTest =
      typeof renderer.getScissorTest === "function" ? renderer.getScissorTest() : undefined;

    scene.background = null;
    scene.fog = null;
    scene.overrideMaterial = null;
    scene.traverseVisible((o) => {
      if (o.isMesh)
        meshes.push([
          o,
          isTarget(o) ? TARGET : (ids.get(labelOf(objects, o)) ?? OTHER),
          o.material,
        ]);
      else if (o.isSprite || o.isPoints || o.isLine) {
        off.push(o);
        o.visible = false;
      }
    });
    try {
      renderer.autoClear = true;
      if (renderer.shadowMap) renderer.shadowMap.enabled = false;
      renderer.toneMapping = THREE.NoToneMapping;
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.setScissorTest?.(false);
      renderer.setRenderTarget(rt);
      renderer.setClearColor(0x000000, 1);
      for (const [k, alone] of withAlone
        ? [
            [0, false],
            [1, true],
          ]
        : [[0, false]]) {
        for (const [o, id, m0] of meshes) {
          const mat = (m) => (alone && id !== TARGET ? ensureHide() : idMat(m, id));
          o.material = Array.isArray(m0) ? m0.map(mat) : mat(m0);
        }
        renderer.clear();
        renderer.render(scene, wide);
        renderer.readRenderTargetPixels(rt, 0, 0, W2, H2, buf[k]);
        for (const [o, , m0] of meshes) o.material = m0;
      }
    } finally {
      for (const [o, , m0] of meshes) o.material = m0;
      for (const o of off) o.visible = true;
      Object.assign(scene, { background: keep.bg, fog: keep.fog, overrideMaterial: keep.over });
      if (
        prevTarget &&
        typeof prevCubeFace === "number" &&
        typeof prevMipLevel === "number"
      ) {
        renderer.setRenderTarget(prevTarget, prevCubeFace, prevMipLevel);
      } else {
        renderer.setRenderTarget(prevTarget);
      }
      if (hasClearColor && prevClearAlpha !== undefined) {
        renderer.setClearColor(prevClearColor, prevClearAlpha);
      }
      renderer.autoClear = prevAutoClear;
      if (renderer.shadowMap && prevShadowEnabled !== undefined) {
        renderer.shadowMap.enabled = prevShadowEnabled;
      }
      renderer.toneMapping = prevToneMapping;
      renderer.outputColorSpace = prevOutputColorSpace;
      if (prevScissorTest !== undefined) renderer.setScissorTest?.(prevScissorTest);
    }
    return { all: buf[0], alone: buf[1], names };
  };

  return { passes, dispose };
};
