import * as THREE from "three";

export type BoneNames = Record<string, string>;

export interface RetargetOptions {
  fps?: number;
  hips?: string;
  legs?: readonly (readonly [string, string, string])[];
  name?: string;
  align?: ReadonlySet<string>;
}

interface Pair {
  src: THREE.Object3D;
  dst: THREE.Object3D;
  srcRestInverse: THREE.Quaternion;
  dstRestAligned: THREE.Quaternion;
}

const depthOf = (o: THREE.Object3D) => {
  let d = 0;
  for (let p = o.parent; p; p = p.parent) d++;
  return d;
};

const relativeQuat = (root: THREE.Object3D, o: THREE.Object3D, out = new THREE.Quaternion()) =>
  o.getWorldQuaternion(out).premultiply(root.getWorldQuaternion(new THREE.Quaternion()).invert());

const relativePos = (root: THREE.Object3D, o: THREE.Object3D, out = new THREE.Vector3()) =>
  root.worldToLocal(o.getWorldPosition(out));

const chainLength = (root: THREE.Object3D, bones: THREE.Object3D[]) => {
  let total = 0;
  for (let i = 1; i < bones.length; i++)
    total += relativePos(root, bones[i - 1]!).distanceTo(relativePos(root, bones[i]!));
  return total;
};

const snapshot = (root: THREE.Object3D) => {
  const saved: [THREE.Object3D, THREE.Vector3, THREE.Quaternion][] = [];
  root.traverse((o) => saved.push([o, o.position.clone(), o.quaternion.clone()]));
  return () => {
    for (const [o, p, q] of saved) {
      o.position.copy(p);
      o.quaternion.copy(q);
    }
    root.updateMatrixWorld(true);
  };
};

export function retargetClip(
  clip: THREE.AnimationClip,
  source: THREE.Object3D,
  target: THREE.Object3D,
  names: BoneNames,
  opts: RetargetOptions = {},
): THREE.AnimationClip {
  const fps = opts.fps ?? 30;
  const restoreSource = snapshot(source);
  const restoreTarget = snapshot(target);
  source.updateMatrixWorld(true);
  target.updateMatrixWorld(true);

  const mapped = Object.entries(names).flatMap(([s, t]) => {
    const src = source.getObjectByName(s);
    const dst = target.getObjectByName(t);
    return src && dst ? [{ src, dst }] : [];
  });
  if (mapped.length < Object.keys(names).length / 2)
    throw new Error(
      `only ${mapped.length} of ${Object.keys(names).length} bones match between ${source.name || "the source"} and ${target.name || "the target"}; is the bone map for this rig?`,
    );
  const sources = new Set(mapped.map((m) => m.src));
  const mappedParentOf = (o: THREE.Object3D) => {
    let p = o.parent;
    while (p && !sources.has(p)) p = p.parent;
    return p;
  };
  const pairs: Pair[] = mapped.map(({ src, dst }) => {
    const child = mapped.find((m) => mappedParentOf(m.src) === src);
    const align = new THREE.Quaternion();
    if (child && (!opts.align || opts.align.has(src.name))) {
      const srcDir = relativePos(source, child.src).sub(relativePos(source, src)).normalize();
      const dstDir = relativePos(target, child.dst).sub(relativePos(target, dst)).normalize();
      align.setFromUnitVectors(dstDir, srcDir);
    }
    return {
      src,
      dst,
      srcRestInverse: relativeQuat(source, src).invert(),
      dstRestAligned: relativeQuat(target, dst).premultiply(align),
    };
  });
  pairs.sort((a, b) => depthOf(a.dst) - depthOf(b.dst));

  const srcHips = opts.hips ? source.getObjectByName(opts.hips) : undefined;
  const dstHips = opts.hips ? target.getObjectByName(names[opts.hips] ?? "") : undefined;
  if (opts.hips && !(srcHips && dstHips))
    throw new Error(`hips ${opts.hips} -> ${names[opts.hips]} is missing on one of the rigs`);
  const legs = (opts.legs ?? []).flatMap((chain) => {
    const src = chain.map((n) => source.getObjectByName(n));
    const dst = chain.map((n) => target.getObjectByName(names[n] ?? ""));
    return src.every(Boolean) && dst.every(Boolean)
      ? [{ src: src as THREE.Object3D[], dst: dst as THREE.Object3D[] }]
      : [];
  });
  const srcLeg = legs.reduce((sum, l) => sum + chainLength(source, l.src), 0);
  const dstLeg = legs.reduce((sum, l) => sum + chainLength(target, l.dst), 0);
  const travelScale = srcLeg > 0 && dstLeg > 0 ? dstLeg / srcLeg : 1;
  const srcHipsRestY = srcHips ? relativePos(source, srcHips).y : 0;
  const dstHipsRestY = dstHips ? relativePos(target, dstHips).y : 0;
  const heightScale =
    srcHipsRestY > 1e-4 && dstHipsRestY > 1e-4 ? dstHipsRestY / srcHipsRestY : travelScale;

  const frames = Math.max(2, Math.round(clip.duration * fps) + 1);
  const times = new Float32Array(frames);
  const rotations = pairs.map(() => new Float32Array(frames * 4));
  const hipsTrack = dstHips ? new Float32Array(frames * 3) : undefined;

  const mixer = new THREE.AnimationMixer(source);
  try {
    const action = mixer.clipAction(clip);
    action.setLoop(THREE.LoopOnce, 1);
    action.clampWhenFinished = true;
    action.play();
    const srcNow = new THREE.Quaternion();
    const world = new THREE.Quaternion();
    const parentWorld = new THREE.Quaternion();
    const travel = new THREE.Vector3();
    for (let f = 0; f < frames; f++) {
      const t = Math.min(clip.duration, f / fps);
      times[f] = t;
      mixer.setTime(t);
      source.updateMatrixWorld(true);
      pairs.forEach((pair, i) => {
        relativeQuat(source, pair.src, srcNow);
        world.copy(srcNow).multiply(pair.srcRestInverse).multiply(pair.dstRestAligned);
        if (pair.dst.parent) {
          pair.dst.parent.updateWorldMatrix(true, false);
          relativeQuat(target, pair.dst.parent, parentWorld);
        } else parentWorld.identity();
        pair.dst.quaternion.copy(parentWorld.invert().multiply(world));
        pair.dst.quaternion.toArray(rotations[i]!, f * 4);
      });
      if (srcHips && dstHips && hipsTrack) {
        relativePos(source, srcHips, travel);
        travel.x *= travelScale;
        travel.y *= heightScale;
        travel.z *= travelScale;
        const at = target.localToWorld(travel);
        dstHips.parent?.updateWorldMatrix(true, false);
        (dstHips.parent ?? target).worldToLocal(at).toArray(hipsTrack, f * 3);
      }
    }
  } finally {
    mixer.stopAllAction();
    mixer.uncacheRoot(source);
    restoreSource();
    restoreTarget();
  }

  const tracks: THREE.KeyframeTrack[] = pairs.map(
    (pair, i) =>
      new THREE.QuaternionKeyframeTrack(`${pair.dst.name}.quaternion`, times.slice(), rotations[i]!),
  );
  if (dstHips && hipsTrack)
    tracks.push(new THREE.VectorKeyframeTrack(`${dstHips.name}.position`, times.slice(), hipsTrack));
  return new THREE.AnimationClip(opts.name ?? clip.name, clip.duration, tracks);
}
