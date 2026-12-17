import { describe, expect, it } from "bun:test";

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
