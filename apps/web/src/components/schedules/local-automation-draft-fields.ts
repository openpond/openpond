import { AutomationExecutionPlanSchema, type AutomationExecutionPlan, type ChatWorkflow, type LocalAutomationProposal } from "@openpond/contracts";

export const checkOptions = [
  { value: "none", label: "Start Work on every run" }, { value: "file", label: "Read a local file" }, { value: "mcp", label: "Read with MCP" },
];

export const deliveryOptions = [
  { value: "report-file", label: "Save a local report" }, { value: "email", label: "Email a recipient" },
  { value: "slack", label: "Post to a Slack channel" }, { value: "none", label: "Keep the result in Work" },
];

export type DraftSteps = {
  check: LocalAutomationProposal["check"];
  file: string;
  lines: number;
  checkConnection: string;
  checkOperation: string;
  checkArguments: string;
  conditionPath: string;
  conditionValue: string;
  delivery: LocalAutomationProposal["delivery"];
  deliveryConnection: string;
  deliveryOperation: string;
  destination: string;
  subject: string;
};

export function initialSteps(workflow?: ChatWorkflow): DraftSteps {
  const plan = workflow?.executionPlan;
  const check = plan?.check;
  const delivery = plan?.delivery;
  const message = delivery?.kind === "message" ? delivery : undefined;
  return {
    check: check?.kind === "mcp" ? "mcp" : check?.kind === "file" ? "file" : "none",
    file: check?.kind === "file" ? check.path : "",
    lines: check?.kind === "file" ? check.lines : 10,
    checkConnection: check?.kind === "mcp" ? check.connection : "",
    checkOperation: check?.kind === "mcp" ? check.operation : "",
    checkArguments: check?.kind === "mcp" ? JSON.stringify(check.args, null, 2) : "{}",
    conditionPath: plan?.condition?.path.join(".") ?? "",
    conditionValue: plan?.condition ? JSON.stringify(plan.condition.equals) : "",
    delivery: message?.via ?? (delivery?.kind === "report-file" || !workflow ? "report-file" : "none"),
    deliveryConnection: message?.connection ?? "",
    deliveryOperation: message?.operation ?? "",
    destination: message?.destination ?? "",
    subject: message?.subject ?? "",
  };
}

export function proposalSteps(proposal: LocalAutomationProposal): DraftSteps {
  return {
    ...initialSteps(), check: proposal.check, file: proposal.file ?? "", delivery: proposal.delivery,
    conditionPath: proposal.condition?.path.join(".") ?? "", conditionValue: proposal.condition ? JSON.stringify(proposal.condition.equals) : "",
  };
}

function conditionValue(text: string) {
  try { return JSON.parse(text); } catch { return text; }
}

export function checkPlan(steps: DraftSteps, sample = false) {
  const check = sample ? undefined : steps.check === "file"
    ? { kind: "file" as const, path: steps.file.trim(), lines: steps.lines }
    : steps.check === "mcp"
      ? { kind: "mcp" as const, connection: steps.checkConnection, operation: steps.checkOperation, args: JSON.parse(steps.checkArguments || "{}") }
      : undefined;
  const condition = (check || sample) && steps.conditionPath.trim()
    ? { path: steps.conditionPath.split(".").map((part) => part.trim()), equals: conditionValue(steps.conditionValue) }
    : undefined;
  return { check, condition };
}

export function publishedPlan(steps: DraftSteps): AutomationExecutionPlan {
  const delivery = steps.delivery === "report-file" ? { kind: "report-file" } : steps.delivery === "none" ? undefined : {
    kind: "message", via: steps.delivery, connection: steps.deliveryConnection, operation: steps.deliveryOperation,
    destination: steps.destination, subject: steps.delivery === "email" ? steps.subject : undefined,
  };
  return AutomationExecutionPlanSchema.parse({ version: 1, workMode: "compose", ...checkPlan(steps), delivery });
}

export function inspectMissing(steps: DraftSteps, checkReady: boolean, deliveryReady: boolean) {
  const missing = [];
  if (steps.check === "file" && !steps.file.trim()) missing.push("Choose the local file to read");
  if (steps.check === "mcp") {
    if (!steps.checkConnection) missing.push("Choose an MCP connection for the check");
    else if (!checkReady) missing.push("Choose a read-only MCP tool for the check");
  }
  if (steps.delivery === "email" || steps.delivery === "slack") {
    if (!steps.deliveryConnection) missing.push(`Choose an MCP connection for ${steps.delivery === "email" ? "email" : "Slack"} delivery`);
    else if (!deliveryReady) missing.push("Choose a compatible delivery tool");
    if (!steps.destination.trim()) missing.push(steps.delivery === "email" ? "Enter the recipient’s email address" : "Enter the exact Slack channel ID");
  }
  return missing;
}
