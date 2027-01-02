import type { CodexDynamicToolSpec } from "@openpond/codex-provider";
import { z } from "zod";

export const clarificationTool = {
  type: "function",
  name: "openpond_ask_user",
  description:
    "Wait for the user's choice when a decision is needed to continue. Ask one short clarification with distinct choices. Never request secrets, permission, tool approval or execution. A choice is information only.",
  inputSchema: {
    type: "object",
    additionalProperties: false,
    properties: {
      question: { type: "string", description: "A single, self-contained question for the user." },
      choices: { type: "array", items: { type: "string" }, minItems: 2, maxItems: 12 },
    },
    required: ["question", "choices"],
  },
  deferLoading: false,
} satisfies CodexDynamicToolSpec;

const line = z.string().trim().min(1).regex(/^[^\p{Cc}\u2028\u2029\u202A-\u202E\u2066-\u2069]+$/u);
export const clarificationCall = z.object({
  threadId: z.string().min(1),
  turnId: z.string().min(1),
  callId: z.string().min(1),
  namespace: z.null().optional(),
  tool: z.literal(clarificationTool.name),
  arguments: z.strictObject({
    question: line.max(1000),
    choices: z.array(line.max(200)).min(2).max(12).refine(items => new Set(items).size === items.length),
  }),
});

export function clarificationResult(choice?: string) {
  return {
    result: {
      success: choice !== undefined,
      contentItems: [{ type: "inputText", text: choice === undefined
        ? "No choice was received. Do not assume a decision."
        : JSON.stringify({ choice }) }],
    },
  };
}
