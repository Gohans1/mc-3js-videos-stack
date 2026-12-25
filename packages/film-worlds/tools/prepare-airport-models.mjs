// Turns the downloaded sets into the single models the airport loads: one file per bag and per car, standing on y = 0 at
// their middle along z (cars that then face -z are turned in models.ts), brand marks painted out and car paint made white so a colour can be multiplied on.
//   bun prepare-airport-models.mjs <shelf folder with <sketchfab id>.glb> <models folder>
import { NodeIO, getBounds } from "@gltf-transform/core";
import { ALL_EXTENSIONS, KHRMaterialsClearcoat } from "@gltf-transform/extensions";
import { cloneDocument, meshopt, prune, textureCompress } from "@gltf-transform/functions";
import { MeshoptDecoder, MeshoptEncoder } from "meshoptimizer";
import { join } from "node:path";
import sharp from "sharp";

const [shelf, out] = process.argv.slice(2);
if (!out) throw new Error("usage: bun prepare-airport-models.mjs <shelf folder> <models folder>");
await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ "meshopt.decoder": MeshoptDecoder, "meshopt.encoder": MeshoptEncoder });
const open = (id) => io.read(join(shelf, `${id}.glb`));

/** A copy of `source` holding only the mesh nodes `keep` accepts, turned by `yaw` and stood at the origin. */
async function write(name, source, keep, yaw = 0, edit = async () => {}) {
  const doc = cloneDocument(source);
  const root = doc.getRoot();
  for (const a of root.listAnimations()) a.dispose();
  const scene = root.getDefaultScene() ?? root.listScenes()[0];
  const kept = root.listNodes().filter((n) => n.getMesh() && keep(n)).map((n) => ({ mesh: n.getMesh(), matrix: n.getWorldMatrix(), name: n.getName() }));
  if (!kept.length) throw new Error(`${name}: nothing kept`);
  for (const n of root.listNodes()) n.dispose();
  for (const s of root.listSkins()) s.dispose();
  const turned = doc.createNode(name).setRotation([0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)]);
  scene.addChild(turned);
  for (const k of kept) {
    for (const prim of k.mesh.listPrimitives()) for (const s of prim.listSemantics()) if (/^(JOINTS|WEIGHTS)/.test(s)) prim.setAttribute(s, null);
    turned.addChild(doc.createNode(k.name).setMesh(k.mesh).setMatrix(k.matrix));
  }
  const { min, max } = getBounds(scene);
  turned.setTranslation([-(min[0] + max[0]) / 2, -min[1], -(min[2] + max[2]) / 2]);
  await edit(doc);
  await doc.transform(prune(), textureCompress({ encoder: sharp, targetFormat: "webp", quality: 88 }), meshopt({ encoder: MeshoptEncoder, level: "medium" }));
  await io.write(join(out, `${name}.glb`), doc);
  console.log(name, max.map((v, i) => +(v - min[i]).toFixed(2)).join(" x "));
}

const repaint = async (texture, change) => {
  const { data, info } = await sharp(texture.getImage()).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  change(data, info);
  texture.setImage(await sharp(data, { raw: info }).png().toBuffer()).setMimeType("image/png");
};

const bags = await open("1b5eb2c2b5a7488fb4f42899b2caf31b");
const material = (n) => n.getMesh().listPrimitives()[0].getMaterial().getName();
/** Makers' emblems in the set: rectangles of the 1024 pixel picture and the colour that covers them. */
const EMBLEMS = {
  "bag-shoulder": [[965, 190, 1024, 235, [8, 8, 10]]],
  "bag-hand": [[873, 219, 908, 254, [150, 151, 152]], [966, 122, 1012, 168, [120, 121, 122]]],
};
for (const [name, mat] of Object.entries({ "bag-hard": "Hardshell", "bag-soft-small": "LCO", "bag-soft-large": "Regular", "bag-soft-cabin": "RCO", "bag-shoulder": "EB_MAT", "bag-hand": "Handbag" }))
  await write(name, bags, (n) => material(n).includes(mat), 0, async (doc) => {
    for (const m of doc.getRoot().listMaterials())
      for (const [x0, y0, x1, y1, colour] of EMBLEMS[name] ?? [])
        await repaint(m.getBaseColorTexture(), (d, { width: w, channels: c }) => {
          const s = w / 1024;
          for (let y = y0 * s; y < y1 * s; y++) for (let x = x0 * s; x < Math.min(w, x1 * s); x++) d.set(colour, (y * w + x) * c);
        });
  });

const cars = await open("20f9af9b8a404d5cb022ac6fe87f21f5");
const nodes = cars.getRoot().listNodes();
const middle = (n) => { const { min, max } = getBounds(n); return [(min[0] + max[0]) / 2, (min[2] + max[2]) / 2]; };
const bodies = nodes.filter((n) => /body$/i.test(n.getName()));
const wheels = nodes.filter((n) => n.getMesh() && /^Wheel_.*_Whee[lk]_0$/.test(n.getName()));
const owner = (wheel) => { const p = middle(wheel); return bodies.map((b) => [Math.hypot(...middle(b).map((v, i) => v - p[i])), b]).sort((a, b) => a[0] - b[0])[0][1]; };
for (const body of bodies) {
  const four = wheels.filter((w) => owner(w) === body);
  if (four.length !== 4) throw new Error(`${body.getName()}: ${four.length} wheels`);
  const own = new Set([...body.listChildren(), ...four].map((n) => n.getName() + n.getWorldMatrix()));
  // Along the car: from a wheel to the second farthest of the other three (the farthest is the diagonal).
  const [a, ...rest] = four.map(middle);
  const along = rest.map((p) => [p[0] - a[0], p[1] - a[1]]).sort((p, q) => Math.hypot(...q) - Math.hypot(...p))[1];
  const name = `car-${body.getName().split(" ")[0].toLowerCase()}`;
  await write(name, cars, (n) => own.has(n.getName() + n.getWorldMatrix()), -Math.atan2(along[0], along[1]), async (doc) => {
    const clear = doc.createExtension(KHRMaterialsClearcoat);
    for (const mat of doc.getRoot().listMaterials()) {
      if (/^Glass/.test(mat.getName())) mat.setRoughnessFactor(0.03).setMetallicFactor(0);
      if (!/^Body/.test(mat.getName())) continue;
      mat.setExtension("KHR_materials_clearcoat", clear.createClearcoat().setClearcoatFactor(1).setClearcoatRoughnessFactor(0.04));
      await repaint(mat.getBaseColorTexture(), whitePaint);
    }
  });
}

/** Pixels of the car's one strong hue become white times their brightness; trim, grilles and lamps stay. */
function whitePaint(d, { channels: c }) {
  const hue = (i) => {
    const [r, g, b] = [d[i], d[i + 1], d[i + 2]];
    const hi = Math.max(r, g, b), span = hi - Math.min(r, g, b);
    if (hi < 24 || span < hi * 0.35) return [-1, hi];
    const h = hi === r ? ((g - b) / span + 6) % 6 : hi === g ? (b - r) / span + 2 : (r - g) / span + 4;
    return [h, hi];
  };
  const bins = new Array(24).fill(0);
  for (let i = 0; i < d.length; i += c) { const [h] = hue(i); if (h >= 0) bins[Math.floor(h * 4) % 24]++; }
  const main = (bins.indexOf(Math.max(...bins)) + 0.5) / 4;
  const values = [];
  const mine = (h) => h >= 0 && Math.min(Math.abs(h - main), 6 - Math.abs(h - main)) < 0.6;
  for (let i = 0; i < d.length; i += c * 7) { const [h, v] = hue(i); if (mine(h)) values.push(v); }
  if (values.length < d.length / c / 7 / 12) return;
  const top = values.sort((a, b) => a - b)[Math.floor(values.length * 0.9)];
  for (let i = 0; i < d.length; i += c) { const [h, v] = hue(i); if (mine(h)) d.fill(Math.min(235, (v / top) * 235), i, i + 3); }
}

// Vehicles used whole: painted shadows and brand badges go, fronts turn to +z.
await write("ambulance", await open("2856dd3c61f940909dced9a5c0379484"), (n) => !/badge/i.test(n.getMesh().listPrimitives()[0].getMaterial()?.getName() ?? ""), -Math.PI / 2);
await write("bus", await open("d1b260bf1af646d5a1f81921c7eae6f3"), (n) => !/shadow/i.test(n.getName()), 0, async (doc) => {
  for (const m of doc.getRoot().listMaterials()) if (m.getName() === "BusPaint") m.setBaseColorFactor([0.03, 0.12, 0.2, 1]);
});
await write("wheelchair", await open("54911b7d81a44991804c87c6fc58c4df"), () => true);
// The set also holds a covered cart, a cone and a chock; the airport draws its own.
await write("baggage-tractor", await open("fe59d72c444c4812a48df894803185ec"), (n) => { const { min, max } = getBounds(n); return min[2] > -2 && max[0] < 0.9; });
