import { cameraKeySampleTime, findCameraKeyIndex, keys, setFocus } from "../camera/cam";
import { applyCameraPick, applyContinuityPick, cancelCameraPick } from "../camera/camera-framing";
import { applyOpticsFocusPick } from "../camera/camera-optics-track";
import { cameraGizmoBusy, pickCameraPath } from "../camera/campath";
import { PHONE } from "../core/device";
import { engine } from "../core/engine";
import { onWake, S } from "../core/state";
import { get, say, set } from "../core/store";
import { SAME } from "../core/time";
import { sketch } from "../notes/ink";
import { openNote, pointOrigin } from "../notes/notes";
import { gizmoBusy, hover, pickAt, selectTarget } from "../objects/target-gizmo";
import { pickPageAt, startPageDrag } from "../openfilm/onpicture";
import { setPlaying } from "../playback/transport";
import { startTextDrag, textAt, textDoubleClick } from "../text/onpicture";
import { pickText } from "../text/text";
import { activeCompareLayout, activeCompareVideo, compareVideoNaturalSize } from "./compare-video";
import { compareHitForPoint, compareStageAspect } from "./compare-video-model";
import { cameraForInput } from "./film-camera";
import { frameSize } from "./frame";
import {
  applyFreeCameraPick,
  flight,
  flyCam,
  moveCam,
  orbitFree,
  rememberFreeView,
  setFreeFocus,
  setOrbitPivot,
  turnAbout,
} from "./freecam";
import { IDLE_VIEWPORT_GESTURE, stepViewport, type ViewportGesture } from "./gesture";
import { lookAtClick } from "./look";
import { changePreview, picturePoint } from "./preview-state";

export const fit = () => {
  const r = (S.el.view.querySelector("[data-preview-pane]") ?? S.el.view).getBoundingClientRect();
  let w: number;
  let h: number;
  if (get().compareVideoMode) {
    const [nw, nh] = compareVideoNaturalSize();
    [w, h] = compareStageAspect(activeCompareVideo(), nw, nh, get().ratio);
  } else {
    [w, h] = frameSize(16);
  }
  const s = Math.min(r.width / w, r.height / h);
  const nextW = `${Math.floor(s * w)}px`;
  const nextH = `${Math.floor(s * h)}px`;
  const changed = S.el.stage.style.width !== nextW || S.el.stage.style.height !== nextH;
  S.el.stage.style.width = nextW;
  S.el.view.style.setProperty("--split-height", Math.floor(r.height) + "px");
  S.el.stage.style.height = nextH;
  if (changed) S.dirty = true;
};
export const stageFit = () => {
  if (S.el?.stage && S.el.view) fit();
};
export const attachPicture = () => {
  const { canvas } = S.el;
  new ResizeObserver(fit).observe(S.el.view.querySelector("[data-preview-pane]") ?? S.el.view);
  let gesture: ViewportGesture<PointerEvent> = IDLE_VIEWPORT_GESTURE;
  let hoverRaf = 0;
  let hoverPoint: { clientX: number; clientY: number } | null = null;
  const cancelHoverPick = () => {
    if (hoverRaf) {
      cancelAnimationFrame(hoverRaf);
      hoverRaf = 0;
    }
    hoverPoint = null;
  };
  const clearHover = () => {
    cancelHoverPick();
    hover(null);
  };
  const scheduleHoverPick = (clientX: number, clientY: number) => {
    hoverPoint = { clientX, clientY };
    if (hoverRaf) return;
    hoverRaf = requestAnimationFrame(() => {
      hoverRaf = 0;
      const point = hoverPoint;
      hoverPoint = null;
      if (
        !point ||
        S.playing ||
        get().compareVideoMode ||
        PHONE ||
        gizmoBusy() ||
        gesture.kind !== "idle"
      )
        return;
      hover(pickAt(...picturePoint(point, canvas)));
    });
  };
  onWake("playing", () => {
    if (S.playing) clearHover();
  });
  const frac = (e: MouseEvent) => picturePoint(e, canvas);
  const chord = () => {
    const back = flight.chord();
    if (back) flyCam(0, 0, back);
  };
  const stepCamDrag = (mode: "look" | "orbit" | "slide", dx: number, dy: number) => {
    if (!S.tools || get().freeLocked) return;
    const f = cameraForInput(S.tools.free);
    if (get().preview.mirror) dx = -dx;
    if (mode === "look") turnAbout(f.p, f.l, -dx * 0.0025, dy * 0.0025);
    else if (mode === "orbit") orbitFree(-dx * 0.005, -dy * 0.005);
    else {
      const s = f.p.distanceTo(f.l) * 0.0012;
      moveCam(0, -dx * s, dy * s);
    }
    S.viewMoved = true;
  };
  canvas.addEventListener("pointerdown", (e) => {
    clearHover();
    const compareMode = get().compareVideoMode;
    const p = get().preview;
    const wantPan = !PHONE && e.button === 1 && (compareMode || p.zoom !== 100 || !get().free);
    if (wantPan) e.preventDefault();
    if (!wantPan && compareMode && (!activeCompareVideo() || get().compareVideo.status === "error"))
      return;
    if (!wantPan && !compareMode && e.button === 0 && e.altKey && get().free && !get().cameraPick)
      return;
    const prev = gesture;
    const next = stepViewport(gesture, {
      type: "press",
      id: e.pointerId,
      pointerType: e.pointerType,
      button: e.button,
      x: e.clientX,
      y: e.clientY,
      free: !compareMode && get().free,
      shiftKey: e.shiftKey,
      drawOnLeft: compareMode,
      ...(wantPan ? { pan: { panX: p.panX, panY: p.panY } } : {}),
      raw: e,
    });
    if (next.gesture === prev) return;
    if (!wantPan && !compareMode && e.button === 0 && (gizmoBusy() || cameraGizmoBusy())) {
      gesture = IDLE_VIEWPORT_GESTURE;
      return;
    }
    gesture = next.gesture;
    if (!wantPan && !compareMode && get().free) {
      if (e.shiftKey) chord();
      rememberFreeView();
    }
    if (next.capture)
      try {
        canvas.setPointerCapture(e.pointerId);
      } catch {}
  });
  canvas.addEventListener("pointermove", (e) => {
    if ("id" in gesture && e.pointerId !== gesture.id) return;
    if (gesture.kind === "pan") {
      changePreview({
        panX: gesture.fromX + e.clientX - gesture.startX,
        panY: gesture.fromY + e.clientY - gesture.startY,
      });
      return;
    }
    const prev = gesture;
    const step = stepViewport(prev, {
      type: "move",
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      canWake: !get().compareVideoMode && !!S.tools && !PHONE,
    });
    gesture = step.gesture;
    if (step.startSketchFrom) {
      try {
        canvas.setPointerCapture(step.startSketchFrom.pointerId);
      } catch {}
      sketch.start(e, step.startSketchFrom);
      clearHover();
      return;
    }
    if (step.startCamDragFrom) {
      if (
        !get().free &&
        (startPageDrag(step.startCamDragFrom, e, frac(step.startCamDragFrom)) ||
          startTextDrag(step.startCamDragFrom, e, frac(step.startCamDragFrom)))
      ) {
        gesture = IDLE_VIEWPORT_GESTURE;
        clearHover();
        return;
      }
      if (!get().free && S.tools && !PHONE) engine.setFree(true, true);
      if (get().free) {
        if (e.shiftKey || step.startCamDragFrom.shiftKey) chord();
        rememberFreeView();
      }
      try {
        canvas.setPointerCapture(step.startCamDragFrom.pointerId);
      } catch {}
      clearHover();
      if (gesture.kind === "cam_drag") {
        stepCamDrag(
          gesture.mode,
          e.clientX - step.startCamDragFrom.clientX,
          e.clientY - step.startCamDragFrom.clientY,
        );
      }
      return;
    }
    if (gesture.kind === "sketching") {
      sketch.move(e);
      return;
    }
    if (gesture.kind === "cam_drag" && prev.kind === "cam_drag") {
      stepCamDrag(gesture.mode, e.clientX - prev.x, e.clientY - prev.y);
      return;
    }
    if (
      !S.playing &&
      !get().compareVideoMode &&
      e.pointerType === "mouse" &&
      !PHONE &&
      !gizmoBusy() &&
      gesture.kind === "idle"
    )
      scheduleHoverPick(e.clientX, e.clientY);
  });
  const tappedAt = (x: number, y: number, e: MouseEvent) => {
    if (get().compareVideoMode) {
      if (
        !activeCompareVideo() ||
        get().compareVideo.status === "error" ||
        Math.hypot(e.clientX - x, e.clientY - y) > 4
      ) {
        return null;
      }
      if (S.playing) setPlaying(false);
      return frac(e);
    }
    if (!S.render || Math.hypot(e.clientX - x, e.clientY - y) > 4) return null;
    if (S.playing) setPlaying(false);
    if (S.dirty || S.viewMoved) void engine.render(S.t);
    return frac(e);
  };
  const pinCompareNote = (x: number, y: number, e: MouseEvent) => {
    const item = activeCompareVideo();
    if (!item) return;
    openNote(
      {
        x: +x.toFixed(4),
        y: +y.toFixed(4),
        ...compareHitForPoint(x, y, item.category, activeCompareLayout() ?? item.layout),
      },
      true,
      pointOrigin(e.clientX, e.clientY),
    );
  };
  const pinNote = (x: number, y: number, e: MouseEvent) => {
    if (get().compareVideoMode) {
      pinCompareNote(x, y, e);
      return;
    }
    openNote(
      { x: +x.toFixed(4), y: +y.toFixed(4), ...lookAtClick(x, y) },
      !flight.flying(),
      pointOrigin(e.clientX, e.clientY),
    );
  };
  const armClick = () => {
    setTimeout(() => {
      if (gesture.kind === "pending_click") gesture = IDLE_VIEWPORT_GESTURE;
    }, 0);
  };
  const cancelPointer = (e: PointerEvent) => {
    const res = stepViewport(gesture, { type: "cancel", id: e.pointerId });
    gesture = res.gesture;
    if (res.dropSketch || sketch.on()) sketch.drop();
  };
  canvas.addEventListener("pointerup", (e) => {
    if (e.pointerType !== "mouse" || ("id" in gesture && e.pointerId !== gesture.id)) return;
    if (e.button === 2) {
      if (!(gesture.kind === "sketching" && gesture.button !== 0) && gesture.kind !== "right_press")
        return;
      const g = gesture;
      gesture = IDLE_VIEWPORT_GESTURE;
      if (g.kind === "sketching" || sketch.on()) {
        sketch.end();
        return;
      }
      const at = tappedAt(g.x, g.y, e);
      if (!at) return;
      pinNote(...at, e);
      return;
    }
    if (e.button !== 0) return;
    if (gesture.kind === "sketching" && gesture.button === 0) {
      gesture = IDLE_VIEWPORT_GESTURE;
      sketch.end();
      return;
    }
    if (gesture.kind !== "left_press" && !(gesture.kind === "cam_drag" && gesture.mode !== "slide"))
      return;
    const g = gesture;
    gesture = IDLE_VIEWPORT_GESTURE;
    if (g.kind !== "left_press") return;
    const at = tappedAt(g.x, g.y, e);
    if (!at) return;
    if (get().compareVideoMode) {
      pinCompareNote(...at, e);
      return;
    }
    if (handleCameraPick(...at)) return;
    if (handlePickFocus(at)) return;
    if (pickCameraPath(...at)) return;
    if (!PHONE && pickPageAt(at)) return;
    const title = get().text ? textAt(...at) : -1;
    if (title >= 0) pickText([title]);
    else selectTarget(pickAt(...at), e.ctrlKey || e.metaKey);
  });
  const measureFocusAt = (at: readonly [number, number]) => {
    const hit = lookAtClick(at[0], at[1]);
    const cam = S.tools?.camera;
    if (!hit.world || !cam) return null;
    const dist = Math.hypot(
      hit.world[0] - cam.position.x,
      hit.world[1] - cam.position.y,
      hit.world[2] - cam.position.z,
    );
    return {
      dist,
      focusDist: Math.max(0.05, Math.round(dist * 100) / 100),
      what: hit.what,
    };
  };
  const handlePickFocus = (at: readonly [number, number]) => {
    const pickFocus = get().pickFocus;
    if (pickFocus === null) return false;
    set({ pickFocus: null });
    if (pickFocus === "free") {
      if (!get().free) return true;
      const measured = measureFocusAt(at);
      if (measured) {
        setFreeFocus(measured.focusDist);
        say(`Focus set to ${measured.dist.toFixed(2)} m (${measured.what})`);
      } else {
        say("Nothing hit at that point to focus on");
      }
      return true;
    }
    const idx = findCameraKeyIndex(pickFocus, SAME);
    if (idx < 0 || keys[idx]?.locked) return true;
    if (get().free) engine.setFree(false);
    const frameTime = cameraKeySampleTime(idx);
    void engine.render(frameTime, () => {
      const currentIdx = findCameraKeyIndex(pickFocus, SAME);
      if (currentIdx < 0 || keys[currentIdx]?.locked || get().free) return;
      const measured = measureFocusAt(at);
      if (measured) {
        setFocus(currentIdx, measured.focusDist);
        say(`Focus set to ${measured.dist.toFixed(2)} m (${measured.what})`);
      } else {
        say("Nothing hit at that point to focus on");
      }
      if (Math.abs(S.t - frameTime) > 1e-6) S.dirty = true;
    });
    return true;
  };
  const handleCameraPick = (nx: number, ny: number) => {
    const pick = get().cameraPick;
    if (!pick) return false;
    const hit = lookAtClick(nx, ny);
    if (pick.target === "free") applyFreeCameraPick(pick, hit);
    else if (pick.target === "continuity") applyContinuityPick(pick, hit.world);
    else if (pick.target === "optics-focus") applyOpticsFocusPick(pick, hit);
    else void engine.render(S.t, () => applyCameraPick(pick, hit));
    return true;
  };
  addEventListener("pointerup", (e) => {
    const res = stepViewport(gesture, {
      type: "windowUp",
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      buttons: e.buttons,
    });
    gesture = res.gesture;
    if (res.dropSketch) sketch.drop();
    if (res.armClickAt) armClick();
  });
  addEventListener("pointercancel", cancelPointer);
  canvas.addEventListener("lostpointercapture", cancelPointer);
  canvas.addEventListener("pointerleave", clearHover);
  window.addEventListener(
    "keydown",
    (e) => {
      if (e.key !== "Escape" || !get().cameraPick) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      cancelCameraPick();
    },
    true,
  );
  canvas.addEventListener("dblclick", (e) => {
    if (!get().compareVideoMode && !PHONE && (e.ctrlKey || e.metaKey) && get().text)
      textDoubleClick(e, frac(e));
  });
  canvas.addEventListener("contextmenu", (e) => e.preventDefault());
  const nonChordKeys = new Set([
    "",
    "Unidentified",
    "Process",
    "ShiftLeft",
    "ShiftRight",
    "ControlLeft",
    "ControlRight",
    "AltLeft",
    "AltRight",
    "MetaLeft",
    "MetaRight",
    "CapsLock",
    "NumLock",
    "ScrollLock",
  ]);
  addEventListener(
    "keydown",
    (e) => {
      if (!get().free || get().freeLocked || get().modal !== null) return;
      if (
        e.target instanceof HTMLElement &&
        (e.target.closest(
          "input, textarea, select, [contenteditable], [data-slot=dialog-content]",
        ) ||
          (e.code === "Space" &&
            e.target.closest("button, summary, [role=checkbox], [role=switch], [role=radio]")))
      )
        return;
      const wasFlying = flight.flying();
      if (!e.ctrlKey && !e.metaKey && !e.altKey && flight.press(e.code, e.timeStamp / 1000)) {
        if (!wasFlying) rememberFreeView();
        e.preventDefault();
        S.viewMoved = true;
      } else if (!nonChordKeys.has(e.code)) {
        chord();
      }
    },
    true,
  );
  addEventListener("keyup", (e) => flight.release(e.code));
  addEventListener("blur", () => {
    clearHover();
    flight.clear();
    const res = stepViewport(gesture, { type: "blur" });
    gesture = res.gesture;
    if (res.dropSketch || sketch.on()) sketch.drop();
  });
  let lastWheel = -Infinity;
  canvas.addEventListener(
    "wheel",
    (e) => {
      if (!PHONE && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        const zoom = Math.max(
          10,
          Math.min(1600, Math.round(get().preview.zoom * (e.deltaY > 0 ? 0.8 : 1.25))),
        );
        changePreview({ zoom });
        return;
      }
      if (!get().free) return;
      e.preventDefault();
      if (get().freeLocked) return;
      if (e.shiftKey) chord();
      if (e.timeStamp - lastWheel > 250) rememberFreeView();
      lastWheel = e.timeStamp;
      moveCam((e.deltaY > 0 ? -1 : 1) * (e.shiftKey ? 0.03 : 0.12), 0, 0);
    },
    { passive: false },
  );
  canvas.addEventListener("click", (e) => {
    if (e.button === 0 && e.altKey && get().free && !get().cameraPick) {
      if (get().freeLocked) return;
      const [x, y] = frac(e),
        t = S.t;
      void engine.render(t, () => {
        const hit = lookAtClick(x, y);
        if (hit.world) setOrbitPivot(hit.world);
      });
      return;
    }
    if (e.button !== 0 || gesture.kind !== "pending_click") return;
    const { x, y } = gesture;
    gesture = IDLE_VIEWPORT_GESTURE;
    if (get().cameraPick && Math.hypot(e.clientX - x, e.clientY - y) <= 4) {
      const [nx, ny] = frac(e);
      if (handleCameraPick(nx, ny)) return;
    }
    const at = tappedAt(x, y, e);
    if (!at) return;
    if (get().compareVideoMode) {
      pinCompareNote(...at, e);
      return;
    }
    if (pickCameraPath(...at) || handlePickFocus(at)) return;
    pinNote(...at, e);
  });
};
