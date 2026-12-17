export const SPRINT = 2;
const SPRINT_TAP = 0.35;
const EASE = 0.08;

const AXES: Record<string, [axis: number, sign: number]> = {
  KeyW: [0, 1],
  KeyS: [0, -1],
  KeyD: [1, 1],
  KeyA: [1, -1],
  Space: [2, 1],
  ShiftLeft: [2, -1],
  ShiftRight: [2, -1],
};
const shift = (code: string) => code.startsWith("Shift");
const CHORD_WINDOW = 0.25;

type ShiftState =
  | { kind: "up" }
  | { kind: "dropping"; elapsed: number; dropped: number }
  | { kind: "chorded" };

export const createFlight = (onWake?: () => void) => {
  const held = new Set<string>(),
    v = [0, 0, 0];
  let lastW = -Infinity,
    sprint = false,
    shiftState: ShiftState = { kind: "up" };
  return {
    press(code: string, at: number) {
      if (!AXES[code]) return false;
      if (held.has(code)) return true;
      held.add(code);
      if (code === "KeyW") {
        sprint = at - lastW < SPRINT_TAP;
        lastW = at;
      }
      if (shift(code) && ![...held].some((c) => c !== code && shift(c))) {
        shiftState = { kind: "dropping", elapsed: 0, dropped: 0 };
      }
      onWake?.();
      return true;
    },
    release(code: string) {
      held.delete(code);
      if (code === "KeyW") sprint = false;
      if (shift(code) && ![...held].some(shift)) shiftState = { kind: "up" };
    },
    clear(immediate = false) {
      held.clear();
      sprint = false;
      shiftState = { kind: "up" };
      if (immediate) v.fill(0);
    },
    flying: () => held.size > 0,
    active: () => held.size > 0 || v[0] !== 0 || v[1] !== 0 || v[2] !== 0,
    chord() {
      if (shiftState.kind !== "dropping") return 0;
      const back = shiftState.elapsed <= CHORD_WINDOW ? -shiftState.dropped : 0;
      shiftState = { kind: "chorded" };
      v[2] = 0;
      return back;
    },
    step(dt: number, speed: number): [number, number, number] | null {
      const want = [0, 0, 0];
      for (const code of held) {
        if (shiftState.kind === "chorded" && shift(code)) continue;
        const [axis, sign] = AXES[code];
        want[axis] += sign * speed * (sprint && axis < 2 ? SPRINT : 1);
      }
      const k = 1 - Math.exp(-dt / EASE);
      for (let i = 0; i < 3; i++) {
        v[i] += (want[i] - v[i]) * k;
        if (!want[i] && Math.abs(v[i]) < 0.01) v[i] = 0;
      }
      if (shiftState.kind === "dropping") {
        shiftState = {
          kind: "dropping",
          elapsed: shiftState.elapsed + dt,
          dropped: shiftState.dropped + v[2] * dt,
        };
      }
      if (!v[0] && !v[1] && !v[2]) return null;
      return [v[0] * dt, v[1] * dt, v[2] * dt];
    },
  };
};

const TICKS_PER_SECOND = 20;

export const CREATIVE_FLIGHT = {
  horizontal: 10.89,
  vertical: 7.5,
  sprint: 2,
  horizontalDrag: -Math.log(0.91) * TICKS_PER_SECOND,
  verticalDrag: -Math.log(0.6) * TICKS_PER_SECOND,
  stopDrag: 10,
} as const;

export const CREATIVE_WALK = {
  walk: 4.317,
  sprint: 1.3,
  sneak: 0.3,
  groundDrag: -Math.log(0.546) * TICKS_PER_SECOND,
  airDrag: -Math.log(0.91) * TICKS_PER_SECOND,
  fallDrag: -Math.log(0.98) * TICKS_PER_SECOND,
  terminalFall: 78.4,
  jumpSpeed: 9.2474,
  jumpHeight: 1.2522,
  eyeHeight: 1.62,
  sneakEyeHeight: 1.27,
  eyeEase: 15,
  stepHeight: 0.6,
  doubleTap: SPRINT_TAP,
} as const;

const settle = (velocity: number, target: number, drag: number, dt: number) => {
  const decay = Math.exp(-drag * dt);
  return {
    velocity: target + (velocity - target) * decay,
    moved: target * dt + ((velocity - target) * (1 - decay)) / drag,
  };
};

const createMoveKeys = (onWake?: () => void) => {
  const held = new Set<string>();
  let lastW = -Infinity,
    sprint = false;
  return {
    has: (code: string) => held.has(code),
    sneaking: () => held.has("ShiftLeft") || held.has("ShiftRight"),
    sprinting: () => sprint,
    idle: () => held.size === 0,
    press(code: string, at: number) {
      if (!AXES[code]) return false;
      if (held.has(code)) return true;
      held.add(code);
      if (code === "KeyW") {
        sprint = at - lastW < SPRINT_TAP;
        lastW = at;
      }
      onWake?.();
      return true;
    },
    release(code: string) {
      held.delete(code);
      if (code === "KeyW") sprint = false;
    },
    clear() {
      held.clear();
      sprint = false;
    },
    input() {
      const input = [0, 0, 0];
      for (const code of held) {
        const [axis, sign] = AXES[code];
        input[axis] += sign;
      }
      const length = Math.hypot(input[0], input[1]);
      return {
        ahead: length > 1 ? input[0] / length : input[0],
        side: length > 1 ? input[1] / length : input[1],
        rise: input[2],
      };
    },
  };
};

type MoveKeys = ReturnType<typeof createMoveKeys>;

const flyStep = (
  v: number[],
  keys: MoveKeys,
  dt: number,
  forwardX: number,
  forwardZ: number,
  speed: number,
): [number, number, number] => {
  const { ahead, side, rise } = keys.input();
  const level = speed * (keys.sprinting() ? CREATIVE_FLIGHT.sprint : 1);
  const climb = (speed * CREATIVE_FLIGHT.vertical) / CREATIVE_FLIGHT.horizontal;
  const want = [
    (forwardX * ahead - forwardZ * side) * level,
    rise * climb,
    (forwardZ * ahead + forwardX * side) * level,
  ];
  const moved: [number, number, number] = [0, 0, 0];
  const levelDrag = ahead || side ? CREATIVE_FLIGHT.horizontalDrag : CREATIVE_FLIGHT.stopDrag;
  for (let i = 0; i < 3; i++) {
    const drag = i === 1 ? CREATIVE_FLIGHT.verticalDrag : levelDrag;
    const next = settle(v[i], want[i], drag, dt);
    v[i] = !want[i] && Math.abs(next.velocity) < 0.01 ? 0 : next.velocity;
    moved[i] = next.moved;
  }
  return moved;
};

const isStill = (d: readonly number[], v: readonly number[]) =>
  !d[0] && !d[1] && !d[2] && !v[0] && !v[1] && !v[2];

export const createCreativeFlight = (onWake?: () => void) => {
  const keys = createMoveKeys(onWake);
  const v = [0, 0, 0];
  return {
    press: keys.press,
    release: keys.release,
    clear(immediate = false) {
      keys.clear();
      if (immediate) v.fill(0);
    },
    flying: () => !keys.idle(),
    step(
      dt: number,
      forwardX: number,
      forwardZ: number,
      speed: number = CREATIVE_FLIGHT.horizontal,
    ): [number, number, number] | null {
      const moved = flyStep(v, keys, dt, forwardX, forwardZ, speed);
      return isStill(moved, v) ? null : moved;
    },
  };
};

export type GroundProbe = (x: number, z: number, fromY: number) => number;
export type PlayerMode = "creative" | "spectator";

const fall = (velocity: number, dt: number) => {
  const k = CREATIVE_WALK.fallDrag;
  const terminal = CREATIVE_WALK.terminalFall;
  const decay = Math.exp(-k * dt);
  return {
    velocity: -terminal + (velocity + terminal) * decay,
    moved: -terminal * dt + ((velocity + terminal) * (1 - decay)) / k,
  };
};

export const createCreativePlayer = (initialMode: PlayerMode = "creative", onWake?: () => void) => {
  const keys = createMoveKeys(onWake);
  const v = [0, 0, 0];
  let mode = initialMode,
    flying = initialMode === "spectator",
    grounded: boolean | null = null,
    eyeHeight: number = CREATIVE_WALK.eyeHeight,
    lastSpace = -Infinity;

  const walkStep = (dt: number, forwardX: number, forwardZ: number): [number, number, number] => {
    const { ahead, side } = keys.input();
    const pace = keys.sneaking()
      ? CREATIVE_WALK.sneak
      : keys.sprinting()
        ? CREATIVE_WALK.sprint
        : 1;
    const speed = CREATIVE_WALK.walk * pace;
    const want = [(forwardX * ahead - forwardZ * side) * speed, (forwardZ * ahead + forwardX * side) * speed];
    const drag = grounded ? CREATIVE_WALK.groundDrag : CREATIVE_WALK.airDrag;
    const moved: [number, number, number] = [0, 0, 0];
    for (const [i, axis] of [
      [0, 0],
      [1, 2],
    ] as const) {
      const next = settle(v[axis], want[i], drag, dt);
      v[axis] = !want[i] && Math.abs(next.velocity) < 0.01 ? 0 : next.velocity;
      moved[axis] = next.moved;
    }
    if (grounded && keys.has("Space")) {
      v[1] = CREATIVE_WALK.jumpSpeed;
      grounded = false;
    }
    if (!grounded) {
      const next = fall(v[1], dt);
      v[1] = next.velocity;
      moved[1] = next.moved;
    }
    return moved;
  };

  return {
    mode: () => mode,
    setMode(next: PlayerMode) {
      mode = next;
      flying = true;
      grounded = null;
      v[1] = 0;
      onWake?.();
    },
    flying: () => flying,
    setFlying(on: boolean) {
      flying = mode === "spectator" || on;
      grounded = null;
      v[1] = 0;
      onWake?.();
    },
    press(code: string, at: number) {
      if (!AXES[code]) return false;
      if (keys.has(code)) return true;
      if (code === "Space" && mode === "creative") {
        if (at - lastSpace < CREATIVE_WALK.doubleTap) {
          flying = !flying;
          grounded = null;
          v[1] = 0;
          lastSpace = -Infinity;
        } else {
          lastSpace = at;
        }
      }
      return keys.press(code, at);
    },
    release: keys.release,
    clear(immediate = false) {
      keys.clear();
      if (immediate) v.fill(0);
    },
    step(
      dt: number,
      eye: { readonly x: number; readonly y: number; readonly z: number },
      forwardX: number,
      forwardZ: number,
      ground: GroundProbe,
      flySpeed: number = CREATIVE_FLIGHT.horizontal,
    ): [number, number, number] | null {
      if (mode === "spectator") {
        const moved = flyStep(v, keys, dt, forwardX, forwardZ, flySpeed);
        return isStill(moved, v) ? null : moved;
      }
      const wantEye =
        !flying && keys.sneaking() ? CREATIVE_WALK.sneakEyeHeight : CREATIVE_WALK.eyeHeight;
      const feet = eye.y - eyeHeight;
      grounded ??= feet <= ground(eye.x, eye.z, feet + CREATIVE_WALK.stepHeight);
      if (!flying && grounded && keys.idle() && isStill(v, v) && eyeHeight === wantEye) return null;

      const moved = flying ? flyStep(v, keys, dt, forwardX, forwardZ, flySpeed) : walkStep(dt, forwardX, forwardZ);
      if (flying && isStill(moved, v)) return null;

      const floor = ground(eye.x + moved[0], eye.z + moved[2], feet + CREATIVE_WALK.stepHeight);
      let nextFeet = feet + moved[1];
      if (nextFeet <= floor) {
        nextFeet = floor;
        grounded = flying ? moved[1] < 0 : moved[1] <= 0;
        if (grounded) {
          v[1] = 0;
          flying = false;
        }
      } else {
        grounded = false;
      }

      const ease = 1 - Math.exp(-CREATIVE_WALK.eyeEase * dt);
      eyeHeight += (wantEye - eyeHeight) * ease;
      if (Math.abs(wantEye - eyeHeight) < 1e-4) eyeHeight = wantEye;

      return [moved[0], nextFeet + eyeHeight - eye.y, moved[2]];
    },
  };
};
