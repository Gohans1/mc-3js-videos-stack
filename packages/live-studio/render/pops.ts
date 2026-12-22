// @ts-nocheck
import * as THREE from "three";

import { findPops, findSlides, isDistalBone, report, SLIDE } from "../checks/pops.mjs";
import { spanOf } from "../src/frame";
import { config, post } from "./lab";
import { rigFinder } from "./pops-feet";
import { supportSampler } from "./pops-support";
import { pairOf } from "./target";

const FPS = 30;
const SIDES = ["L", "R"];
const POSE_ONLY = Object.freeze({
  pictureVisible: false,
  layersVisible: false,
  adjustmentsVisible: false,
});

const isShown = (material) =>
  Array.isArray(material) ? material.some((m) => m?.visible) : Boolean(material?.visible);

const feetSummary = (tracks, unwatched) => {
  const actors = new Map();
  for (const { kind, owner, actor, seen, support } of tracks) {
    if (kind !== "sole") continue;
    const entry = actors.get(actor) ?? { owner, seen: 0, stood: 0 };
    entry.seen += seen.filter(Boolean).length;
    entry.stood += support.filter(Boolean).length;
    actors.set(actor, entry);
  }
  const owners = [...actors.values()];
  return {
    watched: owners.filter((a) => a.stood).map((a) => a.owner),
    notWatched: [...unwatched].map(([name, why]) => ({ name, why })),
    neverOnGround: owners.filter((a) => a.seen >= SLIDE.minFrames && !a.stood).map((a) => a.owner),
  };
};

const updateVisibleWorldMatrices = (object, parentMatrixWorld = null) => {
  if (!object.visible) return;
  if (object.matrixAutoUpdate) object.updateMatrix();
  if (parentMatrixWorld) object.matrixWorld.multiplyMatrices(parentMatrixWorld, object.matrix);
  else object.matrixWorld.copy(object.matrix);
  const children = object.children;
  for (let k = 0; k < children.length; k++) updateVisibleWorldMatrices(children[k], object.matrixWorld);
};

const matchesIgnoredActor = (owner, ignoreActors) => {
  if (!ignoreActors.length || typeof owner !== "string") return false;
  const lower = owner.toLowerCase();
  return ignoreActors.some((actor) => {
    const needle = actor.toLowerCase();
    return lower === needle || lower.startsWith(`${needle}.`);
  });
};

const matchesIgnoredBone = (part, ignoreBones) => {
  if (!ignoreBones.length || typeof part !== "string") return false;
  const lower = part.toLowerCase();
  return ignoreBones.some((bone) => lower.includes(bone.toLowerCase()));
};

export const popsCheck =
  (render, cuts = [], windows = [], lastFrame = Infinity, cfg = null) =>
  async (_target, from, to) => {
    const draw = render.renderFrame?.bind(render) ?? render;
    const { scene, camera, objects = [] } = render.tools ?? {};
    if (!scene || !camera)
      return [
        "ERROR pops: not checked, --check pops requires draw.tools.scene and draw.tools.camera on the film",
      ];

    const labelled = new Map(objects.map((entry) => pairOf(entry)));
    const actors = new Map();
    const ownerOf = (o) => {
      let named = null;
      for (let p = o; p; p = p.parent) {
        if (labelled.has(p)) return labelled.get(p);
        if (p.soleNow) {
          if (!actors.has(p)) actors.set(p, p.name || `actor ${actors.size + 1}`);
          return actors.get(p);
        }
        if (!named && p.name && !p.isBone) named = p.name;
      }
      return named ?? "scene";
    };

    const fps = Number.isFinite(cfg?.fps) && cfg.fps > 0 ? cfg.fps : FPS;
    const tracks = new Map();
    const { first, last } = spanOf([from, to], fps, lastFrame);
    const support = supportSampler(scene);
    const ndc = new THREE.Vector3();
    const inView = (p) => {
      ndc.copy(p).project(camera);
      return ndc.z < 1 && Math.abs(ndc.x) <= 1.05 && Math.abs(ndc.y) <= 1.05;
    };
    const sample = (key, make, i, t, value, seen) => {
      let track = tracks.get(key);
      if (!track) tracks.set(key, (track = { ...make(), t: [], v: [], seen: [] }));
      while (track.t.length < i) {
        track.t.push((first + track.t.length) / fps);
        track.v.push(null);
        track.seen.push(false);
      }
      track.t.push(t);
      track.v.push(value);
      track.seen.push(seen);
      return track;
    };

    const wp = new THREE.Vector3(),
      sole = new THREE.Vector3(),
      rotation = new THREE.Quaternion();
    const rigOf = rigFinder(labelled);
    const unwatched = new Map();
    const watchSole = (actor, owner, side, i, t, exclude) => {
      const visible = inView(sole);
      const track = sample(
        `${actor}|sole${side}`,
        () => ({ owner, actor, part: side, kind: "sole", support: [] }),
        i,
        t,
        null,
        visible,
      );
      track.support[i] = visible ? support.at(sole, exclude) : null;
    };
    let lastHeartbeat = performance.now();
    for (let frame = first; frame <= last; frame++) {
      const i = frame - first;
      const t = frame / fps;
      await draw(t, POSE_ONLY);
      updateVisibleWorldMatrices(scene);
      camera.updateMatrixWorld(true);
      if (performance.now() - lastHeartbeat >= 2000) {
        lastHeartbeat = performance.now();
        await post("/alive", "").catch(() => {});
      }
      support.nextFrame();
      const rigs = new Set();
      scene.traverseVisible((o) => {
        if (o.isSkinnedMesh && isShown(o.material)) {
          const rig = rigOf(o);
          if (rig && !rigs.has(rig)) {
            rigs.add(rig);
            if (!rig.feet) unwatched.set(rig.name, "no Mixamo-named foot bones");
            else
              for (const [side, bone] of rig.feet) {
                rig.at(bone, sole);
                watchSole(rig.key, rig.name, side, i, t, rig.exclude);
              }
          }
        } else if (o.isInstancedMesh && o.geometry.attributes.aPose)
          unwatched.set(o.name || "instanced crowd", "instanced crowd with no skeleton");
        if (o.isBone) {
          o.getWorldPosition(wp);
          const seen = inView(wp);
          if (!isDistalBone(o.name))
            sample(
              `${o.uuid}|turn`,
              () => ({ owner: ownerOf(o), part: o.name || "bone", kind: "turn" }),
              i,
              t,
              o.quaternion.toArray(),
              seen,
            );
          if (!o.parent?.isBone)
            sample(
              `${o.uuid}|move`,
              () => ({ owner: ownerOf(o), part: `${o.name || "root"} position`, kind: "move" }),
              i,
              t,
              wp.toArray(),
              seen,
            );
          return;
        }
        if (o.userData?.facePx) {
          o.getWorldPosition(wp);
          const seen = inView(wp);
          const px = o.userData.facePx;
          sample(
            `${o.uuid}|face`,
            () => ({ owner: ownerOf(o), part: o.name, kind: "face" }),
            i,
            t,
            o.position.toArray().map((x) => x / px),
            seen,
          );
          sample(
            `${o.uuid}|tilt`,
            () => ({ owner: ownerOf(o), part: `${o.name} tilt`, kind: "turn" }),
            i,
            t,
            o.quaternion.toArray(),
            seen,
          );
          return;
        }
        if (o.userData?.landmarks) {
          o.getWorldPosition(wp);
          const seen = inView(wp);
          sample(
            `${o.uuid}|landmarks`,
            () => ({ owner: ownerOf(o), part: "face", kind: "landmarks" }),
            i,
            t,
            seen ? Object.values(o.userData.landmarks()).flat() : null,
            seen,
          );
          return;
        }
        if (o.soleNow) {
          o.getWorldPosition(wp);
          sample(
            `${o.uuid}|root-turn`,
            () => ({ owner: ownerOf(o), part: "root rotation", kind: "turn" }),
            i,
            t,
            o.getWorldQuaternion(rotation).toArray(),
            inView(wp),
          );
          for (const sd of SIDES) {
            o.soleNow(sd, sole);
            watchSole(o.uuid, ownerOf(o), sd, i, t, o);
          }
        }
        if (labelled.has(o) && !o.isBone) {
          o.getWorldPosition(wp);
          sample(
            `${o.uuid}|move`,
            () => ({ owner: labelled.get(o), part: "position", kind: "move" }),
            i,
            t,
            wp.toArray(),
            inView(wp),
          );
        }
      });
    }

    const all = [...tracks.values()];
    const popsCfg = cfg?.pops ?? (await config().catch(() => null))?.pops ?? null;
    const ignoreBones = Array.isArray(popsCfg?.ignoreBones) ? popsCfg.ignoreBones : [];
    const ignoreActors = Array.isArray(popsCfg?.ignoreActors) ? popsCfg.ignoreActors : [];
    const outLabel =
      typeof popsCfg?.out === "string" && popsCfg.out ? popsCfg.out : "renders/pops.json";
    const rawPops = findPops(
      all.filter((x) => x.kind !== "sole"),
      cuts,
      windows,
    );
    const rawSlides = findSlides(
      all.filter((x) => x.kind === "sole"),
      cuts,
    );
    const pops = rawPops.filter(
      (p) => !matchesIgnoredActor(p.owner, ignoreActors) && !matchesIgnoredBone(p.part, ignoreBones),
    );
    const slides = rawSlides.filter((s) => !matchesIgnoredActor(s.owner, ignoreActors));
    const droppedPops = rawPops.length - pops.length;
    const droppedSlides = rawSlides.length - slides.length;
    const feet = feetSummary(all, unwatched);
    const owners = new Set(all.map((x) => x.owner)).size;
    await post(
      "/still/pops.json",
      JSON.stringify(
        {
          clock: "heard seconds",
          from,
          to,
          fps,
          cuts,
          transitions: windows,
          pops,
          slides,
          feet,
          ...(ignoreBones.length || ignoreActors.length
            ? { ignored: { bones: ignoreBones, actors: ignoreActors, droppedPops, droppedSlides } }
            : {}),
        },
        null,
        1,
      ),
    );
    const lines = report({ from, to, fps, tracks: all.length, owners, pops, slides, feet }).map(
      (line) =>
        outLabel !== "renders/pops.json" ? line.replaceAll("renders/pops.json", outLabel) : line,
    );
    if (droppedPops || droppedSlides) {
      const parts = [];
      if (droppedPops) parts.push(`${droppedPops} pop${droppedPops === 1 ? "" : "s"}`);
      if (droppedSlides) parts.push(`${droppedSlides} slide${droppedSlides === 1 ? "" : "s"}`);
      lines.splice(1, 0, `  ignored ${parts.join(", ")} via --ignore-bones/--ignore-actors`);
    }
    return lines;
  };
