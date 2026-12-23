import { drawToonFace, drawToonMarks, EXPRESSIONS, feel, FEELINGS, REF_ALEX, resolveFace, TOON } from "../../../../mc-actor/src/toon-face";

const HEAD = 330;

function faceNamed(name: string) {
  const [group = "", inner = ""] = name.split("/");
  if (group === "mark") return resolveFace({ from: "neutral", extras: { [inner]: 1 } });
  if (group === "ramp" || name in FEELINGS) return feel(inner || name, 1);
  if (!(name in EXPRESSIONS)) throw new Error(`no toon face called ${name}`);
  return resolveFace(name);
}

export function drawToonFacePicture(host: HTMLElement, name: string): string {
  const canvas = document.createElement("canvas");
  canvas.width = host.clientWidth;
  canvas.height = host.clientHeight;
  const g = canvas.getContext("2d")!;
  g.fillStyle = "#1d1e22";
  g.fillRect(0, 0, canvas.width, canvas.height);
  const pixel = HEAD / 8;
  g.setTransform(pixel, 0, 0, pixel, (canvas.width - HEAD) / 2, (canvas.height - HEAD) / 2);
  g.fillStyle = REF_ALEX.skin.tones.skin;
  g.fillRect(0, 0, 8, 8);
  g.fillStyle = REF_ALEX.skin.tones.hair;
  g.fillRect(0, 0, 8, 2);
  g.fillRect(0, 2, 3, 1);
  g.fillRect(0, 3, 2, 1);
  const face = faceNamed(name);
  drawToonFace(g, face, TOON);
  drawToonMarks(g, face, TOON);
  return canvas.toDataURL("image/png");
}
