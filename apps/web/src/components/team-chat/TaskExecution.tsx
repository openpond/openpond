import { useState, useContext, useRef } from "react";
import type { TeamTaskBoard, TeamTaskItem, TeamTaskRule } from "@openpond/contracts";
import { useQuery } from "@tanstack/react-query";
import { api } from "../../api";
import { apiFetch } from "../../api/api-client";
import { useAppToast, useErrorToast } from "../../app/AppToastContext";
import { DropdownSelect } from "../DropdownSelect";
import { TaskScope } from "./TeamTasks";
import type { TaskActions } from "./TeamTasks";
import { connectionQueryScope } from "../../lib/query-scope";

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
  const [busy, setBusy] = useState(false);
  const [receipt, saved] = useState<{ runId: string; conversationId: string } | null>(null);
  const identity = JSON.stringify(["openpond:task-run", teamId, userId, t.id, t.revision]);
  const [pending, remember] = useState<{
    id: string;
    definitionId: string;
    outputIds: string[];
    includeNotes: boolean;
  } | null>(() => {
    try {
      return rules ? null : JSON.parse(localStorage.getItem(identity) ?? "null");
    } catch {
      return null;
    }
  });
  const [selected, choose] = useState(pending?.definitionId ?? "");
  const definitionId = pending?.definitionId ?? selected;
  const draft = trigger === "assigned";
  const submitLock = useRef(false);
  const toast = useAppToast();
  const inventory = useQuery({
    queryKey: ["task-agents", connectionQueryScope(connection), teamId, userId],
    queryFn: ({ signal }) => api.hostedSavedWork(connection!, signal),
    retry: false,
    enabled: !verify && action === "agent",
  });
  useErrorToast(inventory.error?.message);
  const agents =
    inventory.data?.definitions.filter((d) => {
      if (d.teamId !== teamId) return false;
      // Device grants are attached to enabled schedules and cannot run manually.
      if (d.runTarget === "device")
        return rules && d.schedules.filter((schedule) => schedule.enabled).length === 1;
      return d.runTarget === "cloud" && d.canRunNow !== false;
    }) ?? [];
  const agent = agents.find((d) => d.id === definitionId);
  async function submit() {
    if (!connection || !a.current() || submitLock.current || (!verify && !agent && action === "agent"))
      return;
    submitLock.current = true;
    setBusy(true);
    onBusyChange?.(true);
    try {
      if (rules) {
        const result = await a.save({
          action: "rule",
          taskId: t.id,
          revision: t.revision,
          trigger,
          expiresAt: new Date(expiresAt).toISOString(),
          ...(verify
            ? { outputTitle: outputTitle.trim(), requiredSection: section.trim() || undefined }
            : action === "agent"
              ? { definitionId }
              : { message: message.trim() }),
        });
        if (result) {
          toast?.(draft ? "Private draft prepared." : "Task automation saved.", "success");
          onSaved?.();
        }
        return;
      }
      const query = new URLSearchParams({ teamId, actorId: userId });
      const request = pending ?? { id: crypto.randomUUID(), definitionId, outputIds, includeNotes };
      localStorage.setItem(identity, JSON.stringify(request));
      remember(request);
      const run =
        receipt ??
        (await apiFetch<{ runId: string; conversationId: string }>(
          connection,
          "/v1/saved-work/definitions/" + encodeURIComponent(definitionId) + "/run?" + query,
          {
            method: "POST",
            body: JSON.stringify({
              clientRequestId: request.id,
              teamTask: {
                id: t.id,
                revision: t.revision,
                outputIds: request.outputIds,
                includeNotes: request.includeNotes,
              },
            }),
          },
        ));
      if (!a.current()) return;
      saved(run);
      const result = await a.save({
        action: "update",
        taskId: t.id,
        revision: t.revision,
        links: [...t.links, { kind: "run", id: run.runId, title: agent!.name }],
      });
      if (result) {
        localStorage.removeItem(identity);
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
      {!onSaved && <h3>{t.title}</h3>}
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
              onChange={choose}
              label="Saved Work"
              triggerContent={agent ? undefined : "Choose an agent"}
              disabled={!!pending}
              floating
              topLayer
              searchable
              options={agents.map((d) => ({
                value: d.id,
                label: d.name,
                description: (d.runTarget === "device" ? "Desktop" : "OpenPond Cloud") + " / v" + d.version,
              }))}
            />
            {!agents.length && !inventory.isFetching && <p>No eligible saved agents in this workspace.</p>}
            {agent && (
              <>
                <div className="tt-review">
                  <strong>
                    {agent.runTarget === "device" ? "Desktop" : "OpenPond Cloud"} / {agent.modelId}
                  </strong>
                  <p className="tt-notes">{agent.prompt}</p>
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
              : "Authorize automation"
            : receipt
              ? "Link existing run"
              : pending
                ? "Retry with the same request"
                : "Run in OpenPond Cloud"}
        </button>
      </fieldset>
    </form>
  );
}
