export type Stride = { from: number; offset: number };

type WalkLeg = {
  cue: { t: number; act: string; hide?: boolean };
  end: number;
  walked: number;
  loopOrigin: number;
  length: number;
  fade: number;
  stride: Stride;
};

const HESITATION = 0.25;
const SHARE = 0.1;

export function setOff(
  legs: WalkLeg[],
  step: number,
  walks: (leg: WalkLeg) => boolean,
  stands: (leg: WalkLeg) => boolean,
) {
  for (let i = 0; i < legs.length; i++) {
    const first = legs[i]!;
    if (!walks(first)) continue;
    let j = i;
    while (legs[j + 1] && walks(legs[j + 1]!) && legs[j + 1]!.cue.act === first.cue.act) j++;
    const before = legs[i - 1];
    const underway = !before || before.cue.hide || first.fade <= 0;
    const stride = { from: first.walked, offset: underway ? step : step < 0.5 ? 0 : 0.5 };
    for (let k = i; k <= j; k++) legs[k]!.stride = stride;

    const after = legs[j + 1];
    if (!underway && stands(before) && after && stands(after)) {
      const room = legs[j + 2] ? (after.end - after.cue.t) / 2 : Infinity;
      const walking = after.cue.t - first.cue.t;
      const wait = ((step * 7) % 1) * Math.min(HESITATION, walking * SHARE, room);
      const origin = after.loopOrigin;
      for (const leg of legs.slice(i, j + 2)) leg.cue = { ...leg.cue, t: leg.cue.t + wait };
      for (let k = i - 1; k <= j; k++) legs[k]!.end = legs[k + 1]!.cue.t;
      for (const leg of legs.slice(i, j + 1)) leg.loopOrigin = leg.cue.t;
      for (const leg of legs.slice(j + 1)) if (leg.loopOrigin === origin) leg.loopOrigin += wait;
    }
    i = j;
  }
}
