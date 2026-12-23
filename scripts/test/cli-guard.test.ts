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

  it("does not block new-film commands", () => {
    expect(verdict("bun run new-film my-short | tee setup.log")).toBeUndefined();
    expect(verdict("bun run new-film my-short > scaffold.log")).toBeUndefined();
    expect(verdict("bun scripts/new_film.ts my-short | head")).toBeUndefined();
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
