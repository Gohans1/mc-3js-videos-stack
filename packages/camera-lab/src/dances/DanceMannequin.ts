import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

import type { ThemeMode } from "../types";
import { DANCE_BONE_SPECS, type DanceSkeletonRig, createDanceSkeleton } from "./skeletonSpec";

const PALETTE = {
  coat: 0xda702c,
  pants: 0x282726,
  skin: 0xefece2,
  visor: 0x1c1b1a,
  trim: 0xcecdc3,
  hair: 0x343331,
  eye: 0xfffcf0,
} as const;

interface ColoredGeoSpec {
  geo: THREE.BufferGeometry;
  color: number;
  pos?: THREE.Vector3;
  quat?: THREE.Quaternion;
}

const UP_Y = new THREE.Vector3(0, 1, 0);
const tempColor = new THREE.Color();
const tempVec = new THREE.Vector3();
const tempDir = new THREE.Vector3();

function buildSkinnedPartGeometry(
  parts: readonly ColoredGeoSpec[],
  boneIndex: number,
  boneWorldMatrix: THREE.Matrix4,
): THREE.BufferGeometry {
  const prepared: THREE.BufferGeometry[] = [];
  for (const part of parts) {
    const g = part.geo.index ? part.geo.toNonIndexed() : part.geo.clone();
    part.geo.dispose();
    if (g.getAttribute("uv")) {
      g.deleteAttribute("uv");
    }
    if (part.quat) {
      g.applyQuaternion(part.quat);
    }
    if (part.pos) {
      g.translate(part.pos.x, part.pos.y, part.pos.z);
    }
    g.applyMatrix4(boneWorldMatrix);
    if (!g.getAttribute("normal")) {
      g.computeVertexNormals();
    }
    const count = g.getAttribute("position").count;
    const colors = new Float32Array(count * 3);
    const skinIndices = new Uint16Array(count * 4);
    const skinWeights = new Float32Array(count * 4);
    tempColor.setHex(part.color, THREE.SRGBColorSpace);
    for (let i = 0; i < count; i++) {
      colors[i * 3] = tempColor.r;
      colors[i * 3 + 1] = tempColor.g;
      colors[i * 3 + 2] = tempColor.b;
      skinIndices[i * 4] = boneIndex;
      skinWeights[i * 4] = 1;
    }
    g.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    g.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(skinIndices, 4));
    g.setAttribute("skinWeight", new THREE.Float32BufferAttribute(skinWeights, 4));
    prepared.push(g);
  }
  const merged = mergeGeometries(prepared, false);
  for (const g of prepared) {
    g.dispose();
  }
  return merged;
}

function orientAlongVector(
  from: THREE.Vector3,
  to: THREE.Vector3,
  rTop: number,
  rBot: number,
  color: number,
  radialSegments = 10,
  jointRadius = 0,
  jointColor = color,
): ColoredGeoSpec[] {
  tempVec.subVectors(to, from);
  const len = Math.max(0.01, tempVec.length());
  tempDir.copy(tempVec).normalize();
  const q = new THREE.Quaternion().setFromUnitVectors(UP_Y, tempDir);
  const mid = from.clone().addScaledVector(tempVec, 0.5);

  const specs: ColoredGeoSpec[] = [
    {
      geo: new THREE.CylinderGeometry(rTop, rBot, len, radialSegments),
      color,
      pos: mid,
      quat: q,
    },
  ];
  if (jointRadius > 0) {
    specs.push({
      geo: new THREE.SphereGeometry(jointRadius, 10, 8),
      color: jointColor,
      pos: from.clone(),
    });
  }
  return specs;
}

export class DanceMannequin {
  readonly rig: DanceSkeletonRig;
  readonly root: THREE.Group;
  readonly boneCount = DANCE_BONE_SPECS.length;

  private readonly material: THREE.MeshStandardMaterial;
  private readonly skeleton: THREE.Skeleton;
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly skinnedMeshes: THREE.SkinnedMesh[] = [];
  private readonly boneIndexByName = new Map<string, number>();
  private readonly restLocalPos = new Map<string, THREE.Vector3>();
  private readonly shadowBucket: THREE.BufferGeometry[] = [];
  private readonly fingerBucket: THREE.BufferGeometry[] = [];

  constructor() {
    this.rig = createDanceSkeleton();
    this.root = this.rig.root;
    this.root.updateMatrixWorld(true);
    this.material = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.72,
      metalness: 0.08,
    });

    const bones: THREE.Bone[] = [];
    DANCE_BONE_SPECS.forEach((spec, idx) => {
      const bone = this.rig.bones.get(spec.name)!;
      bones.push(bone);
      this.boneIndexByName.set(spec.name, idx);
      this.restLocalPos.set(spec.name, bone.position.clone());
    });
    this.skeleton = new THREE.Skeleton(bones);

    this.buildBody();
    this.buildLimbs();
    this.buildHands();

    const bindIdentity = new THREE.Matrix4();
    if (this.shadowBucket.length > 0) {
      const bodyGeo = mergeGeometries(this.shadowBucket, false);
      for (const g of this.shadowBucket) g.dispose();
      this.shadowBucket.length = 0;
      bodyGeo.computeBoundingSphere();
      this.geometries.push(bodyGeo);
      const bodyMesh = new THREE.SkinnedMesh(bodyGeo, this.material);
      bodyMesh.name = "DanceMannequinBody";
      bodyMesh.castShadow = true;
      bodyMesh.receiveShadow = true;
      bodyMesh.frustumCulled = false;
      bodyMesh.bind(this.skeleton, bindIdentity);
      this.root.add(bodyMesh);
      this.skinnedMeshes.push(bodyMesh);
    }

    if (this.fingerBucket.length > 0) {
      const fingersGeo = mergeGeometries(this.fingerBucket, false);
      for (const g of this.fingerBucket) g.dispose();
      this.fingerBucket.length = 0;
      fingersGeo.computeBoundingSphere();
      this.geometries.push(fingersGeo);
      const fingersMesh = new THREE.SkinnedMesh(fingersGeo, this.material);
      fingersMesh.name = "DanceMannequinFingers";
      fingersMesh.castShadow = false;
      fingersMesh.receiveShadow = true;
      fingersMesh.frustumCulled = false;
      fingersMesh.bind(this.skeleton, bindIdentity);
      this.root.add(fingersMesh);
      this.skinnedMeshes.push(fingersMesh);
    }
  }

  private attach(boneName: string, parts: readonly ColoredGeoSpec[], castShadow = true): void {
    const bone = this.rig.bones.get(boneName);
    const boneIdx = this.boneIndexByName.get(boneName);
    if (!bone || boneIdx === undefined) return;
    const geo = buildSkinnedPartGeometry(parts, boneIdx, bone.matrixWorld);
    if (castShadow) {
      this.shadowBucket.push(geo);
    } else {
      this.fingerBucket.push(geo);
    }
  }

  private boneOffset(childName: string): THREE.Vector3 {
    const child = this.rig.bones.get(childName);
    return child ? child.position.clone() : new THREE.Vector3(0, -0.1, 0);
  }

  private buildBody(): void {
    this.attach("mixamorigHips", [
      {
        geo: new THREE.BoxGeometry(0.28, 0.14, 0.19),
        color: PALETTE.pants,
        pos: new THREE.Vector3(0, 0.02, 0),
      },
      {
        geo: new THREE.BoxGeometry(0.295, 0.032, 0.2),
        color: PALETTE.trim,
        pos: new THREE.Vector3(0, 0.08, 0),
      },
    ]);

    this.attach("mixamorigSpine", [
      {
        geo: new THREE.CylinderGeometry(0.155, 0.145, 0.22, 14),
        color: PALETTE.coat,
        pos: new THREE.Vector3(0, 0.09, -0.005),
      },
    ]);

    this.attach("mixamorigSpine2", [
      {
        geo: new THREE.CylinderGeometry(0.185, 0.165, 0.26, 16),
        color: PALETTE.coat,
        pos: new THREE.Vector3(0, 0.06, 0),
      },
      {
        geo: new THREE.BoxGeometry(0.39, 0.11, 0.21),
        color: PALETTE.coat,
        pos: new THREE.Vector3(0, 0.125, -0.005),
      },
      {
        geo: new THREE.CylinderGeometry(0.08, 0.095, 0.06, 12),
        color: PALETTE.trim,
        pos: new THREE.Vector3(0, 0.19, 0.002),
      },
    ]);

    this.attach("mixamorigNeck", [
      {
        geo: new THREE.CylinderGeometry(0.052, 0.062, 0.09, 12),
        color: PALETTE.skin,
        pos: new THREE.Vector3(0, 0.035, 0.008),
      },
    ]);

    this.attach("mixamorigHead", [
      {
        geo: new THREE.SphereGeometry(0.112, 18, 14),
        color: PALETTE.skin,
        pos: new THREE.Vector3(0, 0.095, 0.008),
      },
      {
        geo: new THREE.BoxGeometry(0.146, 0.034, 0.048),
        color: PALETTE.visor,
        pos: new THREE.Vector3(0, 0.118, 0.1),
      },
      {
        geo: new THREE.SphereGeometry(0.015, 8, 8),
        color: PALETTE.eye,
        pos: new THREE.Vector3(-0.036, 0.118, 0.122),
      },
      {
        geo: new THREE.SphereGeometry(0.015, 8, 8),
        color: PALETTE.eye,
        pos: new THREE.Vector3(0.036, 0.118, 0.122),
      },
      {
        geo: new THREE.BoxGeometry(0.022, 0.04, 0.026),
        color: PALETTE.trim,
        pos: new THREE.Vector3(0, 0.09, 0.118),
      },
      {
        geo: new THREE.CylinderGeometry(0.114, 0.114, 0.048, 16),
        color: PALETTE.hair,
        pos: new THREE.Vector3(0, 0.168, 0.004),
      },
    ]);
  }

  private buildLimbs(): void {
    const zero = new THREE.Vector3();
    for (const side of ["Left", "Right"] as const) {
      const thighEnd = this.boneOffset(`mixamorig${side}Leg`);
      this.attach(
        `mixamorig${side}UpLeg`,
        orientAlongVector(zero, thighEnd, 0.072, 0.058, PALETTE.pants, 12, 0.068),
      );

      const shinEnd = this.boneOffset(`mixamorig${side}Foot`);
      this.attach(
        `mixamorig${side}Leg`,
        orientAlongVector(zero, shinEnd, 0.058, 0.044, PALETTE.pants, 12, 0.054),
      );

      const toeOffset = this.boneOffset(`mixamorig${side}ToeBase`);
      this.attach(`mixamorig${side}Foot`, [
        ...orientAlongVector(zero, toeOffset, 0.046, 0.042, PALETTE.visor, 10, 0.044),
        {
          geo: new THREE.BoxGeometry(0.09, 0.07, 0.13),
          color: PALETTE.visor,
          pos: new THREE.Vector3(0, -0.058, 0.035),
        },
      ]);

      this.attach(`mixamorig${side}ToeBase`, [
        {
          geo: new THREE.BoxGeometry(0.088, 0.045, 0.085),
          color: PALETTE.visor,
          pos: new THREE.Vector3(0, 0.015, 0.032),
        },
      ]);

      const upperArmEnd = this.boneOffset(`mixamorig${side}ForeArm`);
      this.attach(
        `mixamorig${side}Arm`,
        orientAlongVector(zero, upperArmEnd, 0.05, 0.043, PALETTE.coat, 10, 0.05),
      );

      const foreArmEnd = this.boneOffset(`mixamorig${side}Hand`);
      this.attach(`mixamorig${side}ForeArm`, [
        ...orientAlongVector(zero, foreArmEnd, 0.042, 0.034, PALETTE.coat, 10, 0.041),
        {
          geo: new THREE.SphereGeometry(0.035, 8, 8),
          color: PALETTE.trim,
          pos: foreArmEnd.clone().multiplyScalar(0.95),
        },
      ]);
    }
  }

  private buildHands(): void {
    const zero = new THREE.Vector3();
    for (const side of ["Left", "Right"] as const) {
      const handBone = this.rig.bones.get(`mixamorig${side}Hand`);
      const mid1 = this.rig.bones.get(`mixamorig${side}HandMiddle1`);
      const idx1 = this.rig.bones.get(`mixamorig${side}HandIndex1`);
      const pky1 = this.rig.bones.get(`mixamorig${side}HandPinky1`);
      if (!handBone || !mid1 || !idx1 || !pky1) continue;

      const palmFwd = mid1.position.clone().normalize();
      const across = pky1.position.clone().sub(idx1.position).normalize();
      const palmNormal = new THREE.Vector3().crossVectors(across, palmFwd).normalize();
      const palmBasis = new THREE.Matrix4().makeBasis(across, palmFwd, palmNormal);
      const palmQuat = new THREE.Quaternion().setFromRotationMatrix(palmBasis);
      const palmLen = Math.max(0.06, mid1.position.length() * 0.92);
      const palmCenter = mid1.position.clone().multiplyScalar(0.5);

      this.attach(`mixamorig${side}Hand`, [
        {
          geo: new THREE.BoxGeometry(0.064, palmLen, 0.024),
          color: PALETTE.skin,
          pos: palmCenter,
          quat: palmQuat,
        },
      ]);

      const idx2Off = this.boneOffset(`mixamorig${side}HandIndex2`);
      this.attach(
        `mixamorig${side}HandIndex1`,
        orientAlongVector(zero, idx2Off, 0.011, 0.01, PALETTE.skin, 8, 0.011),
        false,
      );

      const idx3Off = this.boneOffset(`mixamorig${side}HandIndex3`);
      this.attach(
        `mixamorig${side}HandIndex2`,
        orientAlongVector(zero, idx3Off.clone().multiplyScalar(1.4), 0.01, 0.008, PALETTE.skin, 8),
        false,
      );

      const mid2Off = this.boneOffset(`mixamorig${side}HandMiddle2`);
      this.attach(
        `mixamorig${side}HandMiddle1`,
        orientAlongVector(zero, mid2Off, 0.016, 0.014, PALETTE.skin, 8, 0.012),
        false,
      );

      const mid3Off = this.boneOffset(`mixamorig${side}HandMiddle3`);
      this.attach(
        `mixamorig${side}HandMiddle2`,
        orientAlongVector(zero, mid3Off.clone().multiplyScalar(1.35), 0.014, 0.011, PALETTE.skin, 8),
        false,
      );

      const th2Off = this.boneOffset(`mixamorig${side}HandThumb2`);
      this.attach(
        `mixamorig${side}HandThumb1`,
        orientAlongVector(zero, th2Off, 0.012, 0.011, PALETTE.skin, 8, 0.012),
        false,
      );

      const th3Off = this.boneOffset(`mixamorig${side}HandThumb3`);
      this.attach(
        `mixamorig${side}HandThumb2`,
        orientAlongVector(zero, th3Off.clone().multiplyScalar(1.2), 0.01, 0.009, PALETTE.skin, 8),
        false,
      );
    }
  }

  setTheme(_theme: ThemeMode): void {}

  resetToBindPose(): void {
    for (const [name, bone] of this.rig.bones) {
      const rest = this.restLocalPos.get(name);
      if (rest) {
        bone.position.copy(rest);
      }
      bone.quaternion.identity();
      bone.scale.set(1, 1, 1);
    }
    this.root.updateMatrixWorld(true);
  }

  dispose(): void {
    this.skeleton.dispose();
    for (const mesh of this.skinnedMeshes) {
      mesh.removeFromParent();
    }
    for (const geo of this.geometries) {
      geo.dispose();
    }
    this.material.dispose();
  }
}
