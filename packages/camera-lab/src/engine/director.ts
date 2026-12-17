import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

import { createEmptyCameraSample } from "../presets";
import type { CameraSample, ResolvedParams, ShotPreset } from "../types";

const DIRECTOR_LAYER = 1;
const SPLINE_POINTS = 65;
const DEG2RAD = Math.PI / 180;
const ASPECT_16_9 = 16 / 9;

const setLayerRecursive = (obj: THREE.Object3D, layer: number): void => {
  obj.layers.set(layer);
  for (const child of obj.children) {
    setLayerRecursive(child, layer);
  }
};

interface FrustumBuffers {
  group: THREE.Group;
  lines: THREE.LineSegments;
  cone: THREE.Mesh;
  linePos: Float32Array;
  conePos: Float32Array;
  lastFov: number;
  lastNear: number;
  lastFar: number;
}

const createFrustumVisual = (
  lineMat: THREE.LineBasicMaterial,
  coneMat: THREE.MeshBasicMaterial,
  geometries: THREE.BufferGeometry[],
): FrustumBuffers => {
  const linePos = new Float32Array(12 * 2 * 3);
  const lineGeo = new THREE.BufferGeometry();
  lineGeo.setAttribute("position", new THREE.BufferAttribute(linePos, 3));
  geometries.push(lineGeo);
  const lines = new THREE.LineSegments(lineGeo, lineMat);
  lines.frustumCulled = false;

  const conePos = new Float32Array(4 * 2 * 3 * 3);
  const coneGeo = new THREE.BufferGeometry();
  coneGeo.setAttribute("position", new THREE.BufferAttribute(conePos, 3));
  geometries.push(coneGeo);
  const cone = new THREE.Mesh(coneGeo, coneMat);
  cone.frustumCulled = false;

  const group = new THREE.Group();
  group.add(lines, cone);
  return { group, lines, cone, linePos, conePos, lastFov: -1, lastNear: -1, lastFar: -1 };
};

const writeFrustumVertices = (
  fb: FrustumBuffers,
  fovDeg: number,
  nearDist: number,
  farDist: number,
): void => {
  if (
    Math.abs(fb.lastFov - fovDeg) < 1e-4 &&
    Math.abs(fb.lastNear - nearDist) < 1e-4 &&
    Math.abs(fb.lastFar - farDist) < 1e-4
  ) {
    return;
  }
  fb.lastFov = fovDeg;
  fb.lastNear = nearDist;
  fb.lastFar = farDist;

  const tanHalf = Math.tan((THREE.MathUtils.clamp(fovDeg, 6, 110) * DEG2RAD) / 2);
  const nh = nearDist * tanHalf;
  const nw = nh * ASPECT_16_9;
  const fh = farDist * tanHalf;
  const fw = fh * ASPECT_16_9;

  const nz = -nearDist;
  const fz = -farDist;

  const lp = fb.linePos;
  let o = 0;
  const seg = (x1: number, y1: number, z1: number, x2: number, y2: number, z2: number) => {
    lp[o++] = x1;
    lp[o++] = y1;
    lp[o++] = z1;
    lp[o++] = x2;
    lp[o++] = y2;
    lp[o++] = z2;
  };

  seg(-nw, nh, nz, nw, nh, nz);
  seg(nw, nh, nz, nw, -nh, nz);
  seg(nw, -nh, nz, -nw, -nh, nz);
  seg(-nw, -nh, nz, -nw, nh, nz);

  seg(-fw, fh, fz, fw, fh, fz);
  seg(fw, fh, fz, fw, -fh, fz);
  seg(fw, -fh, fz, -fw, -fh, fz);
  seg(-fw, -fh, fz, -fw, fh, fz);

  seg(-nw, nh, nz, -fw, fh, fz);
  seg(nw, nh, nz, fw, fh, fz);
  seg(nw, -nh, nz, fw, -fh, fz);
  seg(-nw, -nh, nz, -fw, -fh, fz);

  fb.lines.geometry.attributes.position.needsUpdate = true;

  const cp = fb.conePos;
  let c = 0;
  const quad = (
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    cx: number,
    cy: number,
    cz: number,
    dx: number,
    dy: number,
    dz: number,
  ) => {
    cp[c++] = ax;
    cp[c++] = ay;
    cp[c++] = az;
    cp[c++] = bx;
    cp[c++] = by;
    cp[c++] = bz;
    cp[c++] = cx;
    cp[c++] = cy;
    cp[c++] = cz;

    cp[c++] = ax;
    cp[c++] = ay;
    cp[c++] = az;
    cp[c++] = cx;
    cp[c++] = cy;
    cp[c++] = cz;
    cp[c++] = dx;
    cp[c++] = dy;
    cp[c++] = dz;
  };

  quad(-nw, nh, nz, nw, nh, nz, fw, fh, fz, -fw, fh, fz);
  quad(nw, nh, nz, nw, -nh, nz, fw, -fh, fz, fw, fh, fz);
  quad(nw, -nh, nz, -nw, -nh, nz, -fw, -fh, fz, fw, -fh, fz);
  quad(-nw, -nh, nz, -nw, nh, nz, -fw, fh, fz, -fw, -fh, fz);

  fb.cone.geometry.attributes.position.needsUpdate = true;
};

const createCameraRigMesh = (
  tallyHex: number,
  bodyMat: THREE.Material,
  lensMat: THREE.Material,
  geometries: THREE.BufferGeometry[],
  materials: THREE.Material[],
): THREE.Group => {
  const rig = new THREE.Group();

  const bodyPart = new THREE.BoxGeometry(0.16, 0.12, 0.22);
  bodyPart.translate(0, 0, 0.05);
  const mattePart = new THREE.BoxGeometry(0.14, 0.095, 0.04);
  mattePart.translate(0, 0, -0.19);
  const bodyGeo = mergeGeometries([bodyPart, mattePart], false);
  bodyPart.dispose();
  mattePart.dispose();

  const barrelGeo = new THREE.CylinderGeometry(0.048, 0.056, 0.14, 16);
  barrelGeo.rotateX(Math.PI / 2);
  barrelGeo.translate(0, 0, -0.11);

  const tallyGeo = new THREE.SphereGeometry(0.022, 10, 8);
  tallyGeo.translate(0, 0.085, 0.02);
  const tallyMat = new THREE.MeshBasicMaterial({ color: tallyHex });

  geometries.push(bodyGeo, barrelGeo, tallyGeo);
  materials.push(tallyMat);

  const body = new THREE.Mesh(bodyGeo, bodyMat);
  const barrel = new THREE.Mesh(barrelGeo, lensMat);
  const tally = new THREE.Mesh(tallyGeo, tallyMat);
  body.matrixAutoUpdate = false;
  barrel.matrixAutoUpdate = false;
  tally.matrixAutoUpdate = false;
  body.updateMatrix();
  barrel.updateMatrix();
  tally.updateMatrix();

  rig.add(body, barrel, tally);
  return rig;
};

export class DirectorRig {
  readonly group = new THREE.Group();
  readonly camera = new THREE.PerspectiveCamera(42, 1, 0.1, 140);

  private orbitYaw = 0.68;
  private orbitPitch = 0.44;
  private orbitDist = 10.4;
  private readonly orbitTarget = new THREE.Vector3(0, 1.3, 0.8);

  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];

  private readonly rigA: THREE.Group;
  private readonly rigB: THREE.Group;
  private readonly frustumA: FrustumBuffers;
  private readonly frustumB: FrustumBuffers;

  private readonly focusPlaneGroup = new THREE.Group();
  private readonly focusQuadMat: THREE.MeshBasicMaterial;
  private readonly focusBorderMat: THREE.LineBasicMaterial;

  private readonly splinePosA = new Float32Array(SPLINE_POINTS * 3);
  private readonly splineLineA: THREE.Line;
  private readonly beadA: THREE.Mesh;

  private readonly splinePosB = new Float32Array(SPLINE_POINTS * 3);
  private readonly splineLineB: THREE.Line;
  private readonly beadB: THREE.Mesh;

  private readonly sightlinePos = new Float32Array(6);
  private readonly sightline: THREE.Line;
  private readonly targetReticle: THREE.Group;

  private readonly scratchSample: CameraSample = createEmptyCameraSample();

  constructor(scene: THREE.Scene) {
    this.camera.layers.enable(0);
    this.camera.layers.enable(1);
    this.camera.layers.enable(3);

    const bodyMat = new THREE.MeshStandardMaterial({
      color: 0x282726,
      roughness: 0.45,
      metalness: 0.35,
    });
    const lensMat = new THREE.MeshStandardMaterial({
      color: 0x100f0f,
      roughness: 0.25,
      metalness: 0.65,
    });
    const lineMatA = new THREE.LineBasicMaterial({ color: 0x3aa99f, transparent: true, opacity: 0.85 });
    const coneMatA = new THREE.MeshBasicMaterial({
      color: 0x3aa99f,
      transparent: true,
      opacity: 0.08,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const lineMatB = new THREE.LineBasicMaterial({ color: 0xda702c, transparent: true, opacity: 0.8 });
    const coneMatB = new THREE.MeshBasicMaterial({
      color: 0xda702c,
      transparent: true,
      opacity: 0.07,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    this.focusQuadMat = new THREE.MeshBasicMaterial({
      color: 0xdfb431,
      transparent: true,
      opacity: 0.2,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.focusBorderMat = new THREE.LineBasicMaterial({
      color: 0xdfb431,
      transparent: true,
      opacity: 0.9,
    });

    const splineMatA = new THREE.LineBasicMaterial({ color: 0x3aa99f, transparent: true, opacity: 0.72 });
    const splineMatB = new THREE.LineBasicMaterial({ color: 0xda702c, transparent: true, opacity: 0.65 });
    const beadMatA = new THREE.MeshBasicMaterial({ color: 0x3aa99f });
    const beadMatB = new THREE.MeshBasicMaterial({ color: 0xda702c });
    const sightMat = new THREE.LineBasicMaterial({ color: 0xcecdc3, transparent: true, opacity: 0.42 });
    const reticleMat = new THREE.MeshBasicMaterial({ color: 0xdfb431, side: THREE.DoubleSide });

    this.materials.push(
      bodyMat,
      lensMat,
      lineMatA,
      coneMatA,
      lineMatB,
      coneMatB,
      this.focusQuadMat,
      this.focusBorderMat,
      splineMatA,
      splineMatB,
      beadMatA,
      beadMatB,
      sightMat,
      reticleMat,
    );

    this.rigA = createCameraRigMesh(0x3aa99f, bodyMat, lensMat, this.geometries, this.materials);
    this.frustumA = createFrustumVisual(lineMatA, coneMatA, this.geometries);
    this.rigA.add(this.frustumA.group);

    const focusQuadGeo = new THREE.PlaneGeometry(1, 1);
    const focusBorderGeo = new THREE.EdgesGeometry(focusQuadGeo);
    this.geometries.push(focusQuadGeo, focusBorderGeo);
    const focusQuad = new THREE.Mesh(focusQuadGeo, this.focusQuadMat);
    const focusBorder = new THREE.LineSegments(focusBorderGeo, this.focusBorderMat);
    this.focusPlaneGroup.add(focusQuad, focusBorder);
    this.rigA.add(this.focusPlaneGroup);

    this.rigB = createCameraRigMesh(0xda702c, bodyMat, lensMat, this.geometries, this.materials);
    this.frustumB = createFrustumVisual(lineMatB, coneMatB, this.geometries);
    this.rigB.add(this.frustumB.group);
    this.rigB.visible = false;

    const splineGeoA = new THREE.BufferGeometry();
    splineGeoA.setAttribute("position", new THREE.BufferAttribute(this.splinePosA, 3));
    this.geometries.push(splineGeoA);
    this.splineLineA = new THREE.Line(splineGeoA, splineMatA);
    this.splineLineA.frustumCulled = false;

    const beadGeo = new THREE.SphereGeometry(0.055, 10, 8);
    this.geometries.push(beadGeo);
    this.beadA = new THREE.Mesh(beadGeo, beadMatA);

    const splineGeoB = new THREE.BufferGeometry();
    splineGeoB.setAttribute("position", new THREE.BufferAttribute(this.splinePosB, 3));
    this.geometries.push(splineGeoB);
    this.splineLineB = new THREE.Line(splineGeoB, splineMatB);
    this.splineLineB.frustumCulled = false;
    this.splineLineB.visible = false;

    this.beadB = new THREE.Mesh(beadGeo, beadMatB);
    this.beadB.visible = false;

    const sightGeo = new THREE.BufferGeometry();
    sightGeo.setAttribute("position", new THREE.BufferAttribute(this.sightlinePos, 3));
    this.geometries.push(sightGeo);
    this.sightline = new THREE.Line(sightGeo, sightMat);
    this.sightline.frustumCulled = false;

    const retRingGeo = new THREE.RingGeometry(0.08, 0.105, 24);
    retRingGeo.rotateX(-Math.PI / 2);
    const retCrossGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(-0.14, 0, 0),
      new THREE.Vector3(0.14, 0, 0),
      new THREE.Vector3(0, 0, -0.14),
      new THREE.Vector3(0, 0, 0.14),
    ]);
    this.geometries.push(retRingGeo, retCrossGeo);
    this.targetReticle = new THREE.Group();
    this.targetReticle.add(
      new THREE.Mesh(retRingGeo, reticleMat),
      new THREE.LineSegments(retCrossGeo, this.focusBorderMat),
    );

    this.group.add(
      this.rigA,
      this.rigB,
      this.splineLineA,
      this.beadA,
      this.splineLineB,
      this.beadB,
      this.sightline,
      this.targetReticle,
    );

    setLayerRecursive(this.group, DIRECTOR_LAYER);
    scene.add(this.group);
    this.syncOrbitCamera();
  }

  orbitBy(deltaYaw: number, deltaPitch: number): void {
    this.orbitYaw -= deltaYaw;
    this.orbitPitch = THREE.MathUtils.clamp(this.orbitPitch + deltaPitch, 0.08, 1.48);
    this.syncOrbitCamera();
  }

  zoomBy(scaleFactor: number): void {
    this.orbitDist = THREE.MathUtils.clamp(this.orbitDist * scaleFactor, 2.5, 22);
    this.syncOrbitCamera();
  }

  syncOrbitCamera(): void {
    const cosPitch = Math.cos(this.orbitPitch);
    this.camera.position.set(
      this.orbitTarget.x + Math.sin(this.orbitYaw) * cosPitch * this.orbitDist,
      this.orbitTarget.y + Math.sin(this.orbitPitch) * this.orbitDist,
      this.orbitTarget.z + Math.cos(this.orbitYaw) * cosPitch * this.orbitDist,
    );
    this.camera.lookAt(this.orbitTarget);
    this.camera.updateMatrixWorld();
  }

  rebuildSpline(
    presetA: ShotPreset,
    paramsA: ResolvedParams,
    presetB: ShotPreset | null,
    paramsB: ResolvedParams | null,
  ): void {
    for (let i = 0; i < SPLINE_POINTS; i++) {
      const t = i / (SPLINE_POINTS - 1);
      presetA.evaluate(t, paramsA, this.scratchSample);
      this.splinePosA[i * 3] = this.scratchSample.pos[0];
      this.splinePosA[i * 3 + 1] = this.scratchSample.pos[1];
      this.splinePosA[i * 3 + 2] = this.scratchSample.pos[2];
    }
    this.splineLineA.geometry.attributes.position.needsUpdate = true;

    if (presetB && paramsB) {
      this.splineLineB.visible = true;
      for (let i = 0; i < SPLINE_POINTS; i++) {
        const t = i / (SPLINE_POINTS - 1);
        presetB.evaluate(t, paramsB, this.scratchSample);
        this.splinePosB[i * 3] = this.scratchSample.pos[0];
        this.splinePosB[i * 3 + 1] = this.scratchSample.pos[1];
        this.splinePosB[i * 3 + 2] = this.scratchSample.pos[2];
      }
      this.splineLineB.geometry.attributes.position.needsUpdate = true;
    } else {
      this.splineLineB.visible = false;
    }
  }

  updateFromCameras(
    camA: THREE.PerspectiveCamera,
    sampleA: CameraSample,
    camB: THREE.PerspectiveCamera | null,
    sampleB: CameraSample | null,
  ): void {
    this.rigA.position.copy(camA.position);
    this.rigA.quaternion.copy(camA.quaternion);
    this.beadA.position.copy(camA.position);

    const frustumFarA = THREE.MathUtils.clamp(sampleA.focusDist * 1.15, 2.2, 5.2);
    writeFrustumVertices(this.frustumA, sampleA.fov, 0.24, frustumFarA);

    const focusD = THREE.MathUtils.clamp(sampleA.focusDist, 0.35, 12);
    const focusH = 2 * focusD * Math.tan((THREE.MathUtils.clamp(sampleA.fov, 6, 110) * DEG2RAD) / 2);
    const focusW = focusH * ASPECT_16_9;
    this.focusPlaneGroup.position.set(0, 0, -focusD);
    this.focusPlaneGroup.scale.set(focusW, focusH, 1);

    const shallow = sampleA.fstop <= 3.2;
    this.focusQuadMat.opacity = shallow ? 0.24 : 0.08;
    this.focusBorderMat.opacity = shallow ? 0.92 : 0.45;

    this.sightlinePos[0] = sampleA.pos[0];
    this.sightlinePos[1] = sampleA.pos[1];
    this.sightlinePos[2] = sampleA.pos[2];
    this.sightlinePos[3] = sampleA.target[0];
    this.sightlinePos[4] = sampleA.target[1];
    this.sightlinePos[5] = sampleA.target[2];
    this.sightline.geometry.attributes.position.needsUpdate = true;
    this.targetReticle.position.set(sampleA.target[0], sampleA.target[1], sampleA.target[2]);

    if (camB && sampleB) {
      this.rigB.visible = true;
      this.beadB.visible = true;
      this.rigB.position.copy(camB.position);
      this.rigB.quaternion.copy(camB.quaternion);
      this.beadB.position.copy(camB.position);
      const frustumFarB = THREE.MathUtils.clamp(sampleB.focusDist * 1.15, 2.2, 5.2);
      writeFrustumVertices(this.frustumB, sampleB.fov, 0.24, frustumFarB);
    } else {
      this.rigB.visible = false;
      this.beadB.visible = false;
    }
  }

  dispose(): void {
    for (const g of this.geometries) {
      g.dispose();
    }
    for (const m of this.materials) {
      m.dispose();
    }
  }
}
