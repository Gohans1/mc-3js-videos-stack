
import type { ViewerRecord } from "./messages";
import type { Kind, Opener } from "./session";

const loader = (r: ViewerRecord) => r.preview?.loader ?? "";
const surrounded = async (kind: Promise<{ open: Opener }>, options: { sky: boolean }) => {
  const [{ open }, { inSurroundings }] = await Promise.all([kind, import("./surroundings")]);
  return inSurroundings(open, options);
};

const PICTURE = /\.(png|jpe?g|webp|gif)$/i;

export const KINDS: readonly Kind[] = [
  {
    id: "character",
    surface: "stage",
    matches: (r) => (r.kind === "avatar" && Boolean(r.preview?.model)) || ["fbx-clip", "ual-clip", "dance", "character"].includes(loader(r)),
    load: () => surrounded(import("./kinds/character"), { sky: true }),
  },
  {
    id: "actor",
    surface: "stage",
    matches: (r) => loader(r) === "actor",
    load: () => surrounded(import("./kinds/actor"), { sky: true }),
  },
  {
    id: "camera",
    surface: "own",
    matches: (r) => loader(r) === "camera",
    load: async () => (await import("./kinds/camera")).open,
  },
  {
    id: "prop",
    surface: "stage",
    matches: (r) => loader(r) === "film-prop",
    load: () => surrounded(import("./kinds/prop"), { sky: true }),
  },
  {
    id: "hdri",
    surface: "stage",
    matches: (r) => loader(r) === "hdri",
    load: () => surrounded(import("./kinds/hdri"), { sky: false }),
  },
  {
    id: "model",
    surface: "stage",
    matches: (r) => loader(r) === "gltf",
    load: () => surrounded(import("./kinds/model"), { sky: true }),
  },
  {
    id: "part",
    surface: "stage",
    matches: (r) => ["prop", "world-part"].includes(loader(r)),
    load: () => surrounded(import("./kinds/part"), { sky: true }),
  },
  {
    id: "shader",
    surface: "own",
    matches: (r) => loader(r) === "shader",
    load: async () => (await import("./kinds/shader")).open,
  },
  {
    id: "texture",
    surface: "stage",
    matches: (r) => loader(r) === "surface" || (r.kind === "texture" && PICTURE.test(r.file ?? "")),
    load: () => surrounded(import("./kinds/texture"), { sky: true }),
  },
  {
    id: "media",
    surface: "dom",
    matches: (r) => Boolean(r.preview?.video || r.preview?.audio || r.preview?.thumb),
    load: async () => (await import("./kinds/media")).open,
  },
];
