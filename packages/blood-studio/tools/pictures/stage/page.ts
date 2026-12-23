import type { PictureRequest } from "./request";

const host = document.querySelector<HTMLElement>("#stage")!;

async function draw(request: PictureRequest): Promise<string> {
  switch (request.recipe) {
    case "view":
      return (await import("./view")).drawView(host, request);
    case "minecraft":
      return (await import("./minecraft")).drawModel(host, request);
    case "mob":
      return (await import("./mob")).drawMob(host, request.name);
    case "toon-face":
      return (await import("./toon-face")).drawToonFacePicture(host, request.name);
    case "code":
      return (await import("./code")).drawCode(host, request);
    case "preset":
      return (await import("./preset")).drawPreset(host, request);
  }
}

declare global {
  interface Window {
    draw: typeof draw;
  }
}
window.draw = draw;
