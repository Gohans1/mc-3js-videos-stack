import { config, done } from "live-studio/lab";

import { mocap } from "./mocap";

await mocap(await config(), "sheet");
await done();
