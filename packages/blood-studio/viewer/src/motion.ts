
import { decodeDnc1Clip } from "../../../camera-lab/src/dances/clipLoader";
import { DanceMannequin } from "../../../camera-lab/src/dances/DanceMannequin";
import {
  createSkeletonFbxLoader,
  motionFor,
  motionRigOf,
  stripMotionLibraryMeshes,
} from "real-actor/person";
import * as THREE from "three";

import { disposeTree } from "./dispose";
import { parseGltf } from "./gltf";
import { download } from "./kinds/common";
import type { ViewerRecord } from "./messages";
import { type OpenContext, ViewerError } from "./session";

export async function loadMotion(
  context: OpenContext,
  record: ViewerRecord,
  body: THREE.Object3D,
  mannequin: boolean,
  toBindPose: () => void,
): Promise<THREE.AnimationClip> {
  const loader = record.preview?.loader;
  if (!record.preview?.model)
    throw new ViewerError("The file of this motion is not known, so it cannot be played.", { cause: record.uid });
  const data = await download(context, "model", record.uid);
  const unreadable = (error: unknown) =>
    new ViewerError("This motion could not be read: the file may be damaged.", { cause: error });

  if (loader === "dance") {
    let clip: THREE.AnimationClip;
    try {
      clip = decodeDnc1Clip(data, record.uid);
    } catch (error) {
      throw unreadable(error);
    }
    toBindPose();
    if (mannequin) return clip;
    const source = new DanceMannequin();
    try {
      return motionFor(body, clip, source.root, "mixamo");
    } finally {
      source.dispose();
    }
  }

  let source: THREE.Object3D;
  let clips: THREE.AnimationClip[];
  if (loader === "fbx-clip") {
    try {
      source = createSkeletonFbxLoader().parse(data, "");
    } catch (error) {
      throw unreadable(error);
    }
    clips = source.animations;
  } else {
    const gltf = await parseGltf(data, {
      apiBase: context.apiBase,
      uid: record.uid,
      renderer: context.surface.stage!.renderer,
      warn: context.warn,
    });
    source = gltf.scene;
    const name = record.uid.slice(record.uid.lastIndexOf("/") + 1);
    clips = gltf.animations.filter((c) => c.name === name);
  }
  try {
    context.signal.throwIfAborted();
    const clip = clips[0];
    if (!clip) throw new ViewerError(`"${record.title}" holds no animation`);
    stripMotionLibraryMeshes(source);
    toBindPose();
    return motionFor(body, clip, source, motionRigOf(source));
  } finally {
    disposeTree(source);
  }
}
