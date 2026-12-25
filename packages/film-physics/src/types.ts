export type Vec3Tuple = [number, number, number];
export type QuatTuple = [number, number, number, number];
export type RotInput = Vec3Tuple | QuatTuple;

export type MaterialName =
  | "wood"
  | "hardwood"
  | "metal"
  | "concrete"
  | "glass"
  | "plastic"
  | "cardboard"
  | "rubber"
  | "cloth"
  | "dirt"
  | "paper";

export interface MaterialSpec {
  density: number;
  friction: number;
  restitution: number;
}

export type PhysicsEventKind =
  | "contact"
  | "break"
  | "spawn"
  | "stop"
  | "water_entry"
  | "bottom_out"
  | "landing"
  | "custom";

export interface PhysicsEvent {
  t: number;
  kind: PhysicsEventKind;
  body: string;
  other?: string;
  speed: number;
  impulse: number;
  pos: Vec3Tuple;
  tag?: string;
}

export interface BodyPose {
  pos: Vec3Tuple;
  quat: QuatTuple;
  visible: boolean;
}

export interface BodyTrackData {
  startFrame?: number;
  endFrame?: number;
  scale?: Vec3Tuple;
  group?: string;
  poses: number[];
  restAt: number | null;
}

export interface PhysicsTrack {
  version: 1;
  hz: number;
  duration: number;
  frames: number;
  seed: number;
  timeOffset?: number;
  bodies: Record<string, BodyTrackData>;
  events: PhysicsEvent[];
  meta?: Record<string, unknown>;
}

export type PrimitiveShapeSpec =
  | { kind: "box"; size: Vec3Tuple }
  | { kind: "roundBox"; size: Vec3Tuple; radius?: number }
  | { kind: "sphere"; radius: number }
  | { kind: "cylinder"; height: number; radius: number }
  | { kind: "capsule"; height: number; radius: number }
  | { kind: "cone"; height: number; radius: number }
  | { kind: "hull"; points: number[] | Float32Array; borderRadius?: number }
  | { kind: "trimesh"; vertices: number[] | Float32Array; indices: number[] | Uint32Array }
  | {
      kind: "heightfield";
      rows: number;
      cols: number;
      heights: number[] | Float32Array;
      scale: Vec3Tuple;
    };

export interface CompoundChildSpec {
  shape: PrimitiveShapeSpec;
  pos?: Vec3Tuple;
  rot?: RotInput;
}

export type ShapeSpec = PrimitiveShapeSpec | { kind: "compound"; parts: CompoundChildSpec[] };

export interface BodySpec {
  type?: "dynamic" | "kinematic" | "fixed";
  kinematicMode?: "position" | "velocity";
  shape: ShapeSpec;
  pos?: Vec3Tuple;
  rot?: RotInput;
  material?: MaterialName;
  mass?: number;
  density?: number;
  friction?: number;
  restitution?: number;
  linvel?: Vec3Tuple;
  angvel?: Vec3Tuple;
  linearDamping?: number;
  angularDamping?: number;
  gravityScale?: number;
  ccd?: boolean;
  softCcdPrediction?: number;
  canSleep?: boolean;
  startAsleep?: boolean;
  lockTranslation?: [boolean, boolean, boolean];
  lockRotation?: [boolean, boolean, boolean];
  spawnAt?: number;
  despawnAt?: number;
  group?: string;
  scale?: Vec3Tuple;
  record?: boolean;
  collisionGroup?: number;
  collisionMask?: number;
  contactForceThreshold?: number;
  dominance?: number;
  extraSolverIterations?: number;
  sensor?: boolean;
}

export interface StaticSpec {
  shape: ShapeSpec;
  pos?: Vec3Tuple;
  rot?: RotInput;
  material?: MaterialName;
  friction?: number;
  restitution?: number;
  collisionGroup?: number;
  collisionMask?: number;
  sensor?: boolean;
  record?: boolean;
}

export interface JointBreakOnImpact {
  minSpeed?: number;
  minImpulse?: number;
  body?: string;
}

export interface JointMotorSpec {
  targetPos?: number;
  targetVel?: number;
  stiffness?: number;
  damping?: number;
  maxForce?: number;
}

export interface JointSpec {
  type: "revolute" | "fixed" | "prismatic" | "spherical" | "rope" | "spring";
  bodyA: string;
  bodyB: string;
  anchorA?: Vec3Tuple;
  anchorB?: Vec3Tuple;
  axis?: Vec3Tuple;
  axisA?: Vec3Tuple;
  axisB?: Vec3Tuple;
  frameA?: RotInput;
  frameB?: RotInput;
  limits?: [number, number];
  motor?: JointMotorSpec;
  restLength?: number;
  stiffness?: number;
  damping?: number;
  contactsEnabled?: boolean;
  breakAt?: number;
  breakOnImpact?: JointBreakOnImpact;
  breakDistance?: number;
}

export interface EventFilter {
  kind?: PhysicsEventKind | PhysicsEventKind[];
  body?: string | string[];
  other?: string | string[];
  tag?: string | string[];
  minSpeed?: number;
  minImpulse?: number;
}

export interface AudioCueRule {
  name: string;
  kind?: PhysicsEventKind | PhysicsEventKind[];
  body?: string | string[];
  other?: string | string[];
  group?: string | string[];
  tag?: string | string[];
  minSpeed?: number;
  maxSpeed?: number;
  minImpulse?: number;
  minGap?: number;
  maxCount?: number;
  minGain?: number;
  maxGain?: number;
  rateJitter?: number;
  track?: string;
  spatial?: boolean;
}

export interface AudioJsonSfxRow {
  at: number;
  name: string;
  gain: number;
  rate?: number;
  track?: string;
  spatial?: { at: Vec3Tuple };
}

export interface AudioCue extends AudioJsonSfxRow {
  event: PhysicsEvent;
}
