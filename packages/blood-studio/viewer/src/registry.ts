
import type { ViewerRecord } from "./messages";
import type { Kind } from "./session";

const loader = (r: ViewerRecord) => r.preview?.loader ?? "";
const PICTURE = /\.(png|jpe?g|webp|gif)$/i;

export const KINDS: readonly Kind[] = [
  {
    id: "character",
    surface: "stage",
    matches: (r) => (r.kind === "avatar" && Boolean(r.preview?.model)) || ["fbx-clip", "ual-clip", "dance", "character"].includes(loader(r)),
    load: async () => (await import("./kinds/character")).open,
  },
  {
    id: "actor",
    surface: "stage",
    matches: (r) => loader(r) === "actor",
    load: async () => (await import("./kinds/actor")).open,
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
    load: async () => (await import("./kinds/prop")).open,
  },
  {
    id: "hdri",
    surface: "stage",
    matches: (r) => loader(r) === "hdri",
    load: async () => (await import("./kinds/hdri")).open,
  },
  {
    id: "model",
    surface: "stage",
    matches: (r) => loader(r) === "gltf",
    load: async () => (await import("./kinds/model")).open,
  },
  {
    id: "part",
    surface: "stage",
    matches: (r) => ["prop", "world-part"].includes(loader(r)),
    load: async () => (await import("./kinds/part")).open,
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
    load: async () => (await import("./kinds/texture")).open,
  },
  {
    id: "media",
    surface: "dom",
    matches: (r) => Boolean(r.preview?.video || r.preview?.audio || r.preview?.thumb),
    load: async () => (await import("./kinds/media")).open,
  },
];
