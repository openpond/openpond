import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useAppToast, useErrorToast } from "../../app/AppToastContext";
import { connectionQueryScope } from "../../lib/query-scope";
import { DropdownSelect } from "../DropdownSelect";
import { ConfirmDialog, useConfirmDialog } from "../common/ConfirmDialog";
import { DetailSection } from "./ScheduledWorkDetailParts";
import { agentRequest, type AgentContext, type WorkAgent } from "./work-agent-directory";

type Audience = {
  shares: { id: string; version: number; targetType: "member" | "team"; targetUserId: string | null }[];
  members: { id: string; name: string | null }[];
  canShare: boolean;
};
export function AgentSharing({ context, agent }: { context: AgentContext; agent: WorkAgent }) {
  const [target, set] = useState("");
  const [busy, saving] = useState(false);
  const toast = useAppToast();
  const { confirmDialog, confirmAction, resolveConfirmDialog } = useConfirmDialog();
  const path = "agents/" + agent.definitionId + "/shares";
  const query = useQuery({
    queryKey: ["agent-grants", connectionQueryScope(context.connection), context.owner, agent.definitionId],
    queryFn: ({ signal }) => agentRequest<Audience>(context, path, undefined, undefined, signal),
    retry: false, gcTime: 0,
  });
  useErrorToast(query.error);
  if (!query.data || query.isError) return null;
  const { shares, members, canShare } = query.data;
  const options = [{ value: "team", label: "Entire team" }, ...members.map(member => ({
    value: member.id, label: member.name || "Teammate",
  }))];
  const name = (id: string) => options.find(o => o.value === id)?.label ?? "Former member";
  async function change(recipient: string, version: number, grant?: string) {
    if (busy || !recipient || !await confirmAction({
      title: grant ? "Revoke access for " + name(recipient) + "?" : "Let " + name(recipient) + " use " + agent.name + "?",
      body: grant ? "Remove this grant for v" + version + ". Other grants and independently shared results stay available."
        : "v" + version + " uses each teammate’s own files and accounts. Review the instructions for private details. Your history and schedules stay private.",
      confirmLabel: grant ? "Revoke" : "Share agent", tone: grant ? "danger" : undefined,
    })) return;
    saving(true);
    try {
      await agentRequest(context, path, grant ? { action: "revoke", shareId: grant } :
        { action: "share", memberId: recipient === "team" ? undefined : recipient, version: String(version) });
      set("");
      await query.refetch();
    } catch (error) { toast?.(error instanceof Error ? error.message : "Unable to update access.", "error"); }
    finally { saving(false); }
  }
  return <DetailSection title="Share agent">
    <ConfirmDialog state={confirmDialog} onResolve={resolveConfirmDialog} />
    {!shares.length && <p>Only you</p>}
    {shares.map(grant => <div className="scheduled-detail-actions" key={grant.id}>
      {name(grant.targetUserId ?? "team")} can use v{grant.version}
      <button type="button" disabled={busy} onClick={() => void change(grant.targetUserId ?? "team", grant.version, grant.id)}>Revoke</button>
    </div>)}
    {canShare ? <>
      <DropdownSelect label="Share with" floating topLayer searchable value={target}
        options={[{ value: "", label: "Choose teammates" }, ...options.filter(option =>
          !shares.some(grant => grant.version === agent.version && (grant.targetUserId ?? "team") === option.value))]} onChange={set} />
      <button type="button" className="training-button secondary" disabled={!target || busy}
        onClick={() => void change(target, agent.version)}>Share version {agent.version}</button>
    </> : <p>Remove private sources and account bindings to share this version.</p>}
  </DetailSection>;
}
