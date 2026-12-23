// @ts-nocheck
import * as THREE from "three";

import {
  armEvents,
  findingName,
  findPops,
  findSlides,
  isDistalBone,
  keepKnown,
  markNew,
  plantedRuns,
  popEvents,
  report,
  SLIDE,
  touches,
} from "../checks/pops.mjs";
import { spanOf } from "../src/frame";
import { config, post } from "./lab";
import { armSampler } from "./pops-arms";
import { partsInView } from "./pops-in-view";
import { pictureTest } from "./pops-picture";
import { rigFinder } from "./pops-rig";
import { supportSampler } from "./pops-support";
import { pairOf } from "./target";

const FPS = 30;
const SPAN_SAMPLE = 0.1;
const SIDES = ["L", "R"];
const POSE_ONLY = Object.freeze({
  pictureVisible: false,
  layersVisible: false,
  adjustmentsVisible: false,
});

const isShown = (material) =>
  Array.isArray(material) ? material.some((m) => m?.visible) : Boolean(material?.visible);

const feetSummary = (tracks, cuts, unwatched, walkers) => {
  const actors = new Map();
  for (const track of tracks) {
    if (track.kind !== "sole") continue;
    const entry = actors.get(track.actor) ?? { owner: track.owner, seen: 0, judged: false };
    entry.seen += track.seen.filter(Boolean).length;
    entry.judged ||= plantedRuns(track, cuts).length > 0;
    actors.set(track.actor, entry);
  }
  const owners = [...actors.values()];
  return {
    watched: owners.filter((a) => a.judged).map((a) => a.owner),
    notWatched: [...unwatched].map(([name, why]) => ({ name, why })),
    neverOnGround: owners.filter((a) => a.seen >= SLIDE.minFrames && !a.judged).map((a) => a.owner),
    jointsNotChecked: [...walkers],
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
  (render, cuts = [], windows = [], lastFrame = Infinity, cfg = null, picture = null) =>
  async (_target, from, to) => {
    const draw = render.renderFrame?.bind(render) ?? render;
    const { scene, objects = [] } = render.tools ?? {};
    let camera = render.tools?.camera;
    if (!scene || !camera)
      return [
        "ERROR pops: not checked, --check pops requires draw.tools.scene and draw.tools.camera on the film",
      ];

    const labelled = new Map(objects.map((entry) => pairOf(entry)));
    const actors = new Map();
    const ownerNode = (o) => {
      let named = null;
      for (let p = o; p; p = p.parent) {
        if (labelled.has(p) || p.soleNow) return p;
        if (!named && p.name && !p.isBone) named = p;
      }
      return named;
    };
    const ownerOf = (o) => {
      const node = ownerNode(o);
      if (!node) return "scene";
      if (labelled.has(node)) return labelled.get(node);
      if (!node.soleNow) return node.name;
      if (!actors.has(node)) actors.set(node, node.name || `actor ${actors.size + 1}`);
      return actors.get(node);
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
    const partInView = partsInView(() => camera, inView);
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
    const walkers = new Set();
    const skinned = new WeakMap();
    const hasSkinnedFeet = (actor) => {
      if (!skinned.has(actor)) {
        let found = false;
        actor.traverse((o) => {
          found ||= Boolean(o.isSkinnedMesh && rigOf(o)?.feet);
        });
        skinned.set(actor, found);
      }
      return skinned.get(actor);
    };
    const slideShows = () => SLIDE.far / frameMetres(sole) >= SLIDE.pawSeen;
    const watchSole = (actor, owner, side, i, t, exclude, body, paw = false) => {
      const visible = inView(sole) && (!paw || slideShows());
      const track = sample(
        `${actor}|sole${side}`,
        () => ({ owner, actor, body, part: side, kind: "sole", support: [], look: paw }),
        i,
        t,
        null,
        visible,
      );
      track.support[i] = visible ? support.at(sole, exclude) : null;
    };
    const eye = new THREE.Vector3();
    const frameMetres = (p) =>
      camera.isOrthographicCamera
        ? (camera.top - camera.bottom) / camera.zoom
        : (2 * eye.setFromMatrixPosition(camera.matrixWorld).distanceTo(p) *
            Math.tan((camera.fov * Math.PI) / 360)) /
          camera.zoom;
    const armsNow = armSampler(frameMetres, inView);
    const armHits = [];
    const armBodies = new Map();
    const sampleMove = (key, make, i, t, point, seen) => {
      const track = sample(
        key,
        () => {
          const frames = [];
          return { ...make(), kind: "move", frames, swing: (at, metres) => metres * frames[at] };
        },
        i,
        t,
        point.toArray(),
        seen,
      );
      track.frames[i] = 1 / frameMetres(point);
    };
    const pictured = new WeakSet();
    const hasPicture = (node) => {
      if (pictured.has(node)) return true;
      let found = false;
      node.traverse((o) => {
        found ||= Boolean(o.isMesh || o.isSprite || o.isPoints || o.isLine || o.isLight);
      });
      if (found) pictured.add(node);
      return found;
    };
    const turnTrack = (node) => {
      const frames = [];
      const swing = (i, degrees) => {
        const reach = rigOf.reach(node);
        return reach === undefined
          ? undefined
          : 2 * Math.sin((degrees * Math.PI) / 360) * reach * frames[i];
      };
      return { node, part: node.name || "bone", kind: "turn", frames, swing };
    };
    let lastHeartbeat = performance.now();
    const heartbeat = async () => {
      if (performance.now() - lastHeartbeat < 2000) return;
      lastHeartbeat = performance.now();
      await post("/alive", "").catch(() => {});
    };
    for (let frame = first; frame <= last; frame++) {
      const i = frame - first;
      const t = frame / fps;
      await draw(t, POSE_ONLY);
      updateVisibleWorldMatrices(scene);
      camera = render.tools.camera;
      camera.updateMatrixWorld(true);
      await heartbeat();
      support.nextFrame();
      partInView.nextFrame();
      const rigs = new Set();
      scene.traverseVisible((o) => {
        if (o.isSkinnedMesh && isShown(o.material)) {
          const rig = rigOf(o);
          if (rig && !rigs.has(rig)) {
            rigs.add(rig);
            if (rig.walker) {
              rig.walker.getWorldPosition(wp);
              const seen = inView(wp) || inView(sole.copy(wp).setY(wp.y + 1));
              sampleMove(
                `${rig.key}|body`,
                () => ({ owner: rig.name, actor: rig.key, body: rig.body, part: "position" }),
                i,
                t,
                wp,
                seen,
              );
              if (seen) walkers.add(rig.name);
            }
            if (rig.paws)
              for (const [side, soleAt] of rig.paws) {
                soleAt(sole);
                watchSole(rig.key, rig.name, side, i, t, rig.exclude, rig.body, true);
              }
            else if (!rig.feet) unwatched.set(rig.name, "no foot bones it knows");
            if (rig.feet) {
              for (const [side, soleAt] of rig.feet) {
                soleAt(sole);
                watchSole(rig.key, rig.name, side, i, t, rig.exclude, rig.body);
              }
              if (!rig.walker) armsNow.see(rig);
            }
          }
        } else if (o.isInstancedMesh && o.geometry.attributes.aPose)
          unwatched.set(o.name || "instanced crowd", "instanced crowd with no skeleton");
        if (o.isBone) {
          o.getWorldPosition(wp);
          const seen = partInView(o);
          if (!isDistalBone(o.name)) {
            const track = sample(
              `${o.uuid}|turn`,
              () => turnTrack(o),
              i,
              t,
              o.quaternion.toArray(),
              seen,
            );
            track.frames[i] = o.matrixWorld.getMaxScaleOnAxis() / frameMetres(wp);
          }
          if (!o.parent?.isBone)
            sampleMove(
              `${o.uuid}|move`,
              () => ({ node: o, part: `${o.name || "root"} position` }),
              i,
              t,
              wp,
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
            () => ({ node: o, part: o.name, kind: "face" }),
            i,
            t,
            o.position.toArray().map((x) => x / px),
            seen,
          );
          sample(
            `${o.uuid}|tilt`,
            () => ({ node: o, part: `${o.name} tilt`, kind: "turn" }),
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
            () => ({ node: o, part: "face", kind: "landmarks" }),
            i,
            t,
            seen ? Object.values(o.userData.landmarks()).flat() : null,
            seen,
          );
          return;
        }
        if (o.soleNow) {
          sample(
            `${o.uuid}|root-turn`,
            () => ({ node: o, part: "root rotation", kind: "turn" }),
            i,
            t,
            o.getWorldQuaternion(rotation).toArray(),
            partInView(o),
          );
          if (!hasSkinnedFeet(o))
            for (const sd of SIDES) {
              o.soleNow(sd, sole);
              watchSole(o.uuid, ownerOf(o), sd, i, t, o, o);
            }
        }
        if (labelled.has(o) && !o.isBone && hasPicture(o)) {
          o.getWorldPosition(wp);
          sampleMove(
            `${o.uuid}|move`,
            () => ({ owner: labelled.get(o), body: o, part: "position" }),
            i,
            t,
            wp,
            partInView(o),
          );
        }
      });
      for (const { body, ...hit } of armsNow.judge()) {
        armHits.push({ i, t, ...hit });
        armBodies.set(hit.owner, body);
      }
    }

    const all = [...tracks.values()];
    for (const track of all)
      if (track.node) {
        const rig = rigOf.of(track.node);
        track.owner = rig?.name ?? ownerOf(track.node);
        track.body = rig?.body ?? ownerNode(track.node);
        track.look =
          track.kind === "turn" &&
          Boolean(track.node.isBone && track.node.parent?.isBone) &&
          rigOf.creature(track.node);
      }
    const popsCfg = cfg?.pops ?? (await config().catch(() => null))?.pops ?? null;
    const ignoreBones = Array.isArray(popsCfg?.ignoreBones) ? popsCfg.ignoreBones : [];
    const ignoreActors = Array.isArray(popsCfg?.ignoreActors) ? popsCfg.ignoreActors : [];
    const ignoreSpans = Array.isArray(popsCfg?.ignoreSpans) ? popsCfg.ignoreSpans : [];
    const outLabel =
      typeof popsCfg?.out === "string" && popsCfg.out ? popsCfg.out : "renders/pops.json";
    const rawPops = findPops(
      all.filter((x) => x.kind !== "sole"),
      cuts,
      windows,
    );
    const jumps = rawPops.filter(
      (p) => !matchesIgnoredActor(p.owner, ignoreActors) && !matchesIgnoredBone(p.part, ignoreBones),
    );
    const soles = all.filter((x) => x.kind === "sole");
    const rawSlides = findSlides(soles, cuts, jumps);
    const unplanned = jumps.filter((p) => !touches(p.t - p.frames / fps, p.t, ignoreSpans));
    const events = popEvents(unplanned);
    const look = events.filter((event) => event.look);
    const bodies = new Map();
    for (const [owner, body] of armBodies) bodies.set(owner, new Set(body));
    for (const track of all) {
      if (!bodies.has(track.owner)) bodies.set(track.owner, new Set());
      for (const body of [track.body].flat()) if (body) bodies.get(track.owner).add(body);
    }
    const inPicture = picture ?? pictureTest(render.tools);
    const shown = async (owner, seconds) => {
      const objects = [...(bodies.get(owner) ?? [])];
      if (!inPicture || !objects.length) return true;
      for (const t of new Set(seconds)) {
        await draw(t, POSE_ONLY);
        updateVisibleWorldMatrices(scene);
        camera = render.tools.camera;
        camera.updateMatrixWorld(true);
        await heartbeat();
        if (inPicture(objects)) return true;
      }
      return false;
    };
    const unseen = [];
    const keepShown = async (list, secondsOf) => {
      const kept = [];
      for (const event of list)
        ((await shown(event.owner, secondsOf(event))) ? kept : unseen).push(event);
      return kept;
    };
    const sampled = ({ from, to }) => {
      const seconds = [];
      for (let t = from; t < to; t += SPAN_SAMPLE) seconds.push(t);
      return [...seconds, to];
    };
    const watched = (
      ignoreSpans.length ? findSlides(soles, cuts, jumps, ignoreSpans) : rawSlides
    ).filter((s) => !matchesIgnoredActor(s.owner, ignoreActors));
    let pops, slides, pawSlides, arms;
    try {
      pops = await keepShown(
        events.filter((event) => !event.look),
        ({ jumps }) => jumps.flatMap((jump) => [jump.t - jump.frames / fps, jump.t]),
      );
      slides = await keepShown(
        watched.filter((s) => !s.look),
        sampled,
      );
      pawSlides = await keepShown(
        watched.filter((s) => s.look),
        sampled,
      );
      arms = await keepShown(
        armEvents(armHits.filter((hit) => !touches(hit.t, hit.t, ignoreSpans))).filter(
          (a) => !matchesIgnoredActor(a.owner, ignoreActors),
        ),
        sampled,
      );
    } finally {
      inPicture?.dispose?.();
    }
    const droppedPops = rawPops.length - unplanned.length;
    const droppedSlides = Math.max(0, rawSlides.length - watched.length);
    const previous = cfg?.popsPrevious ?? null;
    const reported = pops.flatMap((event) => event.jumps);
    const compared = markNew(previous, reported, slides, fps);
    const known = keepKnown(cfg?.popsRun ?? previous, {
      fps,
      first,
      last,
      lastFrame,
      pops: reported,
      slides,
      ignored: (q) =>
        matchesIgnoredActor(q.owner, ignoreActors) ||
        (q.part !== undefined && matchesIgnoredBone(q.part, ignoreBones)) ||
        touches(q.from ?? q.t, q.to ?? q.t, ignoreSpans),
    });
    if (cfg) cfg.popsRun = { known };
    const feet = feetSummary(all, cuts, unwatched, walkers);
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
          pops: pops.map((event) => ({ name: findingName(event), ...event })),
          look: [...look, ...pawSlides],
          slides: slides.map((slide) => ({ name: findingName(slide), ...slide })),
          arms,
          unseen,
          feet,
          known,
          ...(ignoreBones.length || ignoreActors.length || ignoreSpans.length
            ? {
                ignored: {
                  bones: ignoreBones,
                  actors: ignoreActors,
                  spans: ignoreSpans,
                  droppedPops,
                  droppedSlides,
                },
              }
            : {}),
        },
        null,
        1,
      ),
    );
    const accept = cfg?.acceptPops ?? null;
    const lines = report({
      from,
      to,
      fps,
      tracks: all.length,
      owners,
      pops,
      look: [...look, ...pawSlides],
      slides,
      arms,
      unseen,
      feet,
      accept,
      compared,
    }).map((line) =>
      outLabel !== "renders/pops.json" ? line.replaceAll("renders/pops.json", outLabel) : line,
    );
    if (droppedPops || droppedSlides) {
      const parts = [];
      if (droppedPops) parts.push(`${droppedPops} pop${droppedPops === 1 ? "" : "s"}`);
      if (droppedSlides) parts.push(`${droppedSlides} slide${droppedSlides === 1 ? "" : "s"}`);
      lines.splice(
        1,
        0,
        `  ignored ${parts.join(", ")} via --ignore-bones/--ignore-actors/pops.ignoreSpans`,
      );
    }
    return lines;
  };
