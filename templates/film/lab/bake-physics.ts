import { initRapier } from "film-physics/bake";

const RAPIER = await initRapier();
const hz = 60;
const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
world.timestep = 1 / hz;
world.createCollider(RAPIER.ColliderDesc.cuboid(10, 0.1, 10).setTranslation(0, -0.1, 0));
const body = world.createRigidBody(
  RAPIER.RigidBodyDesc.dynamic().setTranslation(-0.42, 2.1, 0).setLinvel(0.55, -0.12, 0),
);
body.setAngvel({ x: 2.8, y: 0.7, z: 2.4 }, true);
const cube = world.createCollider(
  RAPIER.ColliderDesc.cuboid(0.29, 0.29, 0.29)
    .setRestitution(0.26)
    .setFriction(0.7)
    .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS),
  body,
);
const events = new RAPIER.EventQueue(true);
const frames: number[][] = [];
let contact: number | null = null;
const round = (x: number) => Number(x.toFixed(6));
function sample() {
  const p = body.translation();
  const q = body.rotation();
  frames.push([p.x, p.y, p.z, q.x, q.y, q.z, q.w].map(round));
}
try {
  sample();
  for (let step = 1; step <= hz * 2.6; step++) {
    world.step(events);
    events.drainCollisionEvents((a, b, started) => {
      if (contact === null && started && (a === cube.handle || b === cube.handle)) contact = step;
    });
    sample();
  }
  if (contact === null) throw Error("The collider never reached the ground");
  const file = new URL("./physics-track.json", import.meta.url);
  await Bun.write(file, JSON.stringify({ hz, contact, frames }) + "\n");
  console.log(`${frames.length} poses, first contact at ${(contact / hz).toFixed(3)} s`);
} finally {
  events.free();
  world.free();
}
