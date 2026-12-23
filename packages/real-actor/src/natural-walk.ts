export type Stride = { from: number; offset: number };

type WalkLeg = {
  cue: { act: string; hide?: boolean };
  walked: number;
  length: number;
  fade: number;
  stride: Stride;
};

export function setOff(legs: WalkLeg[], step: number, walks: (leg: WalkLeg) => boolean) {
  for (let i = 0; i < legs.length; i++) {
    const first = legs[i]!;
    if (!walks(first)) continue;
    let j = i;
    while (legs[j + 1] && walks(legs[j + 1]!) && legs[j + 1]!.cue.act === first.cue.act) j++;
    const before = legs[i - 1];
    const underway = !before || before.cue.hide || first.fade <= 0;
    const stride = { from: first.walked, offset: underway ? step : step < 0.5 ? 0 : 0.5 };
    for (let k = i; k <= j; k++) legs[k]!.stride = stride;
    i = j;
  }
}
