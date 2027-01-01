import { loadAgentProject } from "../core/load-project";
import {
  assertArtifactSchemaCompatibility,
  traceEntry,
  writeArtifactIndex,
} from "../core/artifacts";
import { actionId } from "../core/schema";
import { createRunState, executeAction, runChatAction, writeTrace } from "../core/runner";
import type { CliOptions } from "../core/types";

export async function runCommand(options: CliOptions) {
  if (!options.actionName) throw new Error("Usage: openpond-agent run <action>");
  const project = await loadAgentProject(options.cwd);
  let state = createRunState();
  let result;
  if (options.chatChannel) {
    // Recheck the loaded source in the child process. A catalog can predate
    // a channel edit, and the local CLI has no managed model binding.
    const channel = project.channels?.find(item => item.id === "openpond_chat");
    const action = project.actions.find(item => actionId(item) === options.actionName);
    if (channel?.target.action !== options.actionName || action?.target.kind !== "chat" ||
        typeof action.target.run !== "function") {
      throw new Error("This action is unavailable for local chat. Refresh the Profile.");
    }
    ({ state, result } = await runChatAction(project, { ...options.input, channel: "openpond_chat" }));
  } else {
    result = await executeAction(project, options.actionName, options.input ?? {}, state);
  }
  const traceArtifactRef = await writeTrace(options.cwd, `run-${options.actionName}`, state, options.outDir);
  const artifactIndex = await writeArtifactIndex(options.cwd, project, options.outDir, {
    includeStandard: false,
    extraEntries: [traceEntry(traceArtifactRef)],
  });
  await assertArtifactSchemaCompatibility(options.cwd, {
    ...artifactIndex,
    entries: artifactIndex.entries.filter((entry) => entry.kind === "trace-jsonl"),
  });
  console.log(JSON.stringify({ result, traceArtifactRef }, null, 2));
}
