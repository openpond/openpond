import { useState } from "react";
import { api, type ClientConnection } from "../../api";
import { apiFetch } from "../../api/api-client";
import { CloudUpload, LoaderCircle, Trash2 } from "../icons";
import { useActivity } from "./ActivityMonitor";
import { running, type ActivityRow } from "./activity-records";

type Preview = {
  audience: "member" | "team"; digest: string; teamName: string; agentName: string; files: string[];
  bytes: number; actions: string[]; mcp: boolean;
};

export function ActivityControls({ row, connection, onClose }: {
  row: ActivityRow; connection: ClientConnection; onClose: () => void;
}) {
  const inventory = useActivity();
  const { teamId, profileRef, showToast } = inventory;
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState<"checking" | "publishing" | "deleting" | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [published, setPublished] = useState<string | null>(null);
  const agentId = row.source === "action" || row.source === "agentDefinition" ? row.profileAgentId : null;
  const canPublish = Boolean(agentId && teamId && profileRef);
  const canDelete = row.source === "action" || row.source === "agentDefinition" ||
    (["worker", "project", "coordinator"].includes(row.source) && !running(row) &&
      !["waiting", "waiting_approval", "queued", "paused", "pending", "cancelling"].includes(row.status));
  if (!canPublish && !canDelete) return null;
  const kind = row.source === "action" ? "action" : "agent";
  const archiveSession = row.source === "worker" && !row.agent.session.metadata?.nativeWorker;
  async function publish(review?: Preview, audience: Preview["audience"] = review?.audience ?? "member") {
    if (!agentId || !teamId || !profileRef || busy) return;
    setBusy(review ? "publishing" : "checking");
    try {
      const result = await apiFetch<Preview | { publishedAt: string; teamName: string; sourceCommitSha: string }>(
        connection, "/v1/profile/agent-publications", {
          method: "POST",
          body: JSON.stringify({ ref: profileRef, teamId, agentId, audience,
            actionId: row.source === "action" ? row.action.id : undefined, digest: review?.digest }),
        });
      if ("digest" in result) {
        setPreview(result);
      } else {
        setPreview(null);
        setPublished(result.teamName + " at " + result.sourceCommitSha.slice(0, 8));
        showToast("Published " + row.name + " to " + result.teamName, "success");
      }
    } catch (error) {
      setPreview(null);
      showToast(error instanceof Error ? error.message : "Unable to publish the agent.", "error");
    } finally {
      setBusy(null);
      if (review) void inventory.refresh();
    }
  }
  async function remove() {
    if (!canDelete || busy) return;
    setBusy("deleting");
    try {
      if (archiveSession && row.source === "worker") {
        await api.patchSession(connection, row.agent.session.id, { archived: true });
      } else {
        inventory.deleteFromActivity(row.key);
      }
      onClose();
      showToast("Removed " + row.name + " from Activity", "success", {
        actionLabel: "Undo",
        onAction: async () => {
          if (archiveSession && row.source === "worker") {
            await api.patchSession(connection, row.agent.session.id, { archived: false });
          } else inventory.restoreActivity(row.key);
          await inventory.refresh();
        },
      });
      void inventory.refresh();
    } catch (error) {
      showToast(error instanceof Error ? error.message : "Could not delete the " + kind + ".", "error");
    } finally { setBusy(null); }
  }
  return <div className="activity-controls">
    {published && <p>Published to {published}</p>}
    {preview && <>
      <strong>Publish to {preview.teamName}?</strong>
      <p>{preview.audience === "member"
        ? "Only you can use this package. Other agents and files stay on this device."
        : "This shares the package and its actions with the workspace."} Cloud validation can incur charges. No schedule will be created.</p>
      <p>Actions include {preview.actions.join(", ")}. MCP export is {preview.mcp ? "enabled for one or more actions" : "off"}.</p>
      <details><summary>{preview.files.length} files ({(preview.bytes / 1048576).toFixed(1)} MB)</summary>
        <ul>{preview.files.map(file => <li key={file}>{file}</li>)}</ul>
      </details>
    </>}
    {confirmDelete && <p>{archiveSession
      ? "Archive this completed agent conversation and remove it from Activity? Its transcript will be retained."
      : "Delete this " + kind + " from your Activity list? Source files, shared deployments, schedules and run history will stay intact."}</p>}
    <div className="scheduled-detail-actions">
      {canPublish && !confirmDelete && <button type="button" className="training-button" disabled={!!busy}
        onClick={() => void publish(preview ?? undefined)}>
        {busy ? <LoaderCircle size={14} aria-hidden /> : <CloudUpload size={14} aria-hidden />}
        {busy === "checking" ? "Checking package…" : busy === "publishing" ? "Publishing…" : preview ? "Confirm publish" : "Publish privately"}
      </button>}
      {canPublish && !preview && !confirmDelete && <button type="button" className="training-button secondary"
        disabled={!!busy} onClick={() => void publish(undefined, "team")}>Publish to team</button>}
      {canDelete && !preview && <button type="button" className="training-button secondary activity-delete" disabled={!!busy}
        onClick={() => confirmDelete ? void remove() : setConfirmDelete(true)}>
        <Trash2 size={14} aria-hidden />{confirmDelete ? "Confirm delete" : "Delete " + kind}
      </button>}
      {(preview || confirmDelete) && <button type="button" className="training-button secondary" disabled={!!busy}
        onClick={() => { setPreview(null); setConfirmDelete(false); }}>Cancel</button>}
    </div>
  </div>;
}
