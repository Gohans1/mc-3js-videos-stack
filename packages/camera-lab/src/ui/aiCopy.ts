import type { DanceKind } from "../domains/types";

export const formatAssetBounds = (bounds: readonly [number, number, number]): string =>
  bounds.map((v) => (v >= 10 ? v.toFixed(1) : v.toFixed(2))).join("x");

export const formatAssetAiCopy = (
  meta: { factory: string; subpath: string },
  snippetCode: string,
  boundsMeters?: readonly [number, number, number] | null,
): string => {
  const hasBounds =
    boundsMeters && (boundsMeters[0] > 0 || boundsMeters[1] > 0 || boundsMeters[2] > 0);
  const dimsPart = hasBounds ? `, ${formatAssetBounds(boundsMeters)} m` : "";
  return `Use \`${meta.factory}\` from \`film-props/${meta.subpath}\` (\`packages/film-props/src/${meta.subpath}.ts\`${dimsPart}):\n${snippetCode}`;
};

export const formatDanceAiCopy = (dance: {
  id: string;
  kind?: DanceKind;
  title: string;
  durationSec: number;
  bpm?: number | null;
}): string => {
  const dur = dance.durationSec.toFixed(1);
  if (dance.kind === "dance-outro") {
    return `Use the ${dance.title} (${dur}s happy ending: relief shake-off, then dance) from \`real-actor/dance-outro\` (\`packages/real-actor/src/dance-outro.ts\`):\nimport { danceOutroActs, danceOutroCamera, danceOutroCues, danceOutroFace } from "real-actor/dance-outro";\nconst outro = { at: [x, y, z], yaw, relief: tRelief, end: tEnd };\nacts: { ...(await danceOutroActs()) }, cues: [...danceOutroCues(outro)], face: danceOutroFace(outro, t), camera: danceOutroCamera(outro)`;
  }
  const bpmPart = typeof dance.bpm === "number" ? `, ${Math.round(dance.bpm)} BPM` : "";
  return `Use Fortnite dance \`${dance.id}\` (${dance.title}, ${dur}s${bpmPart}) from \`real-actor/fortnite-dances\` (\`packages/real-actor/src/fortnite-dances/\`):\nimport { buildFortniteDanceClip, getFortniteDance } from "real-actor/fortnite-dances";\nconst clip = buildFortniteDanceClip(rig, getFortniteDance("${dance.id}"));`;
};
