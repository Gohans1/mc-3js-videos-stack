import { spawnSync } from "node:child_process";

export const tinyMp4 = () => {
  const made = spawnSync(
    "ffmpeg",
    [
      "-v", "error", "-f", "lavfi", "-i", "color=c=black:s=16x16:r=30", "-frames:v", "1", "-pix_fmt",
      "yuv420p", "-movflags", "frag_keyframe+empty_moov", "-f", "mp4", "pipe:1",
    ],
    { timeout: 30_000 },
  );
  if (made.status !== 0) throw new Error(String(made.stderr));
  return `new Uint8Array(${JSON.stringify([...made.stdout])})`;
};
