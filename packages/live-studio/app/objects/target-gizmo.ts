import * as THREE from "three";
import { TransformControls } from "three/examples/jsm/controls/TransformControls.js";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import { LineSegments2 } from "three/examples/jsm/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/examples/jsm/lines/LineSegmentsGeometry.js";

import { transitionSelection } from "../core/selection";
import { S } from "../core/state";
import { get, set, studio } from "../core/store";
import { FPS } from "../core/time";
import {
  editKeys,
  files,
  hold,
  keyOf,
  keysOf,
  pickKeys,
  preview,
  rows,
  sameKey,
} from "../keys/keys";
import type { KeyRef } from "../keys/slice";
import { setPlaying } from "../playback/transport";
import {
  boundsOf,
  hitTarget,
  inferTargetTransform,
  matchesRow,
  type SceneTarget,
  targetsForKeys,
  type TransformBinding,
  type TransformMode as GizmoMode,
} from "./targets";

const DEG = 180 / Math.PI;
const _euler = new THREE.Euler();

const transformOf = (o3: THREE.Object3D) => {
  const e = _euler.setFromQuaternion(o3.quaternion, "YXZ");
  return {
    at: o3.position.toArray(),
    rot: [e.x, e.y, e.z].map((r) => Math.round(r * DEG * 10) / 10),
    scale: o3.scale.x,
  };
};
let gizmo: TransformControls | null = null;
const overlay = new THREE.Scene();
const nativeProxy = new THREE.Object3D();
overlay.add(nativeProxy);
type NativeDrag = { ref: KeyRef; binding: TransformBinding; snapshot: string };
let nativeDrag: NativeDrag | null = null;
export const nativeTransform = (ref: KeyRef) => {
  const editName = files[ref.f]?.edit;
  if (!editName || !S.tools?.targets) return undefined;
  const explicit = S.tools.targets.find((t) => {
    const row = t.transform?.row;
    return (
      row &&
      row.edit === editName &&
      row.path.length === ref.path.length &&
      matchesRow(row, row.edit, ref.path)
    );
  })?.transform;
  if (explicit) return explicit;
  const matched = S.tools.targets.find(
    (t) => !t.transform && t.rows.some((r) => matchesRow(r, editName, ref.path)),
  );
  return matched ? inferTargetTransform({ edit: editName, path: ref.path }, keyOf(ref)) : undefined;
};
const nativeSelection = () => {
  const s = get();
  if (
    s.keyPicks.length !== 1 ||
    s.clips.length ||
    s.camPicks.length ||
    s.textPicks.length
  )
    return null;
  const ref = s.keyPicks[0],
    binding = nativeTransform(ref),
    key = keyOf(ref);
  return binding && key && Math.abs(key.t - S.t) < 0.5 / FPS ? { ref, binding, key } : null;
};
const finishNative = (commit: boolean) => {
  const drag = nativeDrag;
  if (!drag) return;
  const value = transformOf(nativeProxy);
  nativeDrag = null;
  files[drag.ref.f].doc.restore(drag.snapshot);
  hold(false);
  if (commit) editKeys([drag.ref], (r, ks) => drag.binding.write(ks[r.i], value));
};
const cube = new THREE.BoxGeometry(1, 1, 1),
  edges = new THREE.EdgesGeometry(cube);
const boxGeometry = new LineSegmentsGeometry().fromEdgesGeometry(edges);
cube.dispose();
edges.dispose();
const boxMaterial = new LineMaterial({
  color: 0xe6e4d9,
  linewidth: 1,
  depthTest: false,
  depthWrite: false,
  toneMapped: false,
});
const hoverMaterial = boxMaterial.clone();
hoverMaterial.transparent = true;
hoverMaterial.opacity = 0.45;
const makeBox = (material = boxMaterial) =>
  Object.assign(new LineSegments2(boxGeometry, material), { box: new THREE.Box3() });
const fitBox = (box: ReturnType<typeof makeBox>, objects: THREE.Object3D[]) => {
  box.visible = !boundsOf(objects, box.box).isEmpty();
  if (box.visible) {
    box.box.getCenter(box.position);
    box.box.getSize(box.scale);
  }
};
const boxes = new Map<string, ReturnType<typeof makeBox>>();
const hoverBox = makeBox(hoverMaterial);
hoverBox.visible = false;
overlay.add(hoverBox);
let hovered: string | null = null;
const ensureGizmo = () => {
  if (gizmo || !S.tools) return gizmo;
  gizmo = new TransformControls(S.tools.camera, S.el.canvas);
  gizmo.setSize(0.9);
  overlay.add(gizmo.getHelper());
  gizmo.addEventListener("dragging-changed", (e) => {
    if (e.value) {
      const selected = nativeSelection();
      if (!selected) return;
      nativeDrag = {
        ref: selected.ref,
        binding: selected.binding,
        snapshot: files[selected.ref.f].doc.snapshot(),
      };
      hold(true);
      if (S.playing) setPlaying(false);
    } else finishNative(true);
  });
  gizmo.addEventListener("objectChange", () => {
    const o = gizmo!.object;
    if (o && gizmo!.getMode() === "scale") {
      const axis = gizmo!.axis ?? "XYZ",
        s = axis.includes("X") ? o.scale.x : axis.includes("Y") ? o.scale.y : o.scale.z;
      o.scale.setScalar(Math.max(0.05, s));
    }
    if (nativeDrag) {
      const { ref, binding } = nativeDrag,
        value = transformOf(nativeProxy);
      preview([ref], (r, ks) => binding.write(ks[r.i], value));
    }
    S.dirty = true;
  });
  window.addEventListener(
    "keydown",
    (e) => {
      if (e.key === "Escape" && nativeDrag) {
        e.preventDefault();
        e.stopPropagation();
        finishNative(false);
        gizmo!.reset();
        gizmo!.detach();
        S.dirty = true;
      }
    },
    { capture: true },
  );
  gizmo.addEventListener("change", () => {
    S.dirty = true;
  });
  gizmo.setTranslationSnap(1 / 16);
  gizmo.setRotationSnap(Math.PI / 12);
  gizmo.setScaleSnap(1 / 16);
  return gizmo;
};
export const setGizmo = (mode: GizmoMode) => {
  set({ gizmo: mode });
  gizmo?.setMode(mode);
  S.dirty = true;
};
export const gizmoBusy = () => !!gizmo?.enabled && (gizmo.dragging || gizmo.axis !== null);

studio.subscribe((s, was) => {
  if (
    s.gizmo !== was.gizmo ||
    s.keysRev !== was.keysRev ||
    s.keyPicks !== was.keyPicks
  )
    attach();
  if (s.keyPicks !== was.keyPicks) {
    S.finalAt = -1;
    S.dirty = true;
  }
});
export const attach = (redraw = true) => {
  if (gizmo?.dragging) return;
  if (redraw) S.dirty = true;
  const native = nativeSelection();
  if (!native) {
    gizmo?.detach();
    return;
  }
  const g = ensureGizmo();
  if (!g) return;
  let mode = get().gizmo;
  const v = native.binding.read(native.key);
  nativeProxy.position.fromArray(v.at);
  nativeProxy.quaternion.setFromEuler(
    new THREE.Euler(...(v.rot.map((r) => r / DEG) as [number, number, number]), "YXZ"),
  );
  nativeProxy.scale.setScalar(v.scale);
  if (!native.binding.axes[mode]) mode = Object.keys(native.binding.axes)[0] as GizmoMode;
  [g.showX, g.showY, g.showZ] = native.binding.axes[mode] ?? [true, true, true];
  if (g.object !== nativeProxy) g.attach(nativeProxy);
  g.setMode(mode);
};
export const hover = (target: SceneTarget | null) => {
  if ((target?.id ?? null) === hovered) return;
  hovered = target?.id ?? null;
  if (S.el?.canvas) S.el.canvas.style.cursor = "default";
  S.finalAt = -1;
  S.dirty = true;
};
export const selectTarget = (target: SceneTarget | null, additive = false) => {
  if (!target) {
    set(transitionSelection({ kind: "none" }, get().side));
    S.dirty = true;
    return;
  }
  const row = rows.find((r) => target.rows.some((b) => matchesRow(b, files[r.f].edit, r.path)));
  if (!row) return;
  const ks = keysOf(row.f, row.path);
  const i = Math.max(
    0,
    ks.findLastIndex((k) => k.t <= S.t),
  );
  const ref = { f: row.f, path: row.path, i },
    before = get().keyPicks;
  pickKeys(
    additive
      ? before.some((r) => sameKey(r, ref))
        ? before.filter((r) => !sameKey(r, ref))
        : [...before, ref]
      : [ref],
    "keys",
  );
};
let observedCanvas: HTMLCanvasElement | null = null;
let cachedCanvasWidth = 0;
let canvasResizeObserver: ResizeObserver | null = null;
const getCanvasClientWidth = (canvas: HTMLCanvasElement): number => {
  if (observedCanvas !== canvas) {
    canvasResizeObserver?.disconnect();
    observedCanvas = canvas;
    cachedCanvasWidth = canvas.clientWidth;
    if (typeof ResizeObserver !== "undefined") {
      canvasResizeObserver = new ResizeObserver((entries) => {
        const entry = entries[entries.length - 1];
        const w = entry?.contentRect.width;
        if (typeof w === "number" && w > 0) cachedCanvasWidth = w;
      });
      canvasResizeObserver.observe(canvas);
    }
  }
  if (cachedCanvasWidth <= 0) cachedCanvasWidth = canvas.clientWidth;
  return cachedCanvasWidth;
};
let hadOverlay = false;

export const drawGizmo = (sceneTools = S.tools) => {
  if (!sceneTools) return;
  const state = get();
  const { clean, mirror } = state.preview;
  if (gizmo) {
    gizmo.enabled = !clean && !mirror;
    gizmo.camera = sceneTools.camera;
  }
  if (clean || mirror) return;
  const keyPicks = state.keyPicks;
  if (!gizmo?.dragging && keyPicks.length) attach(false);
  if (!gizmo?.object && !hovered && keyPicks.length === 0) {
    if (hadOverlay) {
      for (const box of boxes.values()) box.visible = false;
      hoverBox.visible = false;
      hadOverlay = false;
    }
    return;
  }
  const all = sceneTools.targets ?? [];
  const selected = targetsForKeys(all, keyPicks, files);
  for (const box of boxes.values()) box.visible = false;
  for (const target of selected) {
    let box = boxes.get(target.id);
    if (!box) {
      box = makeBox();
      boxes.set(target.id, box);
      overlay.add(box);
    }
    fitBox(box, target.objects);
  }
  const h = all.find((t) => t.id === hovered && !selected.includes(t));
  if (h) fitBox(hoverBox, h.objects);
  else hoverBox.visible = false;
  if (!gizmo?.object && selected.length === 0 && !hoverBox.visible) {
    hadOverlay = false;
    return;
  }
  const r = sceneTools.renderer;
  if (!r) return;
  hadOverlay = true;
  boxMaterial.linewidth = hoverMaterial.linewidth =
    r.domElement.width / Math.max(1, getCanvasClientWidth(S.el.canvas));
  if (gizmo) gizmo.camera = sceneTools.camera;
  const auto = r.autoClear;
  r.autoClear = false;
  r.clearDepth();
  r.render(overlay, sceneTools.camera);
  r.autoClear = auto;
};
export const pickAt = (x: number, y: number) =>
  S.tools?.targets?.length
    ? hitTarget(S.tools.scene, S.tools.camera, S.tools.targets, x, y)
    : null;
