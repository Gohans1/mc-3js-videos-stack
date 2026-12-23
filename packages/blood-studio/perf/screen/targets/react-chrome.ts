import { findChrome } from "../../cdp";
import type { ScreenTarget } from "../types";

const TITLE = 31;

const box = (x: number, y: number, w: number, h: number) => `${x} ${y + TITLE} ${w} ${h}`;
const at = (x: number, y: number) => `${x} ${y + TITLE}`;

const firstCards = box(12, 184, 446, 185);
const gridRow = box(12, 254, 446, 185);
const selection = box(12, 734, 250, 30);

const reactChrome: ScreenTarget = {
  id: "react-chrome",
  size: [1600, 900 + TITLE],
  gpu: true,
  command: ({ profileDir }) =>
    `"${findChrome()}" --app=http://127.0.0.1:4395/ --user-data-dir="${profileDir}" --window-position=0,0 --no-first-run --no-default-browser-check --disable-background-networking --disable-component-update --disable-extensions --disable-sync`,
  payload: ["packages/camera-lab/dist"],
  plan: [
    `until launch.usableMs ${firstCards} 60000 launch @usable`,
    "sleep 3000",
    "mem afterLoad",
    "idle idle.cpuMsPerS 10000",
    `click ${at(250, 23)} input.openLibrary.changeMs ${gridRow} 30000`,
    `until input.openLibrary.resultMs ${gridRow} 30000 input @assets`,
    "sleep 8000",
    `scroll scroll.down ${box(12, 208, 446, 514)} 2500 -30 8`,
    "sleep 500",
    `click ${at(109, 151)} input.switchCategory.changeMs ${gridRow} 10000`,
    "sleep 1500",
    `click ${at(26, 151)}`,
    "sleep 1500",
    `click ${at(349, 346)} input.openItem.changeMs ${selection} 30000`,
    "sleep 5000",
    `click ${at(240, 74)}`,
    "sleep 500",
    "type desk",
    `until input.search.resultMs ${gridRow} 10000 input @search`,
    "mem afterUse",
  ],
};

export default reactChrome;
