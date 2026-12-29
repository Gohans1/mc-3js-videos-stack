import type { ViewerRecord } from "../../../viewer/src/messages";
import type { Item } from "../store";
import type { PictureRequest } from "./request";

const VIEWED = ["actor", "gltf", "hdri", "fbx-clip", "ual-clip", "dance", "film-prop", "prop", "world-part", "character", "camera", "surface"];
const FACE_ACTOR = "rocketbox:Female_Adult_08";

export function requestFor(item: Item, actors: ReadonlyMap<string, Item>): PictureRequest | null {
  const loader = item.preview?.loader ?? "";
  const name = item.uid.slice(item.uid.indexOf(":") + 1);
  const record = item as ViewerRecord;
  if (VIEWED.includes(loader)) return { recipe: "view", record, at: 0.4 };
  if (loader === "minecraft") return item.kind === "mob" ? { recipe: "mob", name } : { recipe: "minecraft", kind: item.kind as "item" | "block", id: name };
  if (loader === "toon-face") return { recipe: "toon-face", name: name.replace(/^face\//, "") };
  if (loader === "expression" || loader === "hand") {
    const actor = actors.get(FACE_ACTOR) as ViewerRecord | undefined;
    if (!actor?.preview?.model) return null;
    if (loader === "expression") return { recipe: "view", record: actor, angle: "face", commands: [{ type: "set", id: "expression", value: name }] };
    return { recipe: "view", record: actor, angle: "hand", commands: [{ type: "set", id: "rightHand", value: name }] };
  }
  if (loader === "code" && item.kind === "animal" && item.file) return { recipe: "code", module: `code/${encodeURIComponent(item.uid)}.js`, factory: item.uid.slice(item.uid.lastIndexOf("#") + 1) };
  if (loader === "preset" || loader === "sky") return { recipe: "preset", kind: item.kind, id: name };
  return null;
}
