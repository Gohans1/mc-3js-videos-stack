import { describe, expect, test } from "bun:test";

import { CREATIVE_FLIGHT, createCreativeFlight } from "../src/flight.ts";

const fly = (flight: ReturnType<typeof createCreativeFlight>, seconds: number, fps = 60) => {
  const total = [0, 0, 0];
  for (let i = 0; i < Math.round(seconds * fps); i++) {
    const d = flight.step(1 / fps, 0, 1);
    if (d) for (let k = 0; k < 3; k++) total[k] += d[k];
  }
  return total;
};

const cruise = (flight: ReturnType<typeof createCreativeFlight>) => {
  fly(flight, 4);
  return fly(flight, 1);
};

describe("Minecraft creative flight", () => {
  test("W cruises at the wiki flying speed and a double-tapped W sprints at twice it", () => {
    const walk = createCreativeFlight();
    walk.press("KeyW", 0);
    expect(cruise(walk)[2]).toBeCloseTo(CREATIVE_FLIGHT.horizontal, 1);

    const sprint = createCreativeFlight();
    sprint.press("KeyW", 0);
    sprint.release("KeyW");
    sprint.press("KeyW", 0.2);
    expect(cruise(sprint)[2]).toBeCloseTo(CREATIVE_FLIGHT.horizontal * 2, 1);
  });

  test("Space climbs and Shift sinks at 7.5 m/s, both together hover", () => {
    const up = createCreativeFlight();
    up.press("Space", 0);
    expect(cruise(up)[1]).toBeCloseTo(CREATIVE_FLIGHT.vertical, 1);

    const hover = createCreativeFlight();
    hover.press("Space", 0);
    hover.press("ShiftLeft", 0);
    expect(fly(hover, 1)).toEqual([0, 0, 0]);
  });

  test("releasing W glides about a metre at cruise and twice that at sprint, then stops", () => {
    const cruiseStop = createCreativeFlight();
    cruiseStop.press("KeyW", 0);
    fly(cruiseStop, 4);
    cruiseStop.release("KeyW");
    expect(fly(cruiseStop, 3)[2]).toBeCloseTo(CREATIVE_FLIGHT.horizontal / CREATIVE_FLIGHT.stopDrag, 1);
    expect(cruiseStop.step(1 / 60, 0, 1)).toBeNull();

    const sprintStop = createCreativeFlight();
    sprintStop.press("KeyW", 0);
    sprintStop.release("KeyW");
    sprintStop.press("KeyW", 0.2);
    fly(sprintStop, 4);
    sprintStop.release("KeyW");
    expect(fly(sprintStop, 3)[2]).toBeCloseTo(
      (CREATIVE_FLIGHT.horizontal * CREATIVE_FLIGHT.sprint) / CREATIVE_FLIGHT.stopDrag,
      1,
    );
  });

  test("diagonal input is not faster than straight input", () => {
    const flight = createCreativeFlight();
    flight.press("KeyW", 0);
    flight.press("KeyD", 0);
    const [x, , z] = cruise(flight);
    expect(Math.hypot(x, z)).toBeCloseTo(CREATIVE_FLIGHT.horizontal, 1);
  });

  test("distance flown does not depend on the frame rate", () => {
    const at30 = createCreativeFlight();
    const at144 = createCreativeFlight();
    at30.press("KeyW", 0);
    at144.press("KeyW", 0);
    expect(fly(at30, 2, 30)[2]).toBeCloseTo(fly(at144, 2, 144)[2], 6);
  });
});
