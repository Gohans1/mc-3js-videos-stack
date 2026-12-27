import type * as THREE from "three";

import type { Area, AreaSpec, BuildOptions } from "./area";
import { apron, APRON_SPEC } from "./areas/apron";
import { ARRIVALS_SPEC, arrivalsHall } from "./areas/arrivals";
import { baggage, BAGGAGE_SPEC } from "./areas/baggage";
import { BRIDGE_SPEC, jetway } from "./areas/bridge";
import { bunk, BUNK_SPEC } from "./areas/bunk";
import { business, BUSINESS_SPEC } from "./areas/business";
import { cabin, CABIN_SPEC } from "./areas/cabin";
import { cargo, CARGO_SPEC } from "./areas/cargo";
import { checkin, CHECKIN_SPEC } from "./areas/checkin";
import { COAST_SPEC, coastline } from "./areas/coast";
import { cockpit, COCKPIT_SPEC } from "./areas/cockpit";
import { concourse, CONCOURSE_SPEC } from "./areas/concourse";
import { control, CONTROL_SPEC } from "./areas/control";
import { domestic, DOMESTIC_SPEC } from "./areas/domestic";
import { first, FIRST_SPEC } from "./areas/first";
import { longhaul, LONGHAUL_SPEC } from "./areas/longhaul";
import { premium, PREMIUM_SPEC } from "./areas/premium";
import { den, DEN_SPEC } from "./areas/den";
import { hangar, HANGAR_SPEC } from "./areas/hangar";
import { hilltop, HILLTOP_SPEC } from "./areas/hilltop";
import { hold, HOLD_SPEC } from "./areas/hold";
import { HOUSE_SPEC, houseFront } from "./areas/house";
import { INTERVIEW_SPEC, interviewRoom } from "./areas/interview";
import { KERB_SPEC, kerbside } from "./areas/kerb";
import { lavatory, LAVATORY_SPEC } from "./areas/lavatory";
import { lounge, LOUNGE_SPEC } from "./areas/lounge";
import { office, OFFICE_SPEC } from "./areas/office";
import { PASSPORT_SPEC, passportControl } from "./areas/passport";
import { reclaim, RECLAIM_SPEC } from "./areas/reclaim";
import { restroom, RESTROOM_SPEC } from "./areas/restroom";
import { runway, RUNWAY_SPEC } from "./areas/runway";
import { security, SECURITY_SPEC } from "./areas/security";
import { simulatorHall, SIMULATOR_SPEC } from "./areas/simulator";
import { STAFF_SPEC, staffroom } from "./areas/staffroom";
import { towerCab, TOWER_SPEC } from "./areas/tower";

export type AreaBuilder = (renderer: THREE.WebGLRenderer, opts?: BuildOptions) => Promise<Area>;

export const AREAS = {
  apron: { spec: APRON_SPEC, build: apron },
  arrivals: { spec: ARRIVALS_SPEC, build: arrivalsHall },
  baggage: { spec: BAGGAGE_SPEC, build: baggage },
  bridge: { spec: BRIDGE_SPEC, build: jetway },
  bunk: { spec: BUNK_SPEC, build: bunk },
  business: { spec: BUSINESS_SPEC, build: business },
  cabin: { spec: CABIN_SPEC, build: cabin },
  cargo: { spec: CARGO_SPEC, build: cargo },
  checkin: { spec: CHECKIN_SPEC, build: checkin },
  coast: { spec: COAST_SPEC, build: coastline },
  cockpit: { spec: COCKPIT_SPEC, build: cockpit },
  concourse: { spec: CONCOURSE_SPEC, build: concourse },
  control: { spec: CONTROL_SPEC, build: control },
  den: { spec: DEN_SPEC, build: den },
  domestic: { spec: DOMESTIC_SPEC, build: domestic },
  first: { spec: FIRST_SPEC, build: first },
  hangar: { spec: HANGAR_SPEC, build: hangar },
  hilltop: { spec: HILLTOP_SPEC, build: hilltop },
  hold: { spec: HOLD_SPEC, build: hold },
  house: { spec: HOUSE_SPEC, build: houseFront },
  interview: { spec: INTERVIEW_SPEC, build: interviewRoom },
  kerb: { spec: KERB_SPEC, build: kerbside },
  lavatory: { spec: LAVATORY_SPEC, build: lavatory },
  longhaul: { spec: LONGHAUL_SPEC, build: longhaul },
  lounge: { spec: LOUNGE_SPEC, build: lounge },
  office: { spec: OFFICE_SPEC, build: office },
  passport: { spec: PASSPORT_SPEC, build: passportControl },
  premium: { spec: PREMIUM_SPEC, build: premium },
  reclaim: { spec: RECLAIM_SPEC, build: reclaim },
  restroom: { spec: RESTROOM_SPEC, build: restroom },
  runway: { spec: RUNWAY_SPEC, build: runway },
  security: { spec: SECURITY_SPEC, build: security },
  simulator: { spec: SIMULATOR_SPEC, build: simulatorHall },
  staffroom: { spec: STAFF_SPEC, build: staffroom },
  tower: { spec: TOWER_SPEC, build: towerCab },
} as const satisfies Record<string, { spec: AreaSpec; build: AreaBuilder }>;

export type AreaName = keyof typeof AREAS;
