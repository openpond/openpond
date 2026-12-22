import { useWorkDraft } from "../../lib/work-draft";
import { ConfirmDialog, useConfirmDialog } from "../common/ConfirmDialog";
import { useState, useContext, useRef } from "react";
import type { TeamTaskBoard, TeamTaskItem, TeamTaskRule } from "@openpond/contracts";
import { createPortal } from "react-dom";
import { WorkAgentBuilder } from "../schedules/WorkAgentBuilder";
import { AgentSetupDialogFrame } from "../chat/AgentSetupDialogs";
import { apiFetch } from "../../api/api-client";
import { useAppToast } from "../../app/AppToastContext";
import { DropdownSelect } from "../DropdownSelect";
import { TaskScope } from "./TeamTasks";
import type { TaskActions } from "./TeamTasks";
import { LinkButton } from "./TaskFiles";
import { describeRead } from "../schedules/AgentConnections";
import { agentRequest, useAgentDirectory } from "../schedules/work-agent-directory";

type TaskRunReceipt = { runId: string; conversationId: string; linked?: boolean };

export function TaskExecution({
  actions: a,
  page,
  onSaved,
  onBusyChange,
}: {
  onSaved?: () => void;
  onBusyChange?: (busy: boolean) => void;
  actions: TaskActions & { board: TeamTaskBoard };
  page: { kind: "run" | "rule"; task: TeamTaskItem; trigger?: TeamTaskRule["trigger"]; message?: boolean };
}) {
  const { connection } = useContext(TaskScope)!;
  const { teamId, userId } = a.board;
  const t = page.task;
  const priorRuns = t.links.filter((link) => link.kind === "run");
  const rules = page.kind === "rule";
  const [action, setAction] = useState(page.message ? "message" : "agent");
  const [section, setSection] = useState("");
  const files = t.links.filter((l) => l.kind === "output" && l.version);
  const [outputIds, setOutputs] = useState<string[]>([]);
  const [includeNotes, include] = useState(false);
  const [outputTitle, title] = useState("");
  const [message, setMessage] = useState("");
  const [trigger, setTrigger] = useState<TeamTaskRule["trigger"]>(page.trigger ?? "done");
  const [expiresAt, expire] = useState("");
  const verify = trigger === "verified_output";
  const { confirmAction, confirmDialog, resolveConfirmDialog } = useConfirmDialog();
  const [busy, setBusy] = useState(false);
  const [receipt, saved] = useState<TaskRunReceipt | null>(null);
  const [stored, remember] = useWorkDraft<{
    id: string;
    afterRunId?: string;
    definitionId: string;
    outputIds: string[];
    includeNotes: boolean;
  }>(["task-run", teamId, userId, t.id, t.revision]);
  const pending = rules ? null : stored;
  const [selected, choose] = useState(pending?.definitionId ?? "");
  const definitionId = pending?.definitionId ?? selected;
  const draft = trigger === "assigned";
  const submitLock = useRef(false);
  const toast = useAppToast();
  const [building, build] = useState(false);
  const context = connection ? { connection, owner: { actorId: userId, teamId } } : null;
  const directory = useAgentDirectory(context, !verify && action === "agent");
  const invitations = directory.data?.canRun ? directory.data.sharedAgents : [];
  async function selectAgent(id: string) {
    if (!context || !id.startsWith("share:")) { choose(id); return; }
    setBusy(true);
    try {
      const binding = await agentRequest<{ id: string }>(context, "agents/" + id.slice(6) + "/use", {});
      await directory.refetch();
      if (a.current()) choose(binding.id);
    } catch (error) { toast?.(error instanceof Error ? error.message : "Agent unavailable.", "error"); }
    finally { setBusy(false); }
  }
  const agents = (directory.data?.executionChoices ?? []).filter(d => {
    if (d.access !== "creator" && d.access !== "agent") return false;
    if (!rules) return d.isAgent && d.canRunNow && d.runTarget === "cloud";
    if (!d.supportsTaskRule) return false;
    return d.runTarget === "device" ? d.schedules.filter(s => s.enabled).length === 1 : d.canRunNow;
  }).map(d => ({ ...d, id: d.definitionId }));
  const agent = agents.find((d) => d.id === definitionId);
  const defaultAction=agent?.actionCatalog?.find(item=>item.label===agent.templateAction) ?? agent?.actionCatalog?.[0];
  const reads=agent?.setup?.reads?.filter(r=>defaultAction && r.actionIds.includes(defaultAction.id)) ?? [];
  async function submit() {
    if (!connection || !a.current() || submitLock.current || (!verify && !agent && action === "agent"))
      return;
    submitLock.current = true;
    setBusy(true);
    onBusyChange?.(true);
    try {
      if (rules) {
        const expiry = new Date(expiresAt);
        if (!(expiry.getTime() > Date.now())) {
          toast?.("Choose an expiry in the future.", "error");
          return;
        }
        const when = {
          done: "When completed", ready: "When prerequisites are complete", blocked: "When blocked",
          approved: "After file approval", assigned: "On assignment", verified_output: "After file verification",
        }[trigger];
        const step = verify ? "complete with " + outputTitle.trim()
          : action === "message" ? "send to the original discussion — " + message.trim()
          : draft ? "prepare a private draft with " + agent!.name
          : "run " + agent!.name + " on " + (agent!.runTarget === "device" ? "Desktop" : "OpenPond Cloud") + " using approved tools and workspace credits";
        const scope = action === "agent" && !verify && !draft && trigger !== "approved"
          ? files.map((file) => file.title + " v" + file.version).join(", ") : "";
        if (!await confirmAction({
          title: "Authorize a one-time follow-up?",
          body: [t.title, when + ", " + step + ".", scope, "Expires " + expiry.toLocaleString()].filter(Boolean).join("\n"),
          confirmLabel: draft ? "Prepare draft" : "Authorize once",
        }) || !a.current()) return;
        const result = await a.save({
          action: "rule",
          taskId: t.id,
          revision: t.revision,
          trigger,
          expiresAt: expiry.toISOString(),
          ...(verify
            ? { outputTitle: outputTitle.trim(), requiredSection: section.trim() || undefined }
            : action === "agent"
              ? { definitionId, readDigest:defaultAction?.readDigest }
              : { message: message.trim() }),
        });
        if (result) {
          toast?.(draft ? "Private draft prepared." : "Task automation saved.", "success");
          if (onSaved) onSaved();
          else a.open({ kind: "tasks", id: t.id });
        }
        return;
      }
      const query = new URLSearchParams({ teamId, actorId: userId });
      const request = pending ?? { id: crypto.randomUUID(), definitionId, outputIds, includeNotes, afterRunId: priorRuns.at(-1)?.id };
      remember(request);
      const run = await apiFetch<TaskRunReceipt>(
          connection,
          "/v1/saved-work/definitions/" + encodeURIComponent(definitionId) + "/run?" + query,
          {
            method: "POST",
            body: JSON.stringify({
              clientRequestId: request.id,
              readDigest: defaultAction?.readDigest,
              afterRunId: request.afterRunId,
              linkRun: true,
              teamTask: {
                id: t.id,
                revision: t.revision,
                outputIds: request.outputIds,
                includeNotes: request.includeNotes,
              },
            }),
          },
        );
      if (!a.current()) return;
      saved(run);
      if (run.linked) {
        a.refresh();
        remember(null);
        toast?.("Run requested. Follow its progress in Activity.", "success");
        if (onSaved) onSaved();
        else a.open({ kind: "tasks", id: t.id });
      }
    } catch (error) {
      toast?.(error instanceof Error ? error.message : "Could not start work.", "error");
    } finally {
      submitLock.current = false;
      setBusy(false);
      onBusyChange?.(false);
    }
  }
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      {building && context && directory.data && createPortal(
        <AgentSetupDialogFrame busy={false} error={null} title="New agent" onClose={() => build(false)}>
          <WorkAgentBuilder context={context} directory={directory.data}
            origin={{ id: t.id, revision: t.revision, title: t.title }}
            done={async id => {
              await directory.refetch();
              if (a.current()) { choose(id); build(false); }
            }} />
        </AgentSetupDialogFrame>, document.body)}
      <ConfirmDialog state={confirmDialog} onResolve={resolveConfirmDialog} />
      {!onSaved && <h3>{t.title}</h3>}
      {!rules && priorRuns.length > 0 && (
        <div className="tt-actions">
          <small>Existing runs</small>
          {priorRuns.map((link) => <LinkButton key={link.id} link={link} />)}
        </div>
      )}
      <fieldset disabled={a.saving || busy}>
        {rules && (
          <>
            <DropdownSelect
              label="When"
              floating
              topLayer
              value={trigger}
              disabled={t.status === "done"}
              onChange={(value) => {
                setTrigger(value as TeamTaskRule["trigger"]);
                if (value === "assigned") setAction("agent");
              }}
              options={[
                { value: "done", label: "When completed" },
                ...(t.requesterId === userId && !t.approvedOutput
                  ? [{ value: "approved", label: "After I approve a completed result" }]
                  : []),
                ...(t.status === "assigned" && t.assigneeId === userId && t.requesterId !== userId
                  ? [{ value: "assigned", label: "Prepare a private draft now" }]
                  : []),
                { value: "blocked", label: "When blocked" },
                ...(t.assigneeId === userId
                  ? [{ value: "verified_output", label: "Complete with verified output" }]
                  : []),
                ...(t.dependsOn.length ? [{ value: "ready", label: "When prerequisites are complete" }] : []),
              ]}
            />
            {!verify && !draft && (
              <DropdownSelect
                label="Action"
                floating
                topLayer
                value={action}
                onChange={setAction}
                options={[
                  { value: "agent", label: "Run an agent" },
                  ...(t.threadId ? [{ value: "message", label: "Send an approved Team Chat message" }] : []),
                ]}
              />
            )}
            <label>
              Expires at (local time)
              <input
                type="datetime-local"
                required
                value={expiresAt}
                onChange={(event) => expire(event.target.value)}
              />
            </label>
          </>
        )}
        {verify ? (
          <>
            <label>
              Required filename
              <input value={outputTitle} maxLength={240} required onChange={(e) => title(e.target.value)} />
            </label>
            <label>
              Required report heading (optional)
              <input value={section} maxLength={160} onChange={(e) => setSection(e.target.value)} />
            </label>
            <small>For text or Markdown, require a matching heading with a nonempty section.</small>
            <p>
              Close this task only after you attach a newly generated, verified Work file with this exact
              name. Existing files do not qualify. This does not share the file.
            </p>
          </>
        ) : action === "agent" ? (
          <>
            <DropdownSelect
              value={definitionId}
              onChange={value => void selectAgent(value)}
              label="Saved Work"
              triggerContent={agent ? undefined : "Choose an agent"}
              disabled={!!pending}
              floating
              topLayer
              searchable
              options={[...agents.map((d) => ({
                value: d.id,
                label: d.name,
                description: (d.runTarget === "device" ? "Desktop" : "OpenPond Cloud") + " / v" + d.version,
              })), ...invitations.map(d => ({
                value: "share:" + d.id, label: d.name, description: "Shared by " + a.name(d.ownerUserId) + " / v" + d.version,
              }))]}
            />
            {!agents.length && !invitations.length && !directory.isFetching && <p>No eligible saved agents in this workspace.</p>}
            {!pending && directory.data && <button type="button" onClick={() => build(true)}>+ New agent</button>}
            {agent && (
              <>
                <div className="tt-review">
                  <strong>
                    {agent.runTarget === "device" ? "Desktop" : "OpenPond Cloud"} / {agent.modelId}
                  </strong>
                  <p className="tt-notes">{agent.prompt}</p>
                  {!draft && reads.map(read=><small key={read.id}>{describeRead(read)}</small>)}
                  {!draft && agent.setup?.files.map(file=><small key={file.id}>{file.name} v{file.version}</small>)}
                </div>
                {draft ? (
                  <p>
                    Prepare editable text for this assignment from {a.name(t.requesterId)}. No tools, model
                    run or delivery.
                  </p>
                ) : (
                  <>
                    {rules ? (
                      <p>
                        {trigger === "approved"
                          ? "Use only the result revision you approve."
                          : "Include task notes and the current pinned files."}
                      </p>
                    ) : (
                      <fieldset disabled={!!pending}>
                        <small>
                          Always include the task title, deadline and assignee. Choose additional inputs.
                        </small>
                        {t.notes && (
                          <label className="tt-check">
                            <input
                              type="checkbox"
                              checked={pending?.includeNotes ?? includeNotes}
                              onChange={(e) => include(e.target.checked)}
                            />
                            Shared notes / v{t.revision}
                          </label>
                        )}
                        {files.map((file) => (
                          <label key={file.id} className="tt-check">
                            <input
                              type="checkbox"
                              checked={(pending?.outputIds ?? outputIds).includes(file.id)}
                              onChange={(e) =>
                                setOutputs(
                                  e.target.checked
                                    ? [...outputIds, file.id]
                                    : outputIds.filter((id) => id !== file.id),
                                )
                              }
                            />
                            {file.title} / Pinned v{file.version}
                          </label>
                        ))}
                      </fieldset>
                    )}
                    {agent.runTarget === "device" ? (
                      <p>
                        Uses the Desktop and permissions approved for the enabled schedule. The device must be
                        available. This rule cannot switch to the cloud.
                      </p>
                    ) : (
                      <p>
                        The agent runs with its configured tools and delivery settings. Model and execution
                        charges may apply. Check Activity before retrying an uncertain start.
                      </p>
                    )}
                  </>
                )}
              </>
            )}
            {receipt && <small>Run submitted. You can link this receipt without starting another run.</small>}
          </>
        ) : (
          <label>
            Exact message to the original task thread
            <textarea
              required
              rows={4}
              maxLength={2000}
              value={message}
              onChange={(event) => setMessage(event.target.value)}
            />
          </label>
        )}
        {rules && !draft && (
          <p>
            This authorizes one automatic action on this task before the expiry. You can cancel a waiting rule
            from task detail.
          </p>
        )}
        <button
          className="tt-primary"
          type="submit"
          disabled={verify ? !outputTitle.trim() : action === "agent" ? !agent : !message.trim()}
        >
          {rules
            ? draft
              ? "Prepare draft"
              : "Review follow-up"
            : receipt
              ? "Link existing run"
              : pending
                ? "Retry with the same request"
                : priorRuns.length ? "Run again in OpenPond Cloud" : "Run in OpenPond Cloud"}
        </button>
      </fieldset>
    </form>
  );
}
