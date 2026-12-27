"""Checks for the Minecraft removal (docs/port/minecraft-removal.md). Reads git only, writes nothing. Exits 1 on a finding, 2 when git fails.
  python docs/port/minecraft-removal-check.py drift               before the removal: planned files that vanished or changed since the plan
                                                                  (delete rows too), new or changed files without a row that hold a Minecraft
                                                                  word, the rows to do by hand because the patch has no hunk for them or no
                                                                  longer fits, and the git apply line that leaves those out
  python docs/port/minecraft-removal-check.py links <before>      after it: what points at nothing now and did not at <before> (the tag):
                                                                  imports, imported names and members (JS, TS, Python, Blood), HTML
                                                                  scripts and styles, package.json
                                                                  scripts, `bun run` names, doc links, paths, deleted file names, removed exports
  python docs/port/minecraft-removal-check.py leftovers <before>  after it: every Minecraft word, in text or in a file name, whose phrase is
                                                                  not listed in STAY, and each file of SOUND_ONLY that is not the same
                                                                  as at <before>
Commit first: all three read HEAD. --tree <commit> reads another commit."""
import collections, json, os, posixpath, re, subprocess, sys

sys.stdout.reconfigure(encoding="utf-8")
PLAN, PATCH = "docs/port/minecraft-removal.json", "docs/port/minecraft-removal.patch"
BINARY = re.compile(r"\.(?:png|jpe?g|webp|bmp|hdr|exr|glb|fbx|woff2?|mp4|mp3|wav|ogg|zip|ktx2|bin|tldraw|patch)$|(?:^|/)bun\.lock$")
SKIP = re.compile(r"^docs/port/|^blood-issues/")
norm = posixpath.normpath


def git(*a, input=None):
    r = subprocess.run(["git", *a], capture_output=True, input=input)
    if r.returncode:
        print("git", *a[:4], "failed:", r.stderr.decode("utf-8", "replace").strip(), file=sys.stderr)
        sys.exit(2)
    return r.stdout


def names(out):
    return [x for x in out.decode("utf-8", "replace").split("\0") if x]


class Tree:
    def __init__(self, ref):
        self.files = names(git("ls-tree", "-r", "-z", "--name-only", ref + "^{commit}"))
        self.set = set(self.files)
        self.dirs = {"."} | {d for f in self.files for d in parents(f)}
        want = [f for f in self.files if not BINARY.search(f)]
        out = git("cat-file", "--batch", input="".join(f"{ref}:{f}\n" for f in want).encode())
        self.text, i = {}, 0
        for f in want:
            j = out.index(b"\n", i)
            n = int(out[i:j].split()[-1])
            self.text[f] = out[j + 1:j + 1 + n].decode("utf-8", "replace").replace("\r\n", "\n")
            i = j + n + 2
        self.pkg = {f: json.loads(t.lstrip("\ufeff")) for f, t in self.text.items() if posixpath.basename(f) == "package.json"}
        self.named = {j["name"]: (posixpath.dirname(f), j) for f, j in self.pkg.items() if f.startswith("packages/") and j.get("name")}
        self._ex = {}

    def has(self, p):
        return p in self.set or p in self.dirs

    def module(self, f, spec):
        "file a JS specifier means; None when it is an outside package; '' when it points at nothing"
        spec = re.sub(r"[?#].*$", "", spec)
        if spec.startswith("."):
            p = norm(posixpath.join(posixpath.dirname(f), spec))
        elif spec.startswith("@/"):
            p = "packages/live-studio/app/" + spec[2:]
        else:
            name = "/".join(spec.split("/")[: 2 if spec[0] == "@" else 1])
            if name not in self.named:
                deps = {k for j in self.pkg.values() for s in ("dependencies", "devDependencies", "optionalDependencies", "peerDependencies") for k in j.get(s) or {}}
                return None if name in deps or name.startswith("node:") else ""
            d, j = self.named[name]
            ex, sub = j.get("exports") or {}, "." + spec[len(name):]
            for k, v in sorted(ex.items(), key=lambda kv: -len(kv[0])) if isinstance(ex, dict) else []:
                v = v if isinstance(v, str) else next((x for x in v.values() if isinstance(x, str)), "")
                a, star, b = k.partition("*")
                if k == sub:
                    p = norm(posixpath.join(d, v)); break
                if star and sub.startswith(a) and sub.endswith(b):
                    p = norm(posixpath.join(d, v.replace("*", sub[len(a):len(sub) - len(b)]))); break
            else:
                p = norm(posixpath.join(d, sub))
        for e in ("", ".ts", ".tsx", ".mjs", ".js", ".d.ts", ".d.mts", ".json", "/index.ts", "/index.tsx"):
            if p + e in self.set:
                return p + e
        return p[:-3] + ".ts" if p.endswith(".js") and p[:-3] + ".ts" in self.set else ""

    def exports(self, f, seen=()):
        "names a JS module exports, or None when they cannot be listed"
        if f in self._ex:
            return self._ex[f]
        if f in seen or not re.search(r"\.[cm]?[jt]sx?$", f):
            return None
        t = code(self.text[f])
        out = set(re.findall(r"^export\s+(?:declare\s+)?(?:default\s+)?(?:abstract\s+)?(?:async\s+)?(?:function\*?|class|const|let|var|type|interface|(?:const\s+)?enum|namespace)\s+([\w$]+)", t, re.M))
        for m in re.finditer(r"^export\s+(?:const|let)\s*\{([^}]*)\}", t, re.M):
            out |= {x.split(":")[-1].split("=")[0].strip() for x in m[1].split(",")}
        for m in re.finditer(r"^export\s+(?:const|let)\s[^;{(]*?,\s*([\w$]+)\s*=", t, re.M):
            out.add(m[1])
        if re.search(r"^export\s+default\b", t, re.M):
            out.add("default")
        for m in re.finditer(r"^export\s+(?:type\s+)?\{([^}]*)\}", t, re.M):
            out |= {re.split(r"\s+as\s+", x.strip())[-1].removeprefix("type ") for x in m[1].split(",") if x.strip()}
        for m in re.finditer(r"""^export\s+\*\s+as\s+(\w+)""", t, re.M):
            out.add(m[1])
        for m in re.finditer(r"""^export\s+\*\s+from\s*["']([^"']+)["']""", t, re.M):
            g = self.module(f, m[1])
            sub = self.exports(g, (*seen, f)) if g else None
            if sub is None:
                return None
            out |= sub
        if not re.search(r"^\s*(?:export|import)\b", t, re.M):
            return None
        self._ex[f] = out
        return out


def parents(f):
    while f := posixpath.dirname(f):
        yield f


def code(t):
    return re.sub(r"^[ \t]*//[^\n]*|^[ \t]*/\*.*?\*/", "", t, flags=re.M | re.S)


def drift(ref):
    plan = json.loads(open(PLAN, encoding="utf-8").read())
    base, rows = plan["base"], {r["path"]: r for r in plan["rows"]}
    git("merge-base", "--is-ancestor", base, ref)
    changed, here, n = set(names(git("diff", "-z", "--no-renames", "--name-only", base, ref))), Tree(ref), 0
    for p, r in rows.items():
        state = "GONE" if p not in here.set else "CHANGED" if p in changed else None
        if state:
            n += 1; print(f"{state:8} {r['action']:6} {p}")
    for f in here.files:
        if f in changed and f not in rows:
            for line, word, text, why in words_in(f, here.text.get(f, "")):
                if not why:
                    n += 1; print(f"NO ROW          {f}{f':{line}' if line else ''}: [{word}] {text}"); break
    head = names(git("diff", "-z", "--name-only", ref))
    if head:
        sys.exit("uncommitted changes: commit first, the patch is tried against the files on disk")
    out, by_hand = [], []
    patched = {x.split("\t")[2] for x in git("-c", "core.quotepath=off", "apply", "--numstat", PATCH).decode("utf-8").splitlines()}
    for r in rows.values():
        to = r.get("to", r["path"])
        if r["action"] != "delete" and to != "bun.lock":
            if to not in patched:
                by_hand.append(f"{r['path']} -> {to}" if to != r["path"] else to); continue
            t = subprocess.run(["git", "apply", "--check", "--index", f"--include={to}", PATCH], capture_output=True)
            if t.returncode:
                out.append(to)
    print("\nby hand, from their rows:", *(out + [f"{x}  (no hunk in the patch)" for x in by_hand] or ["none"]), sep="\n  ")
    print("\ngit apply --index " + "".join(f"--exclude={p} " for p in out) + PATCH)
    return 1 if n or out or by_hand else 0


NAMED = re.compile(r"""^\s*(?:import|export)\s+(?:type\s+)?(?:[\w$]+\s*,\s*)?\{([^}]*)\}\s*from\s*["']([^"']+)["']""", re.M)
AWAIT = re.compile(r"""(?:const|let)\s*\{([^}=]*)\}\s*=\s*await\s+import\(\s*["']([^"']+)["']\s*\)""")
SPEC = re.compile(r"""(?:^\s*(?:import|export)\b[^;"'`]*?from\s*|^\s*import\s*|\bimport\(\s*|\brequire\(\s*|\bnew URL\(\s*(?=["']\.))["']([^"'`$\s]+)["']""", re.M)
SPACE = re.compile(r"""^\s*import\s+(?:type\s+)?(?:[\w$]+\s*,\s*)?\*\s*as\s+([\w$]+)\s+from\s*["']([^"']+)["']|(?:const|let)\s+([\w$]+)\s*=\s*await\s+import\(\s*["']([^"']+)["']\s*\)""", re.M)
HTML = re.compile(r"""<(?:script|link|img|source|video|audio|iframe)\b[^>]*?\s(?:src|href)=["'](?!\w+:|//|#|[^"']*[${}])([^"'?#\s]+)""", re.I)
TOP = r"(?:packages|scripts|templates|skill-data|lessons|docs|sound-kit|\.claude|\.agents)"
PATHS = re.compile(rf"(?<![\w./@-])((?:\.\./)*{TOP}/[\w@.+/-]*\w\.[a-z]\w{{0,5}})\b(?![/*\w])")


def broken(t):
    "(file, what) for every pointer that leads nowhere"
    out = set()
    roots = {k for j in t.pkg.values() for k in j.get("scripts") or {}}
    pys = collections.defaultdict(list)
    for f in t.files:
        if f.endswith(".py"):
            pys[posixpath.basename(f)[:-3]].append(f)
        if f.endswith("/__init__.py"):
            pys[posixpath.basename(posixpath.dirname(f))].append(f)
    blood, uses = collections.defaultdict(set), []
    for f, s in t.text.items():
        if SKIP.search(f):
            continue
        d = posixpath.dirname(f)
        if re.search(r"\.[cm]?[jt]sx?$", f):
            c = code(s)
            for m in SPEC.finditer(c):
                if not m[1].startswith(("http", "data:", "/", "bun", "virtual:", "$")) and t.module(f, m[1]) == "" and not t.has(norm(posixpath.join(d, m[1]))):
                    out.add((f, f"imports {m[1]}"))
            for m in [*NAMED.finditer(c), *AWAIT.finditer(c)]:
                g = t.module(f, m[2])
                have = t.exports(g) if g else None
                for x in m[1].split(",") if have is not None else []:
                    x = re.split(r"\s+as\s+|:", x.strip())[0].removeprefix("type ").strip()
                    if x and not x.startswith(("//", "/*", "...")) and x not in have:
                        out.add((f, f"imports {{{x}}} from {m[2]}"))
            for m in SPACE.finditer(c):
                name = m[1] or m[3]
                g = t.module(f, m[2] or m[4])
                have = t.exports(g) if g else None
                for x in set(re.findall(rf"(?<![\w$.]){re.escape(name)}\??\.([A-Za-z_$][\w$]*)", c)) - (have or set()) if have is not None else []:
                    out.add((f, f"uses {name}.{x}, not in {m[2] or m[4]}"))
        elif f.endswith(".py"):
            for m in re.finditer(r"^\s*from\s+([\w.]+)\s+import\s+(\([^)]*\)|[^\n#]+)|^\s*import\s+([\w., ]+)", s, re.M):
                for mod in [m[1]] if m[1] else [x.split(" as ")[0].strip() for x in m[3].split(",")]:
                    top, last = mod.strip(".").split(".")[0], mod.strip(".").split(".")[-1]
                    if not top or top in sys.stdlib_module_names:
                        continue
                    if last not in pys and top not in pys and not t.has(posixpath.join(d, top)):
                        out.add((f, f"imports {mod}")); continue
                    if m[1] and last in pys and not any(g.endswith("__init__.py") for g in pys[last]):
                        body = "\n".join(t.text[g] for g in pys[last])
                        for x in re.findall(r"[\w*]+(?=\s+as\b|\s*[,)\n]|\s*$)", re.sub(r"\bas\s+\w+", "", m[2])):
                            if x not in ("*", "noqa") and not re.search(rf"^\s*(?:async )?(?:def|class) {x}\b|^\s*{x}\s*(?::[^=\n]+)?=|\b{x}\s*,.*=|,\s*{x}\s*(?:,.*)?=|import\b.*\b{x}\b|(?:with|for)\b.*\b{x}\b", body, re.M):
                                out.add((f, f"imports {x} from {mod}"))
        elif f.endswith(".blood"):
            if posixpath.basename(f) in ("package.blood", "workspace.blood"):
                for p in re.findall(r'path:\s*"([^"]+)"', s) + re.findall(r'"([\w-]+)"', (re.search(r"members:\s*\[(.*?)\]", s, re.S) or ["", ""])[1]):
                    if not t.has(norm(posixpath.join(d, p))):
                        out.add((f, f"package {p}"))
                continue
            ns = re.search(r"^namespace ([\w.]+)", s, re.M)
            if ns:
                blood[ns[1]] |= set(re.findall(r"^\s*(?:pub\s+|priv\s+|extern\s+\"\w+\"\s+)*(?:fn|struct|enum|trait|const|type|let|static)\s+(\w+)", s, re.M))
            uses.append((f, re.sub(r"//.*", "", s)))
        if f.endswith((".html", ".htm")):
            for m in HTML.finditer(s):
                p = m[1].lstrip("/")
                if not any(t.has(norm(posixpath.join(b, x, p))) for b in ([d] if m[1][0] != "/" else [d, *parents(f)]) for x in ("", "public", "assets/public")):
                    out.add((f, f"loads {m[1]}"))
        for m in PATHS.finditer(s):
            p = m[1]
            if not any(t.has(norm(posixpath.join(b, p))) for b in ("", d, *parents(f))) and not t.has(p.lstrip("./")):
                out.add((f, f"path {p}"))
        for m in re.finditer(r"\bbun run ([a-z][\w:.-]*[\w])", s):
            if m[1] not in roots and "." not in m[1]:
                out.add((f, f"bun run {m[1]}"))
        if f.endswith(".md"):
            for m in re.finditer(r"\]\(<?(?!\w+:|#|/)([^)>\s#?]+)", s):
                if not t.has(norm(posixpath.join(d, m[1]))):
                    out.add((f, f"link {m[1]}"))
        if f in t.pkg:
            for k, v in (t.pkg[f].get("scripts") or {}).items():
                for p in re.findall(r"(?<![\w@/.-])((?:\.\.?/)*[\w-]+(?:/[\w.-]+)*\.(?:mjs|ts|tsx|js|py|sh)|\./[\w./-]+)", v):
                    if not t.has(norm(posixpath.join(d, p))):
                        out.add((f, f"script {k}: {p}"))
                for x in re.findall(r"\bbun run ([\w:.-]+)", v):
                    if x not in roots and "." not in x and not x.startswith("-"):
                        out.add((f, f"script {k}: bun run {x}"))
            ex = t.pkg[f].get("exports")
            for k, v in ex.items() if isinstance(ex, dict) else []:
                if isinstance(v, str) and "*" not in v and not t.has(norm(posixpath.join(d, v))):
                    out.add((f, f"export {k}: {v}"))
            for s_ in ("dependencies", "devDependencies"):
                for k, v in (t.pkg[f].get(s_) or {}).items():
                    cat = ((t.pkg.get("package.json") or {}).get("workspaces") or {}).get("catalog") or {}
                    if v.startswith("workspace:") and k not in t.named or v == "catalog:" and k not in cat:
                        out.add((f, f"dependency {k} {v}"))
    for f, s in uses:
        for a, b in re.findall(r"\b([a-z_]+)\.([A-Za-z_]\w*)", s):
            if a in blood and b not in blood[a]:
                out.add((f, f"{a}.{b}"))
    return out


def importers(t):
    "file -> (other files that import it, tests that do)"
    out = collections.defaultdict(lambda: (set(), set()))
    for f, s in t.text.items():
        if re.search(r"\.[cm]?[jt]sx?$", f):
            for m in SPEC.finditer(code(s)):
                g = t.module(f, m[1])
                if g and g != f:
                    out[g][bool(re.search(r"/test/|\.test\.", f))].add(f)
    return out


def exported(t):
    return {x for f in t.text if re.search(r"\.[cm]?[jt]sx?$", f) and "/test/" not in f and ".test." not in f for x in t.exports(f) or ()} | {
        x for f, s in t.text.items() if f.endswith(".py") for x in re.findall(r"^(?:def|class) (\w+)", s, re.M)}


def links(ref, before):
    a, b = Tree(before), Tree(ref)
    new = broken(b) - broken(a)
    base = lambda t: {posixpath.basename(f) for f in t.files}
    lost = {x for x in base(a) - base(b) if "." in x.strip(".")}
    words = collections.defaultdict(set)
    for f, s in b.text.items():
        if SKIP.search(f):
            continue
        for x in set(re.findall(r"[\w.@+-]*\w\.[a-z]\w{0,5}\b", s)) & lost:
            new.add((f, f"names the deleted file {x}"))
        words[f] = set(re.findall(r"(?<![.\w$])[A-Za-z_$][\w$]*", s))
    # a plain English word is no evidence: camelCase, snake_case or CAPS only
    gone = {x for x in exported(a) - exported(b) if re.search(r"[a-z][A-Z]|_|^[A-Z0-9]{4,}$", x)}
    defined = {x for f, s in b.text.items() if re.search(r"\.([cm]?[jt]sx?|py|blood|glsl)$", f) for x in re.findall(r"\b(?:const|let|var|function\*?|class|type|interface|def|fn)\s+([\w$]+)", s)}
    for f, w in words.items():
        for x in w & (gone - defined):
            new.add((f, f"names the removed export {x}"))
    was, now = importers(a), importers(b)
    for f, (users, tests) in was.items():
        if users and f in b.set and not now[f][0]:
            new.add((f, f"nothing imports it any more{' but tests' if now[f][1] else ''}"))
    open_ = []
    for f, w in sorted(new):
        why = next((why for p, x, why in LINKS_OK if p.search(f) and x.search(w)), None)
        print(f"{'ok ' if why else '-> '} {f}: {w}{f'  ({why})' if why else ''}")
        open_ += [] if why else [f]
    print(len(open_), "new since", before, "without a reason")
    return 1 if open_ else 0


CODE = r"(?<![\w-])mc-actor\b|(?<![\w-])mc-assets\b|film-kit-demo|templates/film\b|block-model-renderer|minerender|mcmotion|toon-?[Ff]ace|asset (?:un)?pick\b|(?<!sfx-)picks\.json"
WORDS_RE = re.compile(CODE + r"|(?i:minecraft|mojang|creeper|blockstate|mcprep|mcasset|client_assets|empty-pot|\btoon\b|\bsteve\b|\bmobs?\b|vanilla|redstone|\bvoxels?\b)|\bMC\b|\b(?:un)?pick/(?:un)?pick\b|asset (?:un)?pick|asset preview|[Aa]sset picking|pack picks?\b|\bpick\.py\b|(?i:jar slimming|slim ?jar|resource ?packs?\b)|\brun link\b|\bmc:\w+|--kind[ =](?:face|block|item|mob|particle|biome|recipe)\b|(?<![\w-])--(?:profile|template)\b|\bcatalog:(?:batch|sweep|review|check|tag|sheet)\w*|\bplaced(?:\.json| object|-lane)|[Gg]ame (?:sounds?|music|`?\.ogg)|\bExpressions (?:tab|library|view)|\"mc\"|`mc`|/mc/"
                      + r"|(?<![A-Za-z])[Mm]obs?(?![a-z])|(?<![A-Za-z0-9+/]{30})[a-z]Mobs?(?![a-z])|(?<!Mes)[a-z]Toon(?![a-z])|--no-pick\b|(?i:edition)[\"']?\s*[:=]\s*[\"'](?:vanilla|modded)|\bmodded\b|picked\.zip|client\.jar|(?:[\"'`|,/:]|--source[ =])gohans(?=[\"'`|\\,/:]|\s|$)|pack-slug")

LS = "^packages/live-studio/"
KEPT = "the Minecraft sounds: finding, labelling, playing and building them stays"
# about nothing but these sounds: any word is fine, as long as the file is the same as before the removal
SOUND_ONLY = {"scripts/compute_mc_peaks.py", "scripts/mc-sound-packs.json", "scripts/test/mc-sound-vault.test.mjs", "scripts/test/vram-wave19-scripts.test.ts",
              "scripts/evals/semantic/known-item.json", "scripts/evals/semantic/scenes-pilot.json"}
STEVE = (r"^packages/film-stage/test/camera(?:-rig)?\.test|^scripts/test/(?:cli-voice-lips|find|reference-inspect)\.test|" + LS + r"test/(?:cam|camera-speed|compare-video-model|contract|contract-cam-text|doc-collab-isolation"
         r"|film-engine-(?:lanes-presets|timing-edit)|keys|lessons-view|lips|mouth-map|notes-report|pinfade|pops|r2-(?:curves-camera|markers-project)|render-(?:final-pops|probe-cache)|seen|spatial-audio|state-machines|targets|timeline-client|touch)\.test")
STAY = [(re.compile(p), re.compile(x), why) for p, x, why in [
    # the owner's files: docs/port/agents-md-proposals.md has the new wording
    (r"^AGENTS\.md$", r"không voxel|- Minecraft chỉ còn để bảo trì phim cũ|Skill dựng phim 3js và MC|bảo trì phim Minecraft cũ|Shorts 3D Minecraft theo DNA|packages/mc-(?:actor|assets)\b|Player, feet, mob, carry|templates/film\b|Phim mẫu Minecraft|new-film <tên> --template film|không dùng vault Minecraft|`mc-(?:actor|assets)`", "AGENTS.md: the owner's, wording proposed"),
    (r"^HUMAN\.md$", r"SFX, BGM, MC|vanilla minecraft, minecraft mods|3D Model: Steve", "HUMAN.md: the owner's, wording proposed"),
    # the Minecraft sounds stay (owner, 2026-12-25). SOUND_ONLY has files about nothing else
    (r"^scripts/build_mc_sound_vault\.mjs$", r"""\bvanilla(?:Lang|Sounds|Hash|Size|Cached|Fetched|FetchQueue)\b|/mc/<category>/\*\.ogg from vanilla Minecraft|\b(?:defaultM|m)cAssetsDir\b|"(?:entity|item)", "mob", "ambient"|startsWith\("mob/"\)|return "mobs"|"mc"|"minecraft(?:/sounds(?:/|\.json))?"|"assets/minecraft/lang/en_us\.json"|vaultAssets\.minecraft\.|\.minecraft/assets|Application Support/minecraft/assets|https://(?:resources\.download|www)\.minecraft\.net|jar/client\.jar|`Minecraft \$\{mcVersion\}|mismatch for minecraft/sounds\.json|MC Sound Vault|from \.minecraft,|Minecraft's subtitle texts""", KEPT),
    (r"^\.claude/skills/gohans-3js-videos-skills/references/gohans-3js-videos-minecraft\.md$", r"Âm thanh Minecraft và mod pack|--edition vanilla\|modded|của Mojang: chỉ dùng trong video Minecraft|Minecraft Dungeons/Story Mode|Resource Pack \(\.zip\)|https://modrinth\.com/resourcepack/[\w-]+|quái vật Creeper phục kích nổ tung", KEPT),
    (LS + r"app/sound/[\w-]+\.tsx?$", r'"mc"', KEPT),
    (LS + r"app/sound/(?:SoundKitWorkbench|SoundPanel|SoundSwapPicker)\.tsx$", r"""includeMc && "MC"|Include Minecraft \(\.ogg\)|\{ id: "mc", label: "MC" \}|["`]mc["`]|^\s*MC$|\bminecraft\b""", KEPT),
    (LS + r"app/sound/(?:groups|library-view|sound-kit-view|sound-jev-client|sound)\.ts$|" + LS + r"src/sound[\w-]*\.", r"""["`]mc["`]|"(?:vanilla|modded)"|\b(?:vanilla|modded)(?:Count|\b(?=\.|: "| = new Set))|"minecraft"|minecraft: "Minecraft Vanilla"|mobs: "Mobs & creatures"|"(?:Vanilla(?: 26\.3)?|Minecraft(?: sound)?|Search Minecraft|All Minecraft)\"""", KEPT),
    (r"^scripts/sound-kit\.ts$|" + LS + r"src/(?:asset-recipes|audio-assets)", r"""["`]mc["`]|"minecraft"|\bMinecraft\b""", KEPT),
    (r"^scripts/find\.ts$", r"""["`]mc["`]|mc: "minecraft sound"|"mc/machines": "redstone mechanism"|"mc/mobs"|"?\bminecraft"?(?:: "(?:mc|vanilla)"|:$)|(?:mojang|vanilla): "minecraft"|(?:mojang|base): "vanilla"|(?:mods?|packs?): "modded"|modded: "mod"|vanilla: "Vanilla Minecraft", modded: "Modded packs"|Mojang's own game assets: fine in a Minecraft video under Mojang's usage guidelines|\^Minecraft\\b|"minecraft"|--source minecraft|minecraft`\)|Minecraft\\?'s own music|Mojang clears only its "Minecraft Creator-Safe"|\(minecraft\.net/en-us/article/can-i-use-minecraft-music-\)|courtesy of Mojang Studios|Minecraft-themed music|mc \(Minecraft\) or sound|comes from: minecraft and each mod pack|Minecraft sounds(?:: vanilla \(the game itself\) or modded| also|\))|vanilla or modded \(Minecraft|\(Content ID\), minecraft, mod|local-only Minecraft|"creeper hisses"|Minecraft's own sounds are|fine in a Minecraft video|--edition vanilla|sfx and Minecraft together|may be a Minecraft block sound|Minecraft by mob or block: zombie say|sfx, bgm and Minecraft only|(?<=says)Minecraft""", KEPT),
    (r"^scripts/search/output\.ts$", r"to include Minecraft and other local-only assets", KEPT),
    (LS + r"src/cli-(?:catalog|runner)\.ts$", r"""^\s*"(?:mc|minecraft)",$|"MC [Ee]ditions?"|\["vanilla", "modded"\]|Minecraft sounds: vanilla or modded packs|"claim", "minecraft", "mod"|mc-sound/mc/<category>|from Minecraft & (?:licensed|resource) packs""", KEPT),
    (LS + r"(?:check|help)\.mjs$|^scripts/setup(?:_check|_vault)?\.(?:mjs|ts)$", r"[Tt]he Minecraft sounds?|Minecraft sound(?:s \(vault/mc-sound\)|s included| vault)|assets\??\.minecraft\b|jar/client\.jar|Minecraft \$\{assets\.minecraft\.version", KEPT),
    (r"^scripts/vault-assets\.json$", r'"minecraft": \{|https://piston-(?:meta|data)\.mojang\.com/\S+', "the jar and version setup:vault and setup:mc-sound read"),
    (r"^packages/blood-studio/catalog/", r'"mc"|Minecraft legacy|Minecraft is maintenance only', KEPT),
    (r"^INSTALL\.md$|^docs/adr/0008|^skill-data/core/references/(?:sound|contract|setup)\.md$", r"Sonniss/Mojang|\| Minecraft sounds|from Minecraft \(`%APPDATA%/\.minecraft/assets`|hướng dẫn Mojang, CC0|âm thanh Minecraft được ghép|\| Minecraft `\.ogg`|--source minecraft|<mod-pack-slug>|--edition vanilla\\\|modded` filters Minecraft sounds|OpenFilm, Mojang, Modrinth|[Mm]inecraft sounds included|the Minecraft sounds\)|music and Minecraft sounds|Minecraft music with contentId|vault/mc-sound/mc/<category>", KEPT),
    (r"^\.claude/skills/gohans-3js-videos-skills/SKILL\.md$", r"gohans-3js-videos-minecraft(?:\.md)?|Âm thanh Minecraft và mod pack", KEPT),
    (LS + r"test/(?:sound[\w-]*|audio-search|render-pipeline-wave14)\.test", r"""["']mc["']|"minecraft"|edition: "vanilla"|Minecraft · Vanilla|"vanilla"|"modded"|\bMinecraft\b|"mobs"|vault/mc-sound/mc/|"Vanilla""", KEPT),
    (r"^scripts/test/(?:dual-eval|find-dual|openfilm-search|semantic|find|vram-wave1[129]-scripts)\.test", r"""["']mc["']|"minecraft"|\bMinecraft\b|MC-only|pure MC|"vanilla"|"modded"|vanilla or modded|const (?:vanilla|modded|mojang) = await run|expect\((?:vanilla|modded|mojang)\)|--license minecraft""", KEPT),
    (LS + r"test/cli-runtime\.test", r'\["minecraft", "alexs-caves"', KEPT),
    (r"^scripts/evals/find/(?:cases/|dual\.ts)", r'"mc"|\^mc-\S+|creeper hiss', KEPT),
    (r"^scripts/(?:pack_sound\.mjs|pack_vault\.mjs|sound_zip\.mjs|real-asset\.ts|sound/mix\.py)$|^INSTALL\.md$", r"\bmc-sound\b|the Minecraft sounds|Mojang's sounds are not ours|Mojang assets that cannot be redistributed|`?mcasset\b|`?mcprep\b|jar/client_assets\.zip|packs/motion/mc-sound/jar/mobs|jar/client\.jar", "folders of the owner's vault: backup, mix and credits read them"),
    (r"^sound-kit/", r"mc-mob-[\w-]+|\"kind\": \"mc\"", "the owner's Core Kit data"),
    (r"^packages/blood-studio/catalog/source\.blood$", r'l\.contains\("mojang"\)', "licence reader: refuses it"),
    # checks that the Minecraft part is gone, or that old data still plays
    (r"^scripts/test/(?:cli-mix-reuse|real-asset-cast-fixes|sound-zip)\.test", r"vault/mc-sound/|\"mc-sound(?:/SOURCES\.json)?\"|mc-sound credits|mc-sound-zip-|author: \"MC\"|jar/client\.jar|jar/client_assets\.zip(?:\.br)?", "tests of the mix, credits and backup of those folders"),
    (r"^scripts/test/(?:find|new-film-ratio|fresh-machine-setup)\.test", r'not\.toContain\("steve\.json"\)|"Enemy", "mob"|"bad-tpl", "--template", "film"|\["--profile", "minecraft"\]|gates MC checks by profile', "tests: the old option is refused, the old file is gone"),
    (r"^\.claude/skills/analyze-ref-video/references/eval-baseline\.json$", r"mechanism-redstone", "past prompt tests"),
    # what the port to Blood brought: a program called mc, and the sounds in Blood
    (r"", r"""\bmc\.(?:exe|cmd)\b|"mc"(?=\)?,? ?\[)|bloodProgram\("mc"\)|`mc[ `]|cmd/mc\b|/\bmc\b(?=["'`$])|\bfrom "[./]+/mc(?:\.ts)?\"""", "the Blood program mc"),
    (LS + r"|^scripts/test/|^scripts/asset\.mjs$|^\.claude/hooks/", r"""\bMC(?:_CALL)?\b|\brunner: "mc"|runner === "mc"|\| "mc"|case "mc":""", "the Blood program mc"),
    (r"^blood/|^install-later/|^docs/|^\.claude/|^package\.json$|^INSTALL\.md$", r"""\bmc(?= (?:<command>|[a-z:]+)\b)|\.\\mc\b|\bmc\b(?= \(Blood\))""", "the Blood program mc"),
    (r"^blood/cmd/ledger/", r".+", "the list of the port, it goes with docs/port"),
    (r"^blood/(?:cmd/(?:find|eval_find|assets_semantic|setup)|lib/(?:entries|archives))/(?!presets\.json).*\.blood$|^packages/blood-studio/", r"(?i:minecraft|mojang|\"mc\"|`mc`|vanilla|modded|\bmobs?\b|creeper|redstone|mcasset|mcprep|client\.jar|/mc/)", KEPT),
    (r"^\.claude/skills/analyze-ref-video/blood/", r"(?i:minecraft|voxel|blocky)", "a breakdown that names an engine or style scores lower"),
    (r"^\.claude/skills/rewrite-script/references/lexicon/", r"\bminecraft\b", "a word list"),
    (r"^blood/cmd/reference/", r"<v Steve>|\[Steve\]", "a test's made-up speaker"),
    (r"^blood/cmd/(?:mc|reference)/", r'"mc"', "the Blood program mc"),
    (r"", r"blood/cmd/mc/", "the Blood program mc"),
    (r"^blood/cmd/new_film/|^scripts/test/setup-cli", r"--template|--profile", "tests: the old option is refused"),
    (r"^blood/cmd/real_asset/", r"kit/pack pick one", "a kit of models"),
    # invented names in fixtures
    (STEVE, r"""(?:\b(?i:steve)(?:AfterLift)?\b(?:\\?\.(?:head|Head|hed|json|leftArm|rightArm)\b)?)""", "a test's made-up actor"),
    (LS + "test/", r"src/timeline/placed\.json|descends into placed\.json", "a test's made-up key file"),
    (LS + r"test/film-files\.test", r"\\?/?mc\\?/client_assets\.zip|\"mc\"", "a test's made-up large preload"),
    (r"^packages/film-kit/test/alive\.test", r"\btoon(?= = cartoon|\()", "a variable for film-kit cartoon()"),
    # the camera lab's fly and walk controls copy the game's feel
    (r"^CAPABILITIES\.md$", r"Minecraft-style free-fly|Minecraft Java creative flight from minecraft\.wiki|Minecraft per-tick drag|the Minecraft player on top of it|Minecraft player in Dances|Minecraft's 0\.15 degree", "camera lab controls, named after the game's feel"),
    (r"^packages/camera-lab/|^packages/film-stage/test/(?:creative-|flight)", r"MINECRAFT_LOOK_RAD_PER_PX|Minecraft creative (?:flight|player)|like Minecraft; Q and E", "camera lab controls, named after the game's feel"),
    (r"^packages/film-stage/test/sky\.test", r"six outward faces as Minecraft does", "createCloudLayer stays"),
    # records of past work
    (LS + "perf/", r"before the Minecraft removal used `empty-pot`|on empty-pot,|empty-pot (?:`edit-loop`|did not build|film scene chunk)|\(?`?block-model-renderer`?(?: copied in|\))|`mc-assets/sky`|every Minecraft film's build|/mc/client_assets\.zip|\"fixture\": \"empty-pot\"", "past measurements"),
    (r"^scripts/gaps\.jsonl$", r"which steve\.json/cam\.json|timeline/steve\.json|the placed\.json schema|what: mob:<id> / block:minecraft:<id>|which mobs exist|no mob kind|documents placed\.json|timeline/placed\.json|Steve (?:lip-sync|never)|\"film\":\"empty-pot\"|word-locked Minecraft SFX|useVanillaFog", "log of past requests"),
    (r"^scripts/evals/find/runs/", r"\"mc\"|mc-mob-[\w-]+|\^mc-[^\"]*|blocky Minecraft pixel font|\bmob\b(?=[^\"]*\")|\b[Cc]reeper\b", "recorded search scores"),
    (r"^scripts/evals/", r"blocky Minecraft pixel font", "a search query with no answer"),
    (r"^\.claude/skills/analyze-ref-video/references/prompt-design", r"Sixty Minecraft-friendly Zack D\. Films Shorts", "past prompt tests"),
    (r"^\.claude/skills/compare-video/references/", r"Minecraft/voxel/(?:anime|blocky)|2D, voxel, claymation|claymation, voxel, live-action|intentional Minecraft styling|\(Minecraft cubes|54\.8s Minecraft Remake|Minecraft block-head exemption", "past prompt tests, and the ban on naming a style"),
    (r"^\.claude/skills/analyze-ref-video/scripts/score-breakdown", r"\\bminecraft\\b\|\\bvoxel\\b|Minecraft blocky framing", "a breakdown that names an engine or style scores lower"),
    (r"^\.claude/skills/channel-dna/", r"isolate any engine-specific adapter \(e\.g\., `Minecraft 3D / mc-films`", "example of an adapter to isolate"),
    (r"^docs/research/media-tools\.md$", r"chưa chứng minh nhận Minecraft|OCR trên Minecraft", "past research"),
    (r"^\.claude/skills/zack-d-films/references/corpus/", r"Steve Bartman|minecraftFriendlyFilter|Minecraft-filtered cohort|\b[Cc]reeper\b(?= (?:peeks|connected|as dense|stands|returns)|, returns)|background creeper|fleeing creeper|green-fumed creeper|vanilla ice(?: |-)cream", "facts about the channel's own videos"),
    (r"^\.claude/skills/shader-art-coding/references/sota-", r"minecraft-core-shaders(?:-skill)?|vanilla MC Java|MC ref\b|Minecraft Java (?:Edition )?Iris|\.minecraft/patched_shaders|resource packs|threejs-vanilla|imports on vanilla", "survey of other people's repositories"),
    # same word, other meaning
    (r"", r"(?i:vanilla three\.js)|zustand/vanilla|drei-vanilla", "plain three.js or plain zustand"),
    (r"^\.claude/skills/(?:baku|cinetic|shader-art-coding)/|^CAPABILITIES\.md$|^packages/film-stage/test/gpu/|^packages/live-studio/(?:help|src/cli-catalog)\.|^reference-repos/dimforge|^scripts/(?:test/stream5|tools/bake-trees)", r"\b[Vv]oxels?\b", "volumes: smoke, SDF, ambient occlusion"),
    (r"^lessons/General-rules\.md$|^\.claude/skills/shader-art-coding/multipass/curled-leaf/", r"không voxel|per-texel MC blotchiness", "Monte Carlo; photoreal rule"),
    (r"^\.claude/skills/cinetic/", r"(?:scripts/)?pick\.py\b|\bpicks\.json\b|--profile\b|--template none", "cinetic's own picker, tracker and template option"),
    (r"^third-party/ffmpeg-skill/", r"--template\b", "ffmpeg-skill's own option"),
    (LS + "(?:src/cli-catalog|test/(?:cli-catalog|help)\\.)", r'"--profile"|"catalog:review"', "their own --profile; the mocap tag correction"),
    (r"^packages/blood-studio/perf/bench\.ts$|^scripts/evals/load/run\.ts$", r"--profile\b", "the benchmarks' own --profile"),
    (r"^\.claude/skills/earshot/SKILL\.md$|^scripts/sound-raw\.json$", r"game sounds? ?(?:\(coins|:)|\"for\": \"a game sound: win", "arcade sounds"),
    (r"^scripts/sound-raw\.json$", r"\^TOON\[A-Z\]", "file names of a cartoon sound pack"),
    (r"^reference-repos/maxliebscher", r"vine, creeper", "the plant"),
    (r"^scripts/lint/oxlint-test-guard", r"BlockStatement", "a syntax node"),
    (r"^scripts/real-asset\.ts$", r"kit/pack pick one", "a kit of models"),
    (r"^skill-data/lighting/|^\.claude/skills/rewrite-script/references/lexicon/", r"Steve Yedlin|^steve\b", "a person's name"),
]]
# `leftovers`: the same, over file names
NAMES_OK = [(re.compile(p), re.compile(x), why) for p, x, why in [
    (r"^blood/cmd/mc/", r"/mc/", "the Blood program mc"),
    (r"^\.claude/skills/cinetic/scripts/pick\.py$", r"pick\.py", "cinetic's own picker"),
    (LS + r"test/fixtures/timeline/steve\.json$", r"steve", "a test's made-up actor"),
    (r"^\.claude/skills/gohans-3js-videos-skills/references/", r"gohans-3js-videos-minecraft\.md$", KEPT),
]]
# `links`: the same, over "file: what"
LINKS_OK = [(re.compile(p), re.compile(x), why) for p, x, why in [
    (r"^blood/(?:cmd/clips|lib/mocap)/", r"clips\.ts$", "a film's lab/clips.ts"),
    (r"^\.claude/skills/cinetic/", r"deleted file picks\.json", "cinetic's own file"),
    (LS + "|^scripts/(?:voice/|test/cli-voice-lips)|^blood/(?:cmd/voice|lib/narration)/|field-notes", r"deleted file mouth\.json", "a film's file: mouth cues of a real film"),
    (LS + r"test/|^scripts/gaps\.jsonl$", r"deleted file (?:placed|face)\.json", "a test's made-up key file, or the log of past requests"),
    (LS + r"test/(?:lite-cli|tailscale-route)|^reference-repos/", r"deleted file main\.ts", "another project's or a test's own main.ts"),
    (r"^\.claude/skills/analyze-ref-video/references/prompt-design\.md$", r"player\.ts|templates/film/src/scene\.ts", "what a past prompt test read"),
    (r"^lessons/|^skill-data/core/references/film\.md$", r"demo-meadow\.ogg", "an old bug, told by its file name"),
    (r"^scripts/test/find\.test", r"deleted file clip\.ts", "a test that nothing names it"),
    (r"^scripts/test/film-bootstrap\.test", r"path templates/real-film/(?:CAPABILITIES\.md|node_modules/stale\.txt|renders/old\.jpg|src/__pycache__/nested\.pyc)", "files the test makes itself"),
    (r"^scripts/gaps\.jsonl$", r"useVanillaFog", "log of past requests"),
    (r"^packages/film-kit/src/(?:attention|balance|cartoon|effort|explore|handeye|hesitate|lean|notice|overlap|posture|reach|startle|steady|steer|steps|touch|tremor)\.ts$", r"nothing imports it", "general motion math, the owner's choice in minecraft-removal.md"),
    (r"^packages/live-studio/render\.mjs$", r"nothing imports it", "the render command"),
    (r"/corpus/|^packages/film-worlds/src/grand-buffet/", r"removed export LIFE$", "a word in capitals"),
    (r"^packages/real-actor/src/walk-chains", r"removed export gaitOf$", "its own parameter"),
    (r"", r"removed export (?:setTransform|resetTransform|roundRect)$", "the browser's canvas functions"),
    (r"^packages/blood-studio/viewer/|^packages/film-stage/src/impostor|^packages/camera-lab/src/engine/lighting", r"removed export (?:setVisible|setFade|skyState)$", "a member of its own object"),
    (r"^packages/film-stage/src/decals\.ts$", r"removed export seededRandom$", "from @abeall/fracture"),
    (r"^\.claude/skills/(?:rewrite-script|zack-d-films)/|^scripts/sound-raw\.json$", r"removed export (?:placed_at|SPOT|TOON)$", "a data field or a word in capitals"),
]]


def words_in(f, s, whole=SOUND_ONLY):
    """(line, word, text around it, reason or None) for every Minecraft word in the file's name (line 0) and text; whole: files where any word is fine"""
    if SKIP.search(f):
        return
    for n, line in enumerate([f, *(s.split("\n") if WORDS_RE.search(s) else [])]):
        hits = list(WORDS_RE.finditer(line))
        if hits:
            free = [(m.start(), m.end(), why) for p, phrase, why in (STAY if n else NAMES_OK) if p.search(f) for m in phrase.finditer(line)]
            for h in hits:
                yield n, h[0], line[max(0, h.start() - 70):h.end() + 70].strip(), KEPT if f in whole else next((w for a, b, w in free if a <= h.start() and h.end() <= b), None)


def leftovers(ref, before):
    changed = SOUND_ONLY & set(names(git("diff", "-z", "--no-renames", "--name-only", before, ref)))
    groups, open_, t = collections.Counter(), [f"{f}: not the same as at {before}, read it again" for f in sorted(changed)], Tree(ref)
    for f in t.files:
        for n, word, text, why in words_in(f, t.text.get(f, ""), SOUND_ONLY - changed):
            if why:
                groups[why] += 1
            else:
                open_.append(f"{f}:{n}: [{word}] {text}" if n else f"{f}: [{word}] in its name")
    for why, n in groups.most_common():
        print(f"{n:5}  {why}")
    print(*open_, f"{len(open_)} without a reason", sep="\n")
    return 1 if open_ else 0


def main(a):
    ref = "HEAD"
    if "--tree" in a:
        i = a.index("--tree"); ref = a[i + 1]; del a[i:i + 2]
    if a == ["drift"]:
        return drift(ref)
    if len(a) == 2 and a[0] == "links":
        return links(ref, a[1])
    if len(a) == 2 and a[0] == "leftovers":
        return leftovers(ref, a[1])
    print(__doc__)
    return 2


sys.exit(main(sys.argv[1:]))
