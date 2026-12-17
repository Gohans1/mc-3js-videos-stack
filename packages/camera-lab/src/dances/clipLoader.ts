import * as THREE from "three";

import type { DanceMeta } from "../domains/types";
import { DANCE_BY_ID, DEFAULT_DANCE_ID } from "./catalog.generated";
import { DANCE_BONE_NAMES, DNC1_HEADER_BYTES, DNC1_MAGIC, DNC1_VERSION } from "./skeletonSpec";

const MAX_CACHE_ENTRIES = 8;
const QUAT_SCALE = 32767;

export class ClipLruCache {
  private readonly entries = new Map<string, THREE.AnimationClip>();
  private readonly maxEntries: number;

  constructor(maxEntries = MAX_CACHE_ENTRIES) {
    this.maxEntries = Math.max(1, maxEntries);
  }

  get size(): number {
    return this.entries.size;
  }

  has(id: string): boolean {
    return this.entries.has(id);
  }

  get(id: string): THREE.AnimationClip | undefined {
    const existing = this.entries.get(id);
    if (!existing) return undefined;
    this.entries.delete(id);
    this.entries.set(id, existing);
    return existing;
  }

  set(id: string, clip: THREE.AnimationClip): void {
    if (this.entries.has(id)) {
      this.entries.delete(id);
    } else if (this.entries.size >= this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey !== undefined) {
        this.entries.delete(oldestKey);
      }
    }
    this.entries.set(id, clip);
  }

  keys(): string[] {
    return Array.from(this.entries.keys());
  }

  clear(): void {
    this.entries.clear();
  }
}

export interface DecodedDnc1Header {
  boneCount: number;
  frames: number;
  fps: number;
  durationSec: number;
}

export function decodeDnc1Header(buffer: ArrayBuffer): DecodedDnc1Header {
  if (buffer.byteLength < DNC1_HEADER_BYTES) {
    throw new Error(`DNC1 buffer too small (${buffer.byteLength} bytes)`);
  }
  const view = new DataView(buffer);
  const magic = view.getUint32(0, true);
  if (magic !== DNC1_MAGIC) {
    throw new Error(`Invalid DNC1 magic: 0x${magic.toString(16)}`);
  }
  const version = view.getUint16(4, true);
  if (version !== DNC1_VERSION) {
    throw new Error(`Unsupported DNC1 version: ${version}`);
  }
  const boneCount = view.getUint16(6, true);
  if (boneCount !== DANCE_BONE_NAMES.length) {
    throw new Error(`Unexpected DNC1 boneCount=${boneCount}, expected ${DANCE_BONE_NAMES.length}`);
  }
  const frames = view.getUint32(8, true);
  const fps = view.getFloat32(12, true);
  const durationSec = view.getFloat32(16, true);

  if (frames === 0 || !Number.isFinite(fps) || fps <= 0 || !Number.isFinite(durationSec) || durationSec <= 0) {
    throw new Error(`Invalid DNC1 timing metadata: frames=${frames}, fps=${fps}, dur=${durationSec}`);
  }
  const expectedBytes = DNC1_HEADER_BYTES + frames * 12 + boneCount * frames * 8;
  if (buffer.byteLength !== expectedBytes) {
    throw new Error(`DNC1 byteLength=${buffer.byteLength}, expected ${expectedBytes}`);
  }
  return { boneCount, frames, fps, durationSec };
}

export function decodeDnc1Clip(buffer: ArrayBuffer, id: string): THREE.AnimationClip {
  const { boneCount, frames, fps, durationSec } = decodeDnc1Header(buffer);
  const view = new DataView(buffer);

  const times = new Float32Array(frames);
  for (let f = 0; f < frames; f++) {
    times[f] = Math.min(durationSec, f / fps);
  }

  const hipsTrack = new Float32Array(frames * 3);
  let offset = DNC1_HEADER_BYTES;
  for (let i = 0; i < frames * 3; i++) {
    hipsTrack[i] = view.getFloat32(offset, true);
    offset += 4;
  }

  const tracks: THREE.KeyframeTrack[] = [];
  for (let b = 0; b < boneCount; b++) {
    const boneName = DANCE_BONE_NAMES[b]!;
    const qValues = new Float32Array(frames * 4);
    for (let f = 0; f < frames; f++) {
      const qOff = f * 4;
      const x = view.getInt16(offset, true) / QUAT_SCALE;
      const y = view.getInt16(offset + 2, true) / QUAT_SCALE;
      const z = view.getInt16(offset + 4, true) / QUAT_SCALE;
      const w = view.getInt16(offset + 6, true) / QUAT_SCALE;
      offset += 8;

      const len = Math.hypot(x, y, z, w) || 1;
      qValues[qOff] = x / len;
      qValues[qOff + 1] = y / len;
      qValues[qOff + 2] = z / len;
      qValues[qOff + 3] = w / len;
    }
    tracks.push(new THREE.QuaternionKeyframeTrack(`${boneName}.quaternion`, times, qValues));
  }

  tracks.push(new THREE.VectorKeyframeTrack("mixamorigHips.position", times, hipsTrack));
  return new THREE.AnimationClip(`dance_${id}`, durationSec, tracks);
}

const sharedCache = new ClipLruCache(MAX_CACHE_ENTRIES);
const inFlightPrefetches = new Set<string>();

function resolveDanceMeta(id: string): DanceMeta {
  return DANCE_BY_ID[id] ?? DANCE_BY_ID[DEFAULT_DANCE_ID]!;
}

function buildDanceUrl(meta: DanceMeta): string {
  return `/dances/${meta.id}.bin?v=${meta.hash}`;
}

export class DanceClipLoader {
  private activeAbort: AbortController | null = null;
  private readonly cache: ClipLruCache;

  constructor(cache: ClipLruCache = sharedCache) {
    this.cache = cache;
  }

  get cacheSize(): number {
    return this.cache.size;
  }

  abortActive(): void {
    if (this.activeAbort) {
      this.activeAbort.abort();
      this.activeAbort = null;
    }
  }

  async load(id: string): Promise<{ meta: DanceMeta; clip: THREE.AnimationClip }> {
    const meta = resolveDanceMeta(id);
    this.abortActive();

    const cached = this.cache.get(meta.id);
    if (cached) {
      return { meta, clip: cached };
    }

    const controller = new AbortController();
    this.activeAbort = controller;

    try {
      const res = await fetch(buildDanceUrl(meta), { signal: controller.signal });
      if (!res.ok) {
        throw new Error(`Failed to fetch ${meta.id}.bin (${res.status})`);
      }
      const buffer = await res.arrayBuffer();
      if (controller.signal.aborted) {
        throw new DOMException("Aborted", "AbortError");
      }
      const clip = decodeDnc1Clip(buffer, meta.id);
      this.cache.set(meta.id, clip);
      return { meta, clip };
    } finally {
      if (this.activeAbort === controller) {
        this.activeAbort = null;
      }
    }
  }

  dispose(): void {
    this.abortActive();
    this.cache.clear();
  }
}

export function isDesktopFinePointer(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(hover: hover) and (pointer: fine)").matches;
}

export function prefetchDance(id: string): void {
  if (!isDesktopFinePointer() || typeof fetch !== "function") return;
  const meta = DANCE_BY_ID[id];
  if (!meta || sharedCache.has(meta.id) || inFlightPrefetches.has(meta.id)) return;

  inFlightPrefetches.add(meta.id);
  void fetch(buildDanceUrl(meta))
    .then(async (res) => {
      if (!res.ok) return;
      const buf = await res.arrayBuffer();
      if (!sharedCache.has(meta.id)) {
        sharedCache.set(meta.id, decodeDnc1Clip(buf, meta.id));
      }
    })
    .catch(() => {})
    .finally(() => {
      inFlightPrefetches.delete(meta.id);
    });
}
