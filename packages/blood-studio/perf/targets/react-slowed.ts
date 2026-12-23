import react from "./react";
import type { Target } from "./types";

const slow = `
(() => {
  if (window.top !== window || location.protocol === "about:") return;
  const spin = (ms) => { const end = performance.now() + ms; while (performance.now() < end); };
  for (const type of ["click", "keydown"]) addEventListener(type, () => spin(50), true);
  for (const type of ["wheel", "touchmove"]) addEventListener(type, () => spin(30), { capture: true, passive: false });
  addEventListener("DOMContentLoaded", () => {
    setTimeout(() => spin(300), 0);
    const ballast = document.createElement("div");
    ballast.hidden = true;
    for (let i = 0; i < 5000; i++) ballast.append(document.createElement("i"));
    document.documentElement.append(ballast);
    window.__ballast = new Float64Array(8 * 1024 * 1024).fill(1);
    setInterval(() => spin(10), 100);
  });
})();
`;

const reactSlowed: Target = { ...react, id: "react-slowed", inject: slow };

export default reactSlowed;
