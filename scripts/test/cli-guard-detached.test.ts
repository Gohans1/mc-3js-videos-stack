import { describe, expect, it } from "bun:test";
import { resolve } from "node:path";

import { detachedRender } from "../../.claude/hooks/detached-render.ts";

const refused = (command: string) =>
  expect(detachedRender(command, "Bash"), command).toContain("run_in_background");
const allowed = (command: string, toolName = "Bash") =>
  expect(detachedRender(command, toolName), command).toBeUndefined();

describe("a render the shell would walk away from", () => {
  it("is refused with & or nohup", () => {
    refused("bun run render &");
    refused("bun run render stills --at 1 > out.log 2>&1 & echo started");
    refused("nohup bun run render");
    refused("bun render stills &");
    refused("cd films/demo && bun --cwd . run render --final &");
    refused("(bun run render) &");
    refused("mc render stills --at 1 &");
    refused("nohup ../../dist/bin/mc.exe render");
    allowed("mc render status &");
    allowed("xmc render &");
    refused("for s in 1 2; do bun run render stills --at $s; done &");
    refused("timeout 600 bun ../../packages/live-studio/render.mjs clip &\nsleep 1");
  });

  it("leaves a command whose shell waits for the render", () => {
    allowed("bun run render && echo ok");
    allowed("bun run render stills --at 1 2>&1");
    allowed("sleep 5 & bun run render");
    allowed("bun run render & echo started; wait");
  });

  it("leaves & in quoted text, comments, heredocs and other commands", () => {
    allowed('git commit -m "bun run render &"');
    allowed("bun run studio:lite & # then: bun run render &");
    allowed("cat <<'EOF'\nnohup bun run render &\nEOF");
    allowed("bun run render status & bun run render --help & bun render status &");
  });

  it("leaves a render meant to outlive its shell, and PowerShell", () => {
    allowed("LIVE_RENDER_OUTLIVE=1 nohup bun run render &");
    allowed("bun run render &", "PowerShell");
  });

  it("reaches the hook the harness runs", () => {
    const hook = resolve(import.meta.dir, "../../.claude/hooks/cli-guard.ts");
    const run = Bun.spawnSync([process.execPath, hook], {
      stdin: Buffer.from(
        JSON.stringify({ tool_name: "Bash", tool_input: { command: "bun run render &" } }),
      ),
    });
    expect(run.stdout.toString()).toContain('"permissionDecision":"deny"');
  });
});
