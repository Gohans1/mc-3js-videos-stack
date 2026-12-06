import { createAgent, registerTools } from "@ui-sdk/react/agent";

import type { Script } from "../model";
import type { DeskChange } from "../validation";
import { desk } from "./api";

type ProposalInput = Omit<Extract<DeskChange, { type: "propose" }>, "type">;

interface ModelContext {
  registerTool<T>(
    tool: {
      name: string;
      description: string;
      inputSchema: object;
      annotations: { readOnlyHint: boolean; untrustedContentHint: boolean };
      execute: (input: T) => Promise<unknown>;
    },
    options: { signal: AbortSignal },
  ): void | Promise<void>;
}

export function connectAgent(
  activeScript: () => string | undefined,
  onProposal: (script: Script) => void,
) {
  const agent = createAgent();
  const unregister = registerTools(agent, { allow: (step) => !step.confirm });
  const context = (document as Document & { modelContext?: ModelContext }).modelContext;
  const controller = new AbortController();
  if (context?.registerTool) {
    const getActiveScript = () => {
      const id = activeScript();
      if (!id) throw new Error("Open a script first.");
      return desk.read(id);
    };
    const options = { signal: controller.signal };
    const register = async () => {
      await context.registerTool(
        {
          name: "read_active_script",
          description:
            "Read the open script, including stable beat IDs, draft sources, notes and saved versions.",
          inputSchema: { type: "object", properties: {} },
          annotations: { readOnlyHint: true, untrustedContentHint: true },
          execute: getActiveScript,
        },
        options,
      );
      await context.registerTool<ProposalInput>(
        {
          name: "propose_script_edit",
          description:
            "Queue wording for human review in the active script. It does not replace the current text.",
          inputSchema: {
            type: "object",
            properties: {
              beatId: { type: "string" },
              baseText: { type: "string" },
              text: { type: "string" },
              reason: { type: "string" },
            },
            required: ["beatId", "baseText", "text"],
            additionalProperties: false,
          },
          annotations: { readOnlyHint: false, untrustedContentHint: true },
          execute: async (input) => {
            const script = await getActiveScript();
            const updated = await desk.change(script, { ...input, type: "propose" });
            onProposal(updated);
            return updated.proposals.at(-1);
          },
        },
        options,
      );
    };
    register().catch((error: unknown) => {
      if (!controller.signal.aborted)
        console.warn("Script Desk could not register WebMCP tools.", error);
    });
  }
  return () => {
    controller.abort();
    unregister();
  };
}
