import type * as THREE from "three";

import { auditMeshClearance, type ClearanceFinding } from "../checks/mesh-clearance.ts";
import { post as labPost } from "./lab";

export interface ClearanceRenderLike {
  renderFrame?: (t: number) => void | Promise<void>;
  tools?: {
    scene?: THREE.Object3D;
  };
}

export interface ClearanceCheckOptions {
  post?: (url: string, body: string) => Promise<unknown>;
  checkHealth?: () => void;
  from?: number;
  to?: number;
}

function sampleTimestamps(from: number, to: number): number[] {
  const start = Math.max(0, Number.isFinite(from) ? from : 0);
  if (!Number.isFinite(to) || to <= start || to >= 1e8) return [start];
  const steps = Math.min(5, Math.max(2, Math.ceil(to - start) + 1));
  const out: number[] = [];
  for (let i = 0; i < steps; i++) {
    const t = start + ((to - start) * i) / (steps - 1);
    out.push(Math.round(t * 1000) / 1000);
  }
  return out;
}

function findingKey(f: ClearanceFinding): string {
  const pair = f.meshA < f.meshB ? `${f.meshA}\0${f.meshB}` : `${f.meshB}\0${f.meshA}`;
  return `${f.kind}:${pair}`;
}

export async function runClearanceCheck(
  render: ClearanceRenderLike & ((t: number) => void | Promise<void>),
  opts: ClearanceCheckOptions = {},
): Promise<string[]> {
  const postFn =
    opts.post ??
    ((url: string, body: string) => (labPost as (u: string, b: string) => Promise<unknown>)(url, body));
  const checkHealth = opts.checkHealth ?? (() => {});
  const scene = render.tools?.scene ?? null;
  if (!scene) {
    await postFn("/still/clearance.json", JSON.stringify({ status: "skip", nearGaps: [], clippings: [] }, null, 2));
    return ["clearance: no draw.tools.scene on the film (skip)"];
  }

  const draw = render.renderFrame?.bind(render) ?? render;
  const times = sampleTimestamps(opts.from ?? 0, opts.to ?? Infinity);
  const clipMap = new Map<string, ClearanceFinding & { t: number }>();
  const gapMap = new Map<string, ClearanceFinding & { t: number }>();
  let totalPairsChecked = 0;
  let totalElapsedMs = 0;

  for (const t of times) {
    checkHealth();
    await draw(t);
    checkHealth();
    const res = auditMeshClearance(scene);
    totalPairsChecked = Math.max(totalPairsChecked, res.pairsChecked);
    totalElapsedMs += res.elapsedMs;
    for (const c of res.clippings) {
      const k = findingKey(c);
      const prev = clipMap.get(k);
      if (!prev || c.distanceMm > prev.distanceMm) clipMap.set(k, { ...c, t });
    }
    for (const g of res.nearGaps) {
      const k = findingKey(g);
      const prev = gapMap.get(k);
      if (!prev || g.distanceMm < prev.distanceMm) gapMap.set(k, { ...g, t });
    }
  }

  const clippings = [...clipMap.values()];
  const nearGaps = [...gapMap.values()];
  const ok = clippings.length === 0 && nearGaps.length === 0;
  await postFn(
    "/still/clearance.json",
    JSON.stringify(
      {
        status: ok ? "pass" : "fail",
        pairsChecked: totalPairsChecked,
        elapsedMs: Math.round(totalElapsedMs * 1000) / 1000,
        clippings,
        nearGaps,
      },
      null,
      2,
    ),
  );

  const out: string[] = [
    `clearance (${totalPairsChecked} pairs, ${totalElapsedMs.toFixed(1)} ms): ${ok ? "PASS" : "FAIL"} — ${clippings.length} clipping(s), ${nearGaps.length} near-gap(s)`,
  ];
  for (const c of clippings) {
    out.push(`  [CLIPPING] ${c.meshA} <-> ${c.meshB} (${c.distanceMm} mm at ${c.t}s)`);
  }
  for (const g of nearGaps) {
    out.push(`  [NEAR_GAP] ${g.meshA} <-> ${g.meshB} (${g.distanceMm} mm at ${g.t}s)`);
  }
  if (!ok) {
    out.push(
      `ERROR clearance: ${clippings.length} clipping(s) and ${nearGaps.length} near-gap(s) (renders/clearance.json)`,
    );
  }
  return out;
}

export const clearanceCheck =
  (
    render: ClearanceRenderLike & ((t: number) => void | Promise<void>),
    checkHealth: () => void = () => {},
  ) =>
  async (_target = "", from = 0, to = Infinity): Promise<string[]> =>
    runClearanceCheck(render, { from, to, checkHealth });
