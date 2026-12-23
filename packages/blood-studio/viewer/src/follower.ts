import * as THREE from "three";

import { preciseBox } from "./kinds/common";
import type { Stage } from "./stage";

export type Whereabouts = (out: THREE.Vector3) => void;

export class Follower {
  readonly box = new THREE.Box3();
  private readonly start = new THREE.Vector3();
  private readonly followed = new THREE.Vector3();
  private readonly here = new THREE.Vector3();

  constructor(
    private readonly stage: Stage,
    private readonly root: THREE.Object3D,
    private readonly whereabouts: Whereabouts | null,
  ) {}

  measure(times: readonly number[], poseAt: (time: number) => void) {
    this.box.makeEmpty();
    times.forEach((time, i) => {
      poseAt(time);
      const sample = preciseBox(this.root);
      this.locate();
      if (i === 0) this.start.copy(this.here);
      this.box.union(sample.translate(this.here.subVectors(this.start, this.here)));
    });
    this.followed.set(0, 0, 0);
  }

  framedAtStart() {
    this.followed.set(0, 0, 0);
    this.update();
  }

  framedHere() {
    this.root.updateMatrixWorld(true);
    this.locate();
    this.followed.subVectors(this.here, this.start);
  }

  update() {
    if (!this.whereabouts) return;
    this.root.updateMatrixWorld(true);
    this.locate();
    const moved = this.here.sub(this.start).sub(this.followed);
    this.followed.add(moved);
    this.stage.follow(moved);
  }

  private locate() {
    this.here.set(0, 0, 0);
    this.whereabouts?.(this.here);
    this.here.y = 0;
  }
}
