import { useQuery } from "@tanstack/react-query";
import type { Approval } from "@openpond/contracts";
import { apiFetch, type ClientConnection } from "../../api/api-client";
import { useAppToast, useErrorToast } from "../../app/AppToastContext";
import { ApprovalRequestCard } from "../chat/ApprovalRequestCard";
import { PonderSetupDialog } from "./PonderSetupDialog";
import { projectAgentPath } from "./project-agents";
import { connectionQueryScope } from "../../lib/query-scope";

export function ProjectAgentApproval({ connection, projectKey, agentId, close }: {
  connection: ClientConnection; projectKey: string; agentId: string; close(): void;
}) {
  const path = projectAgentPath(projectKey, agentId, "approval");
  const approval = useQuery({
    queryKey: ["workspace-log", connectionQueryScope(connection), "project-agent-approval", projectKey, agentId],
    queryFn: ({ signal }) => apiFetch<{ approval: Approval | null }>(connection, path, { signal }),
    retry: false,
    refetchOnMount: "always",
    gcTime: 0,
    refetchInterval: 5000,
  });
  const showToast = useAppToast() ?? (() => {});
  useErrorToast(approval.error);
  return <PonderSetupDialog onClose={close}>
    <h2 id="ponder-setup-title">Project agent approval</h2>
    <ApprovalRequestCard approval={approval.error || !approval.isFetchedAfterMount ? null : approval.data?.approval ?? null}
      connection={connection} showToast={showToast}
      onResolve={async (approvalId, decision, answers) => {
        try {
          await apiFetch(connection, path, { method: "POST", body: JSON.stringify({ approvalId, decision, answers }) });
          close();
        } catch (cause) {
          showToast(cause instanceof Error ? cause.message : "Could not resolve the Project agent approval.", "error");
          throw cause;
        }
      }} />
    {!approval.isFetching && !approval.error && !approval.data?.approval && <p>No approval is pending.</p>}
    <button type="button" onClick={close}>Close</button>
  </PonderSetupDialog>;
}
