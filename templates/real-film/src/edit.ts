// @ts-nocheck
import { setEdit } from "live-studio/edit";

import data from "./edit.json";
import adjustments from "./timeline/adjust.json";
import audio from "./timeline/audio.json";
import cam from "./timeline/cam.json";
import fx from "./timeline/fx.json";
import lights from "./timeline/lights.json";
import shots from "./timeline/shots.json";
import text from "./timeline/text.json";

setEdit({ ...data, cam, lights, audio, fx, text, adjustments, shots });
export * from "live-studio/edit";
