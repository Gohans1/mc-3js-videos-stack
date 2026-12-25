"""Checks for the Minecraft removal (docs/port/minecraft-removal.md). Run from the repository root; reads only, writes nothing.
  python docs/port/minecraft-removal-check.py drift       before the removal: rows whose file moved, vanished or changed since
                                                          the plan, and new files that name Minecraft code but have no row
  python docs/port/minecraft-removal-check.py links       relative imports, package exports and script paths that point at no file
  python docs/port/minecraft-removal-check.py leftovers   after the removal: remaining hits, grouped by the reason they stay;
                                                          exits 1 when a hit has no reason"""
import collections, json, os, re, subprocess, sys

sys.stdout.reconfigure(encoding="utf-8")
PLAN = "docs/port/minecraft-removal.json"
git = lambda *a: subprocess.run(["git", *a], capture_output=True).stdout.decode("utf-8", "replace")
files = [f for f in git("ls-files").split("\n") if f and os.path.isfile(f)]

CODE = r"(?<![\w-])mc-actor\b|(?<![\w-])mc-assets\b|film-kit-demo|templates/film\b|block-model-renderer|minerender|mcmotion|toon-?[Ff]ace|asset (?:un)?pick\b|(?<!sfx-)picks\.json|setup:mc-sound"
WORDS = CODE + r"|[Mm]inecraft|[Vv]anilla|\b[Vv]oxels?\b|\b[Mm]obs?\b|\b[Ss]teve\b|\b[Tt]oon\b|[Cc]reeper|blockstate|mcprep|empty-pot"
HINTS = ("mc-a", "kit-demo", "tes/film", "model-render", "minerender", "mcmotion", "toon", "pick", "mc-sound", "minecraft", "vanilla", "voxel", "mob", "steve", "creeper", "blockstate", "mcprep", "empty-pot")
WORDS_RE = re.compile(WORDS)
SKIP = re.compile(r"^docs/port/|^bun\.lock$|\.(?:png|jpe?g|webp|hdr|exr|glb|fbx|woff2?|mp4|mp3|wav|ogg|zip|ktx2|bin|tldraw)$")

# (path, text of the line, why it stays); the first match wins
STAY = [
    (r"^(?:AGENTS|HUMAN)\.md$", r"", "owner's files: proposed wording is in agents-md-proposals.md"),
    (r"^scripts/evals/find/|^scripts/evals/semantic/|^scripts/evals/.*/runs/|^scripts/gaps\.jsonl$", r"", "eval cases of the mc sound kind, or recorded history"),
    (r"^scripts/sound_zip\.mjs$|^scripts/pack_sound\.mjs$|^INSTALL\.md$", r"", "folders inside private vault archives that already exist"),
    (r"^scripts/find\.ts$|^scripts/test/(?:dual-eval|find-dual|find|semantic|openfilm-search)\.test\.ts$|^packages/live-studio/(?:app/sound/|src/(?:sound-|cli-catalog)|test/sound)|^sound-kit/|^scripts/(?:sfx|sound)-", r"", "sound kind mc (vault/mc-sound), or the word cartoon in sound names: owner decides"),
    (r"^packages/(?:film-stage|camera-lab)/|^CAPABILITIES\.md$", r"[Mm]inecraft|MINECRAFT", "creative flight controls of the camera lab, blocky cloud layer"),
    (r"", r"[Vv]oxel", "volume grids: smoke, fluid, tree occlusion, SDF or pixel art"),
    (r"", r"(?i)yedlin|steve bartman|steve harvey|steve jobs", "a real person"),
    (r"^\.claude/skills/", r"vanilla", "plain three.js, or ice cream"),
    (r"^\.claude/skills/(?:analyze-ref-video|compare-video|zack-d-films/references/corpus|channel-dna)/", r"", "research record, or a guard that forbids Minecraft words in prompts"),
    (r"^\.claude/skills/", r"", "word list or unrelated text"),
    (r"", r"zustand/vanilla|MeshToonMaterial", "library name"),
    (r"^scripts/test/fresh-machine-setup\.test\.ts$", r"--profile", "test that the removed option is refused"),
    (r"^scripts/test/|^packages/[^/]+/(?:test|perf)/", r"[Ss]teve", "sample actor name in a test"),
    (r"^packages/film-kit/", r"\btoon\b", "variable in the cartoon overshoot filter test"),
    (r"^packages/live-studio/perf/", r"", "past measurements and their fixture name"),
    (r"^lessons/General-rules\.md$|^docs/research/", r"", "rule against voxel looks, or a research record"),
    (r"^\.oxlintrc\.json$|^packages/live-studio/\.oxlintrc", r"", "lint plugin name"),
]


def text(f):
    with open(f, encoding="utf-8", errors="replace") as h:
        return h.read()


def drift():
    plan = json.load(open(PLAN, encoding="utf-8"))
    rows = {r["path"]: r for r in plan["rows"]}
    base, here = plan["base"], set(files)
    changed = set(git("diff", "--name-only", base, "HEAD").split("\n"))
    for p, r in rows.items():
        if p not in here:
            print(f"GONE     {r['action']:6} {p}")
        elif p in changed and r["action"] != "delete":
            print(f"CHANGED  {r['action']:6} {p}")
    for f in files:
        if f not in rows and not SKIP.search(f) and f in changed and re.search(CODE, text(f)):
            print(f"NO ROW          {f}")


def links():
    bad = 0
    ext = ("", ".ts", ".tsx", ".mjs", ".js", ".d.ts", ".d.mts", ".json", "/index.ts")
    for f in files:
        d = os.path.dirname(f)
        if re.search(r"\.[cm]?[jt]sx?$", f):
            t = text(f)
            for m in re.finditer(r"""(?:from\s*|import\s*\(\s*|import\s+|new URL\(\s*|require\(\s*)["'](\.\.?/[^"'`$?#]+)["']""", t):
                p = os.path.normpath(os.path.join(d, m[1]))
                if not any(os.path.exists(p + e) for e in ext) and not (p.endswith(".js") and os.path.exists(p[:-3] + ".ts")):
                    bad += 1; print(f, m[1])
            for m in re.finditer(r"""(?:from\s*|import\(\s*)["'](mc-actor|mc-assets|block-model-renderer|minerender)\b""", t):
                bad += 1; print(f, "package", m[1])
        elif os.path.basename(f) == "package.json":
            j = json.loads(text(f).lstrip("\ufeff"))
            for k, v in (j.get("exports") or {}).items():
                if isinstance(v, str) and "*" not in v and not os.path.exists(os.path.join(d, v)):
                    bad += 1; print(f, "export", k)
    print(bad, "that point at nothing: compare with the same list from before the removal")


def leftovers():
    groups, open_ = collections.Counter(), []
    for f in files:
        if SKIP.search(f):
            continue
        t = text(f)
        low = t.lower()
        if not any(h in low for h in HINTS):
            continue
        for n, line in enumerate(t.split("\n"), 1):
            m = WORDS_RE.search(line)
            if not m:
                continue
            why = next((w for p, l, w in STAY if re.search(p, f) and re.search(l, line)), None)
            if why:
                groups[why] += 1
            else:
                open_.append(f"{f}:{n}: {line[max(0, m.start() - 60):m.end() + 60].strip()}")
    for why, n in groups.most_common():
        print(f"{n:5}  {why}")
    print(len(open_), "without a reason"); print("\n".join(open_))
    return 1 if open_ else 0


sys.exit({"drift": drift, "links": links, "leftovers": leftovers}.get(sys.argv[1] if len(sys.argv) == 2 else "", lambda: print(__doc__) or 2)())
