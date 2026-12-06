import { defineAutomation } from "openpond-agent-sdk";

export const buildFailureReport = defineAutomation({
  name: "Build failure report",
  prompt: "Summarize the failed jobs in the build status. Identify the first confirmed failure and a next step.",
  executionPlan: {
    version: 1,
    check: { kind: "file", path: "reports/build-status.jsonl", lines: 10 },
    condition: { path: ["latest", "status"], equals: "failure" },
    delivery: { kind: "report-file" },
  },
});

export const localServiceDigest = defineAutomation({
  name: "Local service digest",
  prompt: "Summarize the recent service status entries, grouping repeated issues and naming the next checks.",
  executionPlan: {
    version: 1,
    check: { kind: "file", path: "reports/service-status.jsonl", lines: 10 },
    delivery: { kind: "report-file" },
  },
});

export function githubReviewDigest(connection: string, repository: string) {
  return defineAutomation({
    name: "GitHub review digest",
    prompt: "Summarize open pull requests that need a review, with links and reasons to prioritize them.",
    executionPlan: {
      version: 1,
      check: { kind: "connected-app", connection, provider: "github", operation: "github.pull_request.search",
        args: { query: `repo:${repository} is:pr is:open review:required` } },
      delivery: { kind: "report-file" },
    },
  });
}

export function xMentionDigest(connection: string, maximumResults = 10) {
  return defineAutomation({
    name: "Mention digest",
    prompt: "Summarize recent X mentions, flag questions worth a response, and include source links.",
    executionPlan: {
      version: 1,
      check: { kind: "connected-app", connection, provider: "x", operation: "x.mentions.search", args: { limit: maximumResults } },
      delivery: { kind: "report-file" },
    },
  });
}

export function mcpAccountDigest(connection: string, readTool: string, args: Record<string, string | number | boolean>) {
  return defineAutomation({
    name: "Account activity digest",
    prompt: "Summarize the recent account activity and include the source record links when present.",
    executionPlan: {
      version: 1,
      check: { kind: "mcp", connection, operation: readTool, args },
      delivery: { kind: "report-file" },
    },
  });
}
