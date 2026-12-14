# Action and Chat Design

Actions are the public runtime surface.

## Direct action recipe for a script-based automation

1. Check the selected Profile catalog for an existing action. Reuse its Agent when appropriate. For a new Agent, use `agents/<agent-id>/package.json` and `agent/agent.ts` under the selected Profile. Pin the SDK and runtime dependencies. Package the script and its dependencies inside the Agent so a clean runtime can run it without the author's checkout.
2. Give the operation a stable ID independent of its schedule. With `openpond-agent-sdk` 0.1.4, use the following pattern inside `defineAgentProject`. Define `buildReport` with `defineWorkflow` and supply a JSON Schema for `reportSchema`.

```ts
defaultAction: "build-report",
inputSchema: reportSchema,
inputSchemas: { ReportInput: reportSchema },
workflows: [buildReport],
actions: [action("build-report", {
  label: "Build report",
  inputSchema: "ReportInput",
  target: { kind: "workflow", workflow: buildReport },
  visibility: "end_user",
  outputArtifacts: ["artifacts/report.xlsx"],
  mcp: { enabled: false },
})],
```

3. Parse the input inside the workflow. The schema name alone does not enforce validation. Use a fixed executable and argument list, isolate files by run, and clean up temporary inputs. Trace the actual output with `ctx.trace.artifact(ref)` and return `{ text, artifactRefs: [ref] }`. For deterministic work omit model configuration. Keep extraction, delivery and approvals explicit.
4. Run the SDK checks with a local fixture that exercises the real script. For an authorized local run use `agent_run` or `openpond agent run build-report --cwd <agent-package> --input-file <absolute-json-path> --json`. Open the returned artifact, verify its contents, and exercise invalid input. Report any untested providers or side effects.
5. Register the Agent ID in the selected Profile's `enabledAgents` and its display name in `agentNames` in `openpond-profile.json`. Preserve existing registrations and defaults. Refresh the Profile catalog and check the Agent ID, action ID, input schema, model usage and MCP status. An SDK trace proves local execution. Check Desktop history and any requested hosted access independently.

## Conversational agents

- Provide a `chat` action for natural-language ingress unless the product is deliberately direct-action-only.
- Give actions stable, descriptive IDs and typed input/output schemas.
- Keep orchestration, tools, workflows, and subordinate agents behind actions.
- Use a deterministic intent router when multiple conversational behaviors exist.
- Put durable behavioral guidance in source-controlled instructions rather than runtime-only prompt strings.
- Make failure states explicit and user-facing.
- Add evals for the most important action contracts, ambiguous routing, unsafe input, and regressions introduced by the requested change.

Design the full experience: setup, action labels, schemas, response shape, artifacts, traces, and documentation should agree. A large prompt in `agent/agent.ts` without actions, checks, or evals is not a complete Agent.
