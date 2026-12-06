import { dofParams } from "film-stage/camera";
import type { Draw } from "film/scene";
import * as THREE from "three";

import { keys } from "../camera/cam";
import { S } from "../core/state";
import { get } from "../core/store";
import { holdFilmCamera } from "./film-camera";

export const filmCam = {
  position: new THREE.Vector3(),
  quaternion: new THREE.Quaternion(),
  aim: new THREE.Vector3(),
  focus: 0,
  focusRange: 0,
  fov: 50,
  aspect: 16 / 9,
  parallel: null as Pick<THREE.OrthographicCamera, "left" | "right" | "top" | "bottom"> | null,
  view: null as THREE.PerspectiveCamera["view"],
  rev: 0,
};
let stale = true;
export const staleFilmView = () => {
  stale = true;
};

export const drawFilmView = async (full?: Draw) => {
  const tools = S.tools,
    corner = S.el.filmview;
  if (!stale || !tools?.free.on) return;
  const source = full ?? S.render!;
  const updatedTools = source.tools;
  const f = updatedTools.free;
  const shown = corner.clientWidth > 0;
  const state = get();
  const needsTelemetry = keys.length > 0 && (state.cameraPath || state.preview.minimap);
  if (!shown && !needsTelemetry) return;
  stale = false;
  const release = holdFilmCamera(f);
  try {
    if (source.renderFrame) await source.renderFrame(S.t);
    else source(S.t);
  } finally {
    release?.();
  }
  const { camera: cam, optics, look } = updatedTools;
  filmCam.position.copy(cam.position);
  filmCam.quaternion.copy(cam.quaternion);
  filmCam.aim.copy(look);
  filmCam.focus = optics?.focusM ?? cam.position.distanceTo(look);
  filmCam.focusRange =
    optics?.fstop && optics.fstop > 0
      ? dofParams({ mm: optics.mm, fstop: optics.fstop, focus: filmCam.focus }).focusRange
      : 0;
  filmCam.fov = cam.fov;
  filmCam.aspect = cam.aspect;
  filmCam.parallel =
    "isOrthographicCamera" in cam
      ? { left: cam.left, right: cam.right, top: cam.top, bottom: cam.bottom }
      : null;
  filmCam.view = cam.view?.enabled ? { ...cam.view } : null;
  filmCam.rev++;
  if (!shown) return;
  // Read in the same task as the draw: the WebGL canvas keeps the frame until the browser shows it
  const image = full ? S.el.final : S.el.canvas;
  if (full) S.finalAt = -1;
  const w = full ? image.width : Math.round(corner.clientWidth * devicePixelRatio),
    h = full ? image.height : Math.round(corner.clientHeight * devicePixelRatio);
  if (corner.width !== w || corner.height !== h) {
    corner.width = w;
    corner.height = h;
  }
  corner.getContext("2d")!.drawImage(image, 0, 0, w, h);
};
