import { homedir } from "node:os";
import { join } from "node:path";

export const userCacheDir = () => join(homedir(), ".cache", "mc-films");
