import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

import { mayaWorldX, STAGE_ZONES } from "../presets";
import type { CameraSample, ThemeMode } from "../types";

interface GeoPart {
  geo: THREE.BufferGeometry;
  color: number;
  tx?: number;
  ty?: number;
  tz?: number;
  rx?: number;
  ry?: number;
  rz?: number;
}

const tempColor = new THREE.Color();
const tempMatrix = new THREE.Matrix4();
const tempPos = new THREE.Vector3();
const tempQuat = new THREE.Quaternion();
const tempScale = new THREE.Vector3(1, 1, 1);

const mergeColoredParts = (parts: readonly GeoPart[]): THREE.BufferGeometry => {
  const prepared: THREE.BufferGeometry[] = [];
  for (const part of parts) {
    const g = part.geo.index ? part.geo.toNonIndexed() : part.geo.clone();
    part.geo.dispose();
    if (g.getAttribute("uv")) {
      g.deleteAttribute("uv");
    }
    if (part.rx) g.rotateX(part.rx);
    if (part.ry) g.rotateY(part.ry);
    if (part.rz) g.rotateZ(part.rz);
    if (part.tx || part.ty || part.tz) {
      g.translate(part.tx ?? 0, part.ty ?? 0, part.tz ?? 0);
    }
    if (!g.getAttribute("normal")) {
      g.computeVertexNormals();
    }
    const posAttr = g.getAttribute("position");
    const count = posAttr.count;
    const colors = new Float32Array(count * 3);
    tempColor.setHex(part.color, THREE.SRGBColorSpace);
    for (let i = 0; i < count; i++) {
      colors[i * 3] = tempColor.r;
      colors[i * 3 + 1] = tempColor.g;
      colors[i * 3 + 2] = tempColor.b;
    }
    g.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    prepared.push(g);
  }
  const merged = mergeGeometries(prepared, false);
  for (const g of prepared) {
    g.dispose();
  }
  merged.computeBoundingSphere();
  return merged;
};

interface FloorUniforms {
  uFloorColor: { value: THREE.Color };
  uGrid1Color: { value: THREE.Color };
  uGrid5Color: { value: THREE.Color };
  uRingColor: { value: THREE.Color };
}

const createFloorMaterial = (): { material: THREE.MeshStandardMaterial; uniforms: FloorUniforms } => {
  const uniforms: FloorUniforms = {
    uFloorColor: { value: new THREE.Color(0x1c1b1a) },
    uGrid1Color: { value: new THREE.Color(0x403e3c) },
    uGrid5Color: { value: new THREE.Color(0x575653) },
    uRingColor: { value: new THREE.Color(0x2d6963) },
  };

  const material = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.88,
    metalness: 0.04,
  });

  material.onBeforeCompile = (shader) => {
    shader.uniforms.uFloorColor = uniforms.uFloorColor;
    shader.uniforms.uGrid1Color = uniforms.uGrid1Color;
    shader.uniforms.uGrid5Color = uniforms.uGrid5Color;
    shader.uniforms.uRingColor = uniforms.uRingColor;

    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
varying vec3 vStageWorldPos;`,
      )
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
vStageWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
varying vec3 vStageWorldPos;
uniform vec3 uFloorColor;
uniform vec3 uGrid1Color;
uniform vec3 uGrid5Color;
uniform vec3 uRingColor;`,
      )
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
vec2 coord1 = vStageWorldPos.xz;
vec2 d1 = fwidth(coord1);
vec2 g1 = abs(fract(coord1 - 0.5) - 0.5) / max(d1, vec2(1e-4));
float line1 = 1.0 - min(min(g1.x, g1.y), 1.0);

vec2 coord5 = vStageWorldPos.xz * 0.2;
vec2 d5 = fwidth(coord5);
vec2 g5 = abs(fract(coord5 - 0.5) - 0.5) / max(d5, vec2(1e-4));
float line5 = 1.0 - min(min(g5.x, g5.y), 1.0);

float dist = length(vStageWorldPos.xz);
float dr = fwidth(dist);
float ring = 0.0;
for (int i = 1; i <= 5; i++) {
  float radius = float(i) * 2.0;
  float edge = abs(dist - radius) / max(dr, 1e-4);
  ring = max(ring, 1.0 - clamp(edge, 0.0, 1.0));
}

float fade = 1.0 - smoothstep(14.0, 34.0, dist);
vec3 col = uFloorColor;
col = mix(col, uGrid1Color, line1 * 0.55 * fade);
col = mix(col, uGrid5Color, line5 * 0.85 * fade);
col = mix(col, uRingColor, ring * 0.45 * fade);
diffuseColor.rgb = col;`,
      );
  };

  material.customProgramCacheKey = () => "camera-lab-floor-grid-v1";
  return { material, uniforms };
};

export class SoundstageScene {
  readonly group = new THREE.Group();
  readonly cameraPropsGroup = new THREE.Group();
  readonly raycastTargets: THREE.Object3D[] = [];

  private readonly floorMesh: THREE.Mesh;
  private readonly sharedMat: THREE.MeshStandardMaterial;
  private readonly brassMat: THREE.MeshStandardMaterial;
  private readonly glowMat: THREE.MeshBasicMaterial;
  private readonly bokehMat: THREE.MeshBasicMaterial;
  private readonly floorMat: THREE.MeshStandardMaterial;
  private readonly floorUniforms: FloorUniforms;

  private readonly mayaRoot = new THREE.Group();
  private readonly mayaLeftArm = new THREE.Group();
  private readonly mayaRightArm = new THREE.Group();
  private readonly mayaLeftLeg = new THREE.Group();
  private readonly mayaRightLeg = new THREE.Group();

  private readonly povHandsGroup = new THREE.Group();
  private readonly matchRingGroup = new THREE.Group();

  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly instancedMeshes: THREE.InstancedMesh[] = [];
  private lastActorProgress = -1;
  private lastMatchRingVisible = false;

  constructor(scene: THREE.Scene) {
    this.sharedMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.72,
      metalness: 0.08,
    });
    this.brassMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.32,
      metalness: 0.82,
    });
    this.glowMat = new THREE.MeshBasicMaterial({
      color: 0xdfb431,
      side: THREE.DoubleSide,
    });
    this.bokehMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
    });

    const floor = createFloorMaterial();
    this.floorMat = floor.material;
    this.floorUniforms = floor.uniforms;
    this.materials.push(
      this.sharedMat,
      this.brassMat,
      this.glowMat,
      this.bokehMat,
      this.floorMat,
    );

    const floorGeo = new THREE.PlaneGeometry(76, 76);
    floorGeo.rotateX(-Math.PI / 2);
    this.geometries.push(floorGeo);
    const floorMesh = new THREE.Mesh(floorGeo, this.floorMat);
    floorMesh.receiveShadow = true;
    floorMesh.matrixAutoUpdate = false;
    floorMesh.updateMatrix();
    this.floorMesh = floorMesh;
    this.group.add(floorMesh);
    this.raycastTargets.push(floorMesh);

    this.group.add(this.cameraPropsGroup);

    this.buildMaya();
    this.buildStaticWorldProps();
    this.buildWatchAndBokeh();
    this.buildPovHands();
    this.buildMatchRing();

    scene.add(this.group);
  }

  setCameraPropsVisible(visible: boolean): void {
    this.cameraPropsGroup.visible = visible;
  }

  setStudioFloorVisible(visible: boolean): void {
    this.floorMesh.visible = visible;
  }

  private buildMaya(): void {
    const coat = 0xda702c;
    const pants = 0x282726;
    const skin = 0xefece2;
    const trim = 0xcecdc3;
    const visor = 0x1c1b1a;

    const torsoGeo = mergeColoredParts([
      { geo: new THREE.BoxGeometry(0.32, 0.14, 0.2), color: pants, ty: 0.9 },
      { geo: new THREE.CylinderGeometry(0.18, 0.21, 0.5, 16), color: coat, ty: 1.19 },
      { geo: new THREE.BoxGeometry(0.4, 0.12, 0.22), color: coat, ty: 1.4 },
      { geo: new THREE.CylinderGeometry(0.08, 0.1, 0.08, 12), color: trim, ty: 1.46 },
      { geo: new THREE.CylinderGeometry(0.055, 0.065, 0.1, 12), color: skin, ty: 1.51 },
    ]);
    this.geometries.push(torsoGeo);
    const torso = new THREE.Mesh(torsoGeo, this.sharedMat);
    torso.castShadow = true;
    torso.receiveShadow = true;
    this.mayaRoot.add(torso);
    this.raycastTargets.push(torso);

    const armGeo = mergeColoredParts([
      { geo: new THREE.CylinderGeometry(0.052, 0.044, 0.48, 10), color: coat, ty: -0.22 },
      { geo: new THREE.SphereGeometry(0.046, 10, 8), color: skin, ty: -0.49 },
    ]);
    this.geometries.push(armGeo);

    const leftArmMesh = new THREE.Mesh(armGeo, this.sharedMat);
    leftArmMesh.castShadow = true;
    this.mayaLeftArm.position.set(-0.24, 1.4, 0);
    this.mayaLeftArm.add(leftArmMesh);
    this.mayaRoot.add(this.mayaLeftArm);
    this.raycastTargets.push(leftArmMesh);

    const rightArmMesh = new THREE.Mesh(armGeo, this.sharedMat);
    rightArmMesh.castShadow = true;
    this.mayaRightArm.position.set(0.24, 1.4, 0);
    this.mayaRightArm.add(rightArmMesh);
    this.mayaRoot.add(this.mayaRightArm);
    this.raycastTargets.push(rightArmMesh);

    const legGeo = mergeColoredParts([
      { geo: new THREE.CylinderGeometry(0.068, 0.055, 0.76, 12), color: pants, ty: -0.38 },
      { geo: new THREE.BoxGeometry(0.1, 0.1, 0.2), color: visor, ty: -0.81, tz: 0.04 },
    ]);
    this.geometries.push(legGeo);

    const leftLegMesh = new THREE.Mesh(legGeo, this.sharedMat);
    leftLegMesh.castShadow = true;
    this.mayaLeftLeg.position.set(-0.1, 0.86, 0);
    this.mayaLeftLeg.add(leftLegMesh);
    this.mayaRoot.add(this.mayaLeftLeg);
    this.raycastTargets.push(leftLegMesh);

    const rightLegMesh = new THREE.Mesh(legGeo, this.sharedMat);
    rightLegMesh.castShadow = true;
    this.mayaRightLeg.position.set(0.1, 0.86, 0);
    this.mayaRightLeg.add(rightLegMesh);
    this.mayaRoot.add(this.mayaRightLeg);
    this.raycastTargets.push(rightLegMesh);

    const headGeo = mergeColoredParts([
      { geo: new THREE.SphereGeometry(0.115, 18, 14), color: skin, ty: 0.12 },
      { geo: new THREE.BoxGeometry(0.15, 0.036, 0.05), color: visor, ty: 0.145, tz: 0.095 },
      { geo: new THREE.SphereGeometry(0.016, 8, 8), color: 0xfffcf0, tx: -0.038, ty: 0.145, tz: 0.118 },
      { geo: new THREE.SphereGeometry(0.016, 8, 8), color: 0xfffcf0, tx: 0.038, ty: 0.145, tz: 0.118 },
      { geo: new THREE.BoxGeometry(0.024, 0.042, 0.03), color: trim, ty: 0.115, tz: 0.114 },
      { geo: new THREE.CylinderGeometry(0.118, 0.118, 0.05, 16), color: 0x343331, ty: 0.195 },
    ]);
    this.geometries.push(headGeo);
    const headMesh = new THREE.Mesh(headGeo, this.sharedMat);
    headMesh.position.set(0, 1.5, 0);
    headMesh.castShadow = true;
    headMesh.layers.set(3);
    this.mayaRoot.add(headMesh);
    this.raycastTargets.push(headMesh);

    this.cameraPropsGroup.add(this.mayaRoot);
  }

  private buildStaticWorldProps(): void {
    const coat = 0x2f968d;
    const pants = 0x282726;
    const skin = 0xeae6da;
    const visor = 0x1c1b1a;

    const leoLocalGeo = mergeColoredParts([
      { geo: new THREE.CylinderGeometry(0.07, 0.058, 0.82, 12), color: pants, tx: -0.1, ty: 0.45 },
      { geo: new THREE.CylinderGeometry(0.07, 0.058, 0.82, 12), color: pants, tx: 0.1, ty: 0.45 },
      { geo: new THREE.BoxGeometry(0.1, 0.1, 0.2), color: visor, tx: -0.1, ty: 0.05, tz: 0.04 },
      { geo: new THREE.BoxGeometry(0.1, 0.1, 0.2), color: visor, tx: 0.1, ty: 0.05, tz: 0.04 },
      { geo: new THREE.CylinderGeometry(0.19, 0.22, 0.56, 16), color: coat, ty: 1.18 },
      { geo: new THREE.BoxGeometry(0.44, 0.12, 0.23), color: coat, ty: 1.43 },
      { geo: new THREE.CylinderGeometry(0.055, 0.046, 0.5, 10), color: coat, tx: -0.26, ty: 1.18 },
      { geo: new THREE.CylinderGeometry(0.055, 0.046, 0.5, 10), color: coat, tx: 0.26, ty: 1.18 },
      { geo: new THREE.CylinderGeometry(0.058, 0.068, 0.1, 12), color: skin, ty: 1.54 },
      { geo: new THREE.SphereGeometry(0.118, 18, 14), color: skin, ty: 1.66 },
      { geo: new THREE.BoxGeometry(0.15, 0.036, 0.05), color: visor, ty: 1.685, tz: 0.098 },
      { geo: new THREE.SphereGeometry(0.016, 8, 8), color: 0xfffcf0, tx: -0.038, ty: 1.685, tz: 0.12 },
      { geo: new THREE.SphereGeometry(0.016, 8, 8), color: 0xfffcf0, tx: 0.038, ty: 1.685, tz: 0.12 },
    ]);
    leoLocalGeo.rotateY(Math.atan2(-STAGE_ZONES.leo.pos[0], -STAGE_ZONES.leo.pos[2]));
    leoLocalGeo.translate(STAGE_ZONES.leo.pos[0], STAGE_ZONES.leo.pos[1], STAGE_ZONES.leo.pos[2]);

    const [px, , pz] = STAGE_ZONES.pedestal.pos;
    const topY = STAGE_ZONES.pedestal.topY;
    const pedGeo = mergeColoredParts([
      { geo: new THREE.BoxGeometry(0.56, 0.08, 0.56), color: 0x282726, tx: px, ty: 0.04, tz: pz },
      { geo: new THREE.CylinderGeometry(0.2, 0.23, topY - 0.12, 16), color: 0x343331, tx: px, ty: 0.08 + (topY - 0.12) * 0.5, tz: pz },
      { geo: new THREE.BoxGeometry(0.48, 0.05, 0.48), color: 0x403e3c, tx: px, ty: topY - 0.025, tz: pz },
      { geo: new THREE.CylinderGeometry(0.042, 0.034, 0.09, 14), color: 0xcecdc3, tx: px + 0.17, ty: topY + 0.045, tz: pz + 0.07 },
      { geo: new THREE.BoxGeometry(0.1, 0.04, 0.08), color: 0x282726, tx: px, ty: topY + 0.01, tz: pz - 0.02 },
    ]);

    const [ax, , az] = STAGE_ZONES.archway.pos;
    const hw = STAGE_ZONES.archway.width * 0.5;
    const h = STAGE_ZONES.archway.height;
    const archGeo = mergeColoredParts([
      { geo: new THREE.BoxGeometry(0.36, h, 0.42), color: 0x282726, tx: ax - hw - 0.18, ty: h * 0.5, tz: az },
      { geo: new THREE.BoxGeometry(0.36, h, 0.42), color: 0x282726, tx: ax + hw + 0.18, ty: h * 0.5, tz: az },
      { geo: new THREE.BoxGeometry(0.46, 0.14, 0.52), color: 0x403e3c, tx: ax - hw - 0.18, ty: 0.07, tz: az },
      { geo: new THREE.BoxGeometry(0.46, 0.14, 0.52), color: 0x403e3c, tx: ax + hw + 0.18, ty: 0.07, tz: az },
      { geo: new THREE.BoxGeometry(STAGE_ZONES.archway.width + 0.72, 0.36, 0.48), color: 0x343331, tx: ax, ty: h + 0.18, tz: az },
      { geo: new THREE.BoxGeometry(STAGE_ZONES.archway.width + 0.1, 0.04, 0.5), color: 0x3aa99f, tx: ax, ty: h - 0.02, tz: az },
      { geo: new THREE.BoxGeometry(0.05, h - 0.2, 0.44), color: 0x3aa99f, tx: ax - hw + 0.01, ty: h * 0.5, tz: az },
      { geo: new THREE.BoxGeometry(0.05, h - 0.2, 0.44), color: 0x3aa99f, tx: ax + hw - 0.01, ty: h * 0.5, tz: az },
    ]);

    const { zStart, zEnd, xOffset, countPerSide } = STAGE_ZONES.colonnade;
    const pillarBaseGeo = mergeColoredParts([
      { geo: new THREE.BoxGeometry(0.62, 0.18, 0.62), color: 0x282726, ty: 0.09 },
      { geo: new THREE.BoxGeometry(0.44, 4.3, 0.44), color: 0x343331, ty: 2.33 },
      { geo: new THREE.BoxGeometry(0.58, 0.16, 0.58), color: 0x403e3c, ty: 4.56 },
    ]);

    const staticGeos: THREE.BufferGeometry[] = [leoLocalGeo, pedGeo, archGeo];
    for (let i = 0; i < countPerSide; i++) {
      const frac = countPerSide > 1 ? i / (countPerSide - 1) : 0;
      const z = THREE.MathUtils.lerp(zStart, zEnd, frac);
      for (const side of [-1, 1]) {
        const clone = pillarBaseGeo.clone();
        clone.translate(side * xOffset, 0, z);
        staticGeos.push(clone);
      }
    }
    pillarBaseGeo.dispose();

    const worldGeo = mergeGeometries(staticGeos, false);
    for (const g of staticGeos) g.dispose();
    worldGeo.computeBoundingSphere();
    this.geometries.push(worldGeo);

    const worldMesh = new THREE.Mesh(worldGeo, this.sharedMat);
    worldMesh.castShadow = true;
    worldMesh.receiveShadow = true;
    worldMesh.matrixAutoUpdate = false;
    worldMesh.updateMatrix();
    this.cameraPropsGroup.add(worldMesh);
    this.raycastTargets.push(worldMesh);
  }

  private buildWatchAndBokeh(): void {
    const [wx, wy, wz] = STAGE_ZONES.pedestal.watchCenter;
    const r = STAGE_ZONES.pedestal.watchRadius;

    const housingGeo = mergeColoredParts([
      { geo: new THREE.CylinderGeometry(r, r, 0.032, 32), color: 0xdfb431, rx: Math.PI / 2 },
      { geo: new THREE.CylinderGeometry(r * 0.88, r * 0.88, 0.035, 32), color: 0x1c1b1a, rx: Math.PI / 2 },
      { geo: new THREE.CylinderGeometry(0.012, 0.012, 0.025, 10), color: 0xdfb431, ty: r + 0.01 },
    ]);
    this.geometries.push(housingGeo);
    const watchBody = new THREE.Mesh(housingGeo, this.brassMat);
    watchBody.position.set(wx, wy, wz);
    watchBody.castShadow = true;
    watchBody.matrixAutoUpdate = false;
    watchBody.updateMatrix();
    this.cameraPropsGroup.add(watchBody);
    this.raycastTargets.push(watchBody);

    const dialParts: GeoPart[] = [
      { geo: new THREE.RingGeometry(r * 0.78, r * 0.9, 40), color: 0xdfb431, tz: 0.019 },
      { geo: new THREE.RingGeometry(r * 0.24, r * 0.28, 24), color: 0xf9ae77, tz: 0.0195 },
      { geo: new THREE.BoxGeometry(0.008, r * 0.56, 0.004), color: 0xfffcf0, ty: r * 0.24, tz: 0.02 },
      { geo: new THREE.BoxGeometry(r * 0.42, 0.008, 0.004), color: 0xdfb431, tx: r * 0.18, tz: 0.02 },
    ];
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      dialParts.push({
        geo: new THREE.BoxGeometry(0.005, i % 3 === 0 ? 0.018 : 0.01, 0.003),
        color: 0xeccb60,
        tx: Math.sin(a) * r * 0.68,
        ty: Math.cos(a) * r * 0.68,
        tz: 0.019,
        rz: -a,
      });
    }
    const dialGeo = mergeColoredParts(dialParts);
    this.geometries.push(dialGeo);
    const dialMat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });
    this.materials.push(dialMat);
    const watchDial = new THREE.Mesh(dialGeo, dialMat);
    watchDial.position.set(wx, wy, wz);
    watchDial.matrixAutoUpdate = false;
    watchDial.updateMatrix();
    this.cameraPropsGroup.add(watchDial);

    const orbSpecs: readonly [number, number, number, number, number][] = [
      [-2.1, 1.35, -4.5, 0.15, 0xeccb60],
      [2.2, 1.85, -5.2, 0.16, 0xf9ae77],
      [-1.4, 2.55, -7.4, 0.18, 0xeccb60],
      [1.6, 1.05, -7.8, 0.14, 0xf9ae77],
      [-2.6, 2.2, -10.2, 0.19, 0xf9ae77],
      [2.7, 2.75, -10.6, 0.18, 0xeccb60],
      [-0.8, 1.45, -12.5, 0.17, 0xeccb60],
      [0.95, 2.15, -13.2, 0.18, 0xf9ae77],
      [-2.4, 0.85, -14.8, 0.15, 0xeccb60],
      [2.3, 1.55, -15.4, 0.17, 0xf9ae77],
      [-1.6, 3.0, -17.2, 0.21, 0xf9ae77],
      [1.7, 2.6, -17.8, 0.2, 0xeccb60],
      [-0.45, 1.9, -19.5, 0.2, 0xeccb60],
      [0.65, 1.15, -20.2, 0.18, 0xf9ae77],
      [-3.8, 1.65, -8.5, 0.16, 0xeccb60],
      [3.9, 1.75, -9.2, 0.16, 0xf9ae77],
      [-4.2, 2.4, -14.0, 0.19, 0xf9ae77],
      [4.1, 2.3, -14.5, 0.19, 0xeccb60],
    ];

    const orbGeo = new THREE.SphereGeometry(1, 14, 10);
    this.geometries.push(orbGeo);
    const orbs = new THREE.InstancedMesh(orbGeo, this.bokehMat, orbSpecs.length);
    orbs.matrixAutoUpdate = false;
    this.instancedMeshes.push(orbs);

    for (let i = 0; i < orbSpecs.length; i++) {
      const [ox, oy, oz, radius, hex] = orbSpecs[i]!;
      tempPos.set(ox, oy, oz);
      tempQuat.identity();
      tempScale.setScalar(radius);
      tempMatrix.compose(tempPos, tempQuat, tempScale);
      orbs.setMatrixAt(i, tempMatrix);
      tempColor.setHex(hex, THREE.SRGBColorSpace);
      orbs.setColorAt(i, tempColor);
    }
    orbs.instanceMatrix.needsUpdate = true;
    if (orbs.instanceColor) orbs.instanceColor.needsUpdate = true;
    orbs.computeBoundingSphere();
    orbs.updateMatrix();
    this.cameraPropsGroup.add(orbs);
  }

  private buildPovHands(): void {
    const handsGeo = mergeColoredParts([
      { geo: new THREE.BoxGeometry(0.065, 0.045, 0.22), color: 0xda702c, tx: -0.2, ty: -0.21, tz: -0.34, rx: 0.25, ry: -0.18 },
      { geo: new THREE.SphereGeometry(0.044, 10, 8), color: 0xefece2, tx: -0.17, ty: -0.17, tz: -0.45 },
      { geo: new THREE.BoxGeometry(0.065, 0.045, 0.22), color: 0xda702c, tx: 0.2, ty: -0.21, tz: -0.34, rx: 0.25, ry: 0.18 },
      { geo: new THREE.SphereGeometry(0.044, 10, 8), color: 0xefece2, tx: 0.17, ty: -0.17, tz: -0.45 },
    ]);
    this.geometries.push(handsGeo);
    const handsMesh = new THREE.Mesh(handsGeo, this.sharedMat);
    handsMesh.layers.set(2);
    this.povHandsGroup.add(handsMesh);
    this.povHandsGroup.visible = false;
    this.cameraPropsGroup.add(this.povHandsGroup);
  }

  private buildMatchRing(): void {
    const [rx, ry, rz] = STAGE_ZONES.matchRing.center;
    const rad = STAGE_ZONES.matchRing.radius;

    const ringHousingGeo = mergeColoredParts([
      { geo: new THREE.TorusGeometry(rad * 1.07, 0.05, 14, 48), color: 0xdfb431, rx: Math.PI / 2 },
    ]);
    this.geometries.push(ringHousingGeo);
    const ringHousing = new THREE.Mesh(ringHousingGeo, this.brassMat);
    ringHousing.matrixAutoUpdate = false;
    ringHousing.updateMatrix();

    const glowGeo = mergeGeometries(
      [
        new THREE.RingGeometry(rad * 0.85, rad * 1.0, 48).rotateX(Math.PI / 2),
        new THREE.RingGeometry(rad * 0.24, rad * 0.29, 32).rotateX(Math.PI / 2),
      ],
      false,
    );
    this.geometries.push(glowGeo);
    const ringGlow = new THREE.Mesh(glowGeo, this.glowMat);
    ringGlow.position.y = -0.02;
    ringGlow.matrixAutoUpdate = false;
    ringGlow.updateMatrix();

    this.matchRingGroup.add(ringHousing, ringGlow);
    this.matchRingGroup.position.set(rx, ry, rz);
    this.matchRingGroup.matrixAutoUpdate = false;
    this.matchRingGroup.updateMatrix();
    this.matchRingGroup.visible = false;
    this.cameraPropsGroup.add(this.matchRingGroup);
  }

  setTheme(theme: ThemeMode): void {
    if (theme === "dark") {
      this.floorUniforms.uFloorColor.value.setHex(0x1c1b1a);
      this.floorUniforms.uGrid1Color.value.setHex(0x403e3c);
      this.floorUniforms.uGrid5Color.value.setHex(0x575653);
      this.floorUniforms.uRingColor.value.setHex(0x2d6963);
    } else {
      this.floorUniforms.uFloorColor.value.setHex(0xe6e4d9);
      this.floorUniforms.uGrid1Color.value.setHex(0xcecdc3);
      this.floorUniforms.uGrid5Color.value.setHex(0xb7b5ac);
      this.floorUniforms.uRingColor.value.setHex(0x24837b);
    }
  }

  applySample(sample: CameraSample, shotCamera: THREE.PerspectiveCamera): boolean {
    const ap = sample.actorProgress;
    let shadowChanged = false;
    if (ap !== this.lastActorProgress) {
      this.lastActorProgress = ap;
      shadowChanged = true;
      if (ap <= 0) {
        this.mayaRoot.position.set(0, 0, 0);
        this.mayaRoot.rotation.y = 0;
        this.mayaLeftLeg.rotation.x = 0;
        this.mayaRightLeg.rotation.x = 0;
        this.mayaLeftArm.rotation.x = 0;
        this.mayaRightArm.rotation.x = 0;
      } else {
        const wx = mayaWorldX(ap);
        const walkPhase = ap * Math.PI * 10;
        const stride = Math.sin(walkPhase);
        this.mayaRoot.position.set(wx, Math.abs(stride) * 0.032, 0);
        this.mayaRoot.rotation.y = Math.PI / 2;
        this.mayaLeftLeg.rotation.x = stride * 0.48;
        this.mayaRightLeg.rotation.x = -stride * 0.48;
        this.mayaLeftArm.rotation.x = -stride * 0.36;
        this.mayaRightArm.rotation.x = stride * 0.36;
      }
    }

    if (sample.hideHeroHead) {
      shotCamera.layers.disable(3);
    } else {
      shotCamera.layers.enable(3);
    }

    if (sample.showPovHands) {
      this.povHandsGroup.visible = true;
      this.povHandsGroup.position.copy(shotCamera.position);
      this.povHandsGroup.quaternion.copy(shotCamera.quaternion);
      shotCamera.layers.enable(2);
    } else {
      this.povHandsGroup.visible = false;
      shotCamera.layers.disable(2);
    }

    const matchVisible = sample.sceneMode === "match-ring";
    if (matchVisible !== this.lastMatchRingVisible) {
      this.lastMatchRingVisible = matchVisible;
      this.matchRingGroup.visible = matchVisible;
      shadowChanged = true;
    }
    return shadowChanged;
  }

  dispose(): void {
    for (const im of this.instancedMeshes) {
      im.dispose();
    }
    for (const g of this.geometries) {
      g.dispose();
    }
    for (const m of this.materials) {
      m.dispose();
    }
  }
}
