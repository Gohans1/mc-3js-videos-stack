import type { AreaName } from "./areas";
import { CHECKPOINT_EXTRAS } from "./areas/checkpoint";
import { DMZ_EXTRAS } from "./areas/dmz";
import { JSA_EXTRAS } from "./areas/jsa";
import { TUMEN_EXTRAS } from "./areas/tumen";
import { YALU_EXTRAS } from "./areas/yalu";
import type { Extra } from "./people";

export const EXTRAS: Partial<Record<AreaName, readonly Extra[]>> = {
  dmz: DMZ_EXTRAS,
  jsa: JSA_EXTRAS,
  yalu: YALU_EXTRAS,
  tumen: TUMEN_EXTRAS,
  checkpoint: CHECKPOINT_EXTRAS,
};
