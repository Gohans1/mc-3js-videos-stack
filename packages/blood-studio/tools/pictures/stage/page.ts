import type { PictureRequest } from "./request";

const host = document.querySelector<HTMLElement>("#stage")!;

async function draw(request: PictureRequest): Promise<string> {
  switch (request.recipe) {
    case "view":
      return (await import("./view")).drawView(host, request);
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
