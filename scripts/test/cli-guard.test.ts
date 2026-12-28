import { afterAll, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { verdict } from "../../.claude/hooks/cli-guard.ts";

describe("cli-guard hook", () => {
  it("allows unpiped film commands and single tee stage", () => {
    expect(verdict("bun run check")).toBeUndefined();
    expect(verdict("bun run render | tee render.log")).toBeUndefined();
    expect(verdict("bun run check | Tee-Object check.log", "PowerShell")).toBeUndefined();
  });

  it("blocks pipes, redirects, and variable capture on guided commands", () => {
    expect(verdict("bun run check | head -n 20")).toContain("Nothing in this command ran");
    expect(verdict("bun run render > out.log")).toContain("Nothing in this command ran");
    expect(verdict("bun run render 2> err.log")).toContain("Nothing in this command ran");
    expect(verdict("OUT=$(bun run at 1.5)")).toContain("Nothing in this command ran");
    expect(verdict("bun run find tree | Select-Object -First 5", "PowerShell")).toContain(
      "Nothing in this command ran",
    );
    expect(verdict("`bun run check`", "Bash")).toContain("Nothing in this command ran");
  });

  it("handles --json lookahead at end, whitespace, closing paren, or redirect", () => {
    expect(verdict("bun run check --json")).toBeUndefined();
    expect(verdict("(bun run check --json)")).toBeUndefined();
    expect(verdict("bun run find oak --json>out.json")).toBeUndefined();
    expect(verdict("bun run check --json | head -n 5")).toBeUndefined();
  });

  it("exempts --help, -h, and help subcommand", () => {
    expect(verdict("bun run find --help | head -n 10")).toBeUndefined();
    expect(verdict("bun run check -h | tail -n 5")).toBeUndefined();
    expect(verdict("bun run render help | head -n 10")).toBeUndefined();
  });

  it("masks Bash parameter expansions containing pipes before splitting stages", () => {
    expect(verdict('F="${q#*|}"; bun run check', "Bash")).toBeUndefined();
    expect(verdict('F="${q%|*}" && bun run find rock', "Bash")).toBeUndefined();
    expect(verdict('F="${q#*|}"; bun run check | head', "Bash")).toContain(
      "Nothing in this command ran",
    );
  });

  it("handles PowerShell quotes with trailing backslashes and PowerShell backticks", () => {
    expect(verdict('bun run check --film "C:\\films\\demo\\" | head', "PowerShell")).toContain(
      "Nothing in this command ran",
    );
    expect(verdict('Write-Host "C:\\dir\\"; bun run check', "PowerShell")).toBeUndefined();
    expect(verdict("bun run check --notes `n", "PowerShell")).toBeUndefined();
  });

  it("matches bun.exe and bun value-taking flags before run", () => {
    expect(verdict("bun.exe --cwd films/demo run check | head")).toContain(
      "Nothing in this command ran",
    );
    expect(verdict("bun --filter my-film run render > log.txt")).toContain(
      "Nothing in this command ran",
    );
    expect(verdict("bun.exe --cwd films/demo run check")).toBeUndefined();
  });

  it("guards the same commands when mc starts them", () => {
    for (const cmd of [
      "mc check | head",
      "mc.exe find rock > found.txt",
      "./mc.cmd sfx:get find rain | grep wind",
      "OUT=$(dist/bin/mc.exe at 1.5)",
      "cd films/a && timeout 60 ../../dist/bin/mc render stills 2> err.log",
      "for s in 1 2; do mc at $s; done | tail -3",
    ])
      expect(verdict(cmd, "Bash"), cmd).toContain("Nothing in this command ran");
    for (const cmd of [".\\mc.cmd check | Select-Object -First 5", "& .\\dist\\bin\\mc.exe check | Select-Object -First 5", "$x = mc find oak"])
      expect(verdict(cmd, "PowerShell"), cmd).toContain("Nothing in this command ran");
    for (const cmd of [
      "mc check",
      "mc check --json | head",
      "mc render --help | head",
      "mc skills list | head",
      "mc blood check | tail -5",
      "mc parity check --at 3 | head",
      "mc ledger list | grep check",
      "xmc check | head",
      "echo mc check | head",
    ])
      expect(verdict(cmd, "Bash"), cmd).toBeUndefined();
  });

  it("does not block new-film commands", () => {
    expect(verdict("bun run new-film my-short | tee setup.log")).toBeUndefined();
    expect(verdict("bun run new-film my-short > scaffold.log")).toBeUndefined();
    expect(verdict("dist/bin/mc.exe new-film my-short | head")).toBeUndefined();
  });

  it("blocks a loop, block or subshell whose output is piped or redirected", () => {
    const cut = [
      'for n in 195 196; do bun run note claim $n; done 2>&1 | grep -v "^$" | head -30',
      "for s in 1 10; do bun run at $s 2>&1 | grep -m1 heard; done",
      "while read n; do bun run notes $n; done < ids.txt > all.txt",
      "{ bun run check; echo; } | tail -3",
      "(bun run check; echo) | tail -3",
      "if true; then bun run check; fi | tail -3",
      "case $m in a) bun run check ;; esac | head",
    ];
    for (const cmd of cut) expect(verdict(cmd, "Bash")).toContain("Nothing in this command ran");
    expect(verdict("x=$(for n in 1; do bun run at $n; done)", "Bash")).toContain(
      "Nothing in this command ran",
    );
    expect(verdict("& { bun run check; 'done' } | Select-Object -Last 3", "PowerShell")).toContain(
      "Refused stage: `bun run check`",
    );
    expect(
      verdict("ForEach-Object -Process { bun run check } -End { ls } | Select-Object -Last 3", "PowerShell"),
    ).toContain("Nothing in this command ran");
  });

  it("allows groups that keep the output whole, and group words that are only text", () => {
    const whole = [
      "for n in 195 196; do bun run note claim $n; done",
      "for n in 195 196; do bun run note claim $n; done 2>&1 | tee claims.log",
      "for f in *.ts; do wc -l $f; done | sort; bun run check",
      "{ bun run check --json; } | head -5",
      "bun run check; { ls; echo; } | tail -3",
      "bun run check # then (see notes) | head",
      "echo done | cat; bun run check",
      "case $m in a) bun run check ;; esac",
    ];
    for (const cmd of whole) expect(verdict(cmd, "Bash")).toBeUndefined();
    const branches = [
      "if ($x) { bun run check } else { git log | Select-Object -First 3 }",
      "try { bun run check } catch { git log | Select-Object -First 3 }",
      "try { bun run check } finally { ls > seen.txt }",
      "switch ($x) { 1 { bun run check } 2 { ls | sort } }",
      "switch ($x) { 1 { bun run check }\n  2 { git log; ls | sort }\n}",
    ];
    for (const cmd of branches) expect(verdict(cmd, "PowerShell")).toBeUndefined();
  });

  it("names the refused stage as it was typed", () => {
    expect(verdict("cd films/a && bun run find 'snow steps' -n 5 | head -3; ls")).toContain(
      "Refused stage: `bun run find 'snow steps' -n 5 | head -3`.",
    );
    expect(verdict("bun run find $'snow' | head")).toContain(
      "Refused stage: `bun run find $'snow' | head`.",
    );
    expect(verdict("python - <<'PY'\nprint(1)\nPY\nbun run check 2>/dev/null")).toContain(
      "Refused stage: `bun run check 2>/dev/null`.",
    );
    expect(verdict('for q in a b; do bun run find "$q"; done | head')).toContain(
      'Refused stage: `do bun run find "$q"`, whose output goes through `done | head`.',
    );
  });
});

describe("cli-guard refuses git stash in the shared checkout", () => {
  const root = mkdtempSync(join(tmpdir(), "guard-stash-"));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  const main = join(root, "main checkout").replaceAll("\\", "/");
  const tree = join(root, "tree").replaceAll("\\", "/");
  const scratch = join(root, "scratch").replaceAll("\\", "/");
  for (const repo of [main, scratch, `${main}/vault/glsl-studies`]) mkdirSync(join(repo, ".git"), { recursive: true });
  mkdirSync(join(main, "films"), { recursive: true });
  mkdirSync(tree, { recursive: true });
  writeFileSync(join(tree, ".git"), "gitdir: elsewhere\n");
  const bash = (cmd: string, cwd: string) => verdict(cmd, "Bash", cwd, main);

  it("refuses the forms that hide work, and says what to do instead", () => {
    for (const cmd of [
      "git stash",
      "git stash push scripts/a.ts && bun test x; git stash pop",
      "git --no-pager stash apply",
      "git -c core.autocrlf=false stash -u",
    ])
      expect(bash(cmd, `${main}/films`), cmd).toContain("git show HEAD:<file>");
    expect(verdict("git stash; bun run check", "PowerShell", main, main)).toContain("worktree");
  });

  it("follows cd and -C to the checkout the stash would touch", () => {
    expect(bash(`cd "${main}" && git stash`, tree)).toContain("shared checkout");
    expect(bash(`git -C "${main}/films" stash`, tree)).toContain("shared checkout");
    expect(bash(`cd "$X" && cd "${main}" && git stash`, tree)).toContain("shared checkout");
    expect(bash(`cd "${tree}" && git stash`, main)).toBeUndefined();
    expect(bash(`git -C "${tree}" stash pop`, main)).toBeUndefined();
  });

  it("lets a path it cannot read through, and every repository that is not the shared one", () => {
    expect(bash('git -C "$W" stash', main)).toBeUndefined();
    expect(bash("cd ${WT} && git stash", main)).toBeUndefined();
    expect(bash("git stash", scratch)).toBeUndefined();
    expect(bash("git stash", `${main}/vault/glsl-studies`)).toBeUndefined();
    expect(bash("git stash", tree)).toBeUndefined();
  });

  it("allows list, show and mere mentions of the words", () => {
    expect(bash("git stash list", main)).toBeUndefined();
    expect(bash("git stash show -p stash@{0}", main)).toBeUndefined();
    expect(bash('git commit -m "never git stash here"', main)).toBeUndefined();
    expect(bash("git commit -F - <<'EOF'\ngit stash is refused\nEOF", main)).toBeUndefined();
    expect(verdict("git commit -m @'\ndon't run\ngit stash here\n'@", "PowerShell", main, main)).toBeUndefined();
    expect(bash("echo git stash", main)).toBeUndefined();
    expect(bash("git log --grep=stash", main)).toBeUndefined();
  });

  it("finds this repository's shared checkout by itself, also from a linked worktree", () => {
    const git = Bun.spawnSync(["git", "rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: import.meta.dir });
    expect(verdict("git stash", "Bash", dirname(git.stdout.toString().trim()))).toContain("shared checkout");
  });
});
