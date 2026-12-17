import { spawnSync } from "node:child_process";
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  unlinkSync,
  writeSync,
} from "node:fs";
import { resolve } from "node:path";

const HELP = `render-preview-dance.ts — Lock-protected render + QA checks + 4fps contact sheet + catalog archive for a Fortnite dance.

Usage:
  bun packages/real-actor/scripts/render-preview-dance.ts <slug> [--rate <n>] [--yaw <deg>] [--timeout-min <n>] [--allow-glide]
  (or from films/fortnite-dances-preview: bun run render-dance <slug>)

Steps executed atomically under films/fortnite-dances-preview/.preview-lock:
  1. use-preview-dance.ts <slug> [rate] [yaw]
  2. bun run render clip
  3. bun run render stills --check pops --check lighting (with --allow-glide: still hard-fails on pops>0 or lighting!=pass)
  4. save-preview-catalog.ts <slug> -> renders/catalog/<slug>/
  5. ffmpeg 4fps contact sheet -> renders/catalog/<slug>/sheet_4fps.jpg
`;

interface ParsedArgs {
  slug?: string;
  rate?: string;
  yaw?: string;
  timeoutMin: number;
  allowGlide: boolean;
  help: boolean;
}

function parseArgs(argv: string[]): ParsedArgs {
  const out: ParsedArgs = { timeoutMin: 30, allowGlide: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "--help" || a === "-h") out.help = true;
    else if (a === "--allow-glide") out.allowGlide = true;
    else if (a === "--rate") out.rate = argv[++i];
    else if (a === "--yaw") out.yaw = argv[++i];
    else if (a === "--timeout-min") out.timeoutMin = Number(argv[++i]);
    else if (!out.slug && !a.startsWith("-")) out.slug = a;
    else throw new Error(`Unknown argument: ${a}`);
  }
  return out;
}

function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    const code = (err as { code?: string } | null)?.code;
    return code === "EPERM";
  }
}

interface LockInfo {
  pid: number;
  slug: string;
  startedAt: string;
}

function readLockInfo(lockPath: string): LockInfo | null {
  try {
    return JSON.parse(readFileSync(lockPath, "utf8")) as LockInfo;
  } catch {
    return null;
  }
}

async function acquireLock(lockPath: string, slug: string, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  const staleMs = 90 * 60 * 1000;
  let loggedWait = false;

  while (true) {
    try {
      const fd = openSync(lockPath, "wx");
      const payload: LockInfo = { pid: process.pid, slug, startedAt: new Date().toISOString() };
      writeSync(fd, `${JSON.stringify(payload, null, 2)}\n`, 0, "utf8");
      closeSync(fd);
      return;
    } catch (err) {
      const code = (err as { code?: string } | null)?.code;
      if (code !== "EEXIST") throw err;

      const info = readLockInfo(lockPath);
      const startedMs = info?.startedAt ? Date.parse(info.startedAt) : 0;
      const isStale =
        !info ||
        !isPidAlive(info.pid) ||
        (Number.isFinite(startedMs) && Date.now() - startedMs > staleMs);

      if (isStale) {
        try {
          unlinkSync(lockPath);
        } catch {
          void 0;
        }
        continue;
      }

      if (Date.now() >= deadline) {
        throw new Error(
          `Timed out waiting for ${lockPath} held by pid=${info.pid} (${info.slug}, since ${info.startedAt})`,
        );
      }

      if (!loggedWait) {
        console.log(
          `Waiting for preview lock held by pid=${info.pid} (${info.slug}, started ${info.startedAt})...`,
        );
        loggedWait = true;
      }
      await Bun.sleep(2000);
    }
  }
}

function releaseLock(lockPath: string) {
  try {
    const info = readLockInfo(lockPath);
    if (!info || info.pid === process.pid) {
      unlinkSync(lockPath);
    }
  } catch {
    void 0;
  }
}

function runStep(cmd: string, args: string[], cwd: string, label: string) {
  const r = spawnSync(cmd, args, { cwd, stdio: "inherit", windowsHide: true });
  if (r.error || r.status !== 0) {
    throw new Error(
      `${label} failed (${cmd} ${args.join(" ")})${r.error ? `: ${r.error.message}` : ` with exit ${r.status}`}`,
    );
  }
}

function buildContactSheet(videoPath: string, sheetPath: string) {
  const probe = spawnSync(
    "ffprobe",
    [
      "-v",
      "error",
      "-show_entries",
      "format=duration",
      "-of",
      "default=noprint_wrappers=1:nokey=1",
      videoPath,
    ],
    { encoding: "utf8", windowsHide: true },
  );
  const dur = Number.parseFloat((probe.stdout ?? "").trim());
  const approxFrames = Number.isFinite(dur) && dur > 0 ? Math.max(4, Math.ceil(dur * 4)) : 28;
  const cols = 6;
  const rows = Math.max(1, Math.ceil(approxFrames / cols));
  const vf = `fps=4,crop=iw:iw*16/9:0:0,scale=270:-1,tile=${cols}x${rows}`;
  runStep(
    "ffmpeg",
    ["-y", "-i", videoPath, "-frames:v", "1", "-vf", vf, "-q:v", "2", sheetPath],
    resolve(videoPath, ".."),
    "ffmpeg 4fps contact sheet",
  );
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || !args.slug) {
    console.log(HELP);
    process.exit(args.help ? 0 : 2);
  }
  const slug = args.slug;
  if (!/^[a-z0-9-]+$/.test(slug)) {
    throw new Error(`Invalid dance slug "${slug}"`);
  }

  const repoRoot = resolve(import.meta.dir, "../../..");
  const filmRoot = resolve(repoRoot, "films/fortnite-dances-preview");
  const lockPath = resolve(filmRoot, ".preview-lock");
  const useScript = resolve(import.meta.dir, "use-preview-dance.ts");
  const saveScript = resolve(import.meta.dir, "save-preview-catalog.ts");
  const catalogDir = resolve(filmRoot, "renders/catalog", slug);

  await acquireLock(lockPath, slug, Math.max(1, args.timeoutMin) * 60 * 1000);
  const onSignal = () => {
    releaseLock(lockPath);
    process.exit(130);
  };
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);

  try {
    const useArgs = [useScript, slug];
    if (args.rate !== undefined) useArgs.push(args.rate);
    else if (args.yaw !== undefined) useArgs.push("1");
    if (args.yaw !== undefined) useArgs.push(args.yaw);

    runStep("bun", useArgs, repoRoot, "use-preview-dance");
    runStep("bun", ["run", "render", "clip"], filmRoot, "render clip");
    const checks = spawnSync(
      "bun",
      ["run", "render", "stills", "--check", "pops", "--check", "lighting"],
      { cwd: filmRoot, stdio: "inherit", windowsHide: true },
    );
    if (checks.error || checks.status !== 0) {
      if (!args.allowGlide || checks.error) {
        throw new Error(
          `render checks (pops + lighting) failed (bun run render stills --check pops --check lighting)${checks.error ? `: ${checks.error.message}` : ` with exit ${checks.status}`}`,
        );
      }
      const rawPopsPath = resolve(filmRoot, "renders/pops.json");
      const rawLightPath = resolve(filmRoot, "renders/lighting.json");
      if (!existsSync(rawPopsPath) || !existsSync(rawLightPath)) {
        throw new Error(
          `render checks failed with exit ${checks.status} and missing pops.json/lighting.json`,
        );
      }
      const popsReport = JSON.parse(readFileSync(rawPopsPath, "utf8")) as {
        pops?: unknown[];
        slides?: { parts?: string[]; from?: number; to?: number; worst?: number }[];
      };
      const lightReport = JSON.parse(readFileSync(rawLightPath, "utf8")) as { status?: string };
      const popCount = Array.isArray(popsReport.pops) ? popsReport.pops.length : -1;
      const slideCount = Array.isArray(popsReport.slides) ? popsReport.slides.length : 0;
      if (popCount !== 0 || lightReport.status !== "pass") {
        throw new Error(
          `render checks failed under --allow-glide: pops=${popCount}, lighting=${lightReport.status ?? "missing"}`,
        );
      }
      console.log(
        `[allow-glide] 0 pops, lighting=pass; permitting ${slideCount} glide slide(s) for "${slug}"`,
      );
    }
    mkdirSync(catalogDir, { recursive: true });
    runStep("bun", [saveScript, slug], repoRoot, "save-preview-catalog");

    const catalogVideo = resolve(catalogDir, "draft_video.mp4");
    const sheetPath = resolve(catalogDir, "sheet_4fps.jpg");
    if (existsSync(catalogVideo)) {
      buildContactSheet(catalogVideo, sheetPath);
    }

    const popsPath = resolve(catalogDir, "pops.json");
    const lightPath = resolve(catalogDir, "lighting.json");
    console.log(`\nCatalog ready: ${catalogDir}`);
    if (existsSync(sheetPath)) console.log(`  sheet_4fps.jpg: ${sheetPath}`);
    if (existsSync(popsPath)) console.log(`  pops.json: ${popsPath}`);
    if (existsSync(lightPath)) console.log(`  lighting.json: ${lightPath}`);
  } finally {
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
    releaseLock(lockPath);
  }
}

if (import.meta.main) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
