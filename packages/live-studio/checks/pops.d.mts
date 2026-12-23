export declare const ARM: {
  share: number;
  largeShare: number;
  buried: number;
  minFrames: number;
  limits: {
    forearmTwistMaxDeg: number;
    wristBendMaxDeg: number;
    elbowMaxDeg: number;
    armRaiseMaxDeg: number;
  };
};
export declare function pickSupportHit<T extends { distance: number; id: string }>(
  hits: T[],
  eps?: number,
): T | null;
